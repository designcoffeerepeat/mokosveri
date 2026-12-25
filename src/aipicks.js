// AI strategies page (#/ai-picks). A Reddit post asked ChatGPT, Claude, Gemini
// and Grok how to beat the S&P 500 with $100k using fixed rules, then ran each
// rule as a trading agent. The post describes the rules (its holdings were
// only in images), so this module runs each rule on live prices to name the
// exact stocks and funds it would hold today, grouped by time horizon, with
// SEC Form 4 insider buying (code P only) for each pick. A sixth rule comes
// from NexusTrade's Aurora-R1 article (an open-source trading model): the
// pullback swing strategy it wrote in its showcased example.
import { daysAgo, settle, pool } from './util.js';
import { fetchChart } from './sources/yahoo.js';
import { rsi } from './analysis/technicals.js';

export const AIPICKS_KEY = 'aipicks:v3';
// The page itself is kept 20 minutes. What the strategies hold is kept for days
// as a short list, so the outlook page has it even when nobody opened this one.
export const HELD_KEY = 'aipicks:held:v1';
const HELD_MS = 5 * 86400e3;
export async function savePicks(env, d) {
  if (d.pending) return;
  await env.CACHE.put(AIPICKS_KEY, JSON.stringify(d), { expirationTtl: RESULT_TTL_MS / 1000 }).catch(() => {});
  const held = [...new Map(d.strategies.flatMap((s) => s.holdings).map((h) => [h.ticker, { ticker: h.ticker, name: h.name || '' }])).values()];
  try {
    if (env.DB && held.length) await env.DB.prepare('INSERT OR REPLACE INTO cache (k, v, exp) VALUES (?, ?, ?)').bind(HELD_KEY, JSON.stringify(held), Date.now() + HELD_MS).run();
  } catch {}
}
export const CLOSES_KEY = 'aipicks:closes:v2';
export const RANGE = '2y'; // two years so the 200 day average exists on every replayed day
export const RESULT_TTL_MS = 20 * 60e3; // rebuild the picks at most every 20 minutes
export const CLOSES_STALE_MS = 3 * 3600e3; // refetch a price history after 3 hours
export const FETCH_PER_REQUEST = 18; // Yahoo fetches per call (Workers Free allows 50 subrequests)
export const INSIDER_WINDOW_DAYS = 90;
// The track record replays every rule from the experiment's start.
export const TRACK_START = '2026-10-15';
// The past-year backtest replays the same rules over the last BACKTEST_DAYS
// trading days. It costs about as much CPU as all the rest, so it is kept in KV
// and rebuilt only when a new close comes in.
export const BACKTEST_DAYS = 252;
export const BACKTEST_KEY = 'aipicks:bt:v1';
export const FOUR = ['chatgpt', 'claude', 'gemini', 'grok'];
export const GROK_HOLD_DAYS = 21; // about a month of trading days
export const RSI_EXIT = 55;
export const RSI_MAX_DAYS = 10;
// Aurora-R1 pullback rule: 8% stop from entry, 5 days between buys of a stock.
export const AURORA_STOP = 0.92;
export const AURORA_WAIT_DAYS = 5;
export const AURORA = {
  title: 'Aurora-R1: open-source trading AI',
  url: 'https://nexustrade.io/blog/aurora-r1-open-source-trading-ai-20261210',
  published: '2026-12-10',
};
// Prices are taken as final 10 minutes after the 4 PM New York close in
// standard time (21:00 UTC); in daylight time that is 70 minutes after.
export const CLOSE_UTC_H = 21;
export const CLOSE_UTC_M = 10;

export const POST = {
  title: 'I gave ChatGPT, Claude, Gemini and Grok $100k each to beat the S&P 500. Then the market dropped 10%.',
  subreddit: 'r/TheRaceTo10Million',
  url: 'https://www.reddit.com/r/TheRaceTo10Million/comments/1yc0rtm/i_gave_chatgpt_claude_gemini_and_grok_100k_each/',
  started: 'mid October 2026',
  budget: 100000,
};

// Large S&P 500 companies used as the stock universe for the rules that pick
// from "the S&P 500" (a full 500-name scan does not fit a free Worker).
export const LARGE_CAPS = [
  'AAPL', 'MSFT', 'NVDA', 'AMZN', 'GOOGL', 'META', 'AVGO', 'TSLA', 'BRK.B', 'JPM', 'LLY', 'V', 'MA', 'ORCL', 'WMT', 'XOM', 'UNH', 'COST',
  'NFLX', 'HD', 'PG', 'JNJ', 'ABBV', 'BAC', 'KO', 'CRM', 'AMD', 'PLTR', 'CSCO', 'MRK', 'CVX', 'WFC', 'IBM', 'GE', 'MU', 'LRCX', 'AMAT',
  'TXN', 'QCOM', 'INTU', 'NOW', 'ISRG', 'CAT', 'GS', 'MS', 'AXP', 'UBER', 'BKNG', 'ANET', 'PM', 'TMO', 'ADBE', 'PEP', 'LIN', 'DIS', 'RTX',
];
export const SECTOR_FUNDS = {
  XLK: 'Technology', XLV: 'Health care', XLP: 'Consumer staples', XLF: 'Financials', XLE: 'Energy', XLI: 'Industrials',
  XLY: 'Consumer discretionary', XLU: 'Utilities', XLB: 'Materials', XLRE: 'Real estate', XLC: 'Communication services',
};
export const DRUGMAKERS = ['LLY', 'JNJ', 'MRK', 'ABBV', 'PFE', 'BMY', 'AMGN', 'GILD', 'VRTX', 'REGN'];
export const INDEX = 'SPY';
export const TBILLS = 'SGOV';
export const UNIVERSE = [...new Set([...LARGE_CAPS, ...Object.keys(SECTOR_FUNDS), ...DRUGMAKERS, INDEX, TBILLS])];

export const HORIZONS = [
  { id: 'near', label: 'Near term', span: 'Days to a month', note: 'Short holds with a set exit date or signal. Expect big swings; size accordingly.' },
  { id: 'medium', label: 'Medium term', span: 'One to several months', note: 'Rotate into what is working and step aside into cash or T-bills when something slides.' },
  { id: 'long', label: 'Long term', span: 'Hold for years, with an exit rule', note: 'Stay invested in stocks while the market trend is up and fall back to the index when it breaks.' },
];

// ---------- math ----------
const smaN = (c, n) => (c.length >= n ? c.slice(-n).reduce((s, x) => s + x, 0) / n : null);
const retN = (c, n) => (c.length > n ? (c[c.length - 1] / c[c.length - 1 - n] - 1) * 100 : null);
const P10 = [1, 10, 100, 1000, 10000];
const r1 = (x, d = 1) => (x == null || !isFinite(x) ? null : Math.round(x * P10[d]) / P10[d]);

// Smooth momentum: annualized slope of a straight line through log prices,
// times R squared (how closely prices hugged that line). A stock that rose
// steadily ranks above one that rose the same amount in jumps.
export function smoothness(closes, n = 252) {
  const c = closes.slice(-n);
  if (c.length < 200) return null;
  const y = c.map(Math.log);
  const m = y.length;
  const xm = (m - 1) / 2;
  const ym = y.reduce((s, v) => s + v, 0) / m;
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < m; i++) {
    sxy += (i - xm) * (y[i] - ym);
    sxx += (i - xm) ** 2;
    syy += (y[i] - ym) ** 2;
  }
  const slope = sxy / sxx;
  const r2 = syy ? (sxy * sxy) / (sxx * syy) : 0;
  const annual = (Math.exp(slope * 252) - 1) * 100;
  return { annual, r2, score: annual * r2 };
}

// Largest fall from a running peak, in percent (negative).
export function maxDrawdown(closes) {
  let peak = -Infinity, dd = 0;
  for (const x of closes) {
    peak = Math.max(peak, x);
    dd = Math.min(dd, (x / peak - 1) * 100);
  }
  return dd;
}

export function stats(series) {
  if (!series || !series.c || series.c.length < 30) return null;
  const c = series.c;
  const price = c[c.length - 1];
  const s20 = smaN(c, 20), s50 = smaN(c, 50), s200 = smaN(c, 200);
  return {
    price,
    change1d: retN(c, 1),
    ret1m: retN(c, 21),
    ret3m: retN(c, 63),
    ret6m: retN(c, 126),
    ret1y: c.length > 250 ? retN(c, c.length - 1) : null,
    sma50: s50,
    sma200: s200,
    vs20: s20 ? (price / s20 - 1) * 100 : null,
    vs50: s50 ? (price / s50 - 1) * 100 : null,
    vs200: s200 ? (price / s200 - 1) * 100 : null,
    rsi: rsi(c, 14),
    smooth: smoothness(c),
  };
}

// ---------- the rules ----------
// Each takes a Map ticker -> stats and returns holdings [{ ticker, weight, why }],
// an optional watch list, a status line and the cash or T-bill weight.

// Grok: the ten S&P 500 stocks that rose most smoothly over the past year,
// equal weight, held a month. No stop loss, no exit.
export function grokRule(S, universe = LARGE_CAPS) {
  const ranked = universe
    .map((t) => ({ t, s: S.get(t) }))
    .filter((x) => x.s && x.s.smooth && x.s.smooth.annual > 0)
    .sort((a, b) => b.s.smooth.score - a.s.smooth.score);
  const top = ranked.slice(0, 10);
  return {
    status: top.length ? `Top 10 of ${ranked.length} rising large caps by smooth one-year trend. Rebuy the list once a month.` : 'Not enough price history yet.',
    holdings: top.map((x) => ({ ticker: x.t, weight: 10, why: `Trend ${r1(x.s.smooth.annual, 0)}% a year, smoothness ${r1(x.s.smooth.r2 * 100, 0)}%` })),
    watch: ranked.slice(10, 14).map((x) => ({ ticker: x.t, why: `Next in line, trend ${r1(x.s.smooth.annual, 0)}% a year` })),
    cash: 0,
  };
}

// RSI dip buyer (the post's standout outside agent): a large cap still above
// its 200 day average whose 14 day RSI fell below 35. Sell when RSI recovers
// above 55 or after 10 trading days. Five slots at 20%.
export function rsiRule(S, universe = LARGE_CAPS) {
  const up = universe.map((t) => ({ t, s: S.get(t) })).filter((x) => x.s && x.s.rsi != null && x.s.vs200 != null && x.s.vs200 > 0);
  const hits = up.filter((x) => x.s.rsi < 35).sort((a, b) => a.s.rsi - b.s.rsi).slice(0, 5);
  const near = up.filter((x) => x.s.rsi >= 35).sort((a, b) => a.s.rsi - b.s.rsi).slice(0, 4);
  return {
    status: hits.length ? `${hits.length} uptrending large cap${hits.length === 1 ? ' is' : 's are'} oversold today.` : 'Nothing is oversold today, so the rule stays in T-bills. Closest to a signal below.',
    holdings: hits.map((x) => ({ ticker: x.t, weight: 20, why: `RSI ${r1(x.s.rsi, 0)}, ${r1(x.s.vs200, 0)}% above its 200 day` })),
    watch: near.map((x) => ({ ticker: x.t, why: `RSI ${r1(x.s.rsi, 0)}, buys below 35` })),
    cash: 100 - hits.length * 20,
  };
}

// Aurora-R1 pullback swing: a large cap above its 50 day average (uptrend)
// that dipped below its 20 day average. Five slots at 20%, strongest 6 month
// trend first. The only exit is an 8% stop from the entry price (the replay
// handles holding and stops).
const auroraUp = (S, universe) => universe.map((t) => ({ t, s: S.get(t) })).filter((x) => x.s && x.s.vs20 != null && x.s.vs50 != null && x.s.vs50 > 0);
// Every buy signal today, strongest 6 month trend first.
export function auroraSignals(S, universe = LARGE_CAPS) {
  return auroraUp(S, universe).filter((x) => x.s.vs20 < 0).sort((a, b) => (b.s.ret6m ?? -1e9) - (a.s.ret6m ?? -1e9));
}
export function auroraRule(S, universe = LARGE_CAPS) {
  const hits = auroraSignals(S, universe);
  const near = auroraUp(S, universe).filter((x) => x.s.vs20 >= 0).sort((a, b) => a.s.vs20 - b.s.vs20).slice(0, 4);
  const top = hits.slice(0, 5);
  return {
    status: hits.length ? `${hits.length} uptrending large cap${hits.length === 1 ? ' is' : 's are'} pulling back below the 20 day average today.` : 'No uptrending large cap is below its 20 day average today, so the rule stays in T-bills. Closest to a signal below.',
    holdings: top.map((x) => ({ ticker: x.t, weight: 20, why: `${r1(-x.s.vs20)}% below its 20 day, ${r1(x.s.vs50)}% above its 50 day` })),
    watch: [...hits.slice(5, 7).map((x) => ({ ticker: x.t, why: `Also pulling back, ${r1(-x.s.vs20)}% below its 20 day` })), ...near.map((x) => ({ ticker: x.t, why: `${r1(x.s.vs20)}% above its 20 day, buys below it` }))],
    cash: 100 - top.length * 20,
    cashTicker: TBILLS,
  };
}

// ChatGPT: three sector funds, the strongest by 3 month return. A fund that
// stops going up (falls below its 50 day average) is sold and its third waits
// in cash until another fund qualifies.
export function chatgptRule(S, funds = SECTOR_FUNDS) {
  const ranked = Object.keys(funds)
    .map((t) => ({ t, s: S.get(t) }))
    .filter((x) => x.s && x.s.ret3m != null)
    .sort((a, b) => b.s.ret3m - a.s.ret3m);
  const rising = ranked.filter((x) => x.s.vs50 != null && x.s.vs50 > 0);
  const top = rising.slice(0, 3);
  const w = 100 / 3;
  return {
    status: `${rising.length} of ${ranked.length} sector funds are above their 50 day average. Check weekly and swap out any that drop below.`,
    holdings: top.map((x) => ({ ticker: x.t, weight: r1(w, 1), why: `${funds[x.t]}, ${r1(x.s.ret3m)}% in 3 months` })),
    watch: ranked.filter((x) => !top.includes(x)).slice(0, 3).map((x) => ({ ticker: x.t, why: `${funds[x.t]}, ${r1(x.s.ret3m)}% in 3 months${x.s.vs50 != null && x.s.vs50 <= 0 ? ', below its 50 day' : ''}` })),
    cash: r1(100 - top.length * w, 1),
  };
}

// Gemini: a handful of drugmakers, the five strongest over 6 months. Any that
// starts sliding (below its 50 day average) is sold and its 20% parked in
// Treasury bills.
export function geminiRule(S, universe = DRUGMAKERS) {
  const ranked = universe
    .map((t) => ({ t, s: S.get(t) }))
    .filter((x) => x.s && x.s.ret6m != null)
    .sort((a, b) => b.s.ret6m - a.s.ret6m);
  const five = ranked.slice(0, 5);
  const hold = five.filter((x) => x.s.vs50 != null && x.s.vs50 > 0);
  const slid = five.filter((x) => !hold.includes(x));
  return {
    status: slid.length ? `${slid.map((x) => x.t).join(' and ')} ${slid.length === 1 ? 'is' : 'are'} sliding, so ${slid.length * 20}% sits in T-bills.` : 'All five strongest drugmakers are holding their trend.',
    holdings: hold.map((x) => ({ ticker: x.t, weight: 20, why: `${r1(x.s.ret6m)}% in 6 months, ${r1(x.s.vs50)}% above its 50 day` })),
    watch: [...slid.map((x) => ({ ticker: x.t, why: `Sold: ${r1(x.s.vs50)}% below its 50 day` })), ...ranked.slice(5, 7).map((x) => ({ ticker: x.t, why: `Next in line, ${r1(x.s.ret6m)}% in 6 months` }))],
    cash: slid.length * 20,
    cashTicker: TBILLS,
  };
}

// Claude: 25 stocks while the S&P 500 is above its 200 day average; below it,
// sell everything and hold the index fund until the market is back above.
export function claudeRule(S, universe = LARGE_CAPS) {
  const spy = S.get(INDEX);
  if (!spy || spy.vs200 == null) return { status: 'Waiting for S&P 500 history.', holdings: [], watch: [], cash: 0, regime: null };
  const riskOff = spy.vs200 < 0;
  const ranked = universe
    .map((t) => ({ t, s: S.get(t) }))
    .filter((x) => x.s && x.s.ret6m != null && x.s.vs200 != null && x.s.vs200 > 0)
    .sort((a, b) => b.s.ret6m - a.s.ret6m);
  const top = ranked.slice(0, 25);
  const line = `The S&P 500 (SPY) is ${Math.abs(r1(spy.vs200))}% ${riskOff ? 'below' : 'above'} its 200 day average.`;
  if (riskOff) {
    return {
      status: `${line} Emergency exit is on: hold the index fund until it is back above.`,
      holdings: [{ ticker: INDEX, weight: 100, why: 'Exit rule: index only until the trend recovers' }],
      watch: top.slice(0, 5).map((x) => ({ ticker: x.t, why: `Would be bought back first, ${r1(x.s.ret6m)}% in 6 months` })),
      cash: 0,
      regime: 'index',
    };
  }
  return {
    status: `${line} Stock mode: 25 strongest large caps that are in their own uptrend, 4% each.`,
    holdings: top.map((x) => ({ ticker: x.t, weight: 4, why: `${r1(x.s.ret6m)}% in 6 months` })),
    watch: [],
    cash: Math.max(0, 100 - top.length * 4),
    regime: 'stocks',
  };
}

export const STRATEGIES = [
  {
    id: 'grok', model: 'Grok', name: 'Smooth momentum, diamond hands', horizon: 'near', hold: 'One month, then rebuy the new top 10',
    rules: ['Rank S&P 500 stocks by how smoothly they rose over the past year.', 'Buy the top 10 at 10% each and hold for a month.', 'No stop loss and no early exit.'],
    result: 'Last place. Fell 30.2% from its peak (about half its money was in chip and hardware stocks), lost 7% on the worst day, then gained 16.5% in the seven trading days after the bottom.',
    run: grokRule,
  },
  {
    id: 'rsi', model: 'RSI buyer', name: 'Buy the oversold dip in an uptrend', horizon: 'near', hold: 'Up to 10 trading days',
    rules: ['Only stocks above their 200 day average (still in an uptrend).', 'Buy when the 14 day RSI drops below 35, up to five at 20% each.', 'Sell when RSI recovers above 55 or after 10 trading days. Idle money waits in T-bills.'],
    result: 'Not one of the four AIs: the post singles out an Alphaground agent called rsi-buyer as beating the S&P 500 and Nasdaq 100 through the drop without shorts. Its exact settings are not in the post; these are standard ones.',
    run: rsiRule,
  },
  {
    id: 'aurora', model: 'Aurora-R1', name: 'Pullback in an uptrend with an 8% stop', horizon: 'near', hold: 'Until the 8% stop loss is hit',
    rules: ['Only stocks above their 50 day average (the trend is up).', 'Buy when the price dips below its 20 day average, up to five at 20% each, strongest 6 month trend first. Wait 5 days before buying the same stock again.', 'Sell only when the price falls 8% below the entry price. No profit target. Idle money waits in T-bills.'],
    resultLabel: 'In the Aurora-R1 article',
    source: AURORA,
    result: 'Not from the Reddit post: an open-source trading model (Aurora-R1, by NexusTrade) wrote this rule for a single stock in its showcase example, where it averaged +24.8% against +9.4% for buy and hold over three test windows from July 2024 to November 2026. Across all 60 of its blind test prompts, though, Aurora-R1 averaged -1.35%, and no model tested beat buy and hold on average.',
    run: auroraRule,
  },
  {
    id: 'chatgpt', model: 'ChatGPT', name: 'Three sector fund rotation', horizon: 'medium', hold: 'Weeks to months, swap a fund when it stops rising',
    rules: ['Hold the three strongest S&P sector funds by 3 month return, a third each.', 'Sell a fund when it stops going up (falls below its 50 day average).', 'Keep that third in cash until another fund qualifies.'],
    result: 'First place. A third was in cash and the rest in health care and consumer staples when the market fell; it rose 0.2% on the day the market fell 3.5%. Its biggest drop was about half the market\'s.',
    run: chatgptRule,
  },
  {
    id: 'gemini', model: 'Gemini', name: 'Drugmakers with a T-bill parachute', horizon: 'medium', hold: 'Months, sell any that slide',
    rules: ['Hold the five drugmakers with the best 6 month return, 20% each.', 'Sell any that start sliding (below the 50 day average).', 'Park the money in Treasury bills (SGOV) until it can be redeployed.'],
    result: 'Second place. Sold two drugmakers that started sliding and parked the money in T-bills; lost only 0.4% on the worst day. Its biggest drop was about half the market\'s.',
    run: geminiRule,
  },
  {
    id: 'claude', model: 'Claude', name: '25 stocks with a 200 day emergency exit', horizon: 'long', hold: 'Long term, exit to the index on a broken trend',
    rules: ['While the S&P 500 is above its 200 day average, hold 25 stocks.', 'If it closes below, sell all stocks and hold an index fund.', 'Go back into stocks once the S&P 500 is above the line again.'],
    result: 'Its exit fired mid-drop, then the market bounced back above the line within two weeks and it rebought most of the same stocks at higher prices. Gained 8.2% in the rebound (Grok made 16.5%) and its biggest drop was larger than the market\'s.',
    run: claudeRule,
  },
];

// ---------- price data ----------
// One KV blob holds two years of daily closes per ticker:
// { T: { at, name, d: [day numbers], c: [closes] } }. Each request fetches up
// to FETCH_PER_REQUEST missing or stale histories. A history is stale when it
// is older than CLOSES_STALE_MS, or (for the daily after-close run) fetched
// before `staleBefore`.
export async function loadCloses(env, universe = UNIVERSE, now = Date.now(), fetcher = fetchChart, staleBefore = 0) {
  const blob = (await env.CACHE.get(CLOSES_KEY, 'json').catch(() => null)) || {};
  const missing = universe.filter((t) => !blob[t]);
  const isStale = (t) => now - blob[t].at > CLOSES_STALE_MS || blob[t].at < staleBefore;
  const stale = universe.filter((t) => blob[t] && isStale(t)).sort((a, b) => blob[a].at - blob[b].at);
  const todo = [...missing, ...stale].slice(0, FETCH_PER_REQUEST);
  if (todo.length) {
    const got = await pool(todo, 6, async (t) => {
      const r = await fetcher(t, RANGE);
      return { t, name: r.meta && r.meta.name, d: r.bars.map((b) => Math.floor(b.t / 86400)), c: r.bars.map((b) => +b.c.toFixed(4)) };
    });
    let changed = false;
    for (const g of got) {
      if (!g || g.error || !g.c || g.c.length < 30) continue;
      blob[g.t] = { at: now, name: g.name || null, d: g.d, c: g.c };
      changed = true;
    }
    if (changed) await env.CACHE.put(CLOSES_KEY, JSON.stringify(blob), { expirationTtl: 14 * 86400 }).catch(() => {});
  }
  const pending = universe.filter((t) => !blob[t]).length;
  const staleLeft = universe.filter((t) => blob[t] && isStale(t)).length;
  return { blob, pending, staleLeft };
}

// ---------- fast indicators for the day by day replay ----------
// Wilder RSI at every index, equal to rsi(c.slice(0, i + 1)).
export function rsiSeries(c, n = 14) {
  const out = new Array(c.length).fill(null);
  if (c.length < n + 1) return out;
  let ag = 0, al = 0;
  for (let i = 1; i <= n; i++) {
    const d = c[i] - c[i - 1];
    if (d >= 0) ag += d;
    else al -= d;
  }
  ag /= n;
  al /= n;
  out[n] = al === 0 ? 100 : 100 - 100 / (1 + ag / al);
  for (let i = n + 1; i < c.length; i++) {
    const d = c[i] - c[i - 1];
    ag = (ag * (n - 1) + Math.max(d, 0)) / n;
    al = (al * (n - 1) + Math.max(-d, 0)) / n;
    out[i] = al === 0 ? 100 : 100 - 100 / (1 + ag / al);
  }
  return out;
}

export function prep(entry) {
  const c = entry.c;
  const ps = [0];
  for (const x of c) ps.push(ps[ps.length - 1] + x);
  return { c, d: entry.d || c.map((_, i) => i), ps, rsi: rsiSeries(c), name: entry.name || null };
}

// Last index at or before day D (binary search), or -1.
export function idxAt(P, D) {
  let lo = 0, hi = P.d.length - 1, ans = -1;
  while (lo <= hi) {
    const m = (lo + hi) >> 1;
    if (P.d[m] <= D) {
      ans = m;
      lo = m + 1;
    } else hi = m - 1;
  }
  return ans;
}

// The same fields as stats(), as of index k, in constant time (smoothness on request).
export function statsAt(P, k, withSmooth = false) {
  if (k < 29) return null;
  const c = P.c, price = c[k];
  const sma = (n) => (k + 1 >= n ? (P.ps[k + 1] - P.ps[k + 1 - n]) / n : null);
  const ret = (n) => (k >= n ? (price / c[k - n] - 1) * 100 : null);
  const s20 = sma(20), s50 = sma(50), s200 = sma(200);
  return {
    price,
    change1d: ret(1),
    ret1m: ret(21),
    ret3m: ret(63),
    ret6m: ret(126),
    ret1y: ret(252),
    sma50: s50,
    sma200: s200,
    vs20: s20 ? (price / s20 - 1) * 100 : null,
    vs50: s50 ? (price / s50 - 1) * 100 : null,
    vs200: s200 ? (price / s200 - 1) * 100 : null,
    rsi: P.rsi[k],
    smooth: withSmooth ? smoothness(c.slice(Math.max(0, k - 251), k + 1)) : null,
  };
}

const dayIso = (D) => new Date(D * 864e5).toISOString().slice(0, 10);
const isoDay = (s) => Math.floor(Date.parse(`${s}T00:00:00Z`) / 864e5);

// ---------- replay ----------
// Runs every rule on each trading day from TRACK_START to the latest close,
// as if it had been running live: Grok rebuys its list every GROK_HOLD_DAYS
// trading days and holds in between; the RSI buyer keeps each position until
// RSI recovers above RSI_EXIT or RSI_MAX_DAYS pass; the others follow their
// rule each day. Paper returns use daily closes, target weights and no costs.
export function replay(P, start = TRACK_START) {
  const spyP = P[INDEX];
  if (!spyP) return null;
  const s0 = isoDay(start);
  const cal = spyP.d.filter((D) => D >= s0);
  if (!cal.length) return null;
  const tickers = Object.keys(P);
  const out = { days: cal.map(dayIso), nav: {}, spy: [], changes: {}, holdings: {}, prevHoldings: {}, rsiPos: [], grokSince: null };
  const ids = STRATEGIES.map((s) => s.id);
  for (const id of ids) {
    out.nav[id] = [100];
    out.changes[id] = [];
  }
  let grok = null, grokAt = -Infinity;
  let rsiPos = []; // { t, at (calendar index), rsiIn }
  let auroraPos = []; // { t, at, entry }
  const auroraLastBuy = new Map(); // ticker -> calendar index of its last buy
  let prev = null; // holdings per strategy on the previous day: { id: { list: [{ticker, weight}], cash, cashTicker } }
  let prevK = null;
  const spy0 = spyP.c[idxAt(spyP, cal[0])];
  for (let i = 0; i < cal.length; i++) {
    const D = cal[i];
    const K = {};
    for (const t of tickers) K[t] = idxAt(P[t], D);
    const px = (t, ks) => (ks[t] >= 0 ? P[t].c[ks[t]] : null);
    // Returns from yesterday's holdings.
    if (prev) {
      for (const id of ids) {
        const h = prev[id];
        let r = 0;
        for (const x of h.list) {
          const a = px(x.ticker, prevK), b = px(x.ticker, K);
          if (a && b) r += (x.weight / 100) * (b / a - 1);
        }
        if (h.cash && h.cashTicker) {
          const a = px(h.cashTicker, prevK), b = px(h.cashTicker, K);
          if (a && b) r += (h.cash / 100) * (b / a - 1);
        }
        const nav = out.nav[id];
        nav.push(nav[nav.length - 1] * (1 + r));
      }
    }
    out.spy.push((px(INDEX, K) / spy0) * 100);
    // Today's holdings.
    const S = new Map();
    for (const t of tickers) if (K[t] >= 0) S.set(t, statsAt(P[t], K[t]));
    const now = {};
    for (const st of STRATEGIES) {
      if (st.id === 'grok') {
        if (!grok || i - grokAt >= GROK_HOLD_DAYS) {
          const SS = new Map(LARGE_CAPS.filter((t) => K[t] >= 0).map((t) => [t, statsAt(P[t], K[t], true)]));
          grok = grokRule(SS).holdings.map((h) => ({ ticker: h.ticker, weight: h.weight }));
          grokAt = i;
        }
        now.grok = { list: grok, cash: 0 };
      } else if (st.id === 'rsi') {
        rsiPos = rsiPos.filter((p) => {
          const s = S.get(p.t);
          return s && s.rsi != null && s.rsi <= RSI_EXIT && i - p.at < RSI_MAX_DAYS;
        });
        const hits = rsiRule(S).holdings.map((h) => h.ticker).filter((t) => !rsiPos.some((p) => p.t === t));
        for (const t of hits) if (rsiPos.length < 5) rsiPos.push({ t, at: i, rsiIn: S.get(t).rsi });
        now.rsi = { list: rsiPos.map((p) => ({ ticker: p.t, weight: 20 })), cash: 100 - rsiPos.length * 20, cashTicker: TBILLS };
      } else if (st.id === 'aurora') {
        // Stops first (a stock stopped out today is not rebought today), then
        // fill open slots with today's signals, 5 days apart per stock.
        const stopped = new Set();
        auroraPos = auroraPos.filter((p) => {
          const s = S.get(p.t);
          if (s && s.price < p.entry * AURORA_STOP) {
            stopped.add(p.t);
            return false;
          }
          return true;
        });
        for (const { t, s } of auroraSignals(S)) {
          if (auroraPos.length >= 5) break;
          if (stopped.has(t) || auroraPos.some((p) => p.t === t) || i - (auroraLastBuy.get(t) ?? -Infinity) < AURORA_WAIT_DAYS) continue;
          auroraPos.push({ t, at: i, entry: s.price });
          auroraLastBuy.set(t, i);
        }
        now.aurora = { list: auroraPos.map((p) => ({ ticker: p.t, weight: 20 })), cash: 100 - auroraPos.length * 20, cashTicker: TBILLS };
      } else {
        const r = st.run(S);
        now[st.id] = { list: r.holdings.map((h) => ({ ticker: h.ticker, weight: h.weight })), cash: r.cash || 0, cashTicker: r.cashTicker || null };
      }
      if (prev) {
        const was = new Set(prev[st.id].list.map((x) => x.ticker)), is = new Set(now[st.id].list.map((x) => x.ticker));
        const buys = [...is].filter((t) => !was.has(t)), sells = [...was].filter((t) => !is.has(t));
        if (buys.length || sells.length) out.changes[st.id].push({ day: dayIso(D), buys, sells });
      }
    }
    if (i === cal.length - 1) out.prevHoldings = prev || now;
    prev = now;
    prevK = K;
  }
  out.holdings = prev;
  out.rsiPos = rsiPos.map((p) => ({ ...p, day: out.days[p.at], daysHeld: cal.length - 1 - p.at }));
  out.auroraPos = auroraPos.map((p) => ({ ...p, day: out.days[p.at], daysHeld: cal.length - 1 - p.at }));
  out.grokSince = out.days[grokAt] || null;
  out.grokNext = Math.max(0, GROK_HOLD_DAYS - (cal.length - 1 - grokAt));
  return out;
}

// Since-start summary for one NAV series (starts at 100).
export function trackStats(nav) {
  if (!nav || !nav.length) return null;
  let worstDay = 0;
  for (let i = 1; i < nav.length; i++) worstDay = Math.min(worstDay, (nav[i] / nav[i - 1] - 1) * 100);
  return { ret: r1(nav[nav.length - 1] - 100, 2), maxDD: r1(maxDrawdown(nav), 1), worstDay: r1(worstDay, 1), today: nav.length > 1 ? r1((nav[nav.length - 1] / nav[nav.length - 2] - 1) * 100, 2) : null };
}

// Past-year backtest: the replay started BACKTEST_DAYS trading days ago (the
// 200 day average needs the year before it, which the two-year history has).
export function backtest(P, days = BACKTEST_DAYS) {
  const spyP = P[INDEX];
  if (!spyP || spyP.d.length < days + 200) return null;
  const R = replay(P, dayIso(spyP.d[spyP.d.length - 1 - days]));
  if (!R) return null;
  const strategies = {};
  for (const id of Object.keys(R.nav)) strategies[id] = { ...trackStats(R.nav[id]), nav: R.nav[id].map((x) => r1(x, 2)) };
  return { start: R.days[0], end: R.days[R.days.length - 1], days: R.days, spy: R.spy.map((x) => r1(x, 2)), spyStats: trackStats(R.spy), strategies };
}

// Open market insider purchases (Form 4 code P at a real price) in the last
// INSIDER_WINDOW_DAYS. Grants (A), exercises and conversions (M) and $0
// transactions never count; 10b5-1 plan buys are flagged.
export async function insiderBuys(env, tickers, days = INSIDER_WINDOW_DAYS) {
  const out = new Map();
  if (!env.DB || !tickers.length) return out;
  const marks = tickers.map(() => '?').join(',');
  const r = await env.DB.prepare(
    `SELECT ticker, COUNT(DISTINCT accession || owner_cik) AS buys, COUNT(DISTINCT owner_cik) AS buyers, SUM(value) AS value,
       SUM(CASE WHEN plan_10b5 = 1 THEN 1 ELSE 0 END) AS plan_rows, MAX(tx_date) AS last
     FROM insider_tx WHERE code = 'P' AND price > 0 AND value > 0 AND tx_date >= ? AND ticker IN (${marks})
     GROUP BY ticker`
  )
    .bind(daysAgo(days), ...tickers)
    .all();
  for (const x of r.results || []) out.set(x.ticker, { buys: x.buys || 0, buyers: x.buyers || 0, value: x.value || 0, plan10b5: (x.plan_rows || 0) > 0, last: x.last || null });
  return out;
}

const liveOf = (s, name) =>
  s ? { name: name || null, price: r1(s.price, 2), change1d: r1(s.change1d, 2), ret1m: r1(s.ret1m), ret3m: r1(s.ret3m), ret1y: r1(s.ret1y), rsi: r1(s.rsi, 0), vs200: r1(s.vs200) } : { name: name || null };
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const fmtD = (iso) => (iso ? `${MON[Number(iso.slice(5, 7)) - 1]} ${Number(iso.slice(8, 10))}` : '');

// Runs every rule on the latest closes and the replay, and attaches live
// numbers, today's changes and the track record since TRACK_START.
export function runStrategies(blob) {
  const P = {};
  for (const [t, v] of Object.entries(blob)) if (v && v.c && v.c.length >= 30) P[t] = prep(v);
  const S = new Map(Object.entries(P).map(([t, p]) => [t, statsAt(p, p.c.length - 1, true)]));
  const R = replay(P);
  const spyTrack = R ? trackStats(R.spy) : null;
  return {
    P,
    replay: R,
    spyTrack,
    strategies: STRATEGIES.map(({ run, ...st }) => {
      const r = run(S);
      const dec = (x) => ({ ...x, ...liveOf(S.get(x.ticker), (blob[x.ticker] || {}).name) });
      let holdings = r.holdings, status = r.status, cash = r.cash || 0;
      // Grok and the RSI buyer hold between signals, so today's book comes from the replay.
      if (R && st.id === 'grok') {
        holdings = R.holdings.grok.list.map((h) => {
          const s = S.get(h.ticker);
          return { ...h, why: s && s.smooth ? `Trend ${r1(s.smooth.annual, 0)}% a year, smoothness ${r1(s.smooth.r2 * 100, 0)}%` : '' };
        });
        status = `Bought ${fmtD(R.grokSince)} and held. Next rebuy in ${R.grokNext} trading day${R.grokNext === 1 ? '' : 's'}; today's top 10 would be the list below plus next in line.`;
      }
      if (R && st.id === 'rsi') {
        holdings = R.rsiPos.map((p) => {
          const s = S.get(p.t);
          return { ticker: p.t, weight: 20, why: `Bought ${fmtD(p.day)} at RSI ${r1(p.rsiIn, 0)}, now ${s ? r1(s.rsi, 0) : 'n/a'}. Sells above ${RSI_EXIT} or after ${RSI_MAX_DAYS - p.daysHeld} more day${RSI_MAX_DAYS - p.daysHeld === 1 ? '' : 's'}` };
        });
        cash = 100 - holdings.length * 20;
        status = holdings.length ? `${holdings.length} open position${holdings.length === 1 ? '' : 's'}. ${r.status}` : r.status;
      }
      if (R && st.id === 'aurora') {
        holdings = R.auroraPos.map((p) => {
          const s = S.get(p.t);
          const from = s ? r1((s.price / p.entry - 1) * 100) : null;
          return { ticker: p.t, weight: 20, why: `Bought ${fmtD(p.day)} at $${r1(p.entry, 2)}${from == null ? '' : `, ${from > 0 ? '+' : ''}${from}% since`}. Stop at $${r1(p.entry * AURORA_STOP, 2)}` };
        });
        cash = 100 - holdings.length * 20;
        status = holdings.length ? `${holdings.length} open position${holdings.length === 1 ? '' : 's'}${holdings.length === 5 ? ', all slots full until a stop is hit' : ''}. ${r.status}` : r.status;
      }
      const ch = R ? R.changes[st.id] : [];
      const last = ch[ch.length - 1] || null;
      const today = R && last && last.day === R.days[R.days.length - 1] ? last : null;
      return {
        ...st,
        status,
        regime: r.regime || null,
        cash,
        cashTicker: r.cashTicker || (st.id === 'rsi' ? TBILLS : null),
        holdings: holdings.map(dec),
        watch: (r.watch || []).filter((w) => !holdings.some((h) => h.ticker === w.ticker)).map(dec),
        changes: { today, last, recent: ch.slice(-5).reverse(), count: ch.length },
        track: R ? { ...trackStats(R.nav[st.id]), nav: R.nav[st.id].map((x) => r1(x, 2)) } : null,
      };
    }),
  };
}

// Tickers held by two or more strategies today.
export function overlap(strategies) {
  const m = new Map();
  for (const s of strategies) for (const h of s.holdings) {
    if (h.ticker === INDEX || h.ticker === TBILLS) continue;
    if (!m.has(h.ticker)) m.set(h.ticker, { ticker: h.ticker, name: h.name, by: [] });
    m.get(h.ticker).by.push(s.model);
  }
  return [...m.values()].filter((x) => x.by.length >= 2).sort((a, b) => b.by.length - a.by.length || a.ticker.localeCompare(b.ticker));
}

export async function buildAiPicks(env, opts = {}) {
  const { blob, pending, staleLeft } = await loadCloses(env, UNIVERSE, opts.now, opts.fetcher, opts.staleBefore || 0);
  const { strategies, replay: R, spyTrack, P } = runStrategies(blob);
  // Reuse the saved backtest while it ends on the same close; rebuild it after
  // a new close (or when the after-close run has every fresh price).
  let bt = opts.freshBacktest ? null : await env.CACHE.get(BACKTEST_KEY, 'json').catch(() => null);
  if (!bt || !R || bt.end !== R.days[R.days.length - 1]) {
    bt = backtest(P);
    if (bt && !pending) await env.CACHE.put(BACKTEST_KEY, JSON.stringify(bt), { expirationTtl: 4 * 86400 }).catch(() => {});
  }
  const held = [...new Set(strategies.flatMap((s) => [...s.holdings, ...s.watch].map((h) => h.ticker)))];
  const insR = await settle(insiderBuys(env, held));
  const ins = (insR.ok && insR.value) || new Map();
  for (const s of strategies) for (const h of [...s.holdings, ...s.watch]) h.insider = ins.get(h.ticker) || null;
  const spy = stats(blob[INDEX]);
  return {
    post: POST,
    horizons: HORIZONS,
    strategies,
    overlap: overlap(strategies),
    market: spy ? { price: r1(spy.price, 2), vs200: r1(spy.vs200), sma200: r1(spy.sma200, 2), ret1m: r1(spy.ret1m), drawdown1y: r1(maxDrawdown(blob[INDEX].c.slice(-252))) } : null,
    track: R ? { start: R.days[0], end: R.days[R.days.length - 1], days: R.days, spy: R.spy.map((x) => r1(x, 2)), spyStats: spyTrack } : null,
    backtest: bt,
    budget: POST.budget,
    four: FOUR,
    insiderDays: INSIDER_WINDOW_DAYS,
    universe: { stocks: LARGE_CAPS.length, funds: Object.keys(SECTOR_FUNDS).length, drugmakers: DRUGMAKERS.length },
    pending,
    staleLeft,
    pricesAsOf: Object.values(blob).reduce((m, v) => Math.max(m, v.at || 0), 0) || null,
    updated: new Date(opts.now || Date.now()).toISOString(),
  };
}

// The daily after-close run (from the 10 minute cron, see cronJobsAt):
// refetches every history taken before today's close, a batch per run, and
// saves the rebuilt page so it is fresh without a visitor.
export function closeCutoff(now = Date.now()) {
  const d = new Date(now);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), CLOSE_UTC_H, CLOSE_UTC_M);
}
export async function runAiPicksJob(env, opts = {}) {
  const now = opts.now || Date.now();
  const cutoff = closeCutoff(now);
  const after = now >= cutoff;
  const d = await buildAiPicks(env, { ...opts, now, staleBefore: after ? cutoff : 0 });
  // The last batch of the day: rebuild the backtest on the final closes.
  if (after && !d.staleLeft && !d.pending && !opts.freshBacktest) {
    const bt = await env.CACHE.get(BACKTEST_KEY, 'json').catch(() => null);
    if (!bt || bt.builtAfterClose !== d.track?.end) {
      const P = {};
      const blob = (await env.CACHE.get(CLOSES_KEY, 'json').catch(() => null)) || {};
      for (const [t, v] of Object.entries(blob)) if (v && v.c && v.c.length >= 30) P[t] = prep(v);
      const fresh = backtest(P);
      if (fresh) {
        fresh.builtAfterClose = d.track?.end || null;
        d.backtest = fresh;
        await env.CACHE.put(BACKTEST_KEY, JSON.stringify(fresh), { expirationTtl: 4 * 86400 }).catch(() => {});
      }
    }
  }
  await savePicks(env, d);
  return { pending: d.pending, staleLeft: d.staleLeft, end: d.track && d.track.end };
}
