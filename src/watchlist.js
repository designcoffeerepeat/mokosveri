// Per-user watchlist. Prices come from the shared chart cache; scores come
// from the last full analysis of each ticker (kept 7 days), then the buzz
// board, then a technicals-only estimate. Cache reads and writes are batched
// so a full watchlist stays inside the Workers Free per-request limits.
import { json, cleanTicker, settle } from './util.js';
import { currentUser, readJson, rateLimit } from './auth.js';
import { fetchChart } from './sources/yahoo.js';
import { computeTechnicals, basicQuote } from './analysis/technicals.js';
import { scoreTechnical, composite } from './analysis/score.js';
import { liveQuotes, refreshSeconds, marketLabel } from './sources/live.js';
import { quoteStats } from './sources/quotestats.js';
import { cleanColumns, columnNeeds } from '../public/wlcols.js';

export const MAX_WATCH = 40;
const MAX_FETCH_PER_REQUEST = 18; // price fetches per call; the rest load on a retry
const CHART_TTL = 600e3;
export const SCORE_TTL = 7 * 864e5;
const BUZZ_KEY = 'buzz:v1';

// Called after every full analysis so watchlists can show the real score.
export function rememberScore(env, a) {
  const v = JSON.stringify({ score: a.score, verdict: a.verdict, name: a.name, at: Date.now() });
  return env.DB.prepare('INSERT OR REPLACE INTO cache (k, v, exp) VALUES (?, ?, ?)').bind(`score:${a.ticker}`, v, Date.now() + SCORE_TTL).run();
}

export const MAX_LISTS = 10;

// withPast adds first_added, the earliest Added date kept for the ticker in
// watchlist_past_adds (only the full list load needs it, not the live poll).
async function listTickers(env, listId, withPast = false) {
  const past = withPast ? ', (SELECT MIN(p.added_at) FROM watchlist_past_adds p WHERE p.list_id = i.list_id AND p.ticker = i.ticker) AS first_added' : '';
  const r = await env.DB.prepare(`SELECT i.ticker, i.position, i.added_at, i.added_price${past} FROM watchlist_items i WHERE i.list_id = ? ORDER BY i.position, i.added_at`).bind(listId).all();
  return r.results || [];
}

// Daily close in effect when a ticker was added: the last bar that opened at
// or before the add time. Added before the open gives the prior close, added
// later in the day gives that day's close. Returns { price, final } where
// final is false when the bar is the newest one (today's close can still
// move), or null when the add predates the price history we have.
export function closeAtAdd(bars, addedAt) {
  if (!bars || !bars.length || !addedAt) return null;
  let i = -1;
  for (let k = 0; k < bars.length; k++) {
    if (bars[k].t * 1000 <= addedAt) i = k;
    else break;
  }
  if (i < 0 || bars[i].c == null || !isFinite(bars[i].c)) return null;
  return { price: bars[i].c, final: i < bars.length - 1 };
}

// A saved add price put on today's share basis. The price saved when a ticker
// is added is the quote that day, but a price filled in from the daily close
// after a split is already adjusted, and nothing records which one a row has.
// So when a split came after the add date, keep whichever reading sits closer
// to the (split adjusted) close at that time. Added before the history we
// have: compare with the oldest close instead.
export function splitAdjusted(price, addedAt, px) {
  if (!(price > 0) || !addedAt || !px || !px.bars || !px.bars.length) return price;
  const ratio = (px.splits || []).reduce((f, s) => (s.t * 1000 > addedAt ? f * s.ratio : f), 1);
  if (!(ratio > 0) || ratio === 1) return price;
  const at = closeAtAdd(px.bars, addedAt);
  const ref = at ? at.price : px.bars[0].c;
  const off = (p) => Math.abs(Math.log(p / ref));
  return off(price / ratio) < off(price) ? price / ratio : price;
}
// Only a clear split is written back to the row. A small one (a 5% stock
// dividend) is too close to a normal day's move to tell apart safely twice.
const SAVE_SPLIT = 1.4;

// Every Added date a ticker has had in a list: the current one plus the ones
// kept in watchlist_past_adds when it was removed or its date changed. Oldest
// first; the oldest is flagged as the first add.
export function dateHistory(current, past) {
  const seen = new Map();
  for (const p of past || []) if (p && p.added_at) seen.set(p.added_at, { addedAt: p.added_at, addedPrice: p.added_price ?? null, removedAt: p.removed_at || null, why: p.why || 'removed', current: false });
  if (current && current.added_at) seen.set(current.added_at, { addedAt: current.added_at, addedPrice: current.added_price ?? null, removedAt: null, current: true });
  const all = [...seen.values()].sort((a, b) => a.addedAt - b.addedAt);
  if (all.length) all[0].first = true;
  return all;
}

// Earliest date a user can set by hand, and a check on a requested date: a
// past add is used as is (with its price), anything else must be a real day
// between 1990 and now and gets its price later from the daily close.
export const MIN_ADDED = Date.UTC(1990, 0, 1);
export function pickAddedDate(raw, past, now = Date.now()) {
  const ms = Number(raw);
  if (!Number.isFinite(ms)) return null;
  const hit = (past || []).find((p) => p.added_at === ms);
  if (hit) return { addedAt: hit.added_at, addedPrice: hit.added_price ?? null };
  if (ms < MIN_ADDED || ms > now) return null;
  return { addedAt: Math.round(ms), addedPrice: null };
}

// Stores the price at add time for freshly added tickers. Best effort: a
// missing quote is filled in later from the daily close.
async function stampAddedPrices(env, listId, tickers) {
  if (!tickers.length) return;
  const live = await liveQuotes(env, tickers).catch(() => new Map());
  const writes = [];
  for (const t of tickers) {
    const q = live.get(t);
    if (q && q.price != null && isFinite(q.price)) writes.push(env.DB.prepare('UPDATE watchlist_items SET added_price = ? WHERE list_id = ? AND ticker = ? AND added_price IS NULL').bind(q.price, listId, t));
  }
  if (writes.length) await settle(env.DB.batch(writes));
}

// The user's lists, creating "My watchlist" the first time.
async function userLists(env, userId) {
  const q = () =>
    env.DB.prepare('SELECT l.id, l.name, l.position, l.columns, (SELECT COUNT(*) FROM watchlist_items i WHERE i.list_id = l.id) AS count FROM watchlists l WHERE l.user_id = ? ORDER BY l.position, l.id')
      .bind(userId)
      .all();
  let r = await q();
  if (!r.results || !r.results.length) {
    await env.DB.prepare('INSERT INTO watchlists (user_id, name, position, created_at) VALUES (?, ?, 0, ?)').bind(userId, 'My watchlist', Date.now()).run();
    r = await q();
  }
  return r.results.map((l) => ({ ...l, columns: cleanColumns(l.columns) }));
}

// Resolves ?list= (or body.list) to one of the user's lists, defaulting to the first.
async function pickList(env, userId, raw) {
  const lists = await userLists(env, userId);
  const id = parseInt(raw, 10);
  return { lists, list: lists.find((l) => l.id === id) || (raw == null || raw === '' ? lists[0] : null) };
}

const cleanName = (n) => String(n || '').replace(/\s+/g, ' ').trim().slice(0, 40);

async function cacheGetMany(env, keys) {
  const out = new Map();
  if (!keys.length) return out;
  const r = await env.DB.prepare(`SELECT k, v FROM cache WHERE exp > ? AND k IN (${keys.map(() => '?').join(',')})`).bind(Date.now(), ...keys).all();
  for (const row of r.results || []) {
    try {
      out.set(row.k, JSON.parse(row.v));
    } catch {}
  }
  return out;
}

// Live price and today's change on top of the chart-based rows.
function overlayLive(rows, live) {
  for (const r of rows) {
    const q = live.get(r.ticker);
    if (!q) continue;
    r.price = q.price;
    if (q.change1d != null) r.change1d = q.change1d;
    r.quoteTime = q.time;
    r.marketState = q.marketState;
    r.ext = q.ext || null;
    if (!r.name && q.name) r.name = q.name;
    if (r.pending) r.pending = false;
    r.error = null;
  }
  return rows;
}

// Yahoo's 52 week range wins over the one from daily bars when we have it.
export function mergeStats(r, s) {
  if (!s) return r;
  for (const [k, v] of Object.entries(s)) if (v != null && (r[k] == null || k === 'hi52' || k === 'lo52')) r[k] = v;
  return r;
}

async function liveMeta(live) {
  return { refreshSec: refreshSeconds(live), market: marketLabel(live), at: Date.now() };
}

// Change since the last close of the previous calendar year, in percent.
export function ytdReturn(bars, now = Date.now()) {
  if (!bars || bars.length < 2) return null;
  const startOfYear = Date.UTC(new Date(now).getUTCFullYear(), 0, 1) / 1000;
  let base = null;
  for (const b of bars) {
    if (b.t >= startOfYear) break;
    base = b.c;
  }
  const last = bars[bars.length - 1].c;
  return base && last != null ? (last / base - 1) * 100 : null;
}

// Beta against a benchmark from daily closes matched by trading day: the
// covariance of daily returns over the variance of the benchmark's.
export function betaFrom(bars, bench, maxDays = 252) {
  if (!bars || !bench || bars.length < 40 || bench.length < 40) return null;
  const day = (t) => Math.floor(t / 86400);
  const bm = new Map(bench.map((b) => [day(b.t), b.c]));
  const pairs = [];
  for (const b of bars) if (bm.has(day(b.t))) pairs.push([b.c, bm.get(day(b.t))]);
  const p = pairs.slice(-(maxDays + 1));
  const x = [];
  const y = [];
  for (let i = 1; i < p.length; i++) {
    if (!p[i - 1][0] || !p[i - 1][1]) continue;
    x.push(p[i][0] / p[i - 1][0] - 1);
    y.push(p[i][1] / p[i - 1][1] - 1);
  }
  if (x.length < 30) return null;
  const mx = x.reduce((a, b) => a + b, 0) / x.length;
  const my = y.reduce((a, b) => a + b, 0) / y.length;
  let cov = 0;
  let vy = 0;
  for (let i = 0; i < x.length; i++) {
    cov += (x[i] - mx) * (y[i] - my);
    vy += (y[i] - my) ** 2;
  }
  return vy ? cov / vy : null;
}

const pctVs = (a, b) => (a != null && b ? (a / b - 1) * 100 : null);

async function buildRows(env, items, listId = null, opts = {}) {
  const tickers = items.map((i) => i.ticker);
  const keys = [...tickers.flatMap((t) => [`chart:${t}:1y`, `score:${t}`]), 'chart:SPY:1y'];
  const [hit, buzz] = await Promise.all([cacheGetMany(env, keys), env.CACHE ? env.CACHE.get(BUZZ_KEY, 'json').catch(() => null) : null]);
  const buzzMap = new Map(((buzz && buzz.all) || []).map((r) => [r.ticker, r]));

  // Fetch missing price histories (capped per request), then store them in one batch.
  const missing = tickers.filter((t) => !hit.has(`chart:${t}:1y`));
  const toFetch = missing.slice(0, MAX_FETCH_PER_REQUEST);
  const needSpy = !hit.has('chart:SPY:1y') && (opts.beta || tickers.some((t) => !hit.has(`score:${t}`) && !buzzMap.has(t)));
  if (needSpy) toFetch.push('SPY');
  const fetched = await Promise.all(toFetch.map((t) => settle(fetchChart(t, '1y'))));
  const writes = [];
  toFetch.forEach((t, i) => {
    if (!fetched[i].ok) return;
    hit.set(`chart:${t}:1y`, fetched[i].value);
    writes.push(env.DB.prepare('INSERT OR REPLACE INTO cache (k, v, exp) VALUES (?, ?, ?)').bind(`chart:${t}:1y`, JSON.stringify(fetched[i].value), Date.now() + CHART_TTL));
  });
  if (writes.length) await settle(env.DB.batch(writes));
  const failed = new Set(toFetch.filter((t, i) => !fetched[i].ok));
  const spy = hit.get('chart:SPY:1y');

  // Backfill the price at add time from the daily close for rows that lack it.
  const backfill = [];
  const rows = items.map((it, idx) => {
    const t = it.ticker;
    const px = hit.get(`chart:${t}:1y`);
    const sc = hit.get(`score:${t}`);
    const bz = buzzMap.get(t);
    const row = { ticker: t, position: idx, addedAt: it.added_at, name: (sc && sc.name) || (bz && bz.name) || null };
    // An earlier add date kept from before the ticker was removed, offered in the Added card.
    if (it.first_added && it.first_added < it.added_at) row.firstAdded = it.first_added;
    if (it.added_price != null) {
      row.addedPrice = splitAdjusted(it.added_price, it.added_at, px);
      // Saved once, so it stays right after the split leaves the 1 year chart.
      const by = it.added_price / row.addedPrice;
      if (listId != null && (by >= SAVE_SPLIT || by <= 1 / SAVE_SPLIT)) backfill.push(env.DB.prepare('UPDATE watchlist_items SET added_price = ? WHERE list_id = ? AND ticker = ? AND added_at = ? AND added_price = ?').bind(row.addedPrice, listId, t, it.added_at, it.added_price));
    }
    else if (it.added_at && px && px.bars) {
      const c = closeAtAdd(px.bars, it.added_at);
      if (c) {
        row.addedPrice = c.price;
        row.addedPriceFrom = 'close';
        if (c.final && listId != null) backfill.push(env.DB.prepare('UPDATE watchlist_items SET added_price = ? WHERE list_id = ? AND ticker = ? AND added_price IS NULL').bind(c.price, listId, t));
      }
    }
    if (!px || !px.bars || !px.bars.length) {
      row.pending = !failed.has(t);
      row.error = failed.has(t) ? 'No price data' : null;
      if (sc) Object.assign(row, { score: sc.score, verdict: sc.verdict, scoreSource: 'full', scoredAt: sc.at });
      return row;
    }
    const tech = computeTechnicals(px.bars, spy ? spy.bars : null);
    row.name = row.name || px.meta.name || '';
    row.price = tech ? tech.price : px.bars[px.bars.length - 1].c;
    // Fewer than 30 bars (a recent listing): plain returns from what exists.
    const bq = tech ? null : basicQuote(px.bars, px.meta);
    const tq = tech || bq || {};
    row.change1d = tq.change1d ?? null;
    row.ret1m = tq.ret1m ?? null;
    row.ret1y = tq.ret1y ?? null;
    row.ret5d = tq.ret5d ?? null;
    row.ret3m = tq.ret3m ?? null;
    row.ytd = ytdReturn(px.bars);
    row.rsi = tech ? tech.rsi14 : null;
    row.vs50 = tech ? pctVs(tech.price, tech.sma50) : null;
    row.vs200 = tech ? pctVs(tech.price, tech.sma200) : null;
    row.hi52 = tq.hi52 ?? null;
    row.lo52 = tq.lo52 ?? null;
    if (opts.beta && spy) row.beta = betaFrom(px.bars, spy.bars);
    row.currency = px.meta.currency || null;
    row.spark = px.bars.slice(-30).map((b) => +b.c.toFixed(2));
    if (sc) Object.assign(row, { score: sc.score, verdict: sc.verdict, scoreSource: 'full', scoredAt: sc.at });
    else if (bz) Object.assign(row, { score: bz.score, verdict: bz.verdict, scoreSource: 'buzz' });
    else if (tech) {
      const c = composite([scoreTechnical(tech)]);
      Object.assign(row, { score: c.score, verdict: c.verdict, scoreSource: 'technicals' });
    }
    return row;
  });
  if (backfill.length) await settle(env.DB.batch(backfill));
  return rows;
}

export const MAX_PINS = 6;
const parsePins = (raw) => {
  try {
    const a = JSON.parse(raw || '[]');
    return Array.isArray(a) ? [...new Set(a.map(cleanTicker).filter(Boolean))].slice(0, MAX_PINS) : [];
  } catch {
    return [];
  }
};

// Public quotes for the pinned strip (anyone, logged in or not), and the
// logged-in user's saved pins.
export async function handlePins(request, env, path, ip) {
  if (path === '/api/quotes' && request.method === 'GET') {
    if (!(await rateLimit(env, `quotes:${ip}`, 60, 60))) return json({ error: 'Slow down a little.' }, 429);
    const url = new URL(request.url);
    const list = [...new Set((url.searchParams.get('t') || '').split(',').map(cleanTicker).filter(Boolean))].slice(0, MAX_PINS);
    if (!list.length) return json({ items: [] });
    const live = await liveQuotes(env, list);
    const missing = list.filter((t) => !live.has(t));
    const rows = missing.length ? await buildRows(env, missing.map((t) => ({ ticker: t }))) : [];
    const byT = new Map(rows.map((r) => [r.ticker, r]));
    const items = list.map((t) => {
      const q = live.get(t);
      if (q) return { ticker: t, name: q.name, price: q.price, change1d: q.change1d, quoteTime: q.time, marketState: q.marketState, ext: q.ext || null };
      const r = byT.get(t) || { ticker: t, error: 'No price data' };
      return { ticker: t, name: r.name, price: r.price, change1d: r.change1d, pending: r.pending, error: r.error };
    });
    return json({ items, ...(await liveMeta(live)) });
  }
  if (path !== '/api/pins') return null;
  const u = await currentUser(env, request);
  if (!u) return json({ error: 'Please log in.' }, 401);
  if (request.method === 'GET') {
    const row = await env.DB.prepare('SELECT pins FROM users WHERE id = ?').bind(u.id).first();
    return json({ pins: row && row.pins != null ? parsePins(row.pins) : null });
  }
  if (request.method === 'PUT') {
    const body = await readJson(request);
    if (!body || !Array.isArray(body.pins)) return json({ error: 'Bad request.' }, 400);
    const pins = parsePins(JSON.stringify(body.pins));
    await env.DB.prepare('UPDATE users SET pins = ? WHERE id = ?').bind(JSON.stringify(pins), u.id).run();
    return json({ pins });
  }
  return json({ error: 'Not found' }, 404);
}

// Returns a Response, or null when the path is not a watchlist route.
export async function handleWatchlist(request, env, path) {
  if (!path.startsWith('/api/watchlist')) return null;
  const u = await currentUser(env, request);
  if (!u) return json({ error: 'Please log in to use a watchlist.' }, 401);
  const method = request.method;
  const qs = new URL(request.url).searchParams;
  const notFound = () => json({ error: 'That watchlist was not found.' }, 404);

  // ---------- lists ----------
  if (path === '/api/watchlists' && method === 'GET') {
    return json({ lists: await userLists(env, u.id), maxLists: MAX_LISTS, maxPerList: MAX_WATCH });
  }

  // Every list with its tickers (for the "Add to watchlist" picker).
  if (path === '/api/watchlist/tickers' && method === 'GET') {
    const lists = await userLists(env, u.id);
    const r = await env.DB.prepare('SELECT i.list_id, i.ticker FROM watchlist_items i JOIN watchlists l ON l.id = i.list_id WHERE l.user_id = ? ORDER BY i.position, i.added_at').bind(u.id).all();
    const by = new Map(lists.map((l) => [l.id, []]));
    for (const row of r.results || []) if (by.has(row.list_id)) by.get(row.list_id).push(row.ticker);
    return json({ lists: lists.map((l) => ({ id: l.id, name: l.name, tickers: by.get(l.id) })) });
  }

  if (path === '/api/watchlist' && method === 'GET') {
    const { lists, list } = await pickList(env, u.id, qs.get('list'));
    if (!list) return notFound();
    const items = await listTickers(env, list.id, true);
    const tickers = items.map((i) => i.ticker);
    const cols = list.columns;
    const [rows, live, stats] = await Promise.all([
      buildRows(env, items, list.id, { beta: columnNeeds(cols, 'spy') }),
      liveQuotes(env, tickers).catch(() => new Map()),
      columnNeeds(cols, 'stats') ? quoteStats(env, tickers).catch(() => new Map()) : new Map(),
    ]);
    for (const r of rows) mergeStats(r, stats.get(r.ticker));
    return json({ list, lists, items: overlayLive(rows, live), max: MAX_WATCH, ...(await liveMeta(live)) });
  }

  // Just the live prices, for polling every few seconds.
  if (path === '/api/watchlist/live' && method === 'GET') {
    const { list } = await pickList(env, u.id, qs.get('list'));
    if (!list) return notFound();
    const tickers = (await listTickers(env, list.id)).map((i) => i.ticker);
    const live = await liveQuotes(env, tickers);
    return json({
      items: tickers
        .filter((t) => live.has(t))
        .map((t) => {
          const q = live.get(t);
          return { ticker: t, price: q.price, change1d: q.change1d, quoteTime: q.time, marketState: q.marketState, ext: q.ext || null };
        }),
      ...(await liveMeta(live)),
    });
  }

  if (method !== 'GET' && !(await rateLimit(env, `wl:${u.id}`, 120, 60))) return json({ error: 'Slow down a little.' }, 429);

  if (path === '/api/watchlists' && method === 'POST') {
    const body = await readJson(request);
    const name = cleanName(body && body.name);
    if (!name) return json({ error: 'Give the list a name.' }, 400);
    const now = Date.now();
    const r = await env.DB.prepare(
      `INSERT INTO watchlists (user_id, name, position, created_at)
       SELECT ?1, ?2, COALESCE((SELECT MAX(position) + 1 FROM watchlists WHERE user_id = ?1), 0), ?3
       WHERE (SELECT COUNT(*) FROM watchlists WHERE user_id = ?1) < ?4`
    )
      .bind(u.id, name, now, MAX_LISTS)
      .run();
    if (!r.meta.changes) return json({ error: `You can have up to ${MAX_LISTS} watchlists.` }, 400);
    return json({ list: { id: r.meta.last_row_id, name, count: 0 } });
  }

  if (path === '/api/watchlists/order' && method === 'PUT') {
    const body = await readJson(request);
    const ids = Array.isArray(body && body.ids) ? body.ids.map((x) => parseInt(x, 10)).filter(Number.isFinite).slice(0, MAX_LISTS) : null;
    if (!ids) return json({ error: 'Bad request.' }, 400);
    await env.DB.batch(ids.map((id, i) => env.DB.prepare('UPDATE watchlists SET position = ? WHERE id = ? AND user_id = ?').bind(i, id, u.id)));
    return json({ ok: true });
  }

  const lm = path.match(/^\/api\/watchlists\/(\d+)$/);
  if (lm && method === 'PATCH') {
    const body = await readJson(request);
    const name = cleanName(body && body.name);
    if (!name) return json({ error: 'Give the list a name.' }, 400);
    const r = await env.DB.prepare('UPDATE watchlists SET name = ? WHERE id = ? AND user_id = ?').bind(name, parseInt(lm[1], 10), u.id).run();
    if (!r.meta.changes) return notFound();
    return json({ ok: true, name });
  }
  const cm = path.match(/^\/api\/watchlists\/(\d+)\/columns$/);
  if (cm && method === 'PUT') {
    const body = await readJson(request);
    if (!body || !(Array.isArray(body.columns) || body.columns === null)) return json({ error: 'Bad request.' }, 400);
    // null puts the list back on the default columns.
    const cols = body.columns === null ? null : cleanColumns(body.columns);
    const r = await env.DB.prepare('UPDATE watchlists SET columns = ? WHERE id = ? AND user_id = ?').bind(cols ? JSON.stringify(cols) : null, parseInt(cm[1], 10), u.id).run();
    if (!r.meta.changes) return notFound();
    return json({ ok: true, columns: cleanColumns(cols) });
  }
  if (lm && method === 'DELETE') {
    const id = parseInt(lm[1], 10);
    const lists = await userLists(env, u.id);
    if (!lists.some((l) => l.id === id)) return notFound();
    if (lists.length <= 1) return json({ error: 'You need at least one watchlist.' }, 400);
    await env.DB.batch([
      env.DB.prepare('DELETE FROM watchlist_items WHERE list_id = ?').bind(id),
      env.DB.prepare('DELETE FROM watchlist_past_adds WHERE list_id = ?').bind(id),
      env.DB.prepare('DELETE FROM watchlists WHERE id = ? AND user_id = ?').bind(id, u.id),
    ]);
    return json({ ok: true });
  }

  // ---------- tickers in a list ----------
  // New tickers go to the top: one below the lowest position, so the rows
  // already there are never rewritten. Positions can go negative; saving a
  // hand made order numbers them from 0 again.
  if (path === '/api/watchlist' && method === 'POST') {
    const body = await readJson(request);
    const t = cleanTicker(body && body.ticker);
    if (!t) return json({ error: 'That does not look like a ticker symbol.' }, 400);
    const { list } = await pickList(env, u.id, body.list);
    if (!list) return notFound();
    const now = Date.now();
    const r = await env.DB.prepare(
      `INSERT OR IGNORE INTO watchlist_items (list_id, ticker, position, added_at)
       SELECT ?1, ?2, COALESCE((SELECT MIN(position) - 1 FROM watchlist_items WHERE list_id = ?1), 0), ?3
       WHERE (SELECT COUNT(*) FROM watchlist_items WHERE list_id = ?1) < ?4`
    )
      .bind(list.id, t, now, MAX_WATCH)
      .run();
    if (!r.meta.changes) {
      const exists = await env.DB.prepare('SELECT 1 AS x FROM watchlist_items WHERE list_id = ? AND ticker = ?').bind(list.id, t).first();
      if (!exists) return json({ error: `That list is full (${MAX_WATCH} tickers).` }, 400);
    } else await stampAddedPrices(env, list.id, [t]);
    return json({ ok: true, ticker: t, list: list.id });
  }

  // Bulk import (CSV upload): into an existing list, or a new list made here.
  if (path === '/api/watchlist/import' && method === 'POST') {
    const body = await readJson(request);
    if (!body || !Array.isArray(body.tickers)) return json({ error: 'Bad request.' }, 400);
    const seen = new Set();
    const invalid = [];
    const tickers = [];
    for (const raw of body.tickers.slice(0, 500)) {
      const t = cleanTicker(raw);
      if (!t) invalid.push(String(raw).slice(0, 16));
      else if (!seen.has(t)) {
        seen.add(t);
        tickers.push(t);
      }
    }
    let list;
    if (body.newName != null) {
      const name = cleanName(body.newName);
      if (!name) return json({ error: 'Give the new list a name.' }, 400);
      const r = await env.DB.prepare(
        `INSERT INTO watchlists (user_id, name, position, created_at)
         SELECT ?1, ?2, COALESCE((SELECT MAX(position) + 1 FROM watchlists WHERE user_id = ?1), 0), ?3
         WHERE (SELECT COUNT(*) FROM watchlists WHERE user_id = ?1) < ?4`
      )
        .bind(u.id, name, Date.now(), MAX_LISTS)
        .run();
      if (!r.meta.changes) return json({ error: `You can have up to ${MAX_LISTS} watchlists.` }, 400);
      list = { id: r.meta.last_row_id, name };
    } else {
      ({ list } = await pickList(env, u.id, body.list));
      if (!list) return notFound();
    }
    const current = await listTickers(env, list.id);
    const existing = new Set(current.map((i) => i.ticker));
    const already = tickers.filter((t) => existing.has(t));
    const fresh = tickers.filter((t) => !existing.has(t));
    const room = Math.max(0, MAX_WATCH - existing.size);
    const add = fresh.slice(0, room);
    const overCap = fresh.slice(room);
    if (add.length) {
      const now = Date.now();
      // One block above the rest, in the file's own order.
      const start = current.reduce((m, i) => Math.min(m, i.position), 0) - add.length;
      await env.DB.batch(add.map((t, i) => env.DB.prepare('INSERT OR IGNORE INTO watchlist_items (list_id, ticker, position, added_at) VALUES (?, ?, ?, ?)').bind(list.id, t, start + i, now + i)));
      await stampAddedPrices(env, list.id, add);
    }
    return json({ list: { id: list.id, name: list.name }, added: add, already, overCap, invalid, max: MAX_WATCH });
  }

  // Added date history for one ticker, and putting an earlier date back.
  const dm = path.match(/^\/api\/watchlist\/([^/]+)\/(dates|added)$/);
  if (dm) {
    const t = cleanTicker(decodeURIComponent(dm[1]));
    if (!t) return json({ error: 'Bad ticker.' }, 400);
    const body = method === 'PUT' ? await readJson(request) : null;
    const { list } = await pickList(env, u.id, method === 'PUT' ? body && body.list : qs.get('list'));
    if (!list) return notFound();
    const [cur, past] = await Promise.all([
      env.DB.prepare('SELECT added_at, added_price FROM watchlist_items WHERE list_id = ? AND ticker = ?').bind(list.id, t).first(),
      env.DB.prepare('SELECT added_at, added_price, removed_at, why FROM watchlist_past_adds WHERE list_id = ? AND ticker = ? ORDER BY added_at LIMIT 50').bind(list.id, t).all(),
    ]);
    if (!cur) return json({ error: `${t} is not in this list.` }, 404);
    const rows = past.results || [];
    if (dm[2] === 'dates' && method === 'GET') return json({ ticker: t, dates: dateHistory(cur, rows) });
    if (dm[2] === 'added' && method === 'PUT') {
      const pick = pickAddedDate(body && body.addedAt, rows);
      if (!pick) return json({ error: 'Pick a date between 1990 and today.' }, 400);
      if (pick.addedAt === cur.added_at) return json({ ok: true, addedAt: cur.added_at, addedPrice: cur.added_price ?? null, dates: dateHistory(cur, rows) });
      let price = pick.addedPrice;
      if (price == null) {
        const hit = await cacheGetMany(env, [`chart:${t}:1y`]);
        const px = hit.get(`chart:${t}:1y`);
        const c = px && px.bars ? closeAtAdd(px.bars, pick.addedAt) : null;
        if (c && c.final) price = c.price;
      }
      const now = Date.now();
      await env.DB.batch([
        // The date being replaced stays in the history so the change can be undone.
        env.DB.prepare("INSERT OR REPLACE INTO watchlist_past_adds (list_id, ticker, added_at, added_price, removed_at, why) VALUES (?, ?, ?, ?, ?, 'changed')").bind(list.id, t, cur.added_at, cur.added_price ?? null, now),
        env.DB.prepare('UPDATE watchlist_items SET added_at = ?, added_price = ? WHERE list_id = ? AND ticker = ?').bind(pick.addedAt, price, list.id, t),
      ]);
      const next = { added_at: pick.addedAt, added_price: price };
      const hist = rows.filter((r) => r.added_at !== pick.addedAt).concat([{ added_at: cur.added_at, added_price: cur.added_price, removed_at: now, why: 'changed' }]);
      return json({ ok: true, addedAt: pick.addedAt, addedPrice: price, dates: dateHistory(next, hist) });
    }
  }

  const one = path.match(/^\/api\/watchlist\/([^/]+)$/);
  if (one && method === 'DELETE') {
    const t = cleanTicker(decodeURIComponent(one[1]));
    if (!t) return json({ error: 'Bad ticker.' }, 400);
    const { list } = await pickList(env, u.id, qs.get('list'));
    if (!list) return notFound();
    // Keep the Added date so it can be put back if the ticker is added again.
    await env.DB.batch([
      env.DB.prepare("INSERT OR REPLACE INTO watchlist_past_adds (list_id, ticker, added_at, added_price, removed_at, why) SELECT list_id, ticker, added_at, added_price, ?, 'removed' FROM watchlist_items WHERE list_id = ? AND ticker = ?").bind(Date.now(), list.id, t),
      env.DB.prepare('DELETE FROM watchlist_items WHERE list_id = ? AND ticker = ?').bind(list.id, t),
    ]);
    return json({ ok: true });
  }

  if (path === '/api/watchlist/order' && method === 'PUT') {
    const body = await readJson(request);
    const tickers = Array.isArray(body && body.tickers) ? body.tickers.map(cleanTicker).filter(Boolean).slice(0, MAX_WATCH) : null;
    if (!tickers) return json({ error: 'Bad request.' }, 400);
    const { list } = await pickList(env, u.id, body.list);
    if (!list) return notFound();
    await env.DB.batch(tickers.map((t, i) => env.DB.prepare('UPDATE watchlist_items SET position = ? WHERE list_id = ? AND ticker = ?').bind(i, list.id, t)));
    return json({ ok: true });
  }

  return json({ error: 'Not found' }, 404);
}
