// "Green right now": mid and large cap stocks ($2B+) whose Pro desk Composite
// Signal Score is 65 or more. Every desk report build saves a score row
// (desk_scores, migration 0014). A fixed universe of liquid US stocks is kept
// fresh by the page (it refreshes the stalest few per visit, each in its own
// request) and by an hourly cron step, so the list covers more than the
// names people happen to open.
import { analyzeTicker } from '../analyze.js';
import { buildDeskReport, cardOf } from './report.js';

export const MIN_CAP = 2e9;
export const MID_CAP_MAX = 10e9;
export const BOARD_FRESH_MS = 12 * 3600e3; // refresh rows older than this
export const BOARD_KEEP_MS = 4 * 86400e3; // hide rows older than this
const AN_FRESH_MS = 15 * 60e3;
const AN_STALE_MS = 6 * 3600e3;

// Liquid US stocks across sectors. Market cap is checked live from each
// report, so a name that drops under $2B simply stays off the list.
export const UNIVERSE = [
  // mega and large caps
  'AAPL', 'MSFT', 'NVDA', 'AMZN', 'GOOGL', 'META', 'AVGO', 'TSLA', 'JPM', 'V', 'MA', 'LLY', 'UNH', 'XOM', 'CVX', 'JNJ', 'PG', 'HD', 'COST', 'WMT',
  'ABBV', 'MRK', 'PEP', 'KO', 'ORCL', 'CRM', 'ADBE', 'AMD', 'NFLX', 'INTC', 'CSCO', 'QCOM', 'TXN', 'MU', 'AMAT', 'LRCX', 'KLAC', 'PANW', 'CRWD', 'SNOW',
  'NOW', 'UBER', 'ABNB', 'SHOP', 'PLTR', 'COIN', 'BAC', 'WFC', 'GS', 'MS', 'C', 'SCHW', 'BLK', 'AXP', 'CAT', 'DE', 'GE', 'HON', 'LMT', 'RTX',
  'BA', 'UPS', 'FDX', 'NKE', 'SBUX', 'MCD', 'DIS', 'CMCSA', 'T', 'VZ', 'TMUS', 'PFE', 'AMGN', 'GILD', 'ISRG', 'TMO', 'DHR', 'MDT', 'SYK', 'VRTX',
  'REGN', 'BMY', 'CVS', 'CI', 'ELV', 'NEE', 'DUK', 'SO', 'COP', 'SLB', 'EOG', 'OXY', 'LIN', 'SHW', 'FCX', 'NEM', 'APP', 'ARM', 'MSTR', 'AXON',
  'VST', 'CEG', 'ANET', 'DELL', 'SMCI', 'TTD', 'DDOG', 'NET', 'ZS', 'MDB', 'RDDT', 'HOOD', 'CVNA', 'DASH', 'SPOT', 'LULU', 'ULTA', 'BBY', 'RCL', 'CCL',
  'DAL', 'UAL', 'MAR', 'HLT', 'TGT', 'LOW', 'TJX', 'ROST', 'CMG', 'YUM',
  // mid caps
  'SOFI', 'AFRM', 'DKNG', 'ROKU', 'ETSY', 'CELH', 'ELF', 'ONON', 'CROX', 'WING', 'CAVA', 'TOST', 'PATH', 'U', 'RIVN', 'LCID', 'CHWY', 'PINS', 'SNAP', 'LYFT',
  'DOCU', 'ZM', 'OKTA', 'TWLO', 'ENPH', 'FSLR', 'AAL', 'NCLH', 'MGM', 'WYNN', 'LVS', 'CZR', 'HAS', 'MAT', 'GAP', 'ANF', 'URBN', 'AEO', 'RH', 'W',
  'MARA', 'RIOT', 'IONQ', 'RKLB', 'ASTS', 'HIMS', 'DUOL', 'FIVE', 'BJ', 'GME',
];

export async function saveBoardRow(env, r) {
  if (!env.DB || !r || r.type !== 'Stock' || !r.signal) return;
  await env.DB.prepare('INSERT OR REPLACE INTO desk_scores (ticker, score, tier, market_cap, card, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(r.ticker, r.signal.score, r.signal.tier, r.marketCap ?? null, JSON.stringify({ ...cardOf(r), marketCap: r.marketCap ?? null, sector: r.sector || null }), Date.now())
    .run();
}

export const capBand = (cap) => (!(cap >= MIN_CAP) ? null : cap < MID_CAP_MAX ? 'Mid' : 'Large');

// Rows for the page plus which universe names to refresh next (stalest first).
export function shapeBoard(rows, now = Date.now(), universe = UNIVERSE, staleN = 8) {
  const fresh = rows.filter((r) => now - r.updated_at < BOARD_KEEP_MS);
  const byT = new Map(rows.map((r) => [r.ticker, r]));
  const green = fresh
    .filter((r) => r.tier === 'bull' && r.market_cap >= MIN_CAP)
    .map((r) => {
      let card = {};
      try {
        card = JSON.parse(r.card);
      } catch {}
      return { ...card, ticker: r.ticker, score: r.score, marketCap: r.market_cap, cap: capBand(r.market_cap), updatedAt: r.updated_at };
    })
    .sort((a, b) => b.score - a.score || b.marketCap - a.marketCap);
  const stale = universe
    .map((t) => [t, byT.has(t) ? byT.get(t).updated_at : 0])
    .filter(([, at]) => now - at > BOARD_FRESH_MS)
    .sort((a, b) => a[1] - b[1])
    .slice(0, staleN)
    .map(([t]) => t);
  const scored = fresh.filter((r) => r.market_cap >= MIN_CAP).length;
  const counts = { bull: 0, neutral: 0, bear: 0 };
  for (const r of fresh) if (r.market_cap >= MIN_CAP && counts[r.tier] != null) counts[r.tier]++;
  return { green, stale, scored, counts, universe: universe.length, minCap: MIN_CAP, midCapMax: MID_CAP_MAX };
}

export async function boardPage(env, now = Date.now()) {
  const r = await env.DB.prepare('SELECT ticker, score, tier, market_cap, card, updated_at FROM desk_scores').all();
  return shapeBoard(r.results || [], now);
}

// One cron step: the stalest universe name either gets its analysis built
// (the heavy part) or, when that is already cached, its desk report. Two
// steps per stock keep each one well inside the free plan's 50 subrequests.
export async function deskScanStep(env, waitUntil = null) {
  const r = await env.DB.prepare('SELECT ticker, updated_at FROM desk_scores').all();
  const at = new Map((r.results || []).map((x) => [x.ticker, x.updated_at]));
  const now = Date.now();
  const t = UNIVERSE.map((x) => [x, at.get(x) || 0]).sort((a, b) => a[1] - b[1])[0];
  if (!t || now - t[1] < BOARD_FRESH_MS) return { idle: true };
  const ticker = t[0];
  const hit = await env.DB.prepare('SELECT v FROM cache WHERE k = ?').bind(`an:v2:${ticker}`).first();
  let a = null;
  try {
    a = hit ? JSON.parse(hit.v) : null;
  } catch {}
  if (!a || now - new Date(a.asOf).getTime() > AN_STALE_MS) {
    a = await analyzeTicker(env, ticker, { waitUntil });
    if (a.error) {
      // Park it so one bad symbol does not block the queue.
      await env.DB.prepare('INSERT OR REPLACE INTO desk_scores (ticker, score, tier, market_cap, card, updated_at) VALUES (?, 0, ?, 0, ?, ?)').bind(ticker, 'none', '{}', now).run();
      return { ticker, error: a.error };
    }
    await env.DB.prepare('INSERT OR REPLACE INTO cache (k, v, exp) VALUES (?, ?, ?)').bind(`an:v2:${ticker}`, JSON.stringify(a), now + AN_FRESH_MS).run();
    return { ticker, step: 'analysis' };
  }
  const rep = await buildDeskReport(env, ticker, a, { waitUntil });
  await env.DB.prepare('INSERT OR REPLACE INTO cache (k, v, exp) VALUES (?, ?, ?)').bind(`desk:v1:${ticker}`, JSON.stringify(rep), now + 10 * 60e3).run();
  await saveBoardRow(env, rep);
  return { ticker, step: 'report', score: rep.signal.score };
}
