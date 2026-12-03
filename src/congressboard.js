// Congress scorecard: can you copy a member's trades after they disclose them?
//
// For every member we score their disclosed buys two ways:
//   - Total return: bought at the close on the trade date, sold at the close on
//     the date of their next disclosed sale of that stock (or still held today).
//   - Delay-adjusted return: the same trades made on the disclosure dates, the
//     only dates a follower could act on.
// Each buy is weighted by its reported dollar size (the middle of the STOCK Act
// range), and the same cash flows are run through SPY as the S&P 500 benchmark.
// A narrow gap between the two returns means the trades still work after the
// filing delay; a wide one (or buys and sales disclosed together) means they do
// not. That gap drives the 1 to 5 copyability score.
//
// Data: up to three years of trades from the Capitol Trades feed, backfilled a
// few pages per run, and Yahoo daily closes. Everything is kept in D1
// (migration 0006) so each run stays inside the Workers Free subrequest budget.
import { getJSON, BROWSER_UA, cached, daysAgo, yahooSymbol, settle } from './util.js';
import { writesToday } from './d1meter.js';

export const BOARD_KEY = 'cboard:v1';
export const YEARS = 3;
export const MIN_BUYS = 5;
const CUTOFF_DAYS = YEARS * 365 + 30;
const FRESH_PAGES = 2;
const BACKFILL_PAGES = 5;
// The board query set scans congress_tx about seven times. Rebuilding it every
// run blew through D1's free 5 million daily row reads, so the job runs at
// most twice a day once it has caught up (trades are disclosed weeks late
// anyway). While the backfill or pricing is still catching up it keeps its
// hourly slot for those cheap steps, and the board is still rebuilt at most
// every BOARD_EVERY_MS.
export const BOARD_EVERY_MS = 12 * 3600e3;
export const RUN_EVERY_MS = 12 * 3600e3;
export const RUN_KEY = 'cboard:ran';
const BOARD_TTL_MS = 7 * 864e5;
// The backfill and pricing write about 3,000 D1 rows per hourly run (every
// new trade also writes its three index entries). Left alone that was half of
// D1's free 100,000 daily writes, which paused every other background job by
// mid afternoon. Past this many writes in a UTC day the scorecard stops
// fetching and pricing until midnight UTC; the backfill just takes more days.
export const DEFAULT_WRITE_CAP = 15_000;
export const writeCap = (env) => {
  const n = parseInt((env && env.CBOARD_WRITE_CAP) || '', 10);
  return n > 0 ? n : DEFAULT_WRITE_CAP;
};
async function overWriteCap(env) {
  try {
    const w = await writesToday(env);
    return (w.by['job:cboard'] || 0) >= writeCap(env);
  } catch {
    return false;
  }
}
const H = { 'User-Agent': BROWSER_UA, Accept: 'application/json' };
const CT_H = { ...H, Origin: 'https://www.capitoltrades.com', Referer: 'https://www.capitoltrades.com/' };

// ---------- trades ----------
const nameKey = (s) => String(s || '').toLowerCase().replace(/[^a-z ]/g, ' ').split(/\s+/).filter(Boolean).join(' ');
const cleanT = (t) => String(t || '').toUpperCase().replace(/:[A-Z]+$/, '');
const NOT_SHARES = /option|bond|fund|crypto|note|cd\b|future|warrant|municipal/i;

// One Capitol Trades row to a congress_tx row, or null when it is not a stock
// or ETF buy or sale with a usable ticker and dates.
export function fromCapitolTrades(x) {
  const p = x.politician || {};
  const member = `${p.firstName || ''} ${p.lastName || ''}`.trim();
  const ticker = cleanT(x.issuer && x.issuer.issuerTicker);
  const type = /buy|purch/i.test(x.txType) ? 'buy' : /sell|sale/i.test(x.txType) ? 'sell' : '';
  const tx = String(x.txDate || '').slice(0, 10);
  const filed = String(x.pubDate || x.filingDate || '').slice(0, 10);
  const asset = x.asset && x.asset.assetType;
  if (!member || !type || !tx || !filed || !/^[A-Z][A-Z.\-]{0,6}$/.test(ticker)) return null;
  if (asset && NOT_SHARES.test(asset)) return null;
  const mkey = x._politicianId ? `ct:${x._politicianId}` : nameKey(member);
  const value = Number(x.value) || 0;
  return {
    k: x._txId ? `ct:${x._txId}` : [mkey, ticker, type, tx, filed, value].join('|'),
    mkey,
    member,
    chamber: p.chamber || x.chamber || '',
    party: p.party || '',
    ticker,
    type,
    value,
    tx_date: tx,
    filed_date: filed < tx ? tx : filed,
  };
}

async function ctPage(page) {
  const d = await getJSON(`https://bff.capitoltrades.com/trades?per_page=100&pageSize=100&page=${page}&sortBy=-pubDate`, { headers: CT_H });
  return d.data || [];
}

async function kvGet(env, k, dflt) {
  const r = await env.DB.prepare('SELECT v FROM kvstate WHERE k = ?').bind(k).first();
  return r ? JSON.parse(r.v) : dflt;
}
const kvSet = (env, k, v) => env.DB.prepare('INSERT OR REPLACE INTO kvstate (k, v) VALUES (?, ?)').bind(k, JSON.stringify(v));

async function insertTrades(env, rows) {
  if (!rows.length) return 0;
  const st = env.DB.prepare(
    'INSERT OR IGNORE INTO congress_tx (k, mkey, member, chamber, party, ticker, type, value, tx_date, filed_date) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
  );
  const res = await env.DB.batch(rows.map((r) => st.bind(r.k, r.mkey, r.member, r.chamber, r.party, r.ticker, r.type, r.value, r.tx_date, r.filed_date)));
  return res.reduce((s, x) => s + ((x.meta && x.meta.changes) || 0), 0);
}

// Newest pages every run, plus the next few older pages until three years are
// covered. Pages shift as new trades arrive, so some rows are seen twice; the
// primary key drops the repeats.
export async function syncTrades(env) {
  const cutoff = daysAgo(CUTOFF_DAYS);
  const state = await kvGet(env, 'cboard:backfill:v2', { page: FRESH_PAGES + 1, done: false });
  const pages = Array.from({ length: FRESH_PAGES }, (_, i) => i + 1);
  if (!state.done) for (let i = 0; i < BACKFILL_PAGES; i++) pages.push(state.page + i);
  const got = await Promise.all(pages.map((p) => settle(ctPage(p))));
  const rows = [];
  let oldest = null;
  let emptyBackfill = false;
  got.forEach((g, i) => {
    if (!g.ok) return;
    if (pages[i] > FRESH_PAGES && !g.value.length) emptyBackfill = true;
    for (const x of g.value) {
      const pub = String(x.pubDate || '').slice(0, 10);
      if (pages[i] > FRESH_PAGES && pub && (!oldest || pub < oldest)) oldest = pub;
      const r = fromCapitolTrades(x);
      if (r && r.tx_date >= cutoff) rows.push(r);
    }
  });
  if (!got[0].ok) throw new Error(`Capitol Trades: ${got[0].error}`);
  const added = await insertTrades(env, rows);
  if (!state.done) {
    const okBackfill = got.slice(FRESH_PAGES).every((g) => g.ok);
    const next = okBackfill ? { page: state.page + BACKFILL_PAGES, done: emptyBackfill || (oldest && oldest < cutoff), oldest: oldest || state.oldest || null } : state;
    await kvSet(env, 'cboard:backfill:v2', next).run();
  }
  return { pages: pages.length, failed: got.filter((g) => !g.ok).length, added, backfill: state.done ? 'done' : state.page };
}

// ---------- prices ----------
// Daily closes as parallel arrays of YYYY-MM-DD dates and prices.
export function seriesFrom(r) {
  const ts = r.timestamp || [];
  const close = (r.indicators && r.indicators.quote && r.indicators.quote[0] && r.indicators.quote[0].close) || [];
  const off = (r.meta && r.meta.gmtoffset) || 0;
  const d = [];
  const c = [];
  for (let i = 0; i < ts.length; i++) {
    const v = Number(close[i]);
    if (!(v > 0) || !isFinite(v)) continue;
    d.push(new Date((ts[i] + off) * 1000).toISOString().slice(0, 10));
    c.push(v);
  }
  const last = r.meta && r.meta.regularMarketPrice > 0 ? r.meta.regularMarketPrice : c[c.length - 1];
  return { d, c, last: last || null };
}

async function dailySeries(ticker, from) {
  const p1 = Math.floor(Date.parse(from + 'T00:00:00Z') / 1000) - 10 * 86400;
  const p2 = Math.floor(Date.now() / 1000) + 86400;
  const sym = encodeURIComponent(yahooSymbol(ticker));
  const qs = `period1=${p1}&period2=${p2}&interval=1d&includePrePost=false`;
  let d;
  try {
    d = await getJSON(`https://query1.finance.yahoo.com/v8/finance/chart/${sym}?${qs}`, { headers: H }, 8000);
  } catch (e) {
    if (/HTTP 404/.test(e.message)) throw e;
    d = await getJSON(`https://query2.finance.yahoo.com/v8/finance/chart/${sym}?${qs}`, { headers: H }, 8000);
  }
  const r = d.chart && d.chart.result && d.chart.result[0];
  if (!r || !r.timestamp) throw new Error('No price data');
  return seriesFrom(r);
}

// Close on the date, or the next trading day after it (weekends, holidays).
// Null before the first bar (not listed yet) and the last close after the end.
export function priceOn(s, date) {
  if (!s || !s.d.length || !date || date < s.d[0]) return null;
  let lo = 0;
  let hi = s.d.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (s.d[mid] < date) lo = mid + 1;
    else hi = mid;
  }
  return lo < s.d.length ? s.c[lo] : s.c[s.c.length - 1];
}

const r4 = (x) => (x == null ? null : Math.round(x * 1e4) / 1e4);

// Entry and exit prices for every buy of one ticker. A buy is closed by the
// same member's next disclosed sale of that stock (a partial sale counts as a
// full exit, since only ranges are reported). The follower buys and sells on
// the disclosure dates, never before the buy itself was disclosed.
export function priceTicker(rows, px, spy) {
  const sells = new Map();
  for (const r of rows) if (r.type === 'sell') (sells.get(r.mkey) || sells.set(r.mkey, []).get(r.mkey)).push(r);
  for (const list of sells.values()) list.sort((a, b) => a.tx_date.localeCompare(b.tx_date));
  return rows.map((r) => {
    if (r.type !== 'buy') return { k: r.k, priced: 1 };
    const exit = (sells.get(r.mkey) || []).find((s) => s.tx_date > r.tx_date) || null;
    const outD = exit ? (exit.filed_date > r.filed_date ? exit.filed_date : r.filed_date) : null;
    return {
      k: r.k,
      priced: 1,
      px_in: r4(priceOn(px, r.tx_date)),
      px_out: exit ? r4(priceOn(px, exit.tx_date)) : null,
      pxd_in: r4(priceOn(px, r.filed_date)),
      pxd_out: exit ? r4(priceOn(px, outD)) : null,
      spy_in: r4(priceOn(spy, r.tx_date)),
      spy_out: exit ? r4(priceOn(spy, exit.tx_date)) : null,
      spyd_in: r4(priceOn(spy, r.filed_date)),
      spyd_out: exit ? r4(priceOn(spy, outD)) : null,
      is_open: exit ? 0 : 1,
      sameday: exit && exit.filed_date === r.filed_date ? 1 : 0,
      exit_filed: outD,
    };
  });
}

const PCOLS = ['priced', 'px_in', 'px_out', 'pxd_in', 'pxd_out', 'spy_in', 'spy_out', 'spyd_in', 'spyd_out', 'is_open', 'sameday', 'exit_filed'];
const same = (a, b) => PCOLS.every((c) => (a[c] ?? null) === (b[c] ?? null));

async function spySeries(env) {
  return cached(env, 'cboard:spy', 12 * 3600, () => dailySeries('SPY', daysAgo(CUTOFF_DAYS + 10)));
}

// Prices the tickers with new trades (most trades first), then refreshes the
// latest close of the ones not checked for a day.
export async function priceTrades(env, budget = 20) {
  const now = Date.now();
  const cutoff = daysAgo(CUTOFF_DAYS);
  const spy = await spySeries(env);
  const stmts = [env.DB.prepare('INSERT OR REPLACE INTO congress_px (ticker, last, updated, status) VALUES (?, ?, ?, ?)').bind('SPY', spy.last, now, 'ok')];
  const todo = (
    await env.DB.prepare(
      `SELECT t.ticker, COUNT(*) AS n FROM congress_tx t LEFT JOIN congress_px p ON p.ticker = t.ticker
       WHERE t.priced = 0 AND (p.status IS NULL OR p.status != 'nodata' OR p.updated <= ?) GROUP BY t.ticker ORDER BY n DESC LIMIT ?`
    )
      .bind(now - 7 * 864e5, budget)
      .all()
  ).results.map((x) => x.ticker);
  const stale = todo.length < budget
    ? (
        await env.DB.prepare("SELECT ticker FROM congress_px WHERE status = 'ok' AND ticker != 'SPY' AND updated < ? ORDER BY updated LIMIT ?")
          .bind(now - 20 * 3600e3, budget - todo.length)
          .all()
      ).results.map((x) => x.ticker).filter((t) => !todo.includes(t))
    : [];
  const upd = env.DB.prepare(`UPDATE congress_tx SET ${PCOLS.map((c) => `${c} = ?`).join(', ')} WHERE k = ?`);
  const out = { priced: 0, refreshed: 0, nodata: 0, writes: 0 };
  const jobs = [
    ...todo.map((t) => async () => {
      const rows = (await env.DB.prepare(`SELECT k, mkey, type, tx_date, filed_date, ${PCOLS.join(', ')} FROM congress_tx WHERE ticker = ? AND tx_date >= ?`).bind(t, cutoff).all()).results;
      const first = rows.reduce((m, r) => (r.tx_date < m ? r.tx_date : m), daysAgo(0));
      const s = await settle(dailySeries(t, first));
      if (!s.ok) {
        out.nodata++;
        stmts.push(env.DB.prepare('INSERT OR REPLACE INTO congress_px (ticker, last, updated, status) VALUES (?, NULL, ?, ?)').bind(t, now, 'nodata'));
        return;
      }
      const byK = new Map(rows.map((r) => [r.k, r]));
      for (const p of priceTicker(rows, s.value, spy)) {
        const full = { priced: 1, px_in: null, px_out: null, pxd_in: null, pxd_out: null, spy_in: null, spy_out: null, spyd_in: null, spyd_out: null, is_open: 0, sameday: 0, exit_filed: null, ...p };
        if (same(byK.get(p.k), full)) continue;
        stmts.push(upd.bind(...PCOLS.map((c) => full[c]), p.k));
        out.writes++;
      }
      stmts.push(env.DB.prepare('INSERT OR REPLACE INTO congress_px (ticker, last, updated, status) VALUES (?, ?, ?, ?)').bind(t, s.value.last, now, 'ok'));
      out.priced++;
    }),
    ...stale.map((t) => async () => {
      const s = await settle(dailySeries(t, daysAgo(7)));
      if (!s.ok) return;
      stmts.push(env.DB.prepare('UPDATE congress_px SET last = ?, updated = ? WHERE ticker = ?').bind(s.value.last, now, t));
      out.refreshed++;
    }),
  ];
  // Six at a time keeps Yahoo happy and the run short.
  for (let i = 0; i < jobs.length; i += 6) await Promise.all(jobs.slice(i, i + 6).map((f) => f()));
  for (let i = 0; i < stmts.length; i += 200) await env.DB.batch(stmts.slice(i, i + 200));
  return out;
}

// ---------- scoring ----------
export const SCORE_LABELS = { 5: 'Easy to copy', 4: 'Copyable', 3: 'Some lag cost', 2: 'Hard to copy', 1: 'Avoid copying' };

// 1 to 5 from the gap between total and delay-adjusted return, as a share of
// the total return (at least 10 points, so tiny returns do not swing it).
// One step up when the delay-adjusted return still beats the S&P by at least
// half of what the real trades beat it by. Capped at 2 when a fifth or more of
// the closed buys were disclosed the same day as their sale, and one step down
// for members who take more than 45 days on average to disclose.
export function copyScore(s) {
  if (!s || s.buys < MIN_BUYS || s.roi == null || s.roiD == null) return null;
  const why = [];
  const gap = s.roi - s.roiD;
  const ratio = gap / Math.max(Math.abs(s.roi), 10);
  let score = gap <= 0 || ratio <= 0.1 ? 5 : ratio <= 0.2 ? 4 : ratio <= 0.35 ? 3 : ratio <= 0.6 ? 2 : 1;
  if (gap <= 0) why.push('Delay-adjusted return is as good or better than the real trades');
  else why.push(`Following on disclosure loses ${gap.toFixed(1)} points of a ${s.roi.toFixed(1)}% return (${Math.round(Math.min(ratio, 9.99) * 100)}%)`);
  if (score >= 2 && score <= 4 && s.spy != null && s.spyD != null && s.roiD > s.spyD && s.roiD - s.spyD >= 0.5 * (s.roi - s.spy)) {
    score++;
    why.push('Still well ahead of the S&P 500 after the delay');
  }
  if (s.sameShare >= 0.2) {
    if (score > 2) score = 2;
    why.push(`${Math.round(s.sameShare * 100)}% of closed buys were disclosed together with their sale, so they could not be followed`);
  }
  if (s.delay > 45) {
    score = Math.max(1, score - 1);
    why.push(`Discloses ${Math.round(s.delay)} days after trading on average, past the 45 day limit`);
  }
  return { score, label: SCORE_LABELS[score], why };
}

const pct = (gain, base) => (base > 0 ? (gain / base) * 100 : null);

// Per member totals for buys made on or after `since`. `spyLast` values still
// open SPY legs at today's price. `until` (optional) keeps only buys made
// before it whose sale was also disclosed before it: what was known that day.
async function windowStats(env, since, spyLast, until = null) {
  const r = await env.DB.prepare(
    `SELECT t.mkey, MAX(t.member) AS member, MAX(t.chamber) AS chamber, MAX(t.party) AS party, COUNT(*) AS buys, SUM(t.value) AS invested,
       SUM(t.value * (COALESCE(t.px_out, p.last) / t.px_in - 1)) AS gain,
       SUM(t.value * (COALESCE(t.pxd_out, p.last) / t.pxd_in - 1)) AS gain_d,
       SUM(t.value * (COALESCE(t.spy_out, ?1) / t.spy_in - 1)) AS spy_gain,
       SUM(t.value * (COALESCE(t.spyd_out, ?1) / t.spyd_in - 1)) AS spyd_gain,
       SUM(1 - t.is_open) AS closed, SUM(t.sameday) AS sameday,
       SUM(CASE WHEN t.is_open = 1 THEN t.value * p.last / t.px_in ELSE 0 END) AS open_value,
       AVG(julianday(t.filed_date) - julianday(t.tx_date)) AS delay,
       MAX(t.filed_date) AS latest
     FROM congress_tx t JOIN congress_px p ON p.ticker = t.ticker AND p.status = 'ok'
     WHERE t.type = 'buy' AND t.priced = 1 AND t.tx_date >= ?2 AND t.value > 0
       AND t.px_in > 0 AND t.pxd_in > 0 AND t.spy_in > 0 AND t.spyd_in > 0 AND p.last > 0
       ${until ? 'AND t.tx_date < ?3 AND t.is_open = 0 AND t.exit_filed < ?3' : ''}
     GROUP BY t.mkey`
  )
    .bind(...(until ? [spyLast, since, until] : [spyLast, since]))
    .all();
  const m = new Map();
  for (const x of r.results || []) {
    m.set(x.mkey, {
      member: x.member,
      chamber: x.chamber,
      party: x.party,
      buys: x.buys,
      invested: x.invested,
      roi: pct(x.gain, x.invested),
      roiD: pct(x.gain_d, x.invested),
      spy: pct(x.spy_gain, x.invested),
      spyD: pct(x.spyd_gain, x.invested),
      openValue: x.open_value || 0,
      sameShare: x.closed ? x.sameday / x.closed : 0,
      sameday: x.sameday || 0,
      delay: x.delay,
      latest: x.latest,
    });
  }
  return m;
}

// Out of sample check: members scored only on what was public 12 months
// ago, then their buys disclosed since, bought on the disclosure date, against
// SPY over the same dates. Grouped by that earlier score.
export const BUCKETS = [
  ['high', 'Scored 4 or 5', (s) => s >= 4],
  ['mid', 'Scored 3', (s) => s === 3],
  ['low', 'Scored 1 or 2', (s) => s && s <= 2],
  ['all', 'Every member', () => true],
];

export function bucketValidation(prior, after) {
  const out = BUCKETS.map(([key, label]) => ({ key, label, members: 0, buys: 0, invested: 0, gain: 0, spy: 0, hits: 0 }));
  for (const [mkey, a] of after) {
    const sc = prior.get(mkey);
    BUCKETS.forEach(([, , test], i) => {
      if (i < 3 && !sc) return;
      if (!test(sc ? sc.score : null)) return;
      const b = out[i];
      b.members++;
      b.buys += a.buys;
      b.invested += a.invested;
      b.gain += a.gain;
      b.spy += a.spy;
      b.hits += a.hits;
    });
  }
  return out.map((b) => ({
    key: b.key,
    label: b.label,
    members: b.members,
    buys: b.buys,
    ret: b.invested > 0 ? Math.round((b.gain / b.invested) * 1000) / 10 : null,
    spy: b.invested > 0 ? Math.round((b.spy / b.invested) * 1000) / 10 : null,
    excess: b.invested > 0 ? Math.round(((b.gain - b.spy) / b.invested) * 1000) / 10 : null,
    hitRate: b.buys ? Math.round((b.hits / b.buys) * 100) : null,
  }));
}

async function validation(env, spyLast) {
  const cutoff = daysAgo(365);
  const prior = await windowStats(env, daysAgo(YEARS * 365), spyLast, cutoff);
  const scores = new Map([...prior.entries()].map(([k, s]) => [k, copyScore(s)]).filter(([, v]) => v));
  const r = await env.DB.prepare(
    `SELECT t.mkey, COUNT(*) AS buys, SUM(t.value) AS invested,
       SUM(t.value * (COALESCE(t.pxd_out, p.last) / t.pxd_in - 1)) AS gain,
       SUM(t.value * (COALESCE(t.spyd_out, ?1) / t.spyd_in - 1)) AS spy,
       SUM(CASE WHEN COALESCE(t.pxd_out, p.last) / t.pxd_in > COALESCE(t.spyd_out, ?1) / t.spyd_in THEN 1 ELSE 0 END) AS hits
     FROM congress_tx t JOIN congress_px p ON p.ticker = t.ticker AND p.status = 'ok'
     WHERE t.type = 'buy' AND t.priced = 1 AND t.filed_date >= ?2 AND t.value > 0 AND t.pxd_in > 0 AND t.spyd_in > 0 AND p.last > 0
     GROUP BY t.mkey`
  )
    .bind(spyLast, cutoff)
    .all();
  const after = new Map((r.results || []).map((x) => [x.mkey, x]));
  return { cutoff, scoredThen: scores.size, buckets: bucketValidation(scores, after) };
}

const round1 = (x) => (x == null || !isFinite(x) ? null : Math.round(x * 10) / 10);
const slim = (s) =>
  s && {
    buys: s.buys,
    invested: Math.round(s.invested),
    roi: round1(s.roi),
    roiD: round1(s.roiD),
    spy: round1(s.spy),
    spyD: round1(s.spyD),
    openValue: Math.round(s.openValue),
    sameday: s.sameday,
    delay: round1(s.delay),
  };

export async function buildBoard(env) {
  const spyRow = await env.DB.prepare("SELECT last FROM congress_px WHERE ticker = 'SPY'").first();
  if (!spyRow || !spyRow.last) return null;
  const since3 = daysAgo(YEARS * 365);
  const since1 = daysAgo(365);
  const [y3, y1, holds, cov, bf, check] = await Promise.all([
    windowStats(env, since3, spyRow.last),
    windowStats(env, since1, spyRow.last),
    env.DB.prepare(
      `SELECT t.mkey, t.ticker, SUM(t.value * p.last / t.px_in) AS v FROM congress_tx t JOIN congress_px p ON p.ticker = t.ticker AND p.status = 'ok'
       WHERE t.type = 'buy' AND t.is_open = 1 AND t.px_in > 0 AND t.tx_date >= ? GROUP BY t.mkey, t.ticker`
    )
      .bind(since3)
      .all(),
    env.DB.prepare(
      `SELECT COUNT(*) AS trades, SUM(CASE WHEN type = 'buy' THEN 1 ELSE 0 END) AS buys, SUM(CASE WHEN type = 'buy' AND priced = 1 AND px_in > 0 AND pxd_in > 0 THEN 1 ELSE 0 END) AS scored,
         SUM(priced = 0) AS waiting, MIN(tx_date) AS oldest, COUNT(DISTINCT mkey) AS members FROM congress_tx WHERE tx_date >= ?`
    )
      .bind(since3)
      .first(),
    kvGet(env, 'cboard:backfill:v2', { done: false }),
    validation(env, spyRow.last),
  ]);
  const top = new Map();
  for (const h of holds.results || []) (top.get(h.mkey) || top.set(h.mkey, []).get(h.mkey)).push(h);
  const members = [...y3.entries()].map(([mkey, s]) => {
    const one = y1.get(mkey) || null;
    const sc = copyScore(s);
    const sc1 = copyScore(one);
    if (sc && sc1 && sc1.score > sc.score) sc.why.push(`The gap is narrower over the last 12 months (${sc1.score} of 5 on those trades alone)`);
    return {
      key: mkey,
      member: s.member,
      chamber: s.chamber,
      party: s.party,
      latest: s.latest,
      y3: slim(s),
      y1: slim(one),
      score: sc ? sc.score : null,
      label: sc ? sc.label : 'Too few trades',
      why: sc ? sc.why : [`Needs at least ${MIN_BUYS} scored buys in ${YEARS} years`],
      holdings: (top.get(mkey) || []).sort((a, b) => b.v - a.v).slice(0, 8).map((h) => ({ ticker: h.ticker, value: Math.round(h.v) })),
    };
  });
  members.sort((a, b) => (b.score || 0) - (a.score || 0) || (b.y3.roiD ?? -1e9) - (a.y3.roiD ?? -1e9));
  return {
    updated: new Date().toISOString(),
    years: YEARS,
    minBuys: MIN_BUYS,
    coverage: { ...cov, backfillDone: !!bf.done, backfilledTo: bf.oldest || null },
    check,
    members,
  };
}

// One scheduled run: new trades, a slice of prices, then the board.
// Backfill still running, or trades waiting for prices (not counting tickers
// marked as having no data this week). Cheap with idx_ctx_unpriced.
async function catchingUp(env, now) {
  const bf = await kvGet(env, 'cboard:backfill:v2', { done: false });
  if (!bf.done) return true;
  const r = await env.DB.prepare(
    `SELECT 1 AS x FROM congress_tx t LEFT JOIN congress_px p ON p.ticker = t.ticker
     WHERE t.priced = 0 AND (p.status IS NULL OR p.status != 'nodata' OR p.updated <= ?) LIMIT 1`
  ).bind(now - 7 * 864e5).first();
  return !!r;
}

export async function runCongressBoard(env) {
  const now = Date.now();
  const ran = await kvGet(env, RUN_KEY, 0);
  if (now - ran < RUN_EVERY_MS && !(await catchingUp(env, now))) return { skipped: 'caught up', lastRun: new Date(ran).toISOString() };
  const capped = await overWriteCap(env);
  if (capped && now - ran < RUN_EVERY_MS) return { skipped: 'daily write cap', cap: writeCap(env) };
  await kvSet(env, RUN_KEY, now).run();
  const sync = capped ? { ok: true, value: 'skipped (daily write cap)' } : await settle(syncTrades(env));
  const px = capped ? { ok: true, value: 'skipped (daily write cap)' } : await settle(priceTrades(env, parseInt(env.CBOARD_TICKERS || '20', 10)));
  const prev = await env.DB.prepare('SELECT exp FROM cache WHERE k = ?').bind(BOARD_KEY).first();
  const builtAt = prev ? Number(prev.exp) - BOARD_TTL_MS : 0;
  const sum = { sync: sync.ok ? sync.value : sync.error, prices: px.ok ? px.value : px.error };
  if (Date.now() - builtAt < BOARD_EVERY_MS) return { ...sum, board: 'kept', builtAt: new Date(builtAt).toISOString() };
  const board = await buildBoard(env);
  if (board) await env.DB.prepare('INSERT OR REPLACE INTO cache (k, v, exp) VALUES (?, ?, ?)').bind(BOARD_KEY, JSON.stringify(board), Date.now() + BOARD_TTL_MS).run();
  return { ...sum, board: 'rebuilt', members: board ? board.members.length : 0, scored: board ? board.members.filter((m) => m.score).length : 0 };
}

export async function readBoard(env) {
  const row = await env.DB.prepare('SELECT v FROM cache WHERE k = ?').bind(BOARD_KEY).first();
  return row ? JSON.parse(row.v) : null;
}
