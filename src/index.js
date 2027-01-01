// MX Trader: stock and ETF research. Cloudflare Worker entry point.
import { json, cleanTicker, cached, settle, isIndex, INDEX_ALIASES, INDEX_NAMES } from './util.js';
import { analyzeTicker } from './analyze.js';
import { buildDeskReport, cardOf } from './desk/report.js';
import { boardPage, saveBoardRow, deskScanStep } from './desk/board.js';
import { yoloList } from './yololist.js';
import { logYoloDay, yoloTrack } from './yolotrack.js';
import { regimeLogStep, regimeTrack, isRegimeLogTime } from './regimelog.js';
import { tickerSnapshot } from './snapshot.js';
import { buildBuzz, mergedInsiderBuys } from './buzz.js';
import { ingestForm4, refreshTickerTable, pruneOld, tickerList, searchTickerList } from './sources/sec.js';
import { congressRecent, congressAll } from './sources/congress.js';
import { searchSymbols } from './sources/yahoo.js';
import { optionChain } from './sources/options.js';
import { longOptions } from './longopts.js';
import { farFlow } from './farflow.js';
import { topStrikes } from './topstrikes.js';
import { priceHistory, RANGES, customPlan } from './sources/history.js';
import { cryptoLong } from './sources/cryptolong.js';
import { handleAuth } from './auth.js';
import { handleWatchlist, handlePins, rememberScore } from './watchlist.js';
import { buildSentiment } from './market.js';
import { buildEvents } from './events.js';
import { earningsMonth, earningsDay, parseWatch } from './earningscal.js';
import { handleLens, LENS_IDS } from './lenses.js';
import { rateLimit } from './auth.js';
import { dividendsPage, dividendCalc, incomeFunds } from './dividends.js';
import { buildBreakout } from './breakout.js';
import { evalPicks, trackSummary } from './botrack.js';
import { runPaper, paperPage, paperLog } from './paper.js';
import { handleSim, runSim } from './sim/store.js';
import { winnersBoard } from './winners.js';
import { radarPage, saveRadar } from './radar.js';
import { buildTrades, TRADES_KEY } from './trades.js';
import { tickerProfile } from './profile.js';
import { buildAiPicks, runAiPicksJob, savePicks, AIPICKS_KEY } from './aipicks.js';
import { handleHomeDefault } from './homedefault.js';
import { buildMarketNews, NEWS_KEY, FRESH_MS as NEWS_FRESH_MS, STALE_MS as NEWS_STALE_MS } from './marketnews.js';
import { runCongressBoard, readBoard } from './congressboard.js';
import { scanUnusual, readState as unusualState, alertsFrom, marketOpen as optionsMarketOpen } from './unusual.js';
import { outlookBoard, outlookPart, outlookRow, rowOf, runOutlook, PARTS as OUTLOOK_PARTS } from './outlook/build.js';
import { runBigAlert, readAlert, readHistory, addToHistory, alertView, historyView, alertPhase, cronAlertJobs } from './bigalert.js';
import { testOf, testPage } from './looktests.js';
import { meterEnv, flushMeter, overJobBudget, readsToday, writesToday, jobReadBudget, jobWriteBudget, pruneReadCounters, ensureIndexes } from './d1meter.js';

const BUZZ_KEY = 'buzz:v1';
const BREAKOUT_KEY = 'breakout:v1';
// A ticker analysis counts as fresh for 15 minutes and is still shown, while a
// new one is built in the background, for up to 6 hours.
const ANALYZE_FRESH_MS = 15 * 60e3;
const ANALYZE_STALE_MS = 6 * 3600e3;
const DESK_FRESH_MS = 10 * 60e3;

async function logJob(env, name, data) {
  try {
    await env.CACHE.put(`job:${name}`, JSON.stringify({ at: new Date().toISOString(), ...data }), { expirationTtl: 86400 * 3 });
  } catch {}
}

async function runBuzz(env) {
  const b = await buildBuzz(env);
  if (b.all.length) await env.CACHE.put(BUZZ_KEY, JSON.stringify(b));
  await logJob(env, 'buzz', { priced: b.all.length, status: b.status });
  return b;
}

async function runBreakout(env) {
  const b = await buildBreakout(env);
  await env.CACHE.put(BREAKOUT_KEY, JSON.stringify(b));
  await logJob(env, 'breakout', { picks: b.picks.map((p) => p.ticker), status: b.status });
  return b;
}

// Track record of both pick lists (Breakout watch and Under the radar): score
// logged picks that are 5 or 20 trading days old against SPY.
async function runBotrack(env) {
  const r = await evalPicks(env);
  await logJob(env, 'botrack', r);
  return r;
}

// Under the radar, rebuilt on a schedule too so its picks are logged every day.
async function runRadar(env) {
  const d = await saveRadar(env);
  await logJob(env, 'radar', { picks: d.picks.map((p) => p.ticker), status: d.status });
  return d;
}

// Track record summary for one list, straight from D1, kept an hour (picks
// are scored every few hours, so a shorter cache only cost D1 reads).
async function trackPage(env, list) {
  const key = `track:${list}:v1`;
  const hit = await env.CACHE.get(key, 'json').catch(() => null);
  if (hit) return hit;
  const t = await trackSummary(env, list);
  await env.CACHE.put(key, JSON.stringify(t), { expirationTtl: 3600 }).catch(() => {});
  return t;
}

async function runIngest(env) {
  // LIMIT 1, not COUNT(*): a count reads every row (~10k), every 10 minutes.
  const any = await env.DB.prepare('SELECT 1 AS x FROM tickers LIMIT 1').first();
  if (!any) {
    const r = await settle(refreshTickerTable(env));
    await logJob(env, 'tickers', r);
  }
  const log = await ingestForm4(env);
  await logJob(env, 'form4', log);
  return log;
}

// /api/status row counts. They scan whole tables (about 50,000 rows read each
// time), so they are refreshed once a day by the daily job and otherwise served
// from KV. A status visit only recounts when KV has nothing (at most daily).
const COUNTS_KEY = 'status:counts';
export async function statusCounts(env, refresh = false) {
  if (!refresh) {
    const hit = await env.CACHE.get(COUNTS_KEY, 'json').catch(() => null);
    if (hit) return hit;
  }
  try {
    const counts = await env.DB.prepare(
      "SELECT (SELECT COUNT(*) FROM insider_tx) AS insider_rows, (SELECT COUNT(*) FROM insider_tx WHERE code='P') AS buys, (SELECT COUNT(*) FROM processed) AS filings, (SELECT COUNT(*) FROM tickers) AS tickers, (SELECT MAX(filed_date) FROM insider_tx) AS newest"
    ).first();
    counts.asOf = new Date().toISOString();
    await env.CACHE.put(COUNTS_KEY, JSON.stringify(counts), { expirationTtl: 26 * 3600 }).catch(() => {});
    return counts;
  } catch (e) {
    return { error: String(e.message) };
  }
}

async function runDaily(env) {
  const r = await settle(refreshTickerTable(env));
  await settle(statusCounts(env, true));
  await pruneOld(env);
  await settle(pruneReadCounters(env));
  await settle(env.DB.batch([
    env.DB.prepare('DELETE FROM rate_limits WHERE reset_at < ?').bind(Date.now()),
    env.DB.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(Date.now()),
  ]));
  await logJob(env, 'daily', r);
  return r;
}

// Jobs run from the cron trigger when one is available, and also lazily from
// visitor traffic so the site keeps itself fresh on the Workers Free plan.
// The breakout watch is rebuilt hourly from visitor traffic only, in its own
// request, so its price fetches never share a budget with the Form 4 ingest.
// It also gets the first slot of every hour on the 10 minute cron (instead of
// the ingest and buzz jobs) so picks are logged even when nobody visits; every
// fourth hour that slot scores the track record instead.
// The Congress scorecard (backfill, prices, scores) is checked hourly on its
// own cron (CBOARD_CRON) so its Capitol Trades and Yahoo fetches get their own
// subrequest budget, and from scorecard page visits when that is late. Once
// caught up it only does work twice a day (see runCongressBoard). It was
// every 10 to 15 minutes, and its full-table scans of congress_tx used up
// D1's free 5 million daily row reads, which took logins down with it.
const JOB_EVERY = { ingest: 10 * 60e3, buzz: 30 * 60e3, daily: 24 * 3600e3, breakout: 55 * 60e3, cboard: 55 * 60e3, deskscan: 50 * 60e3, botrack: 3 * 3600e3, radar: 100 * 60e3, aipicks: 5 * 60e3, unusual: 100e3, bigalert: 100e3, paper: 50 * 60e3, outlook: 50 * 60e3, sim: 20 * 3600e3, regimelog: 90e3 };
const JOBS = { ingest: runIngest, buzz: runBuzz, daily: runDaily, breakout: runBreakout, cboard: runCboard, botrack: runBotrack, radar: runRadar, aipicks: runAiPicks, unusual: runUnusual, bigalert: runBigAlert, deskscan: runDeskScan, paper: runPaperJob, outlook: runOutlookJob, sim: runSimJob, regimelog: runRegimeLog };
// Pro desk Green list: one step of the universe scan per hourly run.
async function runDeskScan(env) {
  // After the close, the day's green YOLO lights are logged for the back test.
  // That run skips its scan step so the quote fetches get the budget.
  const yolo = await settle(logYoloDay(env));
  if (yolo.ok && yolo.value.logged != null) return { yolo: yolo.value };
  const step = await deskScanStep(env);
  return { ...step, yolo: yolo.ok ? yolo.value : { error: yolo.error } };
}
// AI strategies: after the close, refetch the day's prices in batches and
// save the rebuilt page and track record (src/aipicks.js).
async function runAiPicks(env) {
  const r = await runAiPicksJob(env);
  await logJob(env, 'aipicks', r);
  return r;
}
// Outlook: a few searches for well-known investors, one fund's filings and the
// two signal stocks that have waited longest (src/outlook/build.js).
async function runOutlookJob(env) {
  const r = await runOutlook(env);
  await logJob(env, 'outlook', r);
  return r;
}
export const CBOARD_CRON = '4 * * * *';
// Unusual options scan: every 2 minutes on weekdays from 8 AM to 5 PM New
// York time (UTC hours cover daylight and standard time). Each run checks a
// batch of tickers in its own invocation; outside the session it does one
// sweep after the close and then skips (see src/unusual.js).
// The same cron also drives the big options alert (src/bigalert.js): in the 40
// minutes before 10:30 AM and 3:00 PM New York time every other run scans
// months out instead, and the first run after each time makes the check.
export const UNUSUAL_CRON = '1-59/2 13-21 * * 1-5';
async function runUnusual(env) {
  // No logJob here: it writes KV (1,000 free writes a day) and this runs up
  // to 270 times a day. Errors are kept in the scan's own D1 row instead.
  return scanUnusual(env);
}
// Breakout watchlist (src/paper.js): trades the pretend $10,000 on what
// Breakout watch added or dropped. It takes one of the 30 options scan runs an
// hour, 13 minutes after the hourly list rebuild, so it needs no new cron.
export const PAPER_MINUTE = 13;
// The paper trading simulator (src/sim/) takes one run a day, 4:43 PM New York
// time, to fill orders, save the day's values and score old lights.
export const SIM_MINUTE = 43;
// Market regime board forward log (src/regimelog.js): five runs from 10:41
// to 10:49 AM New York time on weekdays, one index (then the call) per run.
async function runRegimeLog(env) {
  const r = await regimeLogStep(env);
  await logJob(env, 'regimelog', r);
  return r;
}
export function alertJobsAt(ms) {
  if (isRegimeLogTime(ms)) return ['regimelog'];
  if (new Date(ms).getUTCMinutes() === SIM_MINUTE && nyHour(ms) === 16) return ['sim'];
  const jobs = cronAlertJobs(ms);
  return new Date(ms).getUTCMinutes() === PAPER_MINUTE ? ['paper', ...jobs.filter((j) => j !== 'unusual')] : jobs;
}
async function runPaperJob(env) {
  const r = await runPaper(env, { build: await env.CACHE.get(BREAKOUT_KEY, 'json').catch(() => null) });
  await logJob(env, 'paper', r);
  return r;
}
async function runSimJob(env) {
  const r = await runSim(env);
  await logJob(env, 'sim', r);
  return r;
}
async function runCboard(env) {
  const r = await runCongressBoard(env);
  await logJob(env, 'cboard', r);
  return r;
}
const CRON_JOBS = ['ingest', 'buzz', 'daily'];
// Which jobs the 10 minute cron runs at a given time.
export function cronJobsAt(ms) {
  const d = new Date(ms);
  const m = d.getUTCMinutes();
  // AI strategies get the last three slots of 21:00 and 22:00 UTC, after the
  // New York close in either season (six runs of 18 price fetches each).
  if (m >= 30 && (d.getUTCHours() === 21 || d.getUTCHours() === 22)) return ['aipicks'];
  // The outlook gets the last slot of every other hour of the day.
  if (m >= 50) return ['outlook'];
  // Under the radar gets the second slot every other hour.
  if (m >= 10 && m < 20 && d.getUTCHours() % 2 === 0) return ['radar'];
  if (m >= 10) return CRON_JOBS;
  return d.getUTCHours() % 4 === 2 ? ['botrack'] : ['breakout'];
}

// The market events calendar has its own cron (EVENTS_CRON in wrangler.toml)
// so its feed fetches get a fresh per-invocation subrequest allowance instead
// of sharing one with the Form 4 ingest. It warms the D1 cache that
// /api/events reads, so visitors see a full calendar on the first load.
// 1.2x the per-visit budget is about 35 fetches, well under the free plan's 50.
// It runs at 6 AM, noon and 6 PM New York time on weekdays. Cron is UTC, so it
// fires at both the daylight saving and standard time hours and the handler
// skips the run that is not one of those New York hours.
export const EVENTS_CRON = '5 10,11,16,17,22,23 * * 1-5';
export const EVENTS_HOURS_ET = [6, 12, 18];
export const nyHour = (ms) => Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', hourCycle: 'h23' }).format(new Date(ms)));
async function runEvents(env) {
  const d = await buildEvents(env, { budgetScale: 1.2 });
  const feeds = Object.fromEntries(Object.entries(d.feeds || {}).map(([k, v]) => [k, v.ok ? v.note || 'ok' : `error: ${v.note}`]));
  await logJob(env, 'events', { events: (d.events || []).length, feeds });
  return feeds;
}

// Every API request checks whether ingest and daily are due. Remember the
// answer in this isolate for a minute so a page load (a dozen API calls)
// costs one D1 read per job, not a dozen.
const notDueUntil = new Map();
async function claimJob(env, name) {
  const now = Date.now();
  if ((notDueUntil.get(name) || 0) > now) return false;
  notDueUntil.set(name, now + 60e3);
  const row = await env.DB.prepare('SELECT v FROM kvstate WHERE k = ?').bind(`last:${name}`).first();
  if (row && now - Number(JSON.parse(row.v)) < JOB_EVERY[name]) return false;
  await env.DB.prepare('INSERT OR REPLACE INTO kvstate (k, v) VALUES (?, ?)').bind(`last:${name}`, JSON.stringify(now)).run();
  return true;
}

// Each job counts its own D1 reads (see d1meter.js). Once the day's reads
// pass the job budget, background jobs wait for the next UTC day so logins
// and page views keep the rest of D1's free daily allowance.
async function runDueJobs(env, only = null) {
  for (const name of only || CRON_JOBS) {
    if (await overJobBudget(env)) return;
    const jenv = meterEnv(env, `job:${name}`);
    try {
      if (await claimJob(jenv, name)) await JOBS[name](jenv);
    } catch (e) {
      await logJob(env, name, { error: String(e && e.message ? e.message : e) });
    } finally {
      await flushMeter(jenv);
    }
  }
}

async function handleApi(request, env, ctx, url) {
  const path = url.pathname.replace(/\/+$/, '');
  // Hover card profile for any ticker: KV cached for a month, and cached by the
  // browser for a day so moving the mouse back over a ticker costs nothing.
  const pm = path.match(/^\/api\/profile\/([^/]+)$/);
  if (pm && request.method === 'GET') {
    const p = await tickerProfile(env, decodeURIComponent(pm[1]));
    if (p.error) return json({ error: p.error }, p.status || 500);
    return json(p, 200, { 'cache-control': 'public, max-age=86400' });
  }
  // Account, watchlist and quote routes run on their own so background jobs
  // never eat into their per-request limits.
  const own = (await handleAuth(request, env, path)) || (await handleWatchlist(request, env, path)) || (await handlePins(request, env, path, request.headers.get('cf-connecting-ip') || 'local')) || (await handleSim(request, env, path));
  if (own) return own;
  // Home page sidebar for logged out visitors: benchmarks and stocks in the news.
  if (path === '/api/homedefault' && request.method === 'GET') return handleHomeDefault(request, env, ctx);

  // Breakout watch: answered before the background jobs below are queued so a
  // rebuild gets this request's whole fetch allowance.
  if (path === '/api/breakout') {
    let b = await env.CACHE.get(BREAKOUT_KEY, 'json');
    if (!b) {
      await env.DB.prepare('INSERT OR REPLACE INTO kvstate (k, v) VALUES (?, ?)').bind('last:breakout', JSON.stringify(Date.now())).run().catch(() => {});
      b = await runBreakout(env);
    } else ctx.waitUntil(runDueJobs(env, ['breakout']));
    return json(b);
  }
  // Breakout watchlist, the same for every visitor. /live is the polling
  // version: holdings and totals only.
  if ((path === '/api/paper' || path === '/api/paper/live') && request.method === 'GET') {
    const b = await env.CACHE.get(BREAKOUT_KEY, 'json').catch(() => null);
    return json(await paperPage(env, b, path === '/api/paper'));
  }
  if (path === '/api/paper/log' && request.method === 'GET') {
    const l = await paperLog(env, url.searchParams.get('before'));
    return l ? json(l) : json({ error: 'Bad request.' }, 400);
  }
  // Breakout watch track record, in its own request so a scoring run gets a
  // fresh fetch allowance.
  const tr = path.match(/^\/api\/(breakout|radar)\/track$/);
  if (tr) {
    const t = await trackPage(env, tr[1]).catch(() => null);
    ctx.waitUntil(runDueJobs(env, ['botrack']));
    return json(t || { picks: 0 });
  }
  // Lasting winners: names that keep making a pick list, from pick_days.
  // Kept 30 minutes in KV since the lists change at most hourly.
  if (path === '/api/winners') {
    const list = url.searchParams.get('list') === 'radar' ? 'radar' : 'breakout';
    const key = `winners:${list}:v1`;
    let w = await env.CACHE.get(key, 'json').catch(() => null);
    if (!w) {
      const r = await settle(winnersBoard(env, list));
      if (!r.ok) return json({ error: r.error }, 502);
      w = r.value;
      await env.CACHE.put(key, JSON.stringify(w), { expirationTtl: 1800 }).catch(() => {});
    }
    return json(w);
  }
  // AI strategies: each AI's rule from the Reddit post run on live prices.
  // Kept 20 minutes once every price history is in; until then each call
  // fetches the next batch and the page asks again.
  if (path === '/api/aipicks' && request.method === 'GET') {
    const hit = await env.CACHE.get(AIPICKS_KEY, 'json').catch(() => null);
    if (hit) return json(hit);
    const r = await settle(buildAiPicks(env));
    if (!r.ok) return json({ error: r.error }, 502);
    await savePicks(env, r.value);
    return json(r.value);
  }
  // Under the radar picks. Handled before the background jobs are kicked off
  // so its quote, chart and news fetches get this request's whole budget.
  if (path === '/api/radar') {
    const r = await settle(radarPage(env, (p) => ctx.waitUntil(p)));
    return json(r.ok ? r.value : { error: r.error }, r.ok ? 200 : 502);
  }
  // Market moving news for the home page. Kept 15 minutes; an older copy (up
  // to 12 hours) is shown at once while a new one builds in the background.
  // Answered before the background jobs so its feed fetches get this
  // request's whole budget.
  if (path === '/api/marketnews') {
    const hit = await env.CACHE.get(NEWS_KEY, 'json').catch(() => null);
    const age = hit ? Date.now() - Date.parse(hit.updated) : Infinity;
    if (hit && age < NEWS_FRESH_MS) return json(hit);
    const rebuild = async () => {
      const d = await buildMarketNews(env, { waitUntil: (p) => ctx.waitUntil(p) });
      if (d.news.length || d.analyst.length || d.social.length) await env.CACHE.put(NEWS_KEY, JSON.stringify(d), { expirationTtl: 86400 });
      return d;
    };
    if (hit && age < NEWS_STALE_MS) {
      const lock = await env.CACHE.get(`${NEWS_KEY}:lock`).catch(() => null);
      if (!lock) {
        ctx.waitUntil(env.CACHE.put(`${NEWS_KEY}:lock`, '1', { expirationTtl: 60 }).catch(() => {}));
        ctx.waitUntil(rebuild().catch(() => {}));
      }
      return json({ ...hit, stale: true });
    }
    const r = await settle(rebuild());
    if (!r.ok) return hit ? json({ ...hit, stale: true }) : json({ error: r.error }, 502);
    return json(r.value);
  }
  // Congress scorecard: total vs delay-adjusted returns and a copyability
  // score per member, rebuilt by the cboard job. Answered before
  // the ingest catch-up below so a late scorecard run gets this request's whole budget.
  if (path === '/api/congress/board') {
    const b = await readBoard(env).catch(() => null);
    ctx.waitUntil(runDueJobs(env, ['cboard']));
    return json(b || { pending: true, members: [] });
  }

  // Unusual options orders banner (home and Options Research pages). The
  // stored scan is answered at once; during the session a visit also runs the
  // next scan batch when the cron is late, in this request's own budget.
  if (path === '/api/unusual') {
    const st = await unusualState(env);
    if (optionsMarketOpen() || !st) ctx.waitUntil(runDueJobs(env, ['unusual']));
    return json(alertsFrom(st, Date.now(), 12, { prints: !!(env.ALPACA_KEY_ID && env.ALPACA_SECRET) }));
  }

  // Big options alert for the home page: only the latest check, and only when
  // it found something. A visit right after a check time makes the check if
  // the cron has not yet.
  if (path === '/api/bigalert') {
    const a = await readAlert(env);
    const p = alertPhase();
    if (p && p.phase === 'compose' && (!a || a.slot !== p.slot)) ctx.waitUntil(runDueJobs(env, ['bigalert']));
    return json(alertView(a));
  }
  if (path === '/api/bigalert/history') {
    const [h, a] = await Promise.all([readHistory(env), readAlert(env)]);
    // Checks made before the history was kept still show the latest one.
    return json(historyView(a && !((h && h.checks) || []).some((c) => c.slot === a.slot) ? addToHistory(h, a) : h));
  }

  // The outlook page: one row per stock the signal pages are showing.
  if (path === '/api/outlook' && request.method === 'GET') {
    const saved = (url.searchParams.get('with') || '').split(',').map(cleanTicker).filter(Boolean);
    const r = await settle(outlookBoard(env, { waitUntil: (p) => ctx.waitUntil(p), saved }));
    return json(r.ok ? r.value : { error: r.error }, r.ok ? 200 : 502);
  }
  // One part of one stock's outlook, each with this request's whole budget.
  // The outlook page asks for many stocks (?for=page) and needs only the row.
  // ?more=1 reads older social posts than any visit before.
  const olm = path.match(/^\/api\/outlook\/([^/]+)\/([a-z]+)$/);
  if (olm && request.method === 'GET') {
    const t = cleanTicker(decodeURIComponent(olm[1]));
    if (!t || (olm[2] !== 'row' && !OUTLOOK_PARTS.includes(olm[2]))) return json({ error: 'Enter a stock ticker' }, 400);
    if (olm[2] === 'row') return json(await outlookRow(env, t));
    const many = url.searchParams.get('for') === 'page';
    const more = olm[2] === 'crowd' && url.searchParams.get('more') === '1';
    const r = await settle(outlookPart(env, t, olm[2], { waitUntil: (p) => ctx.waitUntil(p), wait: many, quick: many, more }));
    if (!r.ok) return json({ error: r.error }, 502);
    // `late` tells the page that the source failed and this is the older copy.
    return json(many ? { ...rowOf(r.value), ...(r.value.problem ? { late: 1 } : {}) } : r.value);
  }

  if (request.method === 'GET' && !url.pathname.startsWith('/api/admin')) ctx.waitUntil(runDueJobs(env, ['ingest', 'daily']));

  if (path === '/api/buzz') {
    let b = await env.CACHE.get(BUZZ_KEY, 'json');
    if (!b) b = await runBuzz(env);
    else ctx.waitUntil(runDueJobs(env, ['buzz']));
    return json(b);
  }

  // Congress trades for the home page table, in their own request so the
  // paging gets a fresh fetch budget. Cached for an hour inside congressAll.
  // Income calculator: the extra income ETFs (bonds, T-bills, covered call...).
  if (path === '/api/dividends/funds') {
    const r = await settle(incomeFunds(env));
    return json(r.ok ? r.value : { error: r.error }, r.ok ? 200 : 502);
  }

  // Income calculator: yield, payout count and dividend growth for one ticker.
  const dcm = path.match(/^\/api\/dividends\/calc\/([^/]+)$/);
  if (dcm) {
    const t = cleanTicker(decodeURIComponent(dcm[1]));
    if (!t || isIndex(t)) return json({ error: 'Enter a stock or fund ticker' }, 400);
    const r = await settle(dividendCalc(env, t));
    return json(r.ok ? r.value : { error: r.error }, r.ok ? 200 : 502);
  }

  if (path === '/api/congress') {
    const r = await settle(congressAll(env, 90));
    return r.ok ? json({ days: 90, trades: r.value }) : json({ error: r.error }, 502);
  }

  // Full insider buying and Congress trades lists. Kept for 30 minutes.
  if (path === '/api/trades') {
    const hit = await env.CACHE.get(TRADES_KEY, 'json');
    if (hit && Date.now() - Date.parse(hit.updated) < 30 * 60e3) return json(hit);
    const r = await settle(buildTrades(env));
    if (!r.ok) return hit ? json(hit) : json({ error: r.error }, 502);
    if (r.value.purchases.length || r.value.congress.length) ctx.waitUntil(env.CACHE.put(TRADES_KEY, JSON.stringify(r.value), { expirationTtl: 86400 }));
    else if (hit) return json(hit);
    return json(r.value);
  }

  // Quick first paint for the ticker page: price, header and the 1y series.
  const sm = path.match(/^\/api\/snapshot\/([^/]+)$/);
  if (sm) {
    const t = cleanTicker(decodeURIComponent(sm[1]));
    if (!t) return json({ error: 'That does not look like a ticker symbol.' }, 400);
    const s = await tickerSnapshot(env, t, (p) => ctx.waitUntil(p));
    return s.error ? json(s, s.status || 500) : json(s);
  }

  const m = path.match(/^\/api\/analyze\/([^/]+)$/);
  if (m) {
    const t = cleanTicker(decodeURIComponent(m[1]));
    if (!t) return json({ error: 'That does not look like a ticker symbol.' }, 400);
    const fresh = url.searchParams.get('fresh') === '1';
    const key = `an:v2:${t}`;
    // ?warm=1 runs (or reuses) the analysis but answers with a few bytes, so
    // the Pro desk can split the heavy fetches across two Worker requests.
    const warm = url.searchParams.get('warm') === '1';
    if (warm) {
      const hit = await env.DB.prepare('SELECT v FROM cache WHERE k = ?').bind(key).first();
      let asOf = null;
      try {
        asOf = hit ? JSON.parse(hit.v).asOf : null;
      } catch {}
      const age = asOf ? Date.now() - new Date(asOf).getTime() : Infinity;
      const run = async () => {
        const a = await analyzeTicker(env, t, { waitUntil: (p) => ctx.waitUntil(p) });
        if (a.error) return a;
        await env.DB.prepare('INSERT OR REPLACE INTO cache (k, v, exp) VALUES (?, ?, ?)').bind(key, JSON.stringify(a), Date.now() + ANALYZE_FRESH_MS).run();
        ctx.waitUntil(rememberScore(env, a).catch(() => {}));
        return a;
      };
      if (age < ANALYZE_FRESH_MS) return json({ ok: true, asOf });
      if (age < ANALYZE_STALE_MS) {
        ctx.waitUntil(run().catch(() => {}));
        return json({ ok: true, asOf, stale: true });
      }
      const a = await run();
      return a.error ? json(a, a.status || 500) : json({ ok: true, asOf: a.asOf });
    }
    const now = Date.now();
    const refresh = async () => {
      const a = await analyzeTicker(env, t, { waitUntil: (p) => ctx.waitUntil(p) });
      if (a.error) return a;
      ctx.waitUntil(env.DB.prepare('INSERT OR REPLACE INTO cache (k, v, exp) VALUES (?, ?, ?)').bind(key, JSON.stringify(a), Date.now() + ANALYZE_FRESH_MS).run());
      ctx.waitUntil(rememberScore(env, a).catch(() => {}));
      return a;
    };
    if (!fresh) {
      const hit = await env.DB.prepare('SELECT v, exp FROM cache WHERE k = ?').bind(key).first();
      if (hit && hit.exp > now) return new Response(hit.v, { headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
      let old = null;
      try {
        old = hit ? JSON.parse(hit.v) : null;
      } catch {}
      if (old && now - new Date(old.asOf).getTime() < ANALYZE_STALE_MS) {
        // Older than 15 minutes but less than a few hours: answer right away
        // with the old analysis and rebuild it in the background. Pushing the
        // expiry out a couple of minutes stops parallel visits from all
        // rebuilding at once. The page asks again shortly for the new copy.
        await env.DB.prepare('UPDATE cache SET exp = ? WHERE k = ?').bind(now + 120e3, key).run();
        ctx.waitUntil(refresh().catch(() => {}));
        old.stale = true;
        return json(old);
      }
    }
    const a = await refresh();
    return a.error ? json(a, a.status || 500) : json(a);
  }

  // Pro desk: one ticker's DeskReport (src/desk/report.js), or just its grid
  // card with ?view=card. Reads the analysis from the /api/analyze cache (the
  // page warms it first with ?warm=1 so the heavy fetches run in their own
  // request) and keeps the report for 10 minutes, served stale for up to 6
  // hours while it rebuilds.
  // Mid and large caps scoring Green right now (src/desk/board.js).
  // YOLO back test: every stock that was listed green, with results so far.
  if (path === '/api/regime/track' && request.method === 'GET') {
    const r = await settle(cached(env, 'regime:track:v1', 1800, () => regimeTrack(env)));
    return json(r.ok ? r.value : { error: r.error }, r.ok ? 200 : 502);
  }

  if (path === '/api/yolo/track' && request.method === 'GET') {
    const r = await settle(cached(env, 'yolo:track:v1', 1800, () => yoloTrack(env)));
    return r.ok ? json(r.value) : json({ error: r.error }, 500);
  }
  // YOLO page: every scored stock with its desk score, by popularity.
  if (path === '/api/yolo/list' && request.method === 'GET') {
    const r = await settle(yoloList(env));
    return r.ok ? json(r.value) : json({ error: r.error }, 500);
  }
  if (path === '/api/desk/board' && request.method === 'GET') {
    const r = await settle(boardPage(env));
    return r.ok ? json(r.value) : json({ error: r.error }, 500);
  }

  const dk = path.match(/^\/api\/desk\/([^/]+)$/);
  if (dk) {
    const t = cleanTicker(decodeURIComponent(dk[1]));
    if (!t) return json({ error: 'That does not look like a ticker symbol.' }, 400);
    const card = url.searchParams.get('view') === 'card';
    const key = `desk:v1:${t}`;
    const now = Date.now();
    const shape = (r) => json(card ? cardOf(r) : r);
    const build = async () => {
      let a = null;
      const hit = await env.DB.prepare('SELECT v FROM cache WHERE k = ?').bind(`an:v2:${t}`).first();
      try {
        a = hit ? JSON.parse(hit.v) : null;
      } catch {}
      if (!a || now - new Date(a.asOf).getTime() > ANALYZE_STALE_MS) {
        a = await analyzeTicker(env, t, { waitUntil: (p) => ctx.waitUntil(p) });
        if (a.error) return a;
        ctx.waitUntil(env.DB.prepare('INSERT OR REPLACE INTO cache (k, v, exp) VALUES (?, ?, ?)').bind(`an:v2:${t}`, JSON.stringify(a), Date.now() + ANALYZE_FRESH_MS).run());
      }
      const r = await buildDeskReport(env, t, a, { waitUntil: (p) => ctx.waitUntil(p) });
      ctx.waitUntil(env.DB.prepare('INSERT OR REPLACE INTO cache (k, v, exp) VALUES (?, ?, ?)').bind(key, JSON.stringify(r), Date.now() + DESK_FRESH_MS).run());
      ctx.waitUntil(saveBoardRow(env, r).catch(() => {}));
      return r;
    };
    if (url.searchParams.get('fresh') !== '1') {
      const hit = await env.DB.prepare('SELECT v, exp FROM cache WHERE k = ?').bind(key).first();
      let old = null;
      try {
        old = hit ? JSON.parse(hit.v) : null;
      } catch {}
      if (old && hit.exp > now) return shape(old);
      if (old && now - new Date(old.asOf).getTime() < ANALYZE_STALE_MS) {
        await env.DB.prepare('UPDATE cache SET exp = ? WHERE k = ?').bind(now + 120e3, key).run();
        ctx.waitUntil(build().catch(() => {}));
        old.stale = true;
        return shape(old);
      }
    }
    const r = await build();
    return r.error ? json(r, r.status || 500) : shape(r);
  }

  // AI lenses: one framework at a time, run when the reader taps it.
  const lm = path.match(/^\/api\/lens\/([^/]+)\/([a-z]+)$/);
  if (lm) {
    const t = cleanTicker(decodeURIComponent(lm[1]));
    if (!t) return json({ error: 'That does not look like a ticker symbol.' }, 400);
    if (!LENS_IDS.includes(lm[2])) return json({ error: 'Unknown lens.' }, 404);
    if (isIndex(t)) return json({ error: 'AI lenses are for individual stocks.' }, 400);
    const r = await handleLens(request, env, ctx, url, t, lm[2], rateLimit);
    return json(r.body, r.status || 200);
  }

  const om = path.match(/^\/api\/options\/([^/]+)$/);
  if (om) {
    const t = cleanTicker(decodeURIComponent(om[1]));
    if (!t) return json({ error: 'That does not look like a ticker symbol.' }, 400);
    const r = await settle(optionChain(env, t, url.searchParams.get('date')));
    return json(r.ok ? r.value : { error: r.error }, r.ok ? 200 : 502);
  }

  // Top strikes: the call and put with the most open interest and volume.
  const ts = path.match(/^\/api\/topstrikes\/([^/]+)$/);
  if (ts) {
    const t = cleanTicker(decodeURIComponent(ts[1]));
    if (!t) return json({ error: 'That does not look like a ticker symbol.' }, 400);
    const r = await settle(topStrikes(env, t));
    return json(r.ok ? r.value : { error: r.error }, r.ok ? 200 : 502);
  }

  // Long-term options signal: lean calls, lean puts or no trade for one ticker.
  const lo = path.match(/^\/api\/longopts\/([^/]+)$/);
  if (lo) {
    const t = cleanTicker(decodeURIComponent(lo[1]));
    if (!t) return json({ error: 'That does not look like a ticker symbol.' }, 400);
    const r = await settle(longOptions(env, t));
    return json(r.ok ? r.value : { error: r.error }, r.ok ? 200 : 502);
  }

  // Months-out options flow (YOLO page): put/call by volume and open interest, very unusual far dated bets.
  const ff = path.match(/^\/api\/farflow\/([^/]+)$/);
  if (ff) {
    const t = cleanTicker(decodeURIComponent(ff[1]));
    if (!t) return json({ error: 'That does not look like a ticker symbol.' }, 400);
    const r = await settle(farFlow(env, t));
    return json(r.ok ? r.value : { error: r.error }, r.ok ? 200 : 502);
  }

  const hm = path.match(/^\/api\/chart\/([^/]+)$/);
  if (hm) {
    const t = cleanTicker(decodeURIComponent(hm[1]));
    if (!t) return json({ error: 'That does not look like a ticker symbol.' }, 400);
    const range = (url.searchParams.get('range') || '1y').toLowerCase();
    const custom = range === 'custom' ? customPlan(url.searchParams.get('from'), url.searchParams.get('to')) : null;
    if (custom && custom.error) return json({ error: custom.error }, 400);
    if (!custom && !RANGES[range]) return json({ error: 'Unknown chart range.' }, 400);
    const r = await settle(priceHistory(env, t, range, custom));
    return json(r.ok ? r.value : { error: r.error }, r.ok ? 200 : 502);
  }

  // Power law and rainbow models for major crypto (BTC-USD, ETH-USD...).
  const cm = path.match(/^\/api\/cryptolong\/([^/]+)$/);
  if (cm) {
    const t = cleanTicker(decodeURIComponent(cm[1]));
    if (!t) return json({ error: 'That does not look like a ticker symbol.' }, 400);
    const r = await settle(cryptoLong(env, t));
    if (!r.ok) return json({ error: r.error }, 502);
    return r.value.error ? json(r.value, r.value.status || 500) : json(r.value);
  }

  if (path === '/api/search') {
    const q = (url.searchParams.get('q') || '').trim();
    if (!q) return json([]);
    const out = [];
    const seen = new Set();
    // Market indices first when the query names one (VIX, SPX, ^GSPC, "volatility"...).
    const qu = q.toUpperCase();
    for (const [sym, name] of Object.entries(INDEX_NAMES)) {
      if (sym === 'DJIA' && qu !== 'DJIA') continue;
      if (sym.startsWith(qu.replace(/^\^/, '')) || INDEX_ALIASES[sym] === qu || (q.length >= 3 && name.toUpperCase().includes(qu))) {
        seen.add(sym);
        out.push({ symbol: sym, name, type: 'INDEX' });
      }
    }
    out.splice(3);
    try {
      // Searched in memory from the KV ticker list: the old LIKE '%q%' query
      // read the whole tickers table from D1 on every keystroke.
      for (const x of searchTickerList(await tickerList(env), q)) {
        seen.add(x.ticker);
        out.push({ symbol: x.ticker, name: x.name, type: 'EQUITY' });
      }
    } catch {}
    if (out.length < 5) {
      const y = await settle(searchSymbols(env, q));
      if (y.ok) for (const x of y.value) if (!seen.has(x.symbol)) out.push(x);
    }
    return json(out.slice(0, 8));
  }

  if (path === '/api/insiders') {
    const days = Math.min(parseInt(url.searchParams.get('days') || env.INSIDER_DAYS || '30', 10), 60);
    const r = await cached(env, `insiders:${days}`, 900, () => mergedInsiderBuys(env, days));
    return json(r);
  }

  if (path === '/api/sentiment') {
    const r = await settle(buildSentiment(env));
    return json(r.ok ? r.value : { error: r.error }, r.ok ? 200 : 502);
  }

  // Market events calendar. ?watch=AAPL,MSFT flags (and adds earnings for) the reader's watchlist.
  if (path === '/api/events') {
    const watch = (url.searchParams.get('watch') || '').split(',').map((x) => cleanTicker(x)).filter(Boolean).slice(0, 25);
    const r = await settle(buildEvents(env, { watch }));
    return json(r.ok ? r.value : { error: r.error }, r.ok ? 200 : 502);
  }

  // Earnings calendar: month grid (?month=YYYY-MM) and one day in detail (?date=YYYY-MM-DD).
  if (path === '/api/earnings/month') {
    const r = await settle(earningsMonth(env, { month: url.searchParams.get('month'), watch: parseWatch(url.searchParams.get('watch')) }));
    return json(r.ok ? r.value : { error: r.error }, r.ok ? 200 : 502);
  }
  if (path === '/api/earnings/day') {
    const r = await settle(earningsDay(env, { date: url.searchParams.get('date'), watch: parseWatch(url.searchParams.get('watch')) }));
    return json(r.ok ? r.value : { error: r.error }, r.ok ? 200 : 400);
  }

  // Dividend aristocrats: live yields and returns plus r/dividends chatter.
  if (path === '/api/dividends') {
    const r = await settle(dividendsPage(env));
    return json(r.ok ? r.value : { error: r.error }, r.ok ? 200 : 502);
  }

  if (path === '/api/congress') {
    const r = await settle(congressRecent(env));
    return json(r.ok ? r.value : { error: r.error }, r.ok ? 200 : 502);
  }

  if (path === '/api/status') {
    const names = ['buzz', 'breakout', 'paper', 'sim', 'botrack', 'radar', 'form4', 'daily', 'tickers', 'events', 'cboard'];
    const jobs = {};
    for (const n of names) jobs[n] = await env.CACHE.get(`job:${n}`, 'json');
    const counts = await statusCounts(env);
    const reads = await readsToday(env).catch((e) => ({ error: String(e.message || e) }));
    if (!reads.error) {
      reads.jobBudget = jobReadBudget(env);
      reads.jobsPaused = reads.total >= reads.jobBudget;
      reads.by = Object.fromEntries(Object.entries(reads.by).sort((a, b) => b[1] - a[1]));
    }
    const writes = await writesToday(env).catch((e) => ({ error: String(e.message || e) }));
    if (!writes.error) {
      writes.jobBudget = jobWriteBudget(env);
      writes.jobsPaused = writes.total >= writes.jobBudget;
      writes.by = Object.fromEntries(Object.entries(writes.by).sort((a, b) => b[1] - a[1]));
    }
    return json({
      jobs,
      counts,
      reads,
      writes,
      keys: { quiver: !!env.QUIVER_API_KEY, fmp: !!env.FMP_API_KEY },
      secUserAgentSet: !/example\.com/.test(env.SEC_USER_AGENT || 'example.com'),
    });
  }

  const adm = path.match(/^\/api\/admin\/(buzz|breakout|botrack|radar|ingest|daily|events|cboard|unusual|bigalert)$/);
  if (adm) {
    if (!env.ADMIN_TOKEN || request.headers.get('x-admin-token') !== env.ADMIN_TOKEN) return json({ error: 'Unauthorized' }, 401);
    const job = adm[1];
    const r = await settle(job === 'buzz' ? runBuzz(env).then((b) => b.status) : job === 'breakout' ? runBreakout(env).then((b) => ({ picks: b.picks.map((p) => p.ticker), status: b.status })) : job === 'ingest' ? runIngest(env) : job === 'events' ? runEvents(env) : job === 'cboard' ? runCboard(env) : job === 'unusual' ? scanUnusual(env) : job === 'bigalert' ? runBigAlert(env) : job === 'botrack' ? runBotrack(env) : job === 'radar' ? runRadar(env).then((d) => d.picks.map((p) => p.ticker)) : runDaily(env));
    return json(r);
  }

  return json({ error: 'Not found' }, 404);
}

// Shared, slow changing GET routes the browser may keep for a while, so moving
// between pages and back does not call the Worker again. Each is already kept
// server side for at least this long. Per user routes (watchlists, pins,
// account) and answers that say they are still building are never cached.
export const BROWSER_CACHE = [
  [/^\/api\/(breakout|radar)\/track$/, 1800],
  [/^\/api\/winners$/, 900],
  [/^\/api\/(breakout|radar|marketnews|sentiment)$/, 300],
  [/^\/api\/aipicks$/, 600],
  [/^\/api\/yolo\/list$/, 600],
  [/^\/api\/yolo\/track$/, 1800],
  [/^\/api\/unusual$/, 60],
  [/^\/api\/bigalert(\/history)?$/, 120],
  [/^\/api\/congress\/board$/, 1800],
  [/^\/api\/(trades|insiders|congress)$/, 600],
  [/^\/api\/dividends(\/funds)?$/, 1800],
  [/^\/api\/dividends\/calc\/[^/]+$/, 3600],
  [/^\/api\/(events|earnings\/month|earnings\/day)$/, 900],
  [/^\/api\/cryptolong\/[^/]+$/, 3600],
  [/^\/api\/search$/, 3600],
  [/^\/api\/outlook\/[^/]+\/(likely|analysts|people|crowd|bets)$/, 600],
];
export function browserMaxAge(path, body = null) {
  if (body && (body.pending || body.error)) return 0;
  // An older outlook is shown while a new one builds, and some have more posts
  // to read, so ask again next time.
  if (body && (body.stale || body.late || body.more || (body.crowd && body.crowd.more)) && path.startsWith('/api/outlook')) return 0;
  const hit = BROWSER_CACHE.find(([re]) => re.test(path));
  return hit ? hit[1] : 0;
}
async function withBrowserCache(request, path, res) {
  if (request.method !== 'GET' || res.status !== 200 || res.headers.get('cache-control') !== 'no-store') return res;
  if (!browserMaxAge(path)) return res;
  const text = await res.text();
  let body = null;
  try {
    body = JSON.parse(text);
  } catch {}
  const age = browserMaxAge(path, body && typeof body === 'object' && !Array.isArray(body) ? body : null);
  const headers = new Headers(res.headers);
  if (age) headers.set('cache-control', `private, max-age=${age}`);
  return new Response(text, { status: res.status, headers });
}

// D1's free plan stops every read for the rest of the UTC day once the account
// passes 5 million rows read. Say so plainly instead of a generic error.
export const D1_LIMIT_RE = /exceeded D1's free tier daily|D1_ERROR.*daily row (read|write) limit|rows? written.*limit/i;
export const D1_LIMIT_MSG = "The site's database reached its free daily limit. It resets at midnight UTC (7 PM New York time in winter, 8 PM in summer). Please try again then.";

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/')) {
      // Count this request's D1 reads, including work it leaves running in
      // waitUntil, under api:<first path part>. Jobs it starts count their own.
      const menv = meterEnv(env, `api:${url.pathname.split('/')[2] || 'root'}`);
      const pending = [];
      const mctx = {
        waitUntil: (p) => {
          pending.push(p);
          ctx.waitUntil(p);
        },
        passThroughOnException: () => ctx.passThroughOnException && ctx.passThroughOnException(),
      };
      const flushLater = async () => {
        for (let n = 0; n < pending.length; ) {
          const batch = pending.slice(n);
          n = pending.length;
          await Promise.allSettled(batch);
        }
        await flushMeter(menv);
      };
      try {
        const path = url.pathname.replace(/\/+$/, '');
        return await withBrowserCache(request, path, await handleApi(request, menv, mctx, url));
      } catch (e) {
        const msg = String(e && e.message ? e.message : e);
        if (D1_LIMIT_RE.test(msg)) return json({ error: D1_LIMIT_MSG, detail: msg }, 503);
        return json({ error: 'Something went wrong while fetching data.', detail: msg }, 500);
      } finally {
        ctx.waitUntil(flushLater());
      }
    }
    // The new look was previewed at /new before it went live; keep those links working.
    if (/^\/new(\/|$)/.test(url.pathname)) return Response.redirect(`${url.origin}${url.pathname.startsWith('/new/yolo') ? '/yolo' : '/'}${url.search}`, 302);
    const test = testOf(url.pathname);
    if (test) return testPage(test, env, url);
    return env.ASSETS.fetch(request);
  },

  async scheduled(event, env, ctx) {
    notDueUntil.clear(); // the cron always checks D1 itself
    if (event.cron === EVENTS_CRON) {
      if (!EVENTS_HOURS_ET.includes(nyHour(event.scheduledTime ?? Date.now()))) return;
      const eenv = meterEnv(env, 'job:events');
      ctx.waitUntil(runEvents(eenv).catch((e) => logJob(env, 'events', { error: String(e && e.message ? e.message : e) })).finally(() => flushMeter(eenv)));
      return;
    }
    if (event.cron === UNUSUAL_CRON) {
      ctx.waitUntil(runDueJobs(env, alertJobsAt(event.scheduledTime ?? Date.now())));
      return;
    }
    if (event.cron === CBOARD_CRON) {
      // The scorecard is idle most hours once caught up; the Pro desk scan
      // step runs after it in the same invocation.
      ctx.waitUntil(runDueJobs(env, ['cboard', 'deskscan']));
      return;
    }
    ctx.waitUntil(
      (async () => {
        // Builds the indexes from migrations 0010 and 0011 if the deploy
        // never applied them (a no-op once they exist).
        await ensureIndexes(env).catch(() => {});
        await runDueJobs(env, cronJobsAt(event.scheduledTime ?? Date.now()));
      })()
    );
  },
};
