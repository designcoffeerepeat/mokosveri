// Fund holdings from SEC Form N-PORT (free, no key). Every registered fund
// files one: ETFs, mutual funds and closed-end funds such as DXYZ, whose
// holdings are private companies that no quote feed lists. Yahoo only gives
// an ETF's top 10, so this is the full list, as of the fund's last public
// report (usually one to three months old).
//
// Lookup: SEC's fund ticker file maps a ticker to its series id (one fund
// inside a trust that may hold dozens). EDGAR's company browse accepts a
// series id, or a ticker for a single-fund filer, and lists its N-PORT
// filings. The newest one's primary_doc.xml holds every position.
import { getText, cached, fetchWithTimeout, hostOf } from '../util.js';
import { secHeaders, tickerList } from './sec.js';

const MF_KEY = 'sec:mfseries:v1';
const MF_TTL = 86400 * 7;
const MAX_XML = 8e6; // Big bond funds file 15 MB+; reading that would blow the CPU limit.
const MAX_ROWS = 300;

let mfMemo = null;

// ticker -> { cik, series } from company_tickers_mf.json. The file is ~1.5 MB,
// so KV keeps a slim tab-separated copy for a week and each isolate parses it once.
export async function fundSeries(env, ticker) {
  const t = String(ticker).toUpperCase();
  if (!mfMemo || Date.now() - mfMemo.at > 3600e3) {
    let text = env.CACHE ? await env.CACHE.get(MF_KEY).catch(() => null) : null;
    if (!text) {
      const r = await fetchWithTimeout('https://www.sec.gov/files/company_tickers_mf.json', { headers: secHeaders(env) }, 15000);
      if (!r.ok) throw new Error(`HTTP ${r.status} for www.sec.gov`);
      const d = await r.json();
      const fi = (d.fields || []).reduce((m, f, i) => ((m[f] = i), m), {});
      text = (d.data || [])
        .filter((row) => row[fi.symbol] && row[fi.seriesId])
        .map((row) => `${String(row[fi.symbol]).toUpperCase()}\t${row[fi.seriesId]}\t${row[fi.cik]}`)
        .join('\n');
      if (env.CACHE && text) await env.CACHE.put(MF_KEY, text, { expirationTtl: MF_TTL }).catch(() => {});
    }
    const map = new Map();
    for (const line of text.split('\n')) {
      const [sym, series, cik] = line.split('\t');
      if (sym && !map.has(sym)) map.set(sym, { series, cik: parseInt(cik, 10) });
    }
    mfMemo = { at: Date.now(), map };
  }
  return mfMemo.map.get(t) || mfMemo.map.get(t.replace('.', '-')) || null;
}

// EDGAR company browse (Atom): newest N-PORT filings for a series id or ticker.
export function parseNportAtom(xml) {
  const cik = parseInt((xml.match(/<cik>\s*(\d+)\s*<\/cik>/i) || [])[1], 10) || null;
  const out = [];
  for (const m of xml.matchAll(/<entry>([\s\S]*?)<\/entry>/gi)) {
    const e = m[1];
    const form = (e.match(/term="([^"]+)"/) || [])[1] || '';
    const acc = (e.match(/<accession-number>\s*([^<\s]+)/i) || [])[1];
    const filed = (e.match(/<filing-date>\s*([^<\s]+)/i) || [])[1];
    if (acc && /^NPORT-P/i.test(form)) out.push({ acc, filed, form });
  }
  out.sort((a, b) => (b.filed || '').localeCompare(a.filed || ''));
  return { cik, filings: out };
}

const dec = (s) =>
  (s.indexOf('&') < 0 ? s : s
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;|&#39;/g, "'")).trim();
const tag = (blk, name) => {
  const i = blk.indexOf(`<${name}>`);
  if (i < 0) return null;
  const j = blk.indexOf(`</${name}>`, i);
  return j < 0 ? null : dec(blk.slice(i + name.length + 2, j));
};
const attr = (blk, name) => {
  const i = blk.indexOf(`<${name} value="`);
  if (i < 0) return null;
  const k = i + name.length + 9;
  return dec(blk.slice(k, blk.indexOf('"', k)));
};
const na = (v) => (!v || /^(N\/A|NA|none|0+)$/i.test(v) ? null : v);
const n = (v) => {
  const x = parseFloat(v);
  return Number.isFinite(x) ? x : null;
};

// Asset category codes from the N-PORT spec, in words.
const KIND = { EC: 'Stock', EP: 'Preferred', DBT: 'Bond', STIV: 'Cash', RE: 'Real estate', LON: 'Loan', ABS: 'Asset backed', 'ABS-MBS': 'Mortgage backed', COMM: 'Commodity', DCO: 'Commodity derivative', DIR: 'Rate derivative', DCR: 'Credit derivative', DE: 'Equity derivative', DFE: 'FX derivative', SN: 'Structured note', OTHER: 'Other' };

// Every position in an N-PORT primary_doc.xml, largest first. pct is a
// fraction of net assets (N-PORT reports percent; Yahoo uses fractions).
export function parseNport(xml, max = MAX_ROWS) {
  const head = xml.slice(0, Math.min(xml.length, 20000));
  // Pass one only finds each position and its weight, so a fund with
  // thousands of positions fully parses just the largest `max`.
  const spans = [];
  for (let at = 0; ; ) {
    const i = xml.indexOf('<invstOrSec>', at);
    if (i < 0) break;
    const j = xml.indexOf('</invstOrSec>', i);
    if (j < 0) break;
    at = j + 13;
    const k = xml.indexOf('<pctVal>', i);
    spans.push([i, j, k > 0 && k < j ? Math.abs(parseFloat(xml.slice(k + 8, k + 40))) || 0 : 0]);
  }
  const keep = spans.length > max ? spans.slice().sort((a, b) => b[2] - a[2]).slice(0, max) : spans;
  const rows = [];
  for (const [i, j] of keep) {
    const b = xml.slice(i, j);
    const name = tag(b, 'name') || tag(b, 'title') || '';
    const title = tag(b, 'title');
    const cond = b.indexOf('<assetConditional') >= 0 ? b.match(/<assetConditional\s+assetCat="([^"]+)"(?:\s+desc="([^"]*)")?/) : null;
    const cat = tag(b, 'assetCat') || (cond && cond[1]) || null;
    const catDesc = cond && cond[2] ? dec(cond[2]) : null;
    const tk = na(attr(b, 'ticker'));
    const pv = n(tag(b, 'pctVal'));
    rows.push({
      name,
      title: title && title !== name ? title : null,
      ticker: tk ? tk.split(/\s+/)[0].toUpperCase() : null,
      cusip: na(tag(b, 'cusip')),
      isin: na(attr(b, 'isin')),
      value: n(tag(b, 'valUSD')),
      pct: pv != null ? pv / 100 : null,
      shares: tag(b, 'units') === 'NS' ? n(tag(b, 'balance')) : null,
      kind: cat === 'OTHER' && catDesc ? catDesc : KIND[cat] || (cat ? 'Other' : null),
      short: tag(b, 'payoffProfile') === 'Short',
      restricted: tag(b, 'isRestrictedSec') === 'Y',
      country: tag(b, 'invCountry'),
    });
  }
  rows.sort((a, b) => Math.abs(b.pct || 0) - Math.abs(a.pct || 0));
  return {
    fund: tag(head, 'seriesName') || tag(head, 'regName'),
    seriesId: tag(head, 'seriesId'),
    asOf: tag(head, 'repPdDate'),
    netAssets: n(tag(head, 'netAssets')),
    count: spans.length,
    holdings: rows.slice(0, max),
  };
}

// Company name -> listed ticker, for positions the filing gives no ticker for.
const SUFFIX = /\b(the|inc|incorporated|corp|corporation|co|company|ltd|limited|plc|sa|nv|ag|se|llc|lp|class [a-z]|cl [a-z]|common stock|ordinary shares|adr|sponsored adr|reg)\b/g;
export const normName = (s) =>
  String(s || '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/\/[a-z]{2,3}\/?$/, '')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(SUFFIX, ' ')
    .replace(/\s+/g, ' ')
    .trim();
let nameMemo = null;
async function listed(env) {
  if (nameMemo && Date.now() - nameMemo.at < 3600e3) return nameMemo;
  const rows = await tickerList(env).catch(() => []);
  const tickers = new Set();
  const byName = new Map();
  for (const [t, nm] of rows) {
    tickers.add(t);
    const k = normName(nm);
    // Several share classes map to one name; keep the shortest (the common).
    if (k && (!byName.has(k) || t.length < byName.get(k).length)) byName.set(k, t);
  }
  nameMemo = { at: Date.now(), tickers, byName };
  return nameMemo;
}

export async function attachSymbols(env, holdings) {
  const { tickers, byName } = await listed(env);
  for (const h of holdings) {
    let s = null;
    if (h.ticker && (!tickers.size || tickers.has(h.ticker) || tickers.has(h.ticker.replace('.', '-')))) s = h.ticker.replace('.', '-');
    // Only match names for US listed stock positions, so bonds and private
    // companies never get a stranger's ticker.
    if (!s && h.kind === 'Stock' && (!h.country || h.country === 'US') && !h.restricted) s = byName.get(normName(h.name)) || null;
    h.symbol = s;
  }
  return holdings;
}

async function getCapped(url, env) {
  const r = await fetchWithTimeout(url, { headers: secHeaders(env) }, 15000);
  if (!r.ok) throw new Error(`HTTP ${r.status} for ${hostOf(url)}`);
  const len = parseInt(r.headers.get('content-length') || '0', 10);
  if (len > MAX_XML) {
    r.body && r.body.cancel().catch(() => {});
    return null;
  }
  const text = await r.text();
  return text.length > MAX_XML ? null : text;
}

// Full holdings for a fund ticker, or { none: true, reason } when it files
// no N-PORT (stocks, unit trusts like SPY, commodity trusts). Hits are cached
// a day and misses three days, so SEC sees at most a few requests per fund a day.
export async function fundHoldings(env, ticker) {
  const t = String(ticker).toUpperCase();
  const missKey = `fhmiss:v1:${t}`;
  const known = await cached(env, missKey, 1, async () => null).catch(() => null);
  if (known) return known;
  let miss = null;
  const hit = await cached(env, `fh:v1:${t}`, 86400, async () => {
    const mf = await fundSeries(env, t).catch(() => null);
    const id = mf ? mf.series : t;
    const atom = await getText(
      `https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=${encodeURIComponent(id)}&type=NPORT-P&dateb=&owner=include&count=10&output=atom`,
      { headers: secHeaders(env) },
      12000
    );
    const { cik, filings } = parseNportAtom(atom);
    const f = filings[0];
    const filer = cik || (mf && mf.cik);
    if (!f || !filer) return void (miss = 'This fund files no Form N-PORT with the SEC (stocks, unit trusts and commodity trusts do not).');
    const dir = `https://www.sec.gov/Archives/edgar/data/${filer}/${f.acc.replace(/-/g, '')}`;
    const xml = await getCapped(`${dir}/primary_doc.xml`, env);
    if (!xml) return void (miss = 'The SEC holdings report for this fund is too large to read here.');
    const p = parseNport(xml);
    if (!p.count) return void (miss = 'The latest SEC holdings report lists no positions.');
    await attachSymbols(env, p.holdings);
    return {
      source: 'SEC Form N-PORT',
      fund: p.fund,
      seriesId: p.seriesId || (mf && mf.series) || null,
      asOf: p.asOf,
      filed: f.filed,
      url: `${dir}/${f.acc}-index.htm`,
      netAssets: p.netAssets,
      count: p.count,
      holdings: p.holdings.map(({ cusip, isin, ticker: _t, country, ...h }) => h),
    };
  });
  if (hit) return hit;
  const v = { none: true, reason: miss || 'No SEC holdings report found.' };
  if (miss) await cached(env, missKey, 86400 * 3, async () => v).catch(() => {});
  return v;
}
