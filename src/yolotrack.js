// YOLO track record: every weekday after the New York close, the stocks whose
// YOLO light is green are written to breakout_picks with list = 'yolo' (one row
// per stretch of green days, first_day is the date it was listed) and to
// pick_days (one row per green day). The existing botrack job scores every
// list 5 and 20 trading days later against SPY (src/botrack.js), so this is a
// back test that fills in with real, later prices. No new data sources: the
// scores come from desk_scores and the market mood from the cached gauges.
import { nyDay, openSpells, logPicks, horizonStats } from './botrack.js';
import { liveQuotes } from './sources/live.js';
import { composite, recessionOdds } from './market.js';
import { BOARD_KEEP_MS } from './desk/board.js';
import { lightFor, marketMood } from '../public/yololight.js';

export const LIST = 'yolo';
const LOG_KEY = 'yolo:logday';
const MAX_PICKS = 60;
const nyHour = (ms) => Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', hourCycle: 'h23' }).format(new Date(ms)));
const isWeekday = (day) => ![0, 6].includes(new Date(`${day}T12:00:00Z`).getUTCDay());

// Green names from stored desk rows, using the page's own light rule.
export function greenRows(rows, market, now = Date.now()) {
  return (rows || [])
    .filter((r) => r.tier !== 'none' && now - r.updated_at < BOARD_KEEP_MS && lightFor(r.score, market).light === 'green')
    .sort((a, b) => b.score - a.score)
    .slice(0, MAX_PICKS);
}

async function cachedMarket(env) {
  try {
    const row = await env.DB.prepare('SELECT v FROM cache WHERE k = ?').bind('mkt:gauges:v1').first();
    if (!row) return null;
    const g = JSON.parse(row.v);
    return marketMood({ rating: composite({ ...g, recession: recessionOdds(g.markets || []) }, g.errors || {}) });
  } catch {
    return null;
  }
}

// Once per weekday, at or after 4 PM New York time. Called from the hourly
// desk scan cron step.
export async function logYoloDay(env, now = Date.now()) {
  if (!env.DB) return { skipped: 'no db' };
  const today = nyDay(now);
  if (!isWeekday(today) || nyHour(now) < 16) return { skipped: 'not after the close' };
  const done = await env.DB.prepare('SELECT v FROM kvstate WHERE k = ?').bind(LOG_KEY).first();
  if (done && JSON.parse(done.v) === today) return { skipped: 'already logged' };
  await env.DB.prepare('INSERT OR REPLACE INTO kvstate (k, v) VALUES (?, ?)').bind(LOG_KEY, JSON.stringify(today)).run();
  const { results } = await env.DB.prepare('SELECT ticker, score, tier, market_cap, card, updated_at FROM desk_scores').all();
  const market = await cachedMarket(env);
  const green = greenRows(results, market, now);
  if (!green.length) return { logged: 0 };
  const quotes = await liveQuotes(env, [...green.map((r) => r.ticker), 'SPY']).catch(() => new Map());
  const spy = quotes.get('SPY');
  const picks = green
    .map((r) => {
      let c = {};
      try {
        c = JSON.parse(r.card || '{}');
      } catch {}
      const q = quotes.get(r.ticker);
      return { ticker: r.ticker, name: c.name || null, score: r.score, price: (q && q.price) || c.price || null };
    })
    .filter((p) => p.price > 0);
  const spells = await openSpells(env, today, LIST);
  await logPicks(env, picks, spy ? spy.price : null, spells, today, LIST);
  return { logged: picks.length, day: today };
}

// Page data: every listed stretch (newest first) with its results so far,
// today's price change since listing from desk_scores, and the summary.
export function shapeTrack(rows, cur, today = nyDay()) {
  const list = rows.map((r) => {
    const now = cur.get(r.ticker);
    return {
      ticker: r.ticker,
      name: r.name || (now && now.name) || '',
      listed: r.first_day,
      lastGreen: r.last_day,
      days: r.days_seen,
      score: r.score,
      entry: r.entry_px,
      price: now ? now.price : null,
      sinceListed: now && now.price && r.entry_px ? +((now.price / r.entry_px - 1) * 100).toFixed(2) : null,
      r5: r.r5, s5: r.s5, r20: r.r20, s20: r.s20,
      stillGreen: r.last_day >= today,
    };
  });
  return { since: rows.length ? rows[rows.length - 1].first_day : null, picks: rows.length, h5: horizonStats(rows, 5), h20: horizonStats(rows, 20), rows: list, minSample: 30, updated: new Date().toISOString() };
}

export async function yoloTrack(env) {
  const { results } = await env.DB.prepare(
    `SELECT b.ticker, b.first_day, b.last_day, b.days_seen, b.score, b.entry_px, b.r5, b.s5, b.r20, b.s20,
       (SELECT name FROM pick_days p WHERE p.list = b.list AND p.ticker = b.ticker AND p.day = b.first_day) AS name
     FROM breakout_picks b WHERE b.list = ? ORDER BY b.first_day DESC, b.score DESC LIMIT 400`,
  ).bind(LIST).all();
  const rows = results || [];
  const cur = new Map();
  if (rows.length) {
    const d = await env.DB.prepare('SELECT ticker, card FROM desk_scores').all();
    for (const x of d.results || []) {
      try {
        const c = JSON.parse(x.card);
        cur.set(x.ticker, { price: c.price, name: c.name });
      } catch {}
    }
  }
  return shapeTrack(rows, cur);
}
