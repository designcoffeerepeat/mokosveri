// SEC EDGAR: Form 4 insider filings (primary source, free, no key).
// SEC asks for a descriptive User-Agent with a contact address and max 10 req/s.
import { getJSON, getText, cached, daysAgo, num, pool } from '../util.js';

export const secHeaders = (env) => ({
  'User-Agent': env.SEC_USER_AGENT || 'Mokosveri Research contact@example.com',
  'Accept-Encoding': 'gzip, deflate',
});

// ---------- Ticker -> CIK ----------

// Daily. Only new or changed rows are written (the table is ~10k rows and
// rewriting all of it every day was pure write and read cost). The ticker
// list for the search box goes to KV in the same pass, so a search no longer
// scans the whole table in D1 on every keystroke.
export const TICKER_LIST_KEY = 'tickers:list:v1';
export async function refreshTickerTable(env) {
  const data = await getJSON('https://www.sec.gov/files/company_tickers.json', { headers: secHeaders(env) }, 20000);
  const have = new Map(((await env.DB.prepare('SELECT ticker, cik, name FROM tickers').all()).results || []).map((x) => [x.ticker, x]));
  const stmt = env.DB.prepare('INSERT OR REPLACE INTO tickers (ticker, cik, name) VALUES (?, ?, ?)');
  const stmts = [];
  const list = new Map();
  for (const r of Object.values(data)) {
    if (!r || !r.ticker) continue;
    const t = String(r.ticker).toUpperCase();
    const cik = String(r.cik_str).padStart(10, '0');
    const name = r.title || '';
    list.set(t, name);
    const old = have.get(t);
    if (!old || old.cik !== cik || (old.name || '') !== name) stmts.push(stmt.bind(t, cik, name));
  }
  for (let i = 0; i < stmts.length; i += 500) await env.DB.batch(stmts.slice(i, i + 500));
  for (const [t, x] of have) if (!list.has(t)) list.set(t, x.name || '');
  await saveTickerList(env, list).catch(() => {});
  return { listed: list.size, written: stmts.length };
}

let tickerMemo = null;
async function saveTickerList(env, list) {
  const text = [...list].map(([t, n]) => `${t}\t${String(n).replace(/[\t\n]/g, ' ')}`).join('\n');
  tickerMemo = { at: Date.now(), rows: parseTickerList(text) };
  if (env.CACHE) await env.CACHE.put(TICKER_LIST_KEY, text);
}
const parseTickerList = (text) => text.split('\n').filter(Boolean).map((l) => { const i = l.indexOf('\t'); return [l.slice(0, i), l.slice(i + 1)]; });

// [ticker, name] pairs: this isolate's copy (an hour), then KV, then one D1 read
// of the table that also fills KV.
export async function tickerList(env) {
  if (tickerMemo && Date.now() - tickerMemo.at < 3600e3) return tickerMemo.rows;
  const text = env.CACHE ? await env.CACHE.get(TICKER_LIST_KEY).catch(() => null) : null;
  if (text) {
    tickerMemo = { at: Date.now(), rows: parseTickerList(text) };
    return tickerMemo.rows;
  }
  const r = await env.DB.prepare('SELECT ticker, name FROM tickers').all();
  const list = new Map((r.results || []).map((x) => [x.ticker, x.name || '']));
  if (!list.size) return [];
  await saveTickerList(env, list).catch(() => {});
  return tickerMemo ? tickerMemo.rows : [...list];
}

// Same order as the old SQL: exact ticker, then ticker prefix, then name
// contains (case-insensitive), shorter tickers first within each, at most 8.
export function searchTickerList(rows, q) {
  const qu = q.toUpperCase();
  const ql = q.toLowerCase();
  const hits = [];
  for (const [t, n] of rows) {
    const rank = t === qu ? 0 : t.startsWith(qu) ? 1 : n.toLowerCase().includes(ql) ? 2 : -1;
    if (rank >= 0) hits.push([rank, t.length, t, n]);
  }
  hits.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  return hits.slice(0, 8).map(([, , ticker, name]) => ({ ticker, name }));
}

export async function cikForTicker(env, ticker) {
  const t = ticker.toUpperCase();
  if (env.DB) {
    const row = await env.DB.prepare('SELECT cik, name FROM tickers WHERE ticker = ?').bind(t).first();
    if (row) return row;
    const alt = await env.DB.prepare('SELECT cik, name FROM tickers WHERE ticker = ?').bind(t.replace('.', '-')).first();
    if (alt) return alt;
  }
  // Fallback: EDGAR company browse accepts a ticker in the CIK field.
  return cached(env, `cik:${t}`, 86400 * 30, async () => {
    const xml = await getText(
      `https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=${encodeURIComponent(t)}&type=4&count=10&output=atom`,
      { headers: secHeaders(env) }
    );
    const cik = (xml.match(/<cik>\s*(\d+)\s*<\/cik>/i) || [])[1];
    const name = (xml.match(/<conformed-name>\s*([^<]+)<\/conformed-name>/i) || [])[1];
    return cik ? { cik: cik.padStart(10, '0'), name: name || '' } : null;
  });
}

// ---------- Form 4 XML parser ----------

function tagVal(block, tag) {
  const re = new RegExp(`<${tag}>\\s*(?:<value>)?\\s*([^<]*)`, 'i');
  const m = block.match(re);
  return m ? decodeXml(m[1].trim()) : '';
}

function decodeXml(s) {
  return s
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;|&#39;/g, "'");
}

const truthy = (v) => v === '1' || /^true$/i.test(v);

// Insider buying rule (applies everywhere on the site): a trade counts as an
// insider purchase only when it is Form 4 code P, an acquisition, at a real
// price above $0.00, and not footnoted as compensation. Code A (grants,
// awards, bonuses) and code M (option exercises, RSU/PSU conversions) never
// count. 10b5-1 plan trades still count but are flagged.
export const PLAN_RE = /10b5-?1/i;
export const COMP_RE = /\b(compensation|bonus|in lieu of|stock awards?|equity awards?|awarded|granted|grants? of|restricted stock|RSUs?|PSUs?|performance (?:stock|shares?|units?)|vest(?:ed|ing)|employee stock purchase|stock purchase plan|ESPP|ESOP|stock ownership (?:plan|trust)|401\(k\)|matching contributions?|predetermined by the issuer|director(?:'s|s')? fees?|retainer|incentive (?:plan|award|bonus)|LTI)\b/i;
// Shares bought into a company plan account (an ESPP or ESOP trust, a 401(k))
// are not open-market buys with the insider's own cash, even when the filer
// footnotes only the holding line ("By ESPP Trust") and not the trade.
export const PLAN_HELD_RE = /\b(ESPP|ESOP|employee stock purchase|stock purchase plan|stock ownership (?:plan|trust)|401\(k\))\b/i;
export function isRealPurchase(t) {
  return !!t && t.code === 'P' && t.ad !== 'D' && Number(t.price) > 0 && Number(t.shares) > 0 && !t.comp;
}

// Bump when the purchase rule changes: rows stored under an older rule get
// re-checked against the new one (see recheckStored).
export const RULE_VERSION = 2;

// Several insiders of one company "buying" on the same day at the very same
// price is a company plan buying for them (TSMC's ESPP files 30 of these at
// once), not separate decisions with their own cash. Real cluster buys land
// on different prices.
export const PLAN_BATCH_MIN = 5;

// The filed issuerTradingSymbol is free text: typos (HRNG for HNRG), exchange
// prefixes (NYSE:FLG), share classes (BRK.B), "NONE" or "N/A". Resolve it
// against the tickers SEC lists for the issuer's CIK. Returns null when the
// issuer has no listed ticker (private funds, interval funds and the like).
export function resolveTicker(filed, cikTickers) {
  const list = (cikTickers || []).map((t) => String(t).toUpperCase()).filter(Boolean);
  if (!list.length) return null;
  const f = String(filed || '').toUpperCase().replace(/^[A-Z]+:\s*/, '').trim();
  for (const v of [f, f.replace(/[./]/g, '-')]) if (list.includes(v)) return v;
  // Prefer a plain common share line over preferreds, units and warrants.
  return list.find((t) => !/-/.test(t)) || list[0];
}

// Drops code P rows that belong to a same-day, same-price batch of
// PLAN_BATCH_MIN or more insiders of one issuer. key(r) names the issuer.
export function dropPlanBatches(rows, key = () => '') {
  const k = (r) => `${key(r)}|${r.date || r.tx_date}|${Number(r.price).toFixed(4)}`;
  const owners = new Map();
  for (const r of rows) {
    if (r.code && r.code !== 'P') continue;
    if (!owners.has(k(r))) owners.set(k(r), new Set());
    owners.get(k(r)).add(r.ownerCik || r.owner_cik || r.owner);
  }
  return rows.filter((r) => (r.code && r.code !== 'P') || owners.get(k(r)).size < PLAN_BATCH_MIN);
}

async function tickersByCik(env, ciks) {
  const out = new Map();
  const u = [...new Set(ciks.filter(Boolean))];
  // Big chunks: without idx_tickers_cik each query is a full table scan.
  for (let i = 0; i < u.length; i += 90) {
    const chunk = u.slice(i, i + 90);
    const r = await env.DB.prepare(`SELECT cik, ticker FROM tickers WHERE cik IN (${chunk.map(() => '?').join(',')})`).bind(...chunk).all();
    for (const x of r.results || []) {
      if (!out.has(x.cik)) out.set(x.cik, []);
      out.get(x.cik).push(x.ticker);
    }
  }
  return out;
}

export function parseForm4(xml) {
  const issuerBlock = (xml.match(/<issuer>([\s\S]*?)<\/issuer>/i) || [])[1] || '';
  const ticker = tagVal(issuerBlock, 'issuerTradingSymbol').toUpperCase();
  const issuer = tagVal(issuerBlock, 'issuerName');
  const issuerCik = tagVal(issuerBlock, 'issuerCik');

  const owners = [...xml.matchAll(/<reportingOwner>([\s\S]*?)<\/reportingOwner>/gi)].map((m) => {
    const b = m[1];
    return {
      name: tagVal(b, 'rptOwnerName'),
      cik: tagVal(b, 'rptOwnerCik'),
      isDirector: truthy(tagVal(b, 'isDirector')),
      isOfficer: truthy(tagVal(b, 'isOfficer')),
      isTenPct: truthy(tagVal(b, 'isTenPercentOwner')),
      title: tagVal(b, 'officerTitle'),
    };
  });
  const owner = owners[0] || { name: '', cik: '', isDirector: false, isOfficer: false, isTenPct: false, title: '' };
  const titleParts = [];
  if (owner.title) titleParts.push(owner.title);
  if (owner.isDirector) titleParts.push('Director');
  if (owner.isTenPct) titleParts.push('10% Owner');

  // Footnotes by id. A transaction's own footnotes (on its code, shares or
  // price, not on holdings after it) tell us whether a code P line was really
  // compensation and whether it ran under a 10b5-1 plan.
  const aff = truthy(tagVal(xml, 'aff10b5One'));
  const footBlock = (xml.match(/<footnotes>([\s\S]*?)<\/footnotes>/i) || [])[1] || '';
  const notes = new Map([...footBlock.matchAll(/<footnote\s+id="([^"]+)"[^>]*>([\s\S]*?)<\/footnote>/gi)].map((m) => [m[1], decodeXml(m[2].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim()]));
  const plan = aff || PLAN_RE.test(footBlock);

  const txs = [...xml.matchAll(/<nonDerivativeTransaction>([\s\S]*?)<\/nonDerivativeTransaction>/gi)].map((m) => {
    const b = m[1];
    const shares = num(tagVal(b, 'transactionShares'));
    const price = num(tagVal(b, 'transactionPricePerShare'));
    const own = b.replace(/<postTransactionAmounts>[\s\S]*?<\/postTransactionAmounts>|<ownershipNature>[\s\S]*?<\/ownershipNature>/gi, '');
    const ids = [...own.matchAll(/<footnoteId\s+id="([^"]+)"/gi)].map((x) => x[1]);
    const text = ids.map((id) => notes.get(id) || '').join(' ');
    // How the bought shares are held: "By ESPP Trust" means a plan bought them.
    const nature = (b.match(/<ownershipNature>([\s\S]*?)<\/ownershipNature>/i) || [])[1] || '';
    const natureText = [tagVal(nature, 'natureOfOwnership'), ...[...nature.matchAll(/<footnoteId\s+id="([^"]+)"/gi)].map((x) => notes.get(x[1]) || '')].join(' ');
    return {
      code: tagVal(b, 'transactionCode').toUpperCase(),
      ad: tagVal(b, 'transactionAcquiredDisposedCode').toUpperCase(),
      date: tagVal(b, 'transactionDate').slice(0, 10),
      shares,
      price,
      value: shares && price ? shares * price : 0,
      ownedAfter: num(tagVal(b, 'sharesOwnedFollowingTransaction')),
      // The box on the form, the trade's own footnote, or a 10b5-1 note in a
      // filing whose trade lines carry no footnotes of their own.
      plan10b5: aff || PLAN_RE.test(text) || (!ids.length && PLAN_RE.test(footBlock)),
      comp: COMP_RE.test(text) || PLAN_HELD_RE.test(natureText),
      footnote: text.slice(0, 300),
    };
  });

  return {
    ticker,
    issuer,
    issuerCik,
    owner: owners.map((o) => o.name).filter(Boolean).join('; ') || owner.name,
    ownerCik: owner.cik,
    title: titleParts.join(', '),
    isDirector: owner.isDirector,
    isOfficer: owner.isOfficer,
    isTenPct: owner.isTenPct,
    plan10b5: plan,
    transactions: txs,
  };
}

function rawDocPath(primaryDocument) {
  // submissions JSON gives the XSL-rendered path (xslF345X05/form4.xml); raw XML drops the prefix.
  return String(primaryDocument || '').replace(/^xsl[^/]+\//i, '');
}

// ---------- Per-company insider activity (used by ticker analysis) ----------

export async function companyInsiders(env, ticker, days = 30) {
  const info = await cikForTicker(env, ticker);
  if (!info) return { available: false, reason: 'No SEC filer found (ETFs and foreign issuers usually have no Form 4s).' };
  const cikNum = parseInt(info.cik, 10);
  const subs = await cached(env, `subs2:${cikNum}`, 900, async () => {
    const d = await getJSON(`https://data.sec.gov/submissions/CIK${info.cik}.json`, { headers: secHeaders(env) });
    const r = d.filings && d.filings.recent;
    if (!r) return { list: [] };
    // A filer of Form N-PORT is a registered fund (closed-end funds like DXYZ
    // trade like stocks, so the quote feed calls them equities).
    const isFund = r.form.some((f) => /^NPORT-P/.test(f));
    const cutoff = daysAgo(60);
    const list = [];
    for (let i = 0; i < r.form.length; i++) {
      if ((r.form[i] === '4' || r.form[i] === '4/A') && r.filingDate[i] >= cutoff) {
        list.push({ acc: r.accessionNumber[i], filed: r.filingDate[i], doc: r.primaryDocument[i] });
      }
    }
    return { name: d.name, list, isFund };
  });

  const cutoff = daysAgo(days);
  const recent = subs.list.filter((f) => f.filed >= cutoff).slice(0, 24);
  const parsed = await pool(recent, 6, async (f) =>
    cached(env, `f4v3:${f.acc}`, 86400 * 45, async () => {
      const url = `https://www.sec.gov/Archives/edgar/data/${cikNum}/${f.acc.replace(/-/g, '')}/${rawDocPath(f.doc)}`;
      const xml = await getText(url, { headers: secHeaders(env) });
      const p = parseForm4(xml);
      return { ...p, accession: f.acc, filed: f.filed, url: `https://www.sec.gov/Archives/edgar/data/${cikNum}/${f.acc.replace(/-/g, '')}/${f.acc}-index.htm` };
    })
  );

  const rows = [];
  for (const p of parsed) {
    if (!p || p.error || !p.transactions) continue;
    for (const t of p.transactions) {
      // Open-market sells, and buys that pass the insider buying rule.
      if (t.code !== 'S' && !isRealPurchase(t)) continue;
      if (t.date && t.date < cutoff) continue;
      rows.push({
        owner: p.owner,
        title: p.title,
        isOfficer: p.isOfficer,
        isDirector: p.isDirector,
        isTenPct: p.isTenPct,
        code: t.code,
        date: t.date,
        filed: p.filed,
        shares: t.shares,
        price: t.price,
        value: t.value,
        ownedAfter: t.ownedAfter,
        plan10b5: t.plan10b5 != null ? t.plan10b5 : p.plan10b5,
        url: p.url,
      });
    }
  }
  rows.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  return { available: true, cik: info.cik, name: subs.name || info.name, isFund: !!subs.isFund, filingsChecked: recent.length, transactions: dropPlanBatches(rows) };
}

// ---------- Market-wide ingestion (cron) ----------

async function eftsPage(env, start, end, from) {
  const url = `https://efts.sec.gov/LATEST/search-index?forms=4&startdt=${start}&enddt=${end}&from=${from}`;
  const d = await getJSON(url, { headers: secHeaders(env) });
  const hits = (d.hits && d.hits.hits) || [];
  return {
    total: (d.hits && d.hits.total && d.hits.total.value) || 0,
    items: hits.map((h) => {
      const [acc, file] = String(h._id).split(':');
      const s = h._source || {};
      return { acc: s.adsh || acc, file, ciks: s.ciks || [], filed: s.file_date, form: s.form || s.file_type };
    }),
  };
}

async function getState(env, k, dflt) {
  const r = await env.DB.prepare('SELECT v FROM kvstate WHERE k = ?').bind(k).first();
  return r ? JSON.parse(r.v) : dflt;
}
async function setState(env, k, v) {
  await env.DB.prepare('INSERT OR REPLACE INTO kvstate (k, v) VALUES (?, ?)').bind(k, JSON.stringify(v)).run();
}

// Pulls newest Form 4s (today/yesterday) plus walks a backfill cursor across the last N days.
export async function ingestForm4(env) {
  const perRun = parseInt(env.FORM4_PER_RUN || '35', 10);
  const days = parseInt(env.INSIDER_DAYS || '30', 10);
  const today = daysAgo(0);
  const candidates = [];
  const log = {};

  // 1) Freshest page
  try {
    const p = await eftsPage(env, daysAgo(2), today, 0);
    candidates.push(...p.items);
    log.fresh = p.items.length;
  } catch (e) {
    log.freshError = String(e.message || e);
  }

  // 2) Backfill cursor: one day at a time, newest to oldest
  let cur = await getState(env, 'form4_cursor', { date: daysAgo(1), from: 0 });
  if (cur.date < daysAgo(days)) cur = { date: daysAgo(1), from: 0, wrapped: true };
  try {
    const p = await eftsPage(env, cur.date, cur.date, cur.from);
    candidates.push(...p.items);
    const next = cur.from + p.items.length;
    if (!p.items.length || next >= p.total) cur = { date: daysAgo(1, new Date(cur.date + 'T12:00:00Z')), from: 0 };
    else cur = { date: cur.date, from: next };
    await setState(env, 'form4_cursor', cur);
    log.backfill = { ...cur, got: p.items.length, total: p.total };
  } catch (e) {
    log.backfillError = String(e.message || e);
  }

  // Dedupe and drop already processed
  const seen = new Set();
  const uniq = candidates.filter((c) => c.acc && !seen.has(c.acc) && seen.add(c.acc));
  const todo = [];
  for (let i = 0; i < uniq.length; i += 50) {
    const chunk = uniq.slice(i, i + 50);
    const q = `SELECT accession FROM processed WHERE accession IN (${chunk.map(() => '?').join(',')})`;
    const done = await env.DB.prepare(q).bind(...chunk.map((c) => c.acc)).all();
    const doneSet = new Set((done.results || []).map((r) => r.accession));
    for (const c of chunk) if (!doneSet.has(c.acc)) todo.push(c);
  }
  // Filings stored under an older purchase rule go first, so stale rows
  // (like ESPP purchases saved before the rule caught them) clear quickly.
  const re = await recheckQueue(env, log);
  // A re-checked filing costs two fetches (its index, then the XML), and
  // Workers Free allows 50 per run, so it takes two slots.
  const batch = [...re, ...todo.slice(0, Math.max(0, perRun - 2 * re.length))];
  log.todo = todo.length;

  const ins = env.DB.prepare(
    `INSERT OR IGNORE INTO insider_tx (accession, ticker, issuer, issuer_cik, owner, owner_cik, title, is_director, is_officer, is_ten_pct, code, ad, tx_date, filed_date, shares, price, value, owned_after, plan_10b5)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
  );
  const mark = env.DB.prepare('INSERT OR REPLACE INTO processed (accession, filed_date, status) VALUES (?, ?, ?)');

  const results = await pool(batch, 6, async (c) => {
    let file = c.file;
    const cikPath = parseInt(c.ciks[0] || '0', 10);
    const accPath = c.acc.replace(/-/g, '');
    if (!file || !/\.xml$/i.test(file)) {
      const idx = await getJSON(`https://www.sec.gov/Archives/edgar/data/${cikPath}/${accPath}/index.json`, { headers: secHeaders(env) });
      const f = (idx.directory && idx.directory.item || []).find((i) => /\.xml$/i.test(i.name) && !/^xsl/i.test(i.name));
      if (!f) return { c, p: null };
      file = f.name;
    }
    const xml = await getText(`https://www.sec.gov/Archives/edgar/data/${cikPath}/${accPath}/${file.replace(/^xsl[^/]+\//i, '')}`, { headers: secHeaders(env) });
    return { c, p: parseForm4(xml) };
  });

  const stmts = [];
  let txCount = 0;
  const cikTickers = await tickersByCik(env, results.filter((r) => r && !r.error && r.p).map((r) => String(r.p.issuerCik || '').padStart(10, '0')));
  for (const r of results) {
    if (!r || r.error) continue;
    const { c, p } = r;
    stmts.push(mark.bind(c.acc, c.filed || today, p ? 'ok' : 'skip'));
    if (c.recheck) stmts.push(env.DB.prepare("DELETE FROM insider_tx WHERE accession = ? AND code = 'P'").bind(c.acc));
    if (!p) continue;
    // A ticker the issuer's CIK does not list is a typo or not a listed stock.
    const tk = resolveTicker(p.ticker, cikTickers.get(String(p.issuerCik || '').padStart(10, '0')));
    for (const t of p.transactions) {
      if (t.code !== 'S' && !isRealPurchase(t)) continue;
      txCount++;
      stmts.push(
        ins.bind(c.acc, tk, p.issuer, p.issuerCik, p.owner, p.ownerCik, p.title, p.isDirector ? 1 : 0, p.isOfficer ? 1 : 0, p.isTenPct ? 1 : 0, t.code, t.ad, t.date, c.filed || today, t.shares, t.price, t.value, t.ownedAfter, t.plan10b5 ? 1 : 0)
      );
    }
  }
  if (stmts.length) await env.DB.batch(stmts);
  log.processed = results.filter((r) => r && !r.error).length;
  log.errors = results.filter((r) => r && r.error).length;
  log.transactions = txCount;
  return log;
}

// When RULE_VERSION goes up, every stored code P row is suspect: queue its
// filing (newest first) and re-parse a few per run under the current rule.
// Each re-parsed filing's code P rows are replaced, so rows that no longer
// pass drop out. Until then the plan batch filter and ticker check in
// recentInsiderBuys keep the worst of them off the site.
async function recheckQueue(env, log) {
  const RECHECK_PER_RUN = 12;
  let q = await getState(env, 'insider_recheck', null);
  if (!q || q.v !== RULE_VERSION) {
    const r = await env.DB.prepare(
      `SELECT accession AS acc, MAX(issuer_cik) AS cik, MAX(filed_date) AS filed FROM insider_tx WHERE code = 'P' AND tx_date >= ? GROUP BY accession ORDER BY MAX(tx_date) DESC`
    ).bind(daysAgo(parseInt(env.INSIDER_DAYS || '30', 10) + 5)).all();
    q = { v: RULE_VERSION, list: (r.results || []).map((x) => ({ acc: x.acc, ciks: [x.cik], filed: x.filed })) };
    log.recheckQueued = q.list.length;
  }
  const take = q.list.slice(0, RECHECK_PER_RUN);
  q.list = q.list.slice(RECHECK_PER_RUN);
  await setState(env, 'insider_recheck', q);
  log.recheckLeft = q.list.length;
  return take.map((c) => ({ ...c, recheck: true }));
}

// Aggregated recent open-market buying from the D1 store.
export async function recentInsiderBuys(env, days = 30, limit = 25) {
  const since = daysAgo(days);
  // Grouped by issuer CIK (not the free-text filed ticker), skipping
  // same-day, same-price plan batches; the ticker is then checked against
  // the tickers SEC lists for that CIK.
  const q = `WITH p AS (SELECT * FROM insider_tx WHERE code = 'P' AND tx_date >= ? AND price > 0 AND value > 0 AND issuer_cik IS NOT NULL AND issuer_cik != ''),
    batch AS (SELECT issuer_cik, tx_date, price FROM p GROUP BY issuer_cik, tx_date, price HAVING COUNT(DISTINCT owner_cik) >= ${PLAN_BATCH_MIN})
    SELECT MAX(p.ticker) AS ticker, MAX(issuer) AS issuer, p.issuer_cik AS issuer_cik, COUNT(DISTINCT owner_cik) AS buyers, SUM(value) AS total_value,
      SUM(shares) AS total_shares, MAX(p.tx_date) AS last_date,
      SUM(plan_10b5) AS plan_buys,
      SUM(CASE WHEN title LIKE '%CEO%' OR title LIKE '%Chief Executive%' OR title LIKE '%CFO%' OR title LIKE '%Chief Financial%' OR title LIKE '%President%' OR title LIKE '%Chair%' THEN 1 ELSE 0 END) AS csuite,
      GROUP_CONCAT(DISTINCT owner) AS owners
    FROM p WHERE NOT EXISTS (SELECT 1 FROM batch b WHERE b.issuer_cik = p.issuer_cik AND b.tx_date = p.tx_date AND b.price = p.price)
    GROUP BY p.issuer_cik ORDER BY buyers DESC, total_value DESC LIMIT ?`;
  const r = await env.DB.prepare(q).bind(since, limit).all();
  // Listed tickers for just the issuers kept, in one query after the LIMIT.
  // A per-group subquery here read the whole tickers table once per issuer.
  const byCik = await tickersByCik(env, (r.results || []).map((x) => x.issuer_cik));
  return (r.results || [])
    .map((x) => ({ ...x, ticker: resolveTicker(x.ticker, byCik.get(x.issuer_cik) || []), source: 'SEC Form 4' }))
    .filter((x) => x.ticker);
}

export async function tickerInsiderFromDb(env, ticker, days = 30) {
  const r = await env.DB.prepare(
    `SELECT owner, title, is_officer, is_director, is_ten_pct, code, tx_date, filed_date, shares, price, value, owned_after, plan_10b5, accession
     FROM insider_tx WHERE ticker = ? AND tx_date >= ? AND (code != 'P' OR price > 0) ORDER BY tx_date DESC LIMIT 100`
  )
    .bind(ticker, daysAgo(days))
    .all();
  return dropPlanBatches(r.results || []);
}

export async function pruneOld(env) {
  await env.DB.prepare('DELETE FROM cache WHERE exp < ?').bind(Date.now()).run();
  await env.DB.prepare('DELETE FROM insider_tx WHERE tx_date < ?').bind(daysAgo(120)).run();
  await env.DB.prepare('DELETE FROM processed WHERE filed_date < ?').bind(daysAgo(60)).run();
}
