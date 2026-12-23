// Yahoo Finance public endpoints: price history (no auth), quote summary (needs
// a cookie + crumb pair, cached), and news search.
import { getJSON, fetchWithTimeout, cached, BROWSER_UA, yahooSymbol, cleanTicker } from '../util.js';
import { repairDaily } from './gaps.js';

const H = { 'User-Agent': BROWSER_UA, Accept: 'application/json' };

export async function chart(env, ticker, range = '1y', interval = '1d') {
  return cached(env, `chart:${ticker}:${range}`, 600, () => fetchChart(ticker, range, interval));
}

// Uncached price history fetch (the watchlist batches its own cache reads).
export async function fetchChart(ticker, range = '1y', interval = '1d') {
  const sym = encodeURIComponent(yahooSymbol(ticker));
  let d;
  try {
    d = await getJSON(`https://query1.finance.yahoo.com/v8/finance/chart/${sym}?range=${range}&interval=${interval}&includePrePost=false&events=div%7Csplit`, { headers: H });
  } catch {
    d = await getJSON(`https://query2.finance.yahoo.com/v8/finance/chart/${sym}?range=${range}&interval=${interval}&includePrePost=false&events=div%7Csplit`, { headers: H });
  }
  const r = d.chart && d.chart.result && d.chart.result[0];
  // A ticker on its first trading day can come back with a meta price and no
  // daily bars yet, so only give up when neither is there.
  if (!r || (!r.timestamp && !(r.meta && r.meta.regularMarketPrice > 0))) throw new Error('No price data');
  const { q, closeOnly } = repairDaily(r, interval);
  const ts = r.timestamp || [];
  const col = (k) => q[k] || [];
  const bars = [];
  let hole = false;
  for (let i = 0; i < ts.length; i++) {
    // Yahoo sometimes sends null, zero or partial bars (missing high/low).
    // A zero close turns log returns into Infinity and volatility into NaN,
    // so drop bad closes and fill gaps from the close.
    const c = Number(col('close')[i]);
    if (!(c > 0) || !isFinite(c)) {
      hole = true;
      continue;
    }
    const fin = (x) => (x != null && isFinite(x) && x > 0 ? Number(x) : c);
    const b = { t: ts[i], o: fin(col('open')[i]), h: Math.max(fin(col('high')[i]), c), l: Math.min(fin(col('low')[i]), c), c, v: Number(col('volume')[i]) || 0 };
    // closeOnly: volume, high and low are unknown. gap: the session before this
    // bar is missing, so the bar before it is not the previous close.
    if (closeOnly.has(i)) b.closeOnly = true;
    if (hole && bars.length) b.gap = true;
    hole = false;
    bars.push(b);
  }
  const m = r.meta || {};
  // No usable daily bar yet (first session of a new listing): one bar from
  // the live meta price keeps the ticker page alive instead of a 404.
  if (!bars.length && m.regularMarketPrice > 0) {
    const p = Number(m.regularMarketPrice);
    const t = m.regularMarketTime || Math.floor(Date.now() / 1000);
    bars.push({ t, o: p, h: Math.max(Number(m.regularMarketDayHigh) || p, p), l: Math.min(Number(m.regularMarketDayLow) || p, p), c: p, v: Number(m.regularMarketVolume) || 0 });
  }
  // Cash distributions in the range (ETFs and dividend stocks), oldest first.
  const dv = (r.events && r.events.dividends) || {};
  const dividends = Object.values(dv)
    .filter((x) => x && x.date && x.amount > 0)
    .map((x) => ({ t: x.date, amount: x.amount }))
    .sort((a, b) => a.t - b.t);
  // Stock splits in the range, oldest first. ratio 4 is a 4 for 1 split, 0.1 a
  // 1 for 10 reverse split. The bars above are already adjusted for them.
  const splits = Object.values((r.events && r.events.splits) || {})
    .filter((x) => x && x.date && x.numerator > 0 && x.denominator > 0)
    .map((x) => ({ t: x.date, ratio: x.numerator / x.denominator }))
    .sort((a, b) => a.t - b.t);
  return {
    bars,
    dividends,
    splits,
    meta: {
      currency: m.currency,
      exchange: m.fullExchangeName || m.exchangeName,
      instrumentType: m.instrumentType,
      price: m.regularMarketPrice,
      prevClose: m.chartPreviousClose,
      name: m.longName || m.shortName,
      firstTradeDate: typeof m.firstTradeDate === 'number' ? m.firstTradeDate : null,
    },
  };
}

// Yahoo cookie + crumb pair, shared by every authenticated Yahoo call and
// cached in KV for 6 hours. Concurrent refreshes in one isolate share a single
// request (the regime board fires a dozen chain calls at once), and the crumb
// is tried on both Yahoo API hosts and with a second cookie source, since
// fc.yahoo.com and query2 each fail on their own from time to time.
let crumbInFlight = null;

export async function getCrumb(env, force = false) {
  const key = 'yahoo:crumb';
  if (!force && env.CACHE) {
    try {
      const c = await env.CACHE.get(key, 'json');
      if (c && c.crumb) return c;
    } catch {}
  }
  if (!crumbInFlight) {
    crumbInFlight = freshCrumb()
      .then(async (val) => {
        if (env.CACHE) {
          try {
            await env.CACHE.put(key, JSON.stringify(val), { expirationTtl: 60 * 60 * 6 });
          } catch {}
        }
        return val;
      })
      .finally(() => {
        crumbInFlight = null;
      });
  }
  return crumbInFlight;
}

function cookiesOf(r) {
  const list = typeof r.headers.getSetCookie === 'function' ? r.headers.getSetCookie() : (r.headers.get('set-cookie') || '').split(/,(?=\s*[A-Za-z0-9_]+=)/);
  return list
    .map((c) => c.split(';')[0].trim())
    .filter(Boolean)
    .join('; ');
}

const COOKIE_SOURCES = ['https://fc.yahoo.com/', 'https://finance.yahoo.com/quote/SPY/'];
const CRUMB_HOSTS = ['query2.finance.yahoo.com', 'query1.finance.yahoo.com'];

async function freshCrumb() {
  let last = 'Yahoo crumb unavailable';
  let tried = false;
  for (const src of [...COOKIE_SOURCES, null]) {
    let cookie = '';
    if (src) {
      try {
        const r1 = await fetchWithTimeout(src, { headers: { 'User-Agent': BROWSER_UA, Accept: 'text/html' }, redirect: 'manual' }, 7000);
        cookie = cookiesOf(r1);
      } catch (e) {
        last = `Yahoo cookie: ${e && e.message ? e.message : e}`;
        continue;
      }
      if (!cookie) continue;
    } else if (tried) break; // last resort: no cookie came back at all
    tried = true;
    for (const host of CRUMB_HOSTS) {
      try {
        const r2 = await fetchWithTimeout(`https://${host}/v1/test/getcrumb`, { headers: { 'User-Agent': BROWSER_UA, Cookie: cookie } }, 7000);
        const crumb = (await r2.text()).trim();
        if (r2.ok && crumb && crumb.length <= 40 && !/[<\s]/.test(crumb)) return { crumb, cookie };
        last = `Yahoo crumb HTTP ${r2.status}`;
      } catch (e) {
        last = `Yahoo crumb: ${e && e.message ? e.message : e}`;
      }
    }
  }
  throw new Error(last);
}

const MODULES = [
  'price',
  'summaryDetail',
  'defaultKeyStatistics',
  'financialData',
  'recommendationTrend',
  'upgradeDowngradeHistory',
  'calendarEvents',
  'quoteType',
  'assetProfile',
  'summaryProfile',
  'fundProfile',
  'topHoldings',
].join(',');

export async function quoteSummary(env, ticker) {
  return cached(env, `qs:${ticker}`, 1800, () => fetchSummary(env, ticker, MODULES));
}

// Quote summary with a custom module list (earnings history, estimate trends,
// a lighter set for peers). `tag` keeps each module set in its own cache slot.
export async function quoteSummaryModules(env, ticker, modules, tag, ttl = 3600) {
  return cached(env, `qsm:${tag}:${ticker}`, ttl, () => fetchSummary(env, ticker, modules));
}

// Uncached quote summary, for callers that keep their own cache (the ticker
// profile lives in KV for a month).
export function quoteSummaryModulesRaw(env, ticker, modules) {
  return fetchSummary(env, ticker, modules);
}

async function fetchSummary(env, ticker, modules) {
  const sym = encodeURIComponent(yahooSymbol(ticker));
  for (let attempt = 0; attempt < 2; attempt++) {
    const { crumb, cookie } = await getCrumb(env, attempt > 0);
    const r = await fetchWithTimeout(
      `https://query2.finance.yahoo.com/v10/finance/quoteSummary/${sym}?modules=${modules}&crumb=${encodeURIComponent(crumb)}`,
      { headers: { ...H, Cookie: cookie } }
    );
    if (r.status === 401 || r.status === 403) continue;
    if (!r.ok) throw new Error(`Yahoo summary HTTP ${r.status}`);
    const d = await r.json();
    const res = d.quoteSummary && d.quoteSummary.result && d.quoteSummary.result[0];
    if (!res) throw new Error('Yahoo summary empty');
    return res;
  }
  throw new Error('Yahoo summary unauthorized');
}

// Similar companies Yahoo shows under "People also watch". Used as the
// closest publicly traded competitors.
export async function similarSymbols(env, ticker) {
  return cached(env, `similar:${ticker}`, 86400, async () => {
    const d = await getJSON(`https://query2.finance.yahoo.com/v6/finance/recommendationsbysymbol/${encodeURIComponent(yahooSymbol(ticker))}`, { headers: H });
    const r = d.finance && d.finance.result && d.finance.result[0];
    return ((r && r.recommendedSymbols) || []).map((x) => cleanTicker(x.symbol)).filter((x) => x && x !== ticker);
  });
}

export async function news(env, ticker) {
  return cached(env, `news:${ticker}`, 1200, async () => {
    const d = await getJSON(`https://query2.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(ticker)}&quotesCount=1&newsCount=12&enableFuzzyQuery=false`, { headers: H });
    return (d.news || []).map((n) => ({
      title: n.title,
      publisher: n.publisher,
      link: n.link,
      time: n.providerPublishTime ? new Date(n.providerPublishTime * 1000).toISOString() : null,
      tickers: n.relatedTickers || [],
    }));
  });
}

export async function searchSymbols(env, q) {
  return cached(env, `search2:${q.toLowerCase()}`, 3600, async () => {
    const d = await getJSON(`https://query2.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(q)}&quotesCount=8&newsCount=0`, { headers: H });
    return (d.quotes || [])
      .filter((x) => x.symbol && ['EQUITY', 'ETF', 'INDEX'].includes(x.quoteType) && cleanTicker(x.symbol))
      .map((x) => ({ symbol: cleanTicker(x.symbol), name: x.shortname || x.longname || '', type: x.quoteType, exchange: x.exchDisp }));
  });
}

// Small helper: unwrap Yahoo {raw, fmt} values.
// An empty {} (Yahoo's "no value") becomes null, not an object that breaks .toFixed.
export const raw = (v) => (v && typeof v === 'object' ? ('raw' in v ? v.raw : null) : v ?? null);
