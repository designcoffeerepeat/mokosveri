// YOLO page stock list: every scored stock with its Pro desk score, ordered
// by popularity, so the chips and the "all stocks" grid can be colored
// without building any new reports. Reads desk_scores (kept fresh by the
// hourly desk scan) and the buzz list's Reddit mentions, both already stored.
// Kept 10 minutes in the D1 cache table.
import { UNIVERSE, BOARD_KEEP_MS } from './desk/board.js';
import { cached } from './util.js';

// Names everyday investors look up most, in rough order. Used after live
// Reddit mentions and before company size.
export const POPULAR = [
  'NVDA', 'TSLA', 'AAPL', 'PLTR', 'AMZN', 'MSFT', 'AMD', 'META', 'GOOGL', 'SPY', 'QQQ', 'NFLX', 'AVGO', 'COIN', 'MSTR', 'SOFI', 'HOOD', 'GME',
  'INTC', 'RDDT', 'SMCI', 'MU', 'ARM', 'RIVN', 'LCID', 'IONQ', 'RKLB', 'ASTS', 'HIMS', 'DIS', 'BA', 'UBER', 'SHOP', 'CRWD', 'SNOW', 'JPM', 'V',
  'COST', 'WMT', 'KO', 'PEP', 'MCD', 'SBUX', 'NKE', 'MARA', 'RIOT', 'DKNG', 'ABNB', 'PYPL', 'XOM', 'LLY', 'UNH', 'ORCL', 'CRM', 'ADBE', 'QCOM',
  'DIA', 'IWM',
];
export const FUNDS = { SPY: 'S&P 500 fund', QQQ: 'Nasdaq 100 fund', DIA: 'Dow Jones fund', IWM: 'Small caps fund' };

const newHigh = (c) => {
  const m3 = c && c.ranges && (c.ranges[90] || c.ranges['90']);
  return !!(m3 && typeof m3.offHighPct === 'number' && m3.offHighPct >= -1);
};

export function shapeYoloList(rows, buzz, now = Date.now()) {
  const mentions = new Map();
  for (const b of (buzz && buzz.all) || []) if (b && b.ticker && b.mentions > 0) mentions.set(b.ticker, b.mentions);
  const items = new Map();
  for (const r of rows || []) {
    if (!r || r.tier === 'none' || !(now - r.updated_at < BOARD_KEEP_MS)) continue;
    let c = {};
    try {
      c = JSON.parse(r.card || '{}');
    } catch {}
    items.set(r.ticker, { ticker: r.ticker, name: c.name || '', score: r.score, price: c.price ?? null, change1d: c.change1d ?? null, cap: r.market_cap || null, newHigh: newHigh(c), updatedAt: r.updated_at });
  }
  for (const t of [...POPULAR, ...UNIVERSE]) if (!items.has(t)) items.set(t, { ticker: t, name: FUNDS[t] || '', score: null, price: null, change1d: null, cap: null, newHigh: false, updatedAt: null });
  const pop = new Map(POPULAR.map((t, i) => [t, i]));
  const list = [...items.values()].map((x) => ({ ...x, mentions: mentions.get(x.ticker) || null }));
  list.sort((a, b) => {
    const am = a.mentions || 0;
    const bm = b.mentions || 0;
    if (am >= 50 || bm >= 50) {
      if (am !== bm) return bm - am;
    }
    const ap = pop.has(a.ticker) ? pop.get(a.ticker) : 1e6;
    const bp = pop.has(b.ticker) ? pop.get(b.ticker) : 1e6;
    if (ap !== bp) return ap - bp;
    return (b.cap || 0) - (a.cap || 0) || a.ticker.localeCompare(b.ticker);
  });
  return { items: list, scored: list.filter((x) => x.score != null).length, asOf: new Date(now).toISOString() };
}

export async function yoloList(env) {
  return cached(env, 'yolo:list:v1', 600, async () => {
    const r = await env.DB.prepare('SELECT ticker, score, tier, market_cap, card, updated_at FROM desk_scores').all();
    const buzz = await env.CACHE.get('buzz:v1', 'json').catch(() => null);
    return shapeYoloList(r.results || [], buzz);
  });
}
