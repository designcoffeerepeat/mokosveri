// Ticker profile for the hover card shown on every ticker link: full name,
// asset type and a one or two sentence description of the business.
// Built from Yahoo's quote summary (quoteType, assetProfile, summaryProfile,
// fundProfile) and kept in KV for 30 days, since a company's profile barely
// changes. Futures and indices get a short built in description.
import { cleanTicker, INDEX_NAMES, INDEX_ALIASES, settle } from './util.js';
import { quoteSummaryModulesRaw } from './sources/yahoo.js';

const KEY = (t) => `profile:v1:${t}`;
const TTL = 30 * 86400;
// A failed lookup is remembered for a few hours so a broken symbol does not
// hit Yahoo on every hover.
const MISS_TTL = 6 * 3600;
const MODULES = 'quoteType,price,assetProfile,summaryProfile,fundProfile';
const MAX_CHARS = 280;

const FUTURES = {
  ES: ['E-mini S&P 500 futures', 'Futures contract on the S&P 500 index of large US companies.'],
  MES: ['Micro E-mini S&P 500 futures', 'Smaller sized futures contract on the S&P 500 index.'],
  NQ: ['E-mini Nasdaq 100 futures', 'Futures contract on the Nasdaq 100, the largest non-financial companies on the Nasdaq.'],
  MNQ: ['Micro E-mini Nasdaq 100 futures', 'Smaller sized futures contract on the Nasdaq 100 index.'],
  YM: ['E-mini Dow futures', 'Futures contract on the Dow Jones Industrial Average of 30 large US companies.'],
  RTY: ['E-mini Russell 2000 futures', 'Futures contract on the Russell 2000 index of US small caps.'],
  CL: ['Crude oil futures', 'Futures contract on West Texas Intermediate crude oil, the US oil benchmark.'],
  BZ: ['Brent crude oil futures', 'Futures contract on Brent crude, the global oil benchmark.'],
  NG: ['Natural gas futures', 'Futures contract on Henry Hub natural gas.'],
  GC: ['Gold futures', 'Futures contract on gold, priced per troy ounce.'],
  SI: ['Silver futures', 'Futures contract on silver, priced per troy ounce.'],
  HG: ['Copper futures', 'Futures contract on copper, a gauge of industrial demand.'],
  PL: ['Platinum futures', 'Futures contract on platinum.'],
  ZB: ['30 year Treasury bond futures', 'Futures contract on long dated US Treasury bonds. Moves opposite to long term interest rates.'],
  ZN: ['10 year Treasury note futures', 'Futures contract on 10 year US Treasury notes. Moves opposite to interest rates.'],
  ZF: ['5 year Treasury note futures', 'Futures contract on 5 year US Treasury notes.'],
  ZT: ['2 year Treasury note futures', 'Futures contract on 2 year US Treasury notes, sensitive to Fed rate expectations.'],
  ZC: ['Corn futures', 'Futures contract on corn.'],
  ZS: ['Soybean futures', 'Futures contract on soybeans.'],
  ZW: ['Wheat futures', 'Futures contract on wheat.'],
  BTC: ['Bitcoin futures', 'CME futures contract on bitcoin.'],
  ETH: ['Ether futures', 'CME futures contract on ether.'],
  DX: ['US Dollar Index futures', 'Futures contract on the dollar against a basket of major currencies.'],
  VX: ['VIX futures', 'Futures contract on the CBOE Volatility Index.'],
};

const TYPE_LABEL = {
  EQUITY: 'Stock',
  ETF: 'ETF',
  MUTUALFUND: 'Mutual fund',
  CRYPTOCURRENCY: 'Crypto',
  FUTURE: 'Future',
  INDEX: 'Index',
  CURRENCY: 'Currency',
};

// Abbreviations that end in a period but do not end a sentence.
const ABBR = /(?:\b(?:Inc|Corp|Co|Ltd|Plc|Cos|Bros|No|St|Mr|Mrs|Dr|Jr|Sr|vs|etc|approx|Mt|Ft|Ave|Dept|Intl|Hldgs|Holdg)|\b[A-Z](?:\.[A-Z])*)\.$/;

// The first one or two sentences of a long business summary, about MAX_CHARS.
export function briefSummary(text, max = MAX_CHARS) {
  const s = String(text || '').replace(/\s+/g, ' ').trim();
  if (!s) return null;
  const sentences = [];
  let start = 0;
  const re = /[.!?](?=\s+["'(]?[A-Z0-9])/g;
  let m;
  while ((m = re.exec(s))) {
    const cand = s.slice(start, m.index + 1);
    if (ABBR.test(cand)) continue;
    sentences.push(cand.trim());
    start = m.index + 1;
  }
  const rest = s.slice(start).trim();
  if (rest) sentences.push(rest);
  let out = sentences[0] || s;
  if (sentences[1] && out.length + sentences[1].length + 1 <= max && out.length < 140) out += ' ' + sentences[1];
  if (out.length > max) {
    const cut = out.slice(0, max - 1);
    out = cut.slice(0, Math.max(cut.lastIndexOf(' '), max * 0.6)).replace(/[,;:\s]+$/, '') + '…';
  }
  return out;
}

const pick = (...xs) => xs.find((x) => typeof x === 'string' && x.trim()) || null;

// Turns a Yahoo quote summary into the hover card profile.
export function shapeProfile(ticker, qs) {
  const qt = qs.quoteType || {};
  const pr = qs.price || {};
  const ap = qs.assetProfile || {};
  const sp = qs.summaryProfile || {};
  const fp = qs.fundProfile || {};
  const rawType = String(qt.quoteType || pr.quoteType || '').toUpperCase();
  const type = TYPE_LABEL[rawType] || (rawType ? rawType.charAt(0) + rawType.slice(1).toLowerCase() : 'Stock');
  const name = pick(qt.longName, pr.longName, qt.shortName, pr.shortName) || ticker;
  let summary = briefSummary(pick(ap.longBusinessSummary, sp.longBusinessSummary, sp.description, qt.longBusinessSummary));
  if (!summary && type === 'Crypto') summary = `${name.replace(/ USD$/, '')} is a cryptocurrency, quoted here against the US dollar.`;
  const sector = pick(ap.sector, sp.sector) || null;
  const industry = pick(ap.industry, sp.industry) || null;
  const category = type === 'ETF' || type === 'Mutual fund' ? pick(fp.categoryName) : null;
  const family = type === 'ETF' || type === 'Mutual fund' ? pick(fp.family) : null;
  return {
    ticker,
    name: String(name).replace(/\s+/g, ' ').trim(),
    type,
    sector,
    industry,
    category,
    family,
    exchange: pick(pr.exchangeName, qt.exchange) || null,
    summary,
  };
}

// Built in profiles for futures and market indices (Yahoo has no business
// summary for them).
export function staticProfile(t) {
  const fm = /^([A-Z0-9]{1,4})=F$/.exec(t);
  if (fm) {
    const f = FUTURES[fm[1]];
    return { ticker: t, name: f ? f[0] : `${fm[1]} futures`, type: 'Future', summary: f ? f[1] : 'Futures contract. Prices are for the front month.' };
  }
  const base = t.replace(/^\^/, '');
  if (INDEX_NAMES[base] || INDEX_ALIASES[base]) {
    const name = INDEX_NAMES[base] || base;
    const summary = /Yield|Bill/.test(name)
      ? `Tracks the ${name.toLowerCase()} in percent.`
      : /Volatility/.test(name)
        ? 'Measures how much movement options traders expect over the next 30 days. It tends to jump when stocks fall.'
        : `Market index. ${name} is a benchmark, not something you can buy directly; ETFs track it.`;
    return { ticker: t, name, type: 'Index', summary };
  }
  return null;
}

export async function tickerProfile(env, raw) {
  const t = cleanTicker(raw);
  if (!t) return { error: 'That does not look like a ticker symbol.', status: 400 };
  const st = staticProfile(t);
  if (st) return st;
  const hit = env.CACHE ? await env.CACHE.get(KEY(t), 'json').catch(() => null) : null;
  if (hit) return hit;
  const r = await settle(quoteSummaryModulesRaw(env, t, MODULES));
  let p;
  if (r.ok) p = shapeProfile(t, r.value);
  else if (/HTTP 404|empty/i.test(r.error)) p = { ticker: t, name: t, type: null, summary: null, missing: true };
  else return { error: 'Profile unavailable right now.', status: 502 };
  if (env.CACHE) await env.CACHE.put(KEY(t), JSON.stringify(p), { expirationTtl: p.missing ? MISS_TTL : TTL }).catch(() => {});
  return p;
}
