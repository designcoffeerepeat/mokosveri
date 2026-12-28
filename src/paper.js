// Breakout watchlist: a pretend $10,000 that follows Breakout watch. It buys a
// stock when the list adds it and sells when the list drops it, and keeps a
// log of every trade. Simulated money only: nothing here talks to a broker.
//
// The rules, also shown on the page:
//   - It starts the first time it runs. Nothing is filled in from the past.
//   - Each buy is a tenth of what the portfolio is worth, or the cash left if
//     that is less (at least MIN_BUY). With no cash, the stock waits.
//   - It trades once an hour while the New York market is open, at the live
//     price then. A change made overnight is traded in the next session.
//   - A stock is sold once it is missing from MISSES list rebuilds in a row.
//     A rebuild where a feed behind that stock did not answer, or where its
//     price request failed, does not count.
//   - Fractional shares, no fees, no slippage, dividends not counted.
//
// It runs in its own cron invocation (see alertJobsAt in src/index.js) about
// 13 minutes after the hourly rebuild, so its fetches do not share the
// rebuild's budget.
import { liveQuotes, refreshSeconds, marketLabel } from './sources/live.js';
import { chart } from './sources/yahoo.js';
import { settle } from './util.js';
import { nyDay } from './botrack.js';

export const START_CASH = 10000;
export const SLOTS = 10;
export const MIN_BUY = 100;
export const MISSES = 2;
const MAX_BUILD_AGE = 3 * 3600e3; // an older list is not acted on
const OUTAGE_MAX = 7 * 864e5; // a feed out this long no longer protects a holding
const BASIS_JUMP = 0.25; // previous close off by this much from ours: a split not reported yet
export const LOG_PAGE = 50; // log entries per request

const r2 = (v) => Math.round(v * 100) / 100;
const good = (v) => typeof v === 'number' && isFinite(v) && v > 0;
export const nyMinutes = (ms) => {
  const p = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' }).formatToParts(new Date(ms));
  return +p.find((x) => x.type === 'hour').value * 60 + +p.find((x) => x.type === 'minute').value;
};

// 'trade' in the regular session, 'close' in the hour after it, else null.
// Holidays and early closes are caught later by the quotes' own market state.
export function phaseAt(ms) {
  if ([0, 6].includes(new Date(`${nyDay(ms)}T12:00:00Z`).getUTCDay())) return null;
  const m = nyMinutes(ms);
  if (m >= 9 * 60 + 35 && m < 15 * 60 + 58) return 'trade';
  return m >= 16 * 60 + 5 && m < 17 * 60 ? 'close' : null;
}

// Traded in today's regular session.
const fromToday = (q, now) => !!q && good(q.price) && q.time > 0 && nyDay(q.time) === nyDay(now) && nyMinutes(q.time) >= 570;
// A price a trade can be filled at: the session is on and it traded today.
export const fillable = (q, now) => fromToday(q, now) && q.marketState === 'REGULAR';

// Which feeds can put each signal group on the list.
const FEEDS_OF = { insider: ['sec', 'openInsider'], congress: ['congress'], social: ['reddit', 'stocktwits'] };
const FEED_NAME = { sec: 'SEC insider filings', openInsider: 'OpenInsider', congress: 'Congress trades', reddit: 'Reddit', stocktwits: 'StockTwits', spy: 'S&P 500 prices' };

// What backed a pick when it was last on the list, and which of those feeds
// were answering then.
export const backingOf = (pick, feeds) => Object.entries(FEEDS_OF).filter(([k]) => pick.breakdown && pick.breakdown[k] > 0).flatMap(([, f]) => f).filter((f) => feeds[f]);

// Is a holding that is missing from this build really off the list? Returns
// null when it is, or the reason it cannot be told.
export function cannotTell(ticker, backing, build) {
  if (!build.feeds.spy) return `${FEED_NAME.spy} did not load`;
  if ((build.unsure || []).includes(ticker)) return 'its price or news request failed';
  const down = (backing || []).filter((f) => !build.feeds[f]);
  return down.length ? `${down.map((f) => FEED_NAME[f]).join(' and ')} did not answer` : null;
}

// Pure: one run. state is the latest mark or null, positions the current rows,
// splits a map ticker -> [{ t, ratio }] for holdings whose splits were checked
// just now. Returns { skipped } or { mark, positions, closed, trades }.
export function planRun({ state, positions, build, quotes, splits = new Map(), now }) {
  const phase = phaseAt(now);
  if (!phase) return { skipped: 'market closed' };
  const today = nyDay(now);
  const spyQ = quotes.get('SPY');
  if (!fromToday(spyQ, now)) return { skipped: 'no trading today or no S&P 500 price' };
  const open = phase === 'trade' && spyQ.marketState === 'REGULAR';
  if (!state && !open) return { skipped: 'waiting for the market to open to start' };
  const trades = [];
  let cash = state ? state.cash : START_CASH;
  const held = positions.map((p) => ({ ...p, backing: Array.isArray(p.backing) ? p.backing : JSON.parse(p.backing || '[]') }));

  // Splits first, so shares and prices are on the same footing.
  for (const p of held) {
    if (!splits.has(p.ticker)) continue;
    for (const s of splits.get(p.ticker)) {
      if (s.t * 1000 <= p.split_at || s.t * 1000 > now) continue;
      p.shares *= s.ratio;
      p.last_px /= s.ratio;
      if (p.close_px) p.close_px /= s.ratio;
      p.split_at = s.t * 1000;
      trades.push({ side: 'split', ticker: p.ticker, name: p.name, shares: p.shares, price: null, amount: null, reason: s.ratio >= 1 ? `${+s.ratio.toFixed(4)} for 1 stock split` : `1 for ${+(1 / s.ratio).toFixed(4)} reverse split` });
    }
    p.split_day = today;
  }
  // Prices. A holding keeps its last price when there is no quote from today,
  // or when Yahoo has rescaled the stock but not listed the split yet.
  for (const p of held) {
    const q = quotes.get(p.ticker);
    const rescaled = q && good(q.prevClose) && good(p.close_px) && Math.abs(q.prevClose / p.close_px - 1) > BASIS_JUMP;
    p.priced = fromToday(q, now) && !rescaled;
    if (p.priced) p.last_px = q.price;
    if (phase === 'close' && fromToday(q, now)) p.close_px = q.price;
  }

  const usable = open && build && build.feeds && Array.isArray(build.picks) && now - Date.parse(build.updated) < MAX_BUILD_AGE && !(state && state.build && build.updated < state.build);
  // The first run buys the current list, so it waits for one it can act on.
  if (!state && !usable) return { skipped: 'waiting for a current list to start' };
  const closed = [];
  if (usable) {
    const listed = new Map(build.picks.map((p) => [p.ticker, p]));
    const fresh = !state || build.updated !== state.build; // each rebuild counts once
    for (const p of held) {
      const pick = listed.get(p.ticker);
      if (pick) Object.assign(p, { misses: 0, unsure_at: null, why: null, backing: backingOf(pick, build.feeds) });
      else if (fresh) {
        const unknown = cannotTell(p.ticker, p.backing, build);
        if (unknown && !(p.unsure_at && now - p.unsure_at > OUTAGE_MAX)) Object.assign(p, { misses: 0, unsure_at: p.unsure_at || now, why: unknown });
        else Object.assign(p, { misses: p.misses + 1, unsure_at: null, why: (build.why && build.why[p.ticker]) || 'No insider, Congress or social signal puts it up for review any more' });
      }
    }
    // Sells before buys, so the cash can be used again.
    for (const p of held) {
      if (p.misses < MISSES || !p.priced || !fillable(quotes.get(p.ticker), now) || p.split_day !== today) continue;
      const amount = r2(p.shares * p.last_px);
      cash += amount;
      closed.push(p.ticker);
      trades.push({ side: 'sell', ticker: p.ticker, name: p.name, shares: p.shares, price: p.last_px, amount, gain: r2(amount - p.cost), gain_pct: r2((amount / p.cost - 1) * 100), held_since: p.opened_at, reason: `Left Breakout watch. ${p.why || ''}`.trim() });
    }
  }
  const keep = held.filter((p) => !closed.includes(p.ticker));
  const worth = () => keep.reduce((s, p) => s + p.shares * p.last_px, 0);
  if (usable) {
    const slot = (cash + worth()) / SLOTS;
    for (const pick of build.picks) {
      if (keep.some((p) => p.ticker === pick.ticker) || closed.includes(pick.ticker)) continue;
      const q = quotes.get(pick.ticker);
      const amount = Math.floor(Math.min(slot, cash) * 100) / 100;
      if (!fillable(q, now) || amount < MIN_BUY) continue;
      const shares = amount / q.price;
      cash -= amount;
      const name = pick.name || q.name || null;
      const grade = pick.reliability && pick.reliability.grade;
      keep.push({ ticker: pick.ticker, name, shares, cost: amount, opened_at: now, last_px: q.price, close_px: null, backing: backingOf(pick, build.feeds), misses: 0, unsure_at: null, why: null, split_at: now, split_day: today });
      trades.push({ side: 'buy', ticker: pick.ticker, name, shares, price: q.price, amount, reason: `${state ? 'Joined' : 'Already on'} Breakout watch${state ? '' : ' when the portfolio started'}${grade ? `: grade ${grade}, setup score ${pick.score}` : ''}` });
    }
  }
  cash = r2(cash);
  return {
    mark: { seq: (state ? state.seq : 0) + 1, at: now, day: today, closing: phase === 'close' ? 1 : 0, cash, value: r2(cash + worth()), spy: spyQ.price, build: usable ? build.updated : (state && state.build) || null },
    positions: keep,
    closed,
    trades,
  };
}

const latest = (env) => env.DB.prepare('SELECT * FROM paper_marks ORDER BY seq DESC LIMIT 1').first();
const holdings = async (env) => (await env.DB.prepare('SELECT * FROM paper_positions ORDER BY opened_at, ticker').all()).results || [];

export async function runPaper(env, { build, now = Date.now() }) {
  const phase = phaseAt(now);
  if (!phase) return { skipped: 'market closed' };
  const [state, positions] = await Promise.all([latest(env), holdings(env)]);
  const today = nyDay(now);
  if (phase === 'close' && (!state || (state.closing && state.day === today))) return { skipped: 'closing value already saved' };
  const want = [...new Set(['SPY', ...positions.map((p) => p.ticker), ...((build && build.picks) || []).map((p) => p.ticker)])];
  const quotes = await liveQuotes(env, want);
  // Splits, once a day per holding. A failed check is tried again next run,
  // and the stock is not sold until one succeeds.
  const splits = new Map();
  if (phase === 'trade') {
    await Promise.all(positions.filter((p) => p.split_day !== today).map(async (p) => {
      const c = await settle(chart(env, p.ticker, '1mo'));
      if (c.ok) splits.set(p.ticker, c.value.splits || []);
    }));
  }
  const plan = planRun({ state, positions, build, quotes, splits, now });
  if (plan.skipped) return plan;
  const m = plan.mark;
  // One transaction, led by the row that acts as the lock.
  await env.DB.batch([
    env.DB.prepare('INSERT INTO paper_marks (seq, at, day, closing, cash, value, spy, build) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').bind(m.seq, m.at, m.day, m.closing, m.cash, m.value, m.spy, m.build),
    ...plan.closed.map((t) => env.DB.prepare('DELETE FROM paper_positions WHERE ticker = ?').bind(t)),
    ...plan.positions.map((p) =>
      env.DB.prepare('INSERT OR REPLACE INTO paper_positions (ticker, name, shares, cost, opened_at, last_px, close_px, backing, misses, unsure_at, why, split_at, split_day) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').bind(
        p.ticker, p.name ?? null, p.shares, p.cost, p.opened_at, p.last_px, p.close_px ?? null, JSON.stringify(p.backing), p.misses, p.unsure_at ?? null, p.why ?? null, p.split_at, p.split_day ?? null,
      ),
    ),
    ...plan.trades.map((t) =>
      env.DB.prepare('INSERT INTO paper_trades (at, side, ticker, name, shares, price, amount, gain, gain_pct, held_since, reason) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').bind(
        now, t.side, t.ticker, t.name ?? null, t.shares, t.price ?? null, t.amount ?? null, t.gain ?? null, t.gain_pct ?? null, t.held_since ?? null, t.reason ?? null,
      ),
    ),
  ]);
  return { value: m.value, cash: m.cash, held: plan.positions.length, trades: plan.trades.map((t) => `${t.side} ${t.ticker}`) };
}

// The page. `full` adds the log and the value over time; without it only the
// holdings at live prices, for polling.
export async function paperPage(env, build, full = true) {
  const rules = { start: START_CASH, slots: SLOTS, minBuy: MIN_BUY, misses: MISSES };
  const [state, positions] = await Promise.all([latest(env), holdings(env)]);
  const listed = new Set(((build && build.picks) || []).map((p) => p.ticker));
  if (!state) return { started: false, rules, waiting: [...listed], log: [], days: [], holdings: [], at: Date.now(), refreshSec: 300 };
  const quotes = await liveQuotes(env, ['SPY', ...positions.map((p) => p.ticker)]).catch(() => new Map());
  const spyQ = quotes.get('SPY');
  const rows = positions.map((p) => {
    const q = quotes.get(p.ticker);
    const px = q && good(q.price) ? q.price : p.last_px;
    const value = p.shares * px;
    return {
      ticker: p.ticker, name: p.name, shares: p.shares, cost: p.cost, buyPx: p.cost / p.shares, openedAt: p.opened_at,
      price: px, stale: !(q && good(q.price)), change1d: q ? q.change1d : null, value, gain: value - p.cost, gainPct: (value / p.cost - 1) * 100,
      status: listed.has(p.ticker) ? 'on' : p.unsure_at ? 'unsure' : 'leaving', why: listed.has(p.ticker) ? null : p.why,
    };
  });
  const value = state.cash + rows.reduce((s, r) => s + r.value, 0);
  const spy = spyQ && good(spyQ.price) ? spyQ.price : state.spy;
  const first = await env.DB.prepare('SELECT at, spy FROM paper_marks WHERE seq = 1').first();
  const out = {
    started: true, rules, startedAt: first.at, cash: state.cash, value, spyValue: (START_CASH * spy) / first.spy, holdings: rows,
    waiting: [...listed].filter((t) => !positions.some((p) => p.ticker === t)),
    checkedAt: state.at, listAt: (build && build.updated) || null, at: Date.now(), refreshSec: Math.max(60, refreshSeconds(quotes)), market: marketLabel(quotes),
  };
  if (!full) return out;
  const [marks, log, done] = await env.DB.batch([
    env.DB.prepare('SELECT seq, day, value, spy FROM paper_marks ORDER BY seq'),
    env.DB.prepare('SELECT * FROM paper_trades ORDER BY id DESC LIMIT ?').bind(LOG_PAGE),
    env.DB.prepare("SELECT COUNT(*) AS n, SUM(gain > 0) AS won, SUM(gain) AS gain, (SELECT COUNT(*) FROM paper_trades) AS entries FROM paper_trades WHERE side = 'sell'"),
  ]);
  // The last value of each day, after the $10,000 it started with.
  const byDay = new Map();
  for (const m of marks.results || []) byDay.set(m.day, { day: m.day, value: m.value, spy: r2((START_CASH * m.spy) / first.spy) });
  const d = (done.results || [])[0] || {};
  return { ...out, days: [...byDay.values()], log: log.results || [], logTotal: d.entries || 0, sold: { n: d.n || 0, won: d.won || 0, gain: d.gain || 0 } };
}

// Older log entries, for "Load more": the ones before entry id `before`.
export async function paperLog(env, before) {
  const id = Number(before);
  if (!Number.isSafeInteger(id) || id < 1) return null;
  const { results } = await env.DB.prepare('SELECT * FROM paper_trades WHERE id < ? ORDER BY id DESC LIMIT ?').bind(id, LOG_PAGE).all();
  return { log: results || [] };
}
