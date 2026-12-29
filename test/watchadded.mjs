// Price at add time from daily bars. Run: node test/watchadded.mjs
import assert from 'node:assert/strict';
import { closeAtAdd } from '../src/watchlist.js';

const day = (iso) => Date.parse(iso) / 1000;
// Daily bars stamped at the 9:30 ET open (14:30 UTC).
const bars = [
  { t: day('2026-11-16T14:30:00Z'), c: 100 },
  { t: day('2026-11-17T14:30:00Z'), c: 102 },
  { t: day('2026-11-18T14:30:00Z'), c: 105 },
];

// Added after the close: that day's close, and final since newer bars exist.
assert.deepEqual(closeAtAdd(bars, Date.parse('2026-11-16T22:00:00Z')), { price: 100, final: true });
// Added before the open: the prior close.
assert.deepEqual(closeAtAdd(bars, Date.parse('2026-11-17T12:00:00Z')), { price: 100, final: true });
// Added during today's session: newest bar, not final yet.
assert.deepEqual(closeAtAdd(bars, Date.parse('2026-11-18T16:00:00Z')), { price: 105, final: false });
// Added before the history starts, or no data.
assert.equal(closeAtAdd(bars, Date.parse('2025-01-01T00:00:00Z')), null);
assert.equal(closeAtAdd([], Date.now()), null);
assert.equal(closeAtAdd(bars, null), null);

console.log('watchadded ok');

// Added date history and restoring a date.
import { dateHistory, pickAddedDate } from '../src/watchlist.js';
{
  const cur = { added_at: 3000, added_price: 30 };
  const past = [
    { added_at: 2000, added_price: 20, removed_at: 2500 },
    { added_at: 1000, added_price: 10, removed_at: 1500 },
  ];
  const h = dateHistory(cur, past);
  assert.deepEqual(h.map((d) => d.addedAt), [1000, 2000, 3000]);
  assert.equal(h[0].first, true);
  assert.equal(h[2].current, true);
  assert.equal(h[1].first, undefined);
  // A past entry with the same date as the current one is shown once, as current.
  assert.equal(dateHistory(cur, [{ added_at: 3000, added_price: 30, removed_at: 9 }]).length, 1);
  assert.deepEqual(dateHistory(null, []), []);

  const now = Date.UTC(2026, 11, 2);
  // A saved past date brings its price back.
  assert.deepEqual(pickAddedDate(1000, past, now), { addedAt: 1000, addedPrice: 10 });
  // A date set by hand gets no price (filled from the daily close).
  const d = Date.UTC(2026, 5, 1, 12);
  assert.deepEqual(pickAddedDate(d, past, now), { addedAt: d, addedPrice: null });
  // Future, too old or junk is refused.
  assert.equal(pickAddedDate(now + 864e5, past, now), null);
  assert.equal(pickAddedDate(Date.UTC(1980, 0, 1), past, now), null);
  assert.equal(pickAddedDate('abc', past, now), null);
  assert.equal(pickAddedDate(undefined, past, now), null);
}
console.log('watchadded history ok');

// New tickers go to the top of the list, through the real API and schema.
import { readFileSync } from 'node:fs';
import * as sqlite from 'node:sqlite';
import { handleWatchlist } from '../src/watchlist.js';
{
  const db = new sqlite.DatabaseSync(':memory:');
  db.exec(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'));
  const run = (sql, a) => {
    const q = db.prepare(sql);
    if (/^\s*SELECT/i.test(sql)) return { results: q.all(...a), meta: {} };
    const r = q.run(...a);
    return { results: [], meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } };
  };
  const stmt = (sql, a = []) => ({ bind: (...x) => stmt(sql, x), first: async () => run(sql, a).results[0] ?? null, all: async () => run(sql, a), run: async () => run(sql, a) });
  const env = { CACHE: { get: async () => null, put: async () => {} }, DB: { prepare: (s) => stmt(s), batch: (l) => Promise.all(l.map((x) => x.run())) } };
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response('no', { status: 404 });
  const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('one')))].map((b) => b.toString(16).padStart(2, '0')).join('');
  db.prepare('INSERT INTO users (id, username, pass_hash, created_at) VALUES (1, ?, ?, 1)').run('one', 'x');
  db.prepare('INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, 1, ?, ?)').run(hash, Date.now(), Date.now() + 864e5);
  // A list saved before this change: positions 0, 1, 2.
  db.prepare('INSERT INTO watchlists (id, user_id, name, position, created_at) VALUES (1, 1, ?, 0, 1)').run('Old');
  ['AAA', 'BBB', 'CCC'].forEach((t, i) => db.prepare('INSERT INTO watchlist_items (list_id, ticker, position, added_at) VALUES (1, ?, ?, ?)').run(t, i, i + 1));

  const call = async (method, path, body) => {
    const r = await handleWatchlist(new Request(`https://x.test${path}`, { method, headers: { cookie: 'mk_session=one', 'content-type': 'application/json' }, body: body && JSON.stringify(body) }), env, path);
    const d = await r.json();
    assert.equal(r.status, 200, d.error);
    return d;
  };
  const order = async (id = 1) => (await call('GET', '/api/watchlist/tickers')).lists.find((l) => l.id === id).tickers.join(' ');

  await call('POST', '/api/watchlist', { list: 1, ticker: 'DDD' });
  await call('POST', '/api/watchlist', { list: 1, ticker: 'EEE' });
  assert.equal(await order(), 'EEE DDD AAA BBB CCC', 'newest first, the rest unmoved');
  assert.deepEqual(db.prepare("SELECT position FROM watchlist_items WHERE ticker IN ('AAA','BBB','CCC') ORDER BY ticker").all().map((r) => r.position), [0, 1, 2], 'saved rows not rewritten');
  await call('POST', '/api/watchlist', { list: 1, ticker: 'BBB' });
  assert.equal(await order(), 'EEE DDD AAA BBB CCC', 'one already there stays put');
  await call('POST', '/api/watchlist/import', { list: 1, tickers: ['XXX', 'AAA', 'YYY', 'ZZZ'] });
  assert.equal(await order(), 'XXX YYY ZZZ EEE DDD AAA BBB CCC', 'an import is a block on top in file order');
  await call('PUT', '/api/watchlist/order', { list: 1, tickers: ['CCC', 'BBB', 'AAA', 'DDD', 'EEE', 'XXX', 'YYY', 'ZZZ'] });
  await call('POST', '/api/watchlist', { list: 1, ticker: 'FFF' });
  assert.equal(await order(), 'FFF CCC BBB AAA DDD EEE XXX YYY ZZZ', 'a hand made order holds, new one on top');
  const { list } = await call('POST', '/api/watchlist/import', { newName: 'New', tickers: ['AAA', 'BBB'] });
  await call('POST', '/api/watchlist', { list: list.id, ticker: 'CCC' });
  assert.equal(await order(list.id), 'CCC AAA BBB', 'works on a new list too');
  globalThis.fetch = realFetch;
}
console.log('watchadded top of list ok');
