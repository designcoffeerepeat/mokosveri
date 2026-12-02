// Home page sidebar for visitors who are not logged in: market benchmarks
// (index futures, the VIX, bitcoin) plus a handful of stocks in the news,
// picked from the market news and buzz boards the home page already builds.
// Read only from caches (KV for the boards, the D1 live quote cache for prices),
// so a logged out visitor never starts a feed rebuild from here.
import { json, cleanTicker } from './util.js';
import { liveQuotes, refreshSeconds, marketLabel } from './sources/live.js';
import { NEWS_KEY } from './marketnews.js';
import { SKIP } from './buzz.js';

export const BENCHMARKS = [
  { ticker: 'NQ=F', name: 'Nasdaq 100 futures' },
  { ticker: 'ES=F', name: 'S&P 500 futures' },
  { ticker: 'YM=F', name: 'Dow futures' },
  { ticker: 'RTY=F', name: 'Russell 2000 futures' },
  { ticker: 'VIX', name: 'Volatility index' },
  { ticker: 'BTC-USD', name: 'Bitcoin' },
];
export const NEWS_MAX = 8;
// Broad funds and index names that show up in headlines and chatter but are
// not "a stock in the news".
const NOT_A_STOCK = new Set([...SKIP, 'SPX', 'NDX', 'VIX', 'TLT', 'GLD', 'SLV', 'USO', 'SQQQ', 'TQQQ', 'UVXY', 'SOXL', 'ARKK', 'XLE', 'XLF', 'XLK', 'SMH', 'HYG', 'IBIT', 'NYSE', 'NASDAQ']);

const BUZZ_KEY = 'buzz:v1';
const PICKS_KEY = 'homedef:picks:v1';

// In the news, in order of how strongly: named in a top headline (news, then
// analyst calls), a jump in Reddit mentions, trending on StockTwits, then the
// buzz board's most talked about names. Each pick keeps one short reason.
export function pickNewsTickers(news, buzz, max = NEWS_MAX) {
  const out = new Map();
  const add = (t, why) => {
    t = cleanTicker(t);
    if (!t || t.includes('=') || t.startsWith('^') || NOT_A_STOCK.has(t) || out.has(t) || out.size >= max) return;
    out.set(t, why);
  };
  const n = news || {};
  for (const h of (n.news || []).slice(0, 30)) for (const t of h.tickers || []) add(t, 'In the headlines');
  for (const h of (n.analyst || []).slice(0, 20)) for (const t of h.tickers || []) add(t, 'Analyst call');
  for (const s of (n.spikes || []).slice(0, 6)) add(s.ticker, 'Reddit mentions jumping');
  for (const s of (n.trending || []).slice(0, 6)) add(s.ticker, 'Trending on StockTwits');
  const b = buzz || {};
  for (const r of (b.mostTalked || []).slice(0, 10)) add(r.ticker, 'Most talked about');
  for (const r of (b.all || []).slice(0, 20)) add(r.ticker, (r.reasons && r.reasons[0]) || 'In the buzz');
  return [...out].map(([ticker, why]) => ({ ticker, why }));
}

async function newsPicks(env) {
  const hit = await env.CACHE.get(PICKS_KEY, 'json').catch(() => null);
  if (hit && hit.length) return hit;
  const [news, buzz] = await Promise.all([env.CACHE.get(NEWS_KEY, 'json').catch(() => null), env.CACHE.get(BUZZ_KEY, 'json').catch(() => null)]);
  const picks = pickNewsTickers(news, buzz);
  // Only keep a full list; an empty one means the boards are still building.
  if (picks.length) await env.CACHE.put(PICKS_KEY, JSON.stringify(picks), { expirationTtl: 900 }).catch(() => {});
  return picks;
}

const row = (base, q) => (q ? { ...base, name: base.name || q.name, price: q.price, change1d: q.change1d, ext: q.ext || null } : { ...base });

export async function homeDefault(env) {
  const picks = await newsPicks(env);
  const tickers = [...BENCHMARKS.map((b) => b.ticker), ...picks.map((p) => p.ticker)];
  const live = await liveQuotes(env, tickers).catch(() => new Map());
  return {
    groups: [
      { id: 'markets', name: 'Markets', items: BENCHMARKS.map((b) => row(b, live.get(b.ticker))) },
      // A headline can name something with no quote (a private company, a typo): drop it.
      { id: 'news', name: 'In the news', items: picks.filter((p) => live.has(p.ticker)).map((p) => row(p, live.get(p.ticker))) },
    ],
    refreshSec: Math.max(30, refreshSeconds(live)),
    market: marketLabel(live),
    at: Date.now(),
  };
}

// GET /api/homedefault. Answers from the edge cache for 15 seconds so many
// logged out visitors polling at once cost one quote lookup.
export async function handleHomeDefault(request, env, ctx) {
  const cache = typeof caches !== 'undefined' ? caches.default : null;
  const key = new Request(new URL('/api/homedefault', request.url).toString());
  if (cache) {
    const hit = await cache.match(key).catch(() => null);
    if (hit) return hit;
  }
  const d = await homeDefault(env);
  const res = json(d, 200, { 'cache-control': 'public, max-age=15' });
  if (cache) ctx.waitUntil(cache.put(key, res.clone()).catch(() => {}));
  return res;
}
