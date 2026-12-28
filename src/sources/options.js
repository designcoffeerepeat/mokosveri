// Option chains from Yahoo Finance (same cookie + crumb pair as quoteSummary).
// Each chain is kept for two days and refreshed after five minutes, so when
// Yahoo refuses or times out the last good chain is served (marked stale)
// instead of an error. Falls back to price only (from the chart endpoint) so
// the calculator still works with manual premiums when no chain is known.
import { fetchWithTimeout, settle, BROWSER_UA } from '../util.js';
import { chart, getCrumb } from './yahoo.js';

const YAHOO_HEADERS = { 'User-Agent': BROWSER_UA, Accept: 'application/json' };
const FRESH_MS = 5 * 60e3;
const KEEP_MS = 2 * 86400e3;

const num = (v) => (typeof v === 'number' && isFinite(v) ? v : null);

function slimContract(c) {
  return {
    strike: num(c.strike),
    bid: num(c.bid),
    ask: num(c.ask),
    last: num(c.lastPrice),
    iv: num(c.impliedVolatility),
    oi: num(c.openInterest),
    vol: num(c.volume),
  };
}

export function parseChain(d) {
  const r = d && d.optionChain && d.optionChain.result && d.optionChain.result[0];
  if (!r) throw new Error('Option chain empty');
  const q = r.quote || {};
  const o = (r.options && r.options[0]) || {};
  return {
    symbol: r.underlyingSymbol || q.symbol,
    name: q.longName || q.shortName || '',
    price: num(q.regularMarketPrice),
    quoteTime: num(q.regularMarketTime),
    dividendYield: num(q.trailingAnnualDividendYield),
    expirations: r.expirationDates || [],
    expiration: o.expirationDate || (r.expirationDates || [])[0] || null,
    calls: (o.calls || []).map(slimContract).filter((c) => c.strike != null),
    puts: (o.puts || []).map(slimContract).filter((c) => c.strike != null),
  };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Tries both Yahoo hosts. A 401/403 gets a fresh crumb; a 429 or 5xx (Yahoo
// rate limits cloud IPs in bursts) waits a moment and moves to the other host.
export async function fetchChain(env, ticker, date, deps = {}) {
  const get = deps.fetch || fetchWithTimeout;
  const crumbFn = deps.getCrumb || getCrumb;
  const wait = deps.sleep || sleep;
  const sym = encodeURIComponent(ticker.replace('.', '-'));
  const hosts = ['query2.finance.yahoo.com', 'query1.finance.yahoo.com'];
  let last = 'Yahoo options unavailable';
  let force = false;
  for (let attempt = 0; attempt < 4; attempt++) {
    const host = hosts[attempt % 2];
    let auth;
    try {
      auth = await crumbFn(env, force);
    } catch (e) {
      last = e && e.message ? e.message : String(e);
      if (attempt > 0) break;
      force = true;
      continue;
    }
    force = false;
    const qs = `crumb=${encodeURIComponent(auth.crumb)}${date ? `&date=${date}` : ''}`;
    let r;
    try {
      r = await get(`https://${host}/v7/finance/options/${sym}?${qs}`, { headers: { ...YAHOO_HEADERS, Cookie: auth.cookie } }, 8000);
    } catch (e) {
      last = `Yahoo options: ${e && e.message ? e.message : e}`;
      continue;
    }
    if (r.status === 401 || r.status === 403) {
      last = `Yahoo options HTTP ${r.status}`;
      force = true;
      continue;
    }
    if (r.status === 429 || r.status >= 500) {
      last = `Yahoo options HTTP ${r.status}`;
      await wait(400 * (attempt + 1));
      continue;
    }
    if (!r.ok) throw new Error(`Yahoo options HTTP ${r.status}`);
    return parseChain(await r.json());
  }
  throw new Error(last);
}

// Read the stored copy (any age) and refresh it when older than FRESH_MS.
async function readStore(env, key) {
  try {
    if (env.DB) {
      const row = await env.DB.prepare('SELECT v FROM cache WHERE k = ?').bind(key).first();
      return row ? JSON.parse(row.v) : null;
    }
    if (env.CACHE) return await env.CACHE.get(key, 'json');
  } catch {}
  return null;
}

async function writeStore(env, key, val, now) {
  try {
    if (env.DB) await env.DB.prepare('INSERT OR REPLACE INTO cache (k, v, exp) VALUES (?, ?, ?)').bind(key, JSON.stringify(val), now + KEEP_MS).run();
    else if (env.CACHE) await env.CACHE.put(key, JSON.stringify(val), { expirationTtl: KEEP_MS / 1000 });
  } catch {}
}

// Yahoo's options feed runs about 15 minutes late, and until the first delayed
// quotes of a session arrive every bid and ask is 0.
export const blankChain = (c) => !!(c && c.calls && c.calls.length + c.puts.length) && ![...c.calls, ...c.puts].some((x) => x.bid > 0 || x.ask > 0);

// blankMs: how soon to look again when the stored copy has no bid or ask.
export async function storedChain(env, key, fetcher, now = Date.now(), blankMs = FRESH_MS) {
  const old = await readStore(env, key);
  if (old && old.at && now - old.at < (blankMs < FRESH_MS && blankChain(old) ? blankMs : FRESH_MS)) return old;
  try {
    const val = { ...(await fetcher()), at: now };
    if (val.price != null) await writeStore(env, key, val, now);
    return val;
  } catch (e) {
    if (old && old.at && now - old.at < KEEP_MS && old.price != null) return { ...old, stale: true };
    throw e;
  }
}

export async function optionChain(env, ticker, date = null, { blankMs } = {}) {
  const d = date && /^\d{9,11}$/.test(String(date)) ? String(date) : '';
  const res = await settle(storedChain(env, `opt:v2:${ticker}:${d || 'next'}`, () => fetchChain(env, ticker, d), Date.now(), blankMs));
  if (res.ok && res.value.price != null) return { ...res.value, chain: true };
  // Price only fallback
  const c = await settle(chart(env, ticker, '5d'));
  if (!c.ok) throw new Error('Could not find a price for that ticker.');
  return {
    symbol: ticker,
    name: c.value.meta.name || '',
    price: c.value.meta.price ?? c.value.bars[c.value.bars.length - 1].c,
    dividendYield: null,
    expirations: [],
    expiration: null,
    calls: [],
    puts: [],
    chain: false,
    chainError: res.ok ? 'No option chain' : res.error,
  };
}
