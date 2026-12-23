// The outlook for a stock: what is likely to happen to the price, and what
// analysts, well-known investors and the crowd say will happen, over the next
// few weeks, the near term and the long term.
//
// It is built in five parts, each in its own request so one slow or blocked
// source never holds up the others and each stays inside the Workers Free
// limits (50 fetches and little processor time per request):
//   likely    the range and odds priced into options, ten years of history as
//             a yardstick, and the dates to watch
//   analysts  12 month targets, and estimates for the reports that fall inside
//             the shorter time frames
//   people    dated headlines about 45 well-known investors, and what 14 funds
//             reported holding
//   crowd     StockTwits posts that name a price or a date, and its polls
//   bets      odds from Polymarket (real money) and Manifold (play money)
// A part that does not apply to a fund or an index says so with `na`.
// Every part is kept in the D1 cache table and answered at once from there
// while a newer copy builds. Each one also updates a small row per stock, which
// is all the outlook page needs to compare the stocks the signal pages show.
import { getText, settle, cached, isIndex, BROWSER_UA } from '../util.js';
import { chart, fetchChart, quoteSummary, raw } from '../sources/yahoo.js';
import { optionChain } from '../sources/options.js';
import { earnings } from '../sources/fundamentals.js';
import { yahooNews } from '../sources/news.js';
import { allBooks, refreshBooks, INVESTORS, MORE_INVESTORS } from '../sources/thirteenf.js';
import { stockKeyFacts } from '../analyze.js';
import { OFFICIAL, TYPES, todayET } from '../events.js';
import { parseBing, normTitle } from '../marketnews.js';
import { cleanCopy } from '../analysis/summary.js';
import { H_IDS, addDays, daysUntil, horizonOf } from './horizons.js';
import { issuerKey, bareName } from './names.js';
import { PEOPLE, VIEW_MAX_DAYS, peopleIn, peopleViews, peopleVotes, marketViews, relevant } from './people.js';
import { canDig, fetchPosts, crowdView, fetchPolls, pollsFor, pollLean } from './crowd.js';
import { fetchBets } from './bets.js';
import { analystOf, analystView } from './analysts.js';
import { historyStats, likely, pickExpiries } from './odds.js';
import { signalStocks, withSaved, PAGES } from './signals.js';

const HOUR = 36e5;
const DAY = 864e5;
export const PARTS = ['likely', 'analysts', 'people', 'crowd', 'bets'];
// Newer than `fresh` is served as is. Up to `keep` it is served while a new
// copy builds. `scan` is how old it may get before the outlook page, which
// covers many stocks, asks for a new one.
export const AGES = {
  likely: { fresh: HOUR, keep: 3 * DAY, scan: 20 * HOUR },
  analysts: { fresh: 3 * HOUR, keep: 4 * DAY, scan: 44 * HOUR },
  people: { fresh: 4 * HOUR, keep: 5 * DAY, scan: 40 * HOUR },
  crowd: { fresh: 4 * HOUR, keep: 4 * DAY, scan: 30 * HOUR },
  bets: { fresh: 3 * HOUR, keep: 4 * DAY, scan: 44 * HOUR },
};
const ROW_MS = 12 * DAY;
export const S_AND_P = new Set(['SPY', 'VOO', 'IVV', 'SPX']);

// ---------- storage ----------
// Raise a part's number when what it stores, or how it reads, changes. Rows
// note it too, so the outlook page then asks for that part again.
export const VERSION = { likely: 3, analysts: 3, people: 3, crowd: 14, bets: 3 };
export const partKey = (part, t) => `ol:v${VERSION[part]}:${part}:${t}`;
const rowKey = (t) => `olrow:v3:${t}`;

async function load(env, k) {
  if (!env.DB) return null;
  try {
    const r = await env.DB.prepare('SELECT v FROM cache WHERE k = ?').bind(k).first();
    return r ? JSON.parse(r.v) : null;
  } catch {
    return null;
  }
}
const putStmt = (env, k, v, ms, now) => env.DB.prepare('INSERT OR REPLACE INTO cache (k, v, exp) VALUES (?, ?, ?)').bind(k, JSON.stringify(v), now + ms);
// Merges into what is there, so parts that finish at the same moment do not
// overwrite each other's half of a row.
const patchStmt = (env, k, v, ms, now) =>
  env.DB.prepare('INSERT INTO cache (k, v, exp) VALUES (?, ?, ?) ON CONFLICT(k) DO UPDATE SET v = json_patch(cache.v, excluded.v), exp = excluded.exp').bind(k, JSON.stringify(v), now + ms);
async function store(env, stmts) {
  if (!env.DB) return;
  try {
    await env.DB.batch(stmts);
  } catch {}
}
// One rebuild at a time: true for the first caller in two minutes.
async function claim(env, k, now) {
  try {
    const r = await env.DB.prepare("UPDATE cache SET v = json_set(v, '$.busy', ?) WHERE k = ? AND coalesce(json_extract(v, '$.busy'), 0) < ?").bind(now, k, now - 2 * 60e3).run();
    return !!(r && r.meta && r.meta.changes);
  } catch {
    return false;
  }
}

// ---------- the stock itself ----------
async function contextOf(env, ticker, now) {
  const qs = await settle(quoteSummary(env, ticker));
  const q = qs.ok && qs.value ? qs.value : {};
  const pr = q.price || {};
  let price = raw(pr.regularMarketPrice);
  let name = pr.longName || pr.shortName || '';
  let type = (q.quoteType && q.quoteType.quoteType) || '';
  if (!(price > 0) || !name) {
    const px = await settle(chart(env, ticker, '1y'));
    if (px.ok) {
      const { meta, bars } = px.value;
      price = price > 0 ? price : meta.price || (bars.length ? bars[bars.length - 1].c : null);
      name = name || meta.name || '';
      type = type || meta.instrumentType || '';
    }
  }
  if (!(price > 0)) throw new Error(`No price for ${ticker} right now`);
  const kind = isIndex(ticker) || /INDEX/i.test(type) ? 'Index' : /ETF|MUTUALFUND/i.test(type) ? 'Fund' : 'Stock';
  return { ticker, q, summaryOk: qs.ok, price, name: cleanCopy(name) || ticker, kind, marketCap: raw(pr.marketCap), facts: kind === 'Stock' ? stockKeyFacts(q, null, now) : null, today: todayET(new Date(now)), now };
}

// ---------- likely ----------
// Weekly prices since ten years ago, boiled down to a few numbers and kept a
// week. The list of option dates rides along, so most rebuilds skip a fetch.
async function yardstick(env, ctx) {
  return cached(env, `olhist:v1:${ctx.ticker}`, 7 * 86400, async () => {
    const c = await fetchChart(ctx.ticker, '10y', '1wk');
    return historyStats(c.bars) || { short: true };
  });
}
const expiriesOf = (env, ctx) =>
  cached(env, `olexp:v1:${ctx.ticker}`, 2 * 86400, async () => {
    const c = await optionChain(env, ctx.ticker);
    return (c.expirations || []).length ? c.expirations : [];
  });

const WATCH = { fomc: 'Fed rate decision', cpi: 'Inflation report (CPI)', jobs: 'Jobs report' };
const AT = { bmo: 'before the open', amc: 'after the close', dmh: 'during market hours' };
export function datesAhead(ctx) {
  const out = { weeks: [], near: [], long: [] };
  const add = (date, label, extra = {}) => {
    const left = date ? daysUntil(date, ctx.today) : -1;
    if (left < 0) return;
    const h = horizonOf(left);
    if (h !== 'long') out[h].push({ date, label, ...extra });
  };
  const f = ctx.facts;
  if (f && f.earningsDate) {
    add(f.earningsDate, 'Earnings report', { own: true, estimate: !!f.earningsEstimate, when: AT[f.earningsSession] || null });
    add(addDays(f.earningsDate, 91), 'The report after that', { own: true, estimate: true });
  }
  if (f && f.lockupDate) add(f.lockupDate, 'Insider lockup likely ends', { own: true, estimate: true });
  const ex = raw(((ctx.q || {}).summaryDetail || {}).exDividendDate);
  if (typeof ex === 'number' && ex > 0) add(new Date(ex * 1000).toISOString().slice(0, 10), 'Ex-dividend date', { own: true });
  for (const e of OFFICIAL) {
    if (!WATCH[e.type]) continue;
    // Months out, only the Fed meetings are worth a line.
    if (horizonOf(daysUntil(e.date, ctx.today)) === 'near' && e.type !== 'fomc') continue;
    add(e.date, WATCH[e.type], { estimate: !!(e.tentative || TYPES[e.type].tentative) });
  }
  for (const h of ['weeks', 'near']) out[h] = out[h].sort((a, b) => a.date.localeCompare(b.date)).slice(0, 6);
  return out;
}

const r2 = (x) => (typeof x === 'number' && isFinite(x) ? Math.round(x * 100) / 100 : null);
const r3 = (x) => (typeof x === 'number' && isFinite(x) ? Math.round(x * 1000) / 1000 : null);
const slimOdds = (o) =>
  o && {
    basis: o.basis,
    end: o.end || null,
    days: o.days || null,
    from: o.from || null,
    iv: r3(o.iv),
    contracts: o.contracts || 0,
    lo: r2(o.lo),
    mid: r2(o.mid),
    hi: r2(o.hi),
    // Past swings give a width, not a direction, so no odds are quoted for it.
    up: o.basis === 'swings' ? null : r3(o.up),
    step: o.step || null,
    upBig: o.basis === 'swings' ? null : r3(o.upBig),
    downBig: o.basis === 'swings' ? null : r3(o.downBig),
    history: o.history ? { up: r3(o.history.up), mid: r3(o.history.mid), lo: r3(o.history.lo), hi: r3(o.history.hi), n: o.history.n } : null,
  };

async function buildLikely(env, ctx) {
  const [hist, exps] = await Promise.all([settle(yardstick(env, ctx)), settle(expiriesOf(env, ctx))]);
  const picks = pickExpiries(exps.ok ? exps.value : [], ctx.now);
  const want = [...new Set([picks.weeks, picks.near, picks.long, picks.stretch].filter(Boolean))];
  const chains = new Map();
  const got = await Promise.all(want.map((d) => settle(optionChain(env, ctx.ticker, d))));
  want.forEach((d, i) => {
    if (got[i].ok) chains.set(d, got[i].value);
  });
  const h = hist.ok && hist.value && !hist.value.short ? hist.value : null;
  const odds = likely({ price: ctx.price, chains, picks, hist: h, now: ctx.now });
  const failed = want.length && !chains.size ? got[0].error : !exps.ok ? exps.error : null;
  return {
    odds: Object.fromEntries(H_IDS.map((id) => [id, slimOdds(odds[id])])),
    since: h ? h.from : null,
    options: exps.ok ? exps.value.length : null,
    problem: failed || null,
    dates: datesAhead(ctx),
  };
}

// ---------- analysts ----------
async function buildAnalysts(env, ctx) {
  if (ctx.kind !== 'Stock') return { na: ctx.kind };
  if (!ctx.summaryOk) throw new Error('Yahoo is not answering for analyst data right now');
  const est = await settle(earnings(env, ctx.ticker));
  const analyst = analystOf(ctx.q);
  const view = analystView({ analyst, trend: est.ok && est.value ? est.value.trend : null, facts: ctx.facts, price: ctx.price, today: ctx.today });
  return { ...view, next: ctx.facts ? { date: ctx.facts.earningsDate, estimate: !!ctx.facts.earningsEstimate } : null };
}

// ---------- famous investors ----------
const bing = (q) => `https://www.bing.com/news/search?q=${encodeURIComponent(q)}&format=rss&setlang=en-US&cc=US`;
const headlines = async (q) => (await getText(bing(q), { headers: { 'User-Agent': BROWSER_UA } }, 8000).then(parseBing)).map((x) => ({ title: x.title, link: tidyLink(x.link), pub: x.source, time: x.time }));
// Tracking tags only make the stored lists longer.
function tidyLink(link) {
  const [base, q] = String(link || '').split('?');
  if (!q) return base;
  const kept = q.split('&').filter((x) => !/^(?:utm_|ocid=|cvid=|ei=)/i.test(x));
  return kept.length ? `${base}?${kept.join('&')}` : base;
}

// Headlines about each person, searched for in turn on a schedule. Kept as
// [title, link, outlet, time] to stay small.
const VOICES_KEY = 'voices:v1';
const VOICE_FRESH = 7 * HOUR;
const VOICE_KEEP = 30;
const SEARCHED = PEOPLE.filter((p) => p.q);
const poolItems = (voices) => Object.values((voices && voices.people) || {}).flatMap((p) => (p.items || []).map(([title, link, pub, time]) => ({ title, link, pub, time })));

export async function refreshVoices(env, { n = 4, now = Date.now() } = {}) {
  const voices = (await load(env, VOICES_KEY)) || { people: {} };
  const at = (p) => (voices.people[p.id] || {}).at || 0;
  const due = SEARCHED.filter((p) => now - at(p) > VOICE_FRESH).sort((a, b) => at(a) - at(b)).slice(0, n);
  if (!due.length) return { searched: 0, voices };
  const got = await Promise.all(due.map((p) => settle(headlines(p.q))));
  const patch = { people: {} };
  let failed = 0;
  due.forEach((p, i) => {
    const old = (voices.people[p.id] || {}).items || [];
    if (!got[i].ok) {
      failed++;
      patch.people[p.id] = { at: now - VOICE_FRESH + HOUR, items: old }; // tried again in an hour
      return;
    }
    const seen = new Set();
    const items = [...got[i].value.filter((x) => x.title && x.time && /^https?:/.test(x.link) && peopleIn(x.title).includes(p.id)).map((x) => [x.title, x.link, x.pub, x.time]), ...old]
      .filter(([title, , , time]) => {
        const k = normTitle(title).slice(0, 90);
        return now - Date.parse(time) < VIEW_MAX_DAYS * DAY && !seen.has(k) && seen.add(k);
      })
      .sort((a, b) => b[3].localeCompare(a[3]))
      .slice(0, VOICE_KEEP);
    patch.people[p.id] = { at: now, items };
  });
  await store(env, [patchStmt(env, VOICES_KEY, patch, 40 * DAY, now)]);
  return { searched: due.length - failed, failed, voices: { people: { ...voices.people, ...patch.people } } };
}

// What the tracked funds reported holding. A position on a past date, not a
// view of the future, and shown as such. The fund's name leads because some
// founders no longer run theirs.
const RUN_BY = { burry: 'Michael Burry', ackman: 'Bill Ackman', druckenmiller: 'Stanley Druckenmiller', tepper: 'David Tepper', loeb: 'Dan Loeb', einhorn: 'David Einhorn', klarman: 'Seth Klarman', wood: 'Cathie Wood', gerstner: 'Brad Gerstner', laffont: 'Philippe Laffont', aschenbrenner: 'Leopold Aschenbrenner' };
const FUND = Object.fromEntries([...INVESTORS, ...MORE_INVESTORS].map((i) => [i.id, i.fund]));
const REPORT_DAYS = 200;
export function holdingsOf(books, name, today) {
  const rows = (books.rows || {})[issuerKey(name)] || [];
  const out = [];
  for (const [id, kind, value, shares, before] of rows) {
    const f = (books.funds || {})[id];
    if (!f || !f.period || daysUntil(today, f.period) > REPORT_DAYS) continue;
    if (!shares && !before) continue;
    const pct = before ? (shares / before - 1) * 100 : null;
    out.push({
      fund: FUND[id] || id,
      by: RUN_BY[id] || null,
      who: id,
      kind: kind === 'p' ? 'put' : kind === 'c' ? 'call' : 'long',
      value,
      weight: kind === 'l' && f.long ? r2((value / f.long) * 100) : null,
      change: !shares ? 'sold' : !before ? 'new' : pct >= 5 ? 'added' : pct <= -5 ? 'trimmed' : 'held',
      pct: pct == null || !shares ? null : Math.round(pct),
      period: f.period,
      filed: f.filed,
      url: f.url,
    });
  }
  return out.sort((a, b) => (b.weight || 0) - (a.weight || 0) || b.value - a.value);
}

const VOTE_H = [...H_IDS, 'none'];
const votesOf = (views) =>
  Object.fromEntries(
    VOTE_H.map((h) => {
      const v = peopleVotes(views, h === 'none' ? null : h);
      const n = v.up.length + v.down.length + v.fence.length;
      return [h, { ...v, lean: !n ? null : v.up.length > v.down.length + v.fence.length ? 1 : v.down.length > v.up.length + v.fence.length ? -1 : 0 }];
    })
  );

const BIG_NAMES = '("Jim Cramer" OR "Michael Burry" OR "Cathie Wood" OR "Dan Ives" OR "Bill Ackman" OR "Gene Munster" OR "Stanley Druckenmiller" OR "Dan Niles" OR "Steve Eisman" OR "Josh Brown")';
async function buildPeople(env, ctx, old, { quick }) {
  if (ctx.kind !== 'Stock') {
    const m = S_AND_P.has(ctx.ticker) ? await marketRow(env, ctx.now) : null;
    if (!m) return { na: ctx.kind };
    return { market: true, votes: votesOf(m.views), views: m.views, holds: [] };
  }
  const short = bareName(ctx.name);
  const yahoo = async () => (await yahooNews(ctx.ticker)).map((x) => ({ title: x.title, link: x.link, pub: x.publisher, time: x.time }));
  const searches = [headlines(`"${short}" stock ${BIG_NAMES}`), ...(quick ? [] : [headlines(`Jim Cramer ${short}`), yahoo()])];
  const [voices, books, ...found] = await Promise.all([load(env, VOICES_KEY), allBooks(env), ...searches.map(settle)]);
  const kept = ((old && old.kept) || []).map(([title, link, pub, time]) => ({ title, link, pub, time }));
  const items = relevant(ctx.ticker, ctx.name, [...found.flatMap((f) => (f.ok ? f.value : [])), ...poolItems(voices), ...kept], ctx.now).slice(0, 70);
  if (!items.length && found.every((f) => !f.ok) && !voices) throw new Error('The news search is not answering right now');
  const views = peopleViews(ctx.ticker, ctx.name, items, ctx.now, { price: ctx.price });
  const holds = holdingsOf(books, ctx.name, ctx.today);
  return {
    votes: votesOf(views),
    views: views.slice(0, 40),
    holds,
    funds: Object.values(books.funds || {}).filter((f) => f.period && daysUntil(ctx.today, f.period) <= REPORT_DAYS).length,
    people: PEOPLE.length,
    kept: items.map((x) => [x.title, x.link, x.pub, x.time]),
  };
}

// ---------- the crowd ----------
const POLLS_KEY = 'polls:v1';
export async function pollList(env, now = Date.now()) {
  const old = await load(env, POLLS_KEY);
  if (old && now - old.at < 6 * HOUR) return old.items;
  const r = await settle(fetchPolls(old ? old.items : null, todayET(new Date(now))));
  const items = r.ok ? r.value : (old && old.items) || [];
  // After a failure the old list stands for an hour before the next try.
  await store(env, [putStmt(env, POLLS_KEY, { at: r.ok ? now : now - 5 * HOUR, items }, 60 * DAY, now)]);
  return items;
}

async function buildCrowd(env, ctx, old, { quick, dig }) {
  if (ctx.kind === 'Index') return { na: ctx.kind };
  const reach = dig ? { pages: 0, extra: 4 } : quick ? { pages: 2 } : { pages: 3, extra: 3 };
  const [posts, polls] = await Promise.all([settle(fetchPosts(ctx.ticker, { price: ctx.price, today: ctx.today, earnings: ctx.facts ? ctx.facts.earningsDate : null, known: old ? old.posts : null, ...reach })), settle(pollList(env, ctx.now))]);
  if (!posts.ok) throw new Error(posts.error); // the older copy stays up, with its own date
  const kept = posts.value;
  const mine = polls.ok ? pollsFor(polls.value, S_AND_P.has(ctx.ticker) ? null : ctx.ticker, ctx.today).slice(0, 6) : [];
  return { ...crowdView(kept, { price: ctx.price, today: ctx.today, horizonOf }), polls: mine.map((p) => ({ ...p, lean: pollLean(p.choices) })), posts: kept, more: canDig(kept) };
}

// ---------- bets ----------
async function buildBets(env, ctx) {
  if (ctx.kind === 'Index') return { na: ctx.kind };
  const r = await fetchBets(ctx);
  if (!r.bets.length && r.missing.length) throw new Error(`${r.missing.join(' and ')} not answering right now`);
  return r;
}

const BUILD = { likely: buildLikely, analysts: buildAnalysts, people: buildPeople, crowd: buildCrowd, bets: buildBets };

// ---------- the compact row ----------
const ROW = {
  likely: (d) => Object.fromEntries(H_IDS.map((h) => [h, d.odds[h] && d.odds[h].lo ? [d.odds[h].lo, d.odds[h].hi, d.odds[h].up, d.odds[h].basis, d.odds[h].end] : null])),
  analysts: (d) => ({
    ...Object.fromEntries(['weeks', 'near'].map((h) => [h, d[h] ? [d[h].lean, d[h].reports[0].date, r2(d[h].reports[0].epsGrowth), d[h].reports[0].eps, d[h].word] : null])),
    long: d.long ? [d.long.lean, r2(d.long.target), r2(d.long.upside), d.long.count] : null,
  }),
  people: (d) => ({
    ...Object.fromEntries(VOTE_H.map((h) => [h, d.votes && d.votes[h].lean != null ? [d.votes[h].lean, d.votes[h].up, d.votes[h].down, d.votes[h].fence] : null])),
    holds: (d.holds || []).filter((x) => x.kind === 'long' && x.change !== 'sold').length,
  }),
  crowd: (d) => ({
    ...Object.fromEntries(VOTE_H.map((h) => [h, d[h] && d[h].up + d[h].down ? [d[h].lean, d[h].up, d[h].down, d[h].target ? r2(d[h].target) : null] : null])),
    // One that names a time first, then one that does not.
    poll: (d.polls || []).filter((p) => p.lean).sort((a, b) => !!b.h - !!a.h).map((p) => [p.h || 'none', Math.round(p.lean.up), Math.round(p.lean.down), p.votes])[0] || null,
    ...(d.more ? { more: 1 } : {}),
  }),
  bets: (d) => {
    const out = {};
    for (const h of H_IDS) {
      const b = (d.bets || []).find((x) => x.h === h && x.side != null);
      out[h] = b ? [b.side, b.src] : null;
    }
    return out;
  },
};

// The row fields one built part fills in.
export const rowOf = (d) => ({ t: d.ticker, n: d.name, k: d.kind, p: d.price, at: { [d.part]: d.at }, v: { [d.part]: VERSION[d.part] }, [d.part]: d.na ? null : ROW[d.part](d) });

// ---------- one part of one stock ----------
const HIDE = new Set(['busy', 'kept', 'posts']);
const shown = (d) => Object.fromEntries(Object.entries(d).filter(([k]) => !HIDE.has(k)));

async function rebuild(env, ticker, part, old, now, opts) {
  const ctx = await contextOf(env, ticker, now);
  const body = await BUILD[part](env, ctx, old, opts);
  // Going further back does not make the newest posts any newer.
  const d = { part, ticker, name: ctx.name, kind: ctx.kind, price: r2(ctx.price), at: opts.dig ? old.at : now, ...body };
  await store(env, [putStmt(env, partKey(part, ticker), d, AGES[part].keep + 2 * DAY, now), patchStmt(env, rowKey(ticker), rowOf(d), ROW_MS, now)]);
  return d;
}

// `wait` skips the older copy and answers only once the part is new enough for
// the outlook page. `quick` reads fewer pages, for when many stocks are read.
// `more` goes further back in the posts than any visit before, while a stock
// has too few that look ahead.
export async function outlookPart(env, ticker, part, { waitUntil = null, now = Date.now(), wait = false, quick = false, more = false } = {}) {
  const age = AGES[part];
  const hit = await load(env, partKey(part, ticker));
  const old = hit ? now - hit.at : Infinity;
  const dig = more && old < age.keep && canDig(hit.posts);
  if (old < (wait ? age.scan : age.fresh) && !dig) {
    // The outlook page only asks for what its row lacks, so fill that in.
    if (wait) await store(env, [patchStmt(env, rowKey(ticker), rowOf(hit), ROW_MS, now)]);
    return shown(hit);
  }
  const go = () => rebuild(env, ticker, part, hit, now, { quick, dig });
  if (old < age.keep && !wait && !dig && waitUntil) {
    if (await claim(env, partKey(part, ticker), now)) waitUntil(go().catch(() => {}));
    return { ...shown(hit), stale: true };
  }
  const r = await settle(go());
  if (r.ok) return shown(r.value);
  if (hit && old < age.keep + 2 * DAY) return { ...shown(hit), stale: true, problem: r.error };
  throw new Error(r.error);
}

// ---------- the whole market ----------
const MARKET_KEY = 'olmarket:v2';
async function marketRow(env, now = Date.now(), voices = null) {
  const old = await load(env, MARKET_KEY);
  if (old && !voices && now - old.at < 3 * HOUR) return old;
  const [v, polls, spx] = await Promise.all([voices || load(env, VOICES_KEY), settle(pollList(env, now)), settle(chart(env, 'SPX', '1y'))]);
  const level = spx.ok ? spx.value.meta.price || null : old ? old.level : null;
  const d = { at: now, level, views: marketViews(poolItems(v), { now, level }).slice(0, 40), polls: (polls.ok ? pollsFor(polls.value, null, todayET(new Date(now))) : []).slice(0, 6).map((p) => ({ ...p, lean: pollLean(p.choices) })), searched: Object.keys((v && v.people) || {}).length };
  await store(env, [putStmt(env, MARKET_KEY, d, 30 * DAY, now)]);
  return d;
}

async function allRows(env) {
  const r = await env.DB.prepare("SELECT v FROM cache WHERE k >= 'olrow:v3:' AND k < 'olrow:v3;'").all();
  return new Map((r.results || []).map((x) => JSON.parse(x.v)).map((x) => [x.t, x]));
}

// Which parts of which stocks are too old for the outlook page, the ones on
// the most signal pages first. Bets are left to the hourly run and the stock's
// own page: few stocks have any that point one way.
const SCAN = PARTS.filter((p) => p !== 'bets');
export function staleParts(list, rows, now = Date.now(), parts = SCAN) {
  const out = [];
  for (const t of list) {
    const { at = {}, v = {} } = rows.get(t) || {};
    const due = parts.filter((p) => v[p] !== VERSION[p] || now - (at[p] || 0) > AGES[p].scan);
    if (due.length) out.push([t, due]);
  }
  return out;
}

// A row without the parts that are too old to show.
const current = (r, now) => r && Object.fromEntries(Object.entries(r).filter(([k]) => !PARTS.includes(k) || now - ((r.at || {})[k] || 0) < 9 * DAY));

// GET /api/outlook/T/row: what is stored for one stock and which parts are due,
// for the short strip on Pro desk and YOLO. No fetches.
export async function outlookRow(env, ticker, now = Date.now()) {
  const r = await load(env, rowKey(ticker));
  const due = staleParts([ticker], new Map(r ? [[ticker, r]] : []), now);
  return { ...(current(r, now) || {}), t: ticker, due: due.length ? due[0][1] : [] };
}

// GET /api/outlook: every signal stock's row for the scan page, plus the
// visitor's own saved stocks (?with=AAPL,MSFT).
export async function outlookBoard(env, { waitUntil = null, now = Date.now(), saved = [] } = {}) {
  const [found, rows, market] = await Promise.all([signalStocks(env), allRows(env), settle(marketRow(env, now))]);
  const signals = withSaved(found, saved);
  const m = market.ok ? market.value : { views: [], polls: [], level: null, searched: 0 };
  // Until every person has been searched once, a visit reads a few more. After
  // that it looks for a fund whose positions are missing or due.
  if (waitUntil) waitUntil((m.searched < SEARCHED.length ? refreshVoices(env, { n: 9, now }).then((r) => (r.searched ? marketRow(env, now, r.voices) : null)) : refreshBooks(env, 1, now)).catch(() => {}));
  return {
    at: now,
    pages: PAGES.map((p) => ({ ...p, n: signals.filter((s) => s.on.includes(p.id)).length })),
    stocks: signals.map((s) => ({ ...(current(rows.get(s.ticker), now) || {}), t: s.ticker, n: (rows.get(s.ticker) || {}).n || s.name, on: s.on })),
    market: { ...m, votes: votesOf(m.views), row: current(rows.get('SPY'), now) || null },
    stale: staleParts(['SPY', ...signals.map((s) => s.ticker)], rows, now),
    people: PEOPLE.length,
  };
}

// ---------- the scheduled run ----------
// Once an hour: a few of the people searches, one fund's filings, StockTwits'
// polls, and the two signal stocks that have waited longest.
export async function runOutlook(env, { now = Date.now(), stocks = 2 } = {}) {
  const v = await settle(refreshVoices(env, { n: 4, now }));
  const m = await settle(marketRow(env, now, v.ok && v.value.searched ? v.value.voices : null));
  const f = await settle(refreshBooks(env, 1, now));
  const out = { people: v.ok ? v.value.searched : v.error, market: m.ok ? m.value.views.length : m.error, funds: f.ok ? f.value.read : f.error, stocks: {} };
  const [signals, rows] = await Promise.all([signalStocks(env), allRows(env)]);
  const waited = (t) => {
    const { at = {}, tried = 0 } = rows.get(t) || {};
    return Math.max(tried, Math.min(...PARTS.map((p) => at[p] || 0)));
  };
  const due = staleParts(['SPY', ...signals.map((s) => s.ticker)], rows, now, PARTS)
    .sort((a, b) => waited(a[0]) - waited(b[0]))
    .slice(0, stocks);
  // Noted before the work starts, so that a stock too heavy for one run goes to
  // the back of the line instead of holding up the others every hour.
  await store(env, due.map(([t]) => patchStmt(env, rowKey(t), { t, tried: now }, ROW_MS, now)));
  for (const [t, parts] of due) {
    const r = await Promise.all(parts.map((p) => settle(outlookPart(env, t, p, { now, wait: true, quick: true }))));
    out.stocks[t] = parts.map((p, i) => (r[i].ok ? p : `${p}: ${r[i].error}`)).join(', ');
  }
  return out;
}
