// AI strategies page (#/ai-picks). A Reddit post asked ChatGPT, Claude, Gemini
// and Grok how to beat the S&P 500 with $100k using fixed rules, then ran each
// rule as a trading agent. The post describes the rules (its holdings were
// only in images), so this module runs each rule on live prices to name the
// exact stocks and funds it would hold today, grouped by time horizon, with
// SEC Form 4 insider buying (code P only) for each pick.
import { daysAgo, settle, pool } from './util.js';
import { fetchChart } from './sources/yahoo.js';
import { rsi } from './analysis/technicals.js';

export const AIPICKS_KEY = 'aipicks:v2';
export const CLOSES_KEY = 'aipicks:closes:v1';
export const RESULT_TTL_MS = 20 * 60e3; // rebuild the picks at most every 20 minutes
export const CLOSES_STALE_MS = 3 * 3600e3; // refetch a price history after 3 hours
export const FETCH_PER_REQUEST = 18; // Yahoo fetches per call (Workers Free allows 50 subrequests)
export const INSIDER_WINDOW_DAYS = 90;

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
const r1 = (x, d = 1) => (x == null || !isFinite(x) ? null : +x.toFixed(d));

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
  const s50 = smaN(c, 50), s200 = smaN(c, 200);
  return {
    price,
    change1d: retN(c, 1),
    ret1m: retN(c, 21),
    ret3m: retN(c, 63),
    ret6m: retN(c, 126),
    ret1y: c.length > 250 ? retN(c, c.length - 1) : null,
    sma50: s50,
    sma200: s200,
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
// One KV blob holds a year of closes per ticker: { T: { at, name, c: [...] } }.
// Each request fetches up to FETCH_PER_REQUEST missing or stale histories.
export async function loadCloses(env, universe = UNIVERSE, now = Date.now(), fetcher = fetchChart) {
  const blob = (await env.CACHE.get(CLOSES_KEY, 'json').catch(() => null)) || {};
  const missing = universe.filter((t) => !blob[t]);
  const stale = universe.filter((t) => blob[t] && now - blob[t].at > CLOSES_STALE_MS).sort((a, b) => blob[a].at - blob[b].at);
  const todo = [...missing, ...stale].slice(0, FETCH_PER_REQUEST);
  if (todo.length) {
    const got = await pool(todo, 6, async (t) => {
      const r = await fetcher(t, '1y');
      return { t, name: r.meta && r.meta.name, c: r.bars.map((b) => +b.c.toFixed(4)) };
    });
    let changed = false;
    for (const g of got) {
      if (!g || g.error || !g.c || g.c.length < 30) continue;
      blob[g.t] = { at: now, name: g.name || null, c: g.c };
      changed = true;
    }
    if (changed) await env.CACHE.put(CLOSES_KEY, JSON.stringify(blob), { expirationTtl: 7 * 86400 }).catch(() => {});
  }
  const pending = universe.filter((t) => !blob[t]).length;
  return { blob, pending };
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

// Runs every rule on the closes and attaches live numbers and insider buys.
export function runStrategies(blob) {
  const S = new Map(Object.entries(blob).map(([t, v]) => [t, stats(v)]));
  return STRATEGIES.map(({ run, ...st }) => {
    const r = run(S);
    const dec = (x) => ({ ...x, ...liveOf(S.get(x.ticker), (blob[x.ticker] || {}).name) });
    return { ...st, status: r.status, regime: r.regime || null, cash: r.cash || 0, cashTicker: r.cashTicker || (st.id === 'rsi' ? TBILLS : null), holdings: r.holdings.map(dec), watch: (r.watch || []).map(dec) };
  });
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
  const { blob, pending } = await loadCloses(env, UNIVERSE, opts.now, opts.fetcher);
  const strategies = runStrategies(blob);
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
    market: spy ? { price: r1(spy.price, 2), vs200: r1(spy.vs200), sma200: r1(spy.sma200, 2), ret1m: r1(spy.ret1m), drawdown1y: r1(maxDrawdown(blob[INDEX].c)) } : null,
    insiderDays: INSIDER_WINDOW_DAYS,
    universe: { stocks: LARGE_CAPS.length, funds: Object.keys(SECTOR_FUNDS).length, drugmakers: DRUGMAKERS.length },
    pending,
    pricesAsOf: Object.values(blob).reduce((m, v) => Math.max(m, v.at || 0), 0) || null,
    updated: new Date(opts.now || Date.now()).toISOString(),
  };
}
