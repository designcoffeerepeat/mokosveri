// SEC Form 13F-HR: quarterly long positions of large investment managers.
// Free from EDGAR. Filed up to 45 days after quarter end, so it always lags.
import { getJSON, getText, num, clamp, daysBetween, settle } from '../util.js';
import { secHeaders } from './sec.js';
import { issuerKey } from '../outlook/names.js';

// Notable managers. CIKs are SEC identifiers; names are who people know them by.
export const INVESTORS = [
  { id: 'burry', person: 'Michael Burry', fund: 'Scion Asset Management', cik: '0001649339', style: 'Deep value, contrarian' },
  // Warren Buffett handed it to Greg Abel at the end of 2025.
  { id: 'buffett', person: 'Greg Abel', fund: 'Berkshire Hathaway', cik: '0001067983', style: 'Long term value' },
  // Pershing Square reports under this number since August 2025. The old filer
  // (0001336528) sent its last one in May 2026.
  { id: 'ackman', person: 'Bill Ackman', fund: 'Pershing Square', cik: '0002026053', style: 'Concentrated activist' },
  { id: 'druckenmiller', person: 'Stanley Druckenmiller', fund: 'Duquesne Family Office', cik: '0001536411', style: 'Global macro' },
  { id: 'tepper', person: 'David Tepper', fund: 'Appaloosa', cik: '0001656456', style: 'Distressed and macro' },
  { id: 'dalio', person: 'Ray Dalio (founder)', fund: 'Bridgewater Associates', cik: '0001350694', style: 'Systematic macro' },
  { id: 'soros', person: 'George Soros', fund: 'Soros Fund Management', cik: '0001029160', style: 'Global macro' },
  { id: 'loeb', person: 'Dan Loeb', fund: 'Third Point', cik: '0001040273', style: 'Event driven activist' },
  // Greenlight has filed as DME Capital Management since 2024.
  { id: 'einhorn', person: 'David Einhorn', fund: 'Greenlight Capital', cik: '0001489933', style: 'Value, long and short' },
  { id: 'klarman', person: 'Seth Klarman', fund: 'Baupost Group', cik: '0001061768', style: 'Deep value' },
];

// Read for the outlook only, so the market sentiment score keeps its ten funds.
export const MORE_INVESTORS = [
  { id: 'wood', person: 'Cathie Wood', fund: 'ARK Investment Management', cik: '0001697748' },
  { id: 'gerstner', person: 'Brad Gerstner', fund: 'Altimeter Capital', cik: '0001541617' },
  { id: 'laffont', person: 'Philippe Laffont', fund: 'Coatue Management', cik: '0001135730' },
  { id: 'aschenbrenner', person: 'Leopold Aschenbrenner', fund: 'Situational Awareness', cik: '0002045724' },
];

const ARCHIVE = 'https://www.sec.gov/Archives/edgar/data';

// Latest two original 13F-HR filings (amendments skipped) from the submissions feed.
export function pickFilings(sub) {
  const r = (sub && sub.filings && sub.filings.recent) || {};
  const out = [];
  for (let i = 0; i < (r.form || []).length && out.length < 2; i++) {
    if (r.form[i] !== '13F-HR') continue;
    out.push({ accession: r.accessionNumber[i], filed: r.filingDate[i], period: r.reportDate ? r.reportDate[i] : null });
  }
  return out;
}

const tag = (b, t) => {
  const m = b.match(new RegExp(`<(?:\\w+:)?${t}>\\s*([^<]*)<`, 'i'));
  return m ? m[1].trim().replace(/&amp;/g, '&').replace(/&apos;|&#39;/g, "'") : '';
};

// Parse an information table. Rows for the same security (several managers or
// discretion types) are merged by CUSIP and put or call flag. Values in dollars:
// filings before 2023 reported thousands.
export function parseInfoTable(xml, filedDate = '2024-01-01') {
  const mult = filedDate < '2023-01-03' ? 1000 : 1;
  const map = new Map();
  for (const m of xml.matchAll(/<(?:\w+:)?infoTable>([\s\S]*?)<\/(?:\w+:)?infoTable>/gi)) {
    const b = m[1];
    const cusip = tag(b, 'cusip').toUpperCase();
    const putCall = tag(b, 'putCall').toLowerCase();
    const kind = putCall === 'put' ? 'put' : putCall === 'call' ? 'call' : 'long';
    const key = `${cusip}:${kind}`;
    const value = (num(tag(b, 'value')) || 0) * mult;
    const shares = num(tag(b, 'sshPrnamt')) || 0;
    const prev = map.get(key);
    if (prev) {
      prev.value += value;
      prev.shares += shares;
    } else {
      map.set(key, { key, cusip, name: tag(b, 'nameOfIssuer'), cls: tag(b, 'titleOfClass'), kind, value, shares });
    }
  }
  return [...map.values()];
}

const sum = (arr, f) => arr.reduce((s, x) => s + f(x), 0);

// Compare two quarters. Returns totals, a stance score in [-1, 1] and the
// biggest moves. The stance mixes two things a 13F can show:
//   flow: net dollars added to long stock (share changes at current prices),
//         as a share of last quarter's long book. Buying is bullish.
//   hedge: put notional minus call notional as a share of the whole book.
//         Heavy puts (Burry style) are bearish.
export function diffHoldings(cur, prev) {
  const prevMap = new Map(prev.map((h) => [h.key, h]));
  const curMap = new Map(cur.map((h) => [h.key, h]));
  const moves = [];
  let flow = 0;
  for (const h of cur) {
    const p = prevMap.get(h.key);
    const px = h.shares ? h.value / h.shares : 0;
    if (!p) {
      moves.push({ action: 'New', name: h.name, kind: h.kind, cusip: h.cusip, value: h.value, change: h.value, pct: null, shares: h.shares });
      if (h.kind === 'long') flow += h.value;
      continue;
    }
    const dSh = h.shares - p.shares;
    const pct = p.shares ? (dSh / p.shares) * 100 : null;
    const dv = dSh * px;
    if (h.kind === 'long') flow += dv;
    if (pct !== null && Math.abs(pct) >= 10) moves.push({ action: dSh > 0 ? 'Added' : 'Trimmed', name: h.name, kind: h.kind, cusip: h.cusip, value: h.value, change: dv, pct, shares: h.shares });
  }
  for (const p of prev) {
    if (curMap.has(p.key)) continue;
    moves.push({ action: 'Exited', name: p.name, kind: p.kind, cusip: p.cusip, value: 0, change: -p.value, pct: -100, shares: 0 });
    if (p.kind === 'long') flow -= p.value;
  }
  moves.sort((a, b) => Math.abs(b.change) - Math.abs(a.change));

  const longNow = sum(cur.filter((h) => h.kind === 'long'), (h) => h.value);
  const longPrev = sum(prev.filter((h) => h.kind === 'long'), (h) => h.value);
  const puts = sum(cur.filter((h) => h.kind === 'put'), (h) => h.value);
  const calls = sum(cur.filter((h) => h.kind === 'call'), (h) => h.value);
  const book = longNow + puts + calls;
  const flowPct = longPrev ? flow / longPrev : 0;
  const hedge = book ? (puts - calls) / book : 0;
  const stance = clamp(2.5 * flowPct - 2 * hedge);
  const top = [...cur].filter((h) => h.kind === 'long').sort((a, b) => b.value - a.value).slice(0, 5).map((h) => ({ name: h.name, value: h.value, weight: longNow ? (h.value / longNow) * 100 : 0 }));
  return {
    totals: { long: longNow, longPrev, puts, calls, positions: cur.length },
    flowPct: flowPct * 100,
    hedgePct: hedge * 100,
    stance,
    moves: moves.slice(0, 12),
    top,
  };
}

// The whole book in a compact form, so the outlook can say who holds a given
// stock: [issuer key, l(ong) p(ut) or c(all), dollars, shares, shares a quarter
// earlier]. Share classes of one company are added together. A position sold
// out since the last filing stays in with zero shares.
export function bookOf(cur, prev) {
  const rows = new Map();
  const add = (h, now) => {
    const k = issuerKey(h.name);
    if (!k) return;
    const id = `${k}:${h.kind}`;
    const r = rows.get(id) || [k, h.kind[0], 0, 0, 0];
    if (now) {
      r[2] += h.value;
      r[3] += h.shares;
    } else r[4] += h.shares;
    rows.set(id, r);
  };
  for (const h of cur) add(h, true);
  for (const h of prev) add(h, false);
  return [...rows.values()];
}

// How much a filing still counts. A quarter end within ~4.5 months is fresh.
// After that its weight fades to zero at about 13 months.
export function freshness(period, now = Date.now()) {
  if (!period) return 0;
  const age = daysBetween(period, now);
  if (age <= 135) return 1;
  return clamp(1 - (age - 135) / 265, 0, 1);
}

async function infoTableXml(env, cik, accession) {
  const cikPath = String(parseInt(cik, 10));
  const accPath = accession.replace(/-/g, '');
  const idx = await getJSON(`${ARCHIVE}/${cikPath}/${accPath}/index.json`, { headers: secHeaders(env) });
  const items = (idx.directory && idx.directory.item) || [];
  const xmls = items.filter((it) => /\.xml$/i.test(it.name) && !/primary_doc/i.test(it.name));
  const pick = xmls.find((it) => /info/i.test(it.name)) || xmls.sort((a, b) => num(b.size) - num(a.size))[0];
  if (!pick) throw new Error('No information table in filing');
  return getText(`${ARCHIVE}/${cikPath}/${accPath}/${pick.name}`, { headers: secHeaders(env) }, 20000);
}

// Fetch and summarize one investor. Small result so it caches cheaply.
export async function fetchInvestor(env, inv, known = null) {
  const sub = await getJSON(`https://data.sec.gov/submissions/CIK${inv.cik}.json`, { headers: secHeaders(env) });
  const filings = pickFilings(sub);
  if (!filings.length) throw new Error('No 13F filings found');
  // Same latest filing as last time: nothing to re-parse.
  if (known && known.accession === filings[0].accession) return { ...known, fetchedAt: Date.now() };
  const cur = parseInfoTable(await infoTableXml(env, inv.cik, filings[0].accession), filings[0].filed);
  const prev = filings[1] ? parseInfoTable(await infoTableXml(env, inv.cik, filings[1].accession), filings[1].filed) : [];
  const d = diffHoldings(cur, prev);
  return {
    id: inv.id,
    accession: filings[0].accession,
    filed: filings[0].filed,
    period: filings[0].period,
    prevPeriod: filings[1] ? filings[1].period : null,
    url: `https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=${inv.cik}&type=13F-HR&dateb=&owner=include&count=10`,
    ...d,
    book: bookOf(cur, prev),
    fetchedAt: Date.now(),
  };
}

const KEY = (inv) => `13f:v1:${inv.cik}`;
const REFRESH_MS = 12 * 3600e3;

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
async function writeStore(env, key, val) {
  try {
    const s = JSON.stringify(val);
    if (env.DB) await env.DB.prepare('INSERT OR REPLACE INTO cache (k, v, exp) VALUES (?, ?, ?)').bind(key, s, Date.now() + 60 * 86400e3).run();
    else if (env.CACHE) await env.CACHE.put(key, s);
  } catch {}
}

// All investors. Each request refreshes at most `budget` stale entries so the
// Worker stays under its per-request fetch limit; the rest serve stored data.
export async function allInvestors(env, budget = 3) {
  const out = [];
  let left = budget;
  for (const inv of INVESTORS) {
    const known = await readStore(env, KEY(inv));
    let data = known;
    let error = null;
    if ((!known || Date.now() - (known.fetchedAt || 0) > REFRESH_MS) && left > 0) {
      left--;
      try {
        const { book, ...summary } = await fetchInvestor(env, inv, known);
        data = summary;
        await writeStore(env, KEY(inv), data);
      } catch (e) {
        error = String(e && e.message ? e.message : e);
      }
    }
    out.push({ ...inv, ...(data || {}), pending: !data, error, weight: data ? freshness(data.period) : 0 });
  }
  return out;
}

// ---------- who holds a given stock ----------
// Every followed fund's positions in one row, looked up by company name:
//   funds  id to { accession, period, filed, url, long, checked }
//   rows   issuer key to [fund id, l p or c, dollars, shares, shares before]
export const BOOK_KEY = '13fbook:v2';
const BOOK_MS = 20 * 3600e3;
export async function allBooks(env) {
  return (await readStore(env, BOOK_KEY)) || { funds: {}, rows: {} };
}
export function mergeBooks(index, fresh) {
  const out = { funds: { ...index.funds }, rows: {} };
  const ids = new Set(fresh.map((f) => f.id));
  for (const [k, list] of Object.entries(index.rows || {})) {
    const keep = list.filter((r) => !ids.has(r[0]));
    if (keep.length) out.rows[k] = keep;
  }
  for (const f of fresh) {
    out.funds[f.id] = { accession: f.accession, period: f.period, filed: f.filed, url: f.url, long: f.totals ? f.totals.long : null };
    for (const [k, kind, value, shares, before] of f.book) (out.rows[k] = out.rows[k] || []).push([f.id, kind, Math.round(value), Math.round(shares), Math.round(before)]);
  }
  return out;
}

// Reads up to `budget` funds into it: the ones missing first, then the ones
// checked longest ago. A fund with no new filing costs one request, a new one
// five. After a failure it waits an hour and the older positions stay.
export async function refreshBooks(env, budget = 1, now = Date.now()) {
  const { funds } = await allBooks(env);
  const checked = (inv) => (funds[inv.id] || {}).checked || 0;
  const due = [...INVESTORS, ...MORE_INVESTORS]
    .filter((inv) => now - checked(inv) > BOOK_MS)
    .sort((a, b) => checked(a) - checked(b))
    .slice(0, budget);
  if (!due.length) return { read: 0, failed: 0 };
  const got = await Promise.all(due.map((inv) => settle(fetchInvestor(env, inv, funds[inv.id] && funds[inv.id].accession ? { accession: funds[inv.id].accession } : null))));
  // Looked up again, because another visit may have added a fund meanwhile.
  const index = mergeBooks(await allBooks(env), got.filter((r) => r.ok && r.value.book).map((r) => r.value));
  due.forEach((inv, i) => {
    index.funds[inv.id] = { ...index.funds[inv.id], checked: got[i].ok ? now : now - BOOK_MS + 3600e3 };
  });
  await writeStore(env, BOOK_KEY, index);
  return { read: got.filter((r) => r.ok).length, failed: got.filter((r) => !r.ok).length };
}
