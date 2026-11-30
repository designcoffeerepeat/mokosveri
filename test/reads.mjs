// Offline checks for the D1 read savings: ticker search from a KV list, the
// daily ticker refresh writing only changes, and the CIK index the insider
// queries need. Run: node test/reads.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as sqlite from 'node:sqlite';
import { searchTickerList, tickerList, refreshTickerTable, TICKER_LIST_KEY } from '../src/sources/sec.js';

for (const f of ['src/sources/sec.js', 'src/index.js', 'src/sources/gauges.js']) assert.ok(!readFileSync(new URL('../' + f, import.meta.url), 'utf8').includes(String.fromCharCode(0x2014)), `${f} has no em dash`);

// Search order matches the old SQL: exact, prefix, then name contains.
const rows = [['APPLE', 'Apple Hospitality'], ['AAPL', 'Apple Inc.'], ['AAP', 'Advance Auto Parts'], ['MSFT', 'Microsoft Corp'], ['APLE', 'Apple Hospitality REIT']];
assert.deepEqual(searchTickerList(rows, 'aap').map((x) => x.ticker), ['AAP', 'AAPL']);
assert.deepEqual(searchTickerList(rows, 'apple').map((x) => x.ticker), ['APPLE', 'AAPL', 'APLE']);
assert.deepEqual(searchTickerList(rows, 'micro').map((x) => x.ticker), ['MSFT']);

const db = new sqlite.DatabaseSync(':memory:');
db.exec(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'));
let reads = 0;
let writes = 0;
const stmt = (sql, args = []) => ({
  bind: (...a) => stmt(sql, a),
  first: async () => (reads++, db.prepare(sql).get(...args) ?? null),
  all: async () => (reads++, { results: db.prepare(sql).all(...args) }),
  run: async () => (writes++, db.prepare(sql).run(...args), { meta: {} }),
});
const kv = new Map();
const env = {
  DB: { prepare: (sql) => stmt(sql), batch: async (l) => Promise.all(l.map((s) => s.run())) },
  CACHE: { get: async (k) => kv.get(k) ?? null, put: async (k, v) => kv.set(k, v) },
};

// Insider lookups by CIK use the index, not a scan of the whole table.
const plan = db.prepare('EXPLAIN QUERY PLAN SELECT ticker FROM tickers WHERE cik = ?').all('1').map((x) => x.detail).join(' ');
assert.match(plan, /idx_tickers_cik/, plan);

let sec = { 0: { ticker: 'aapl', cik_str: 320193, title: 'Apple Inc.' }, 1: { ticker: 'MSFT', cik_str: 789019, title: 'Microsoft Corp' } };
globalThis.fetch = async () => new Response(JSON.stringify(sec), { status: 200 });
const r1 = await refreshTickerTable(env);
assert.deepEqual(r1, { listed: 2, written: 2 });
assert.ok(kv.get(TICKER_LIST_KEY).includes('AAPL\tApple Inc.'), 'search list saved to KV');
const r2 = await refreshTickerTable(env);
assert.equal(r2.written, 0, 'an unchanged day writes nothing');
sec = { ...sec, 2: { ticker: 'NEW', cik_str: 1, title: 'New Co' } };
assert.equal((await refreshTickerTable(env)).written, 1, 'only the new ticker is written');

// The search reads the in-memory or KV list, never D1, once the list exists.
reads = 0;
assert.equal((await tickerList(env)).length, 3);
assert.equal(reads, 0, 'search does not read D1');
console.log('reads: all tests passed');
