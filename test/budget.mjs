// Offline test for the D1 read meter and the background job budget that keeps
// logins working when jobs read too much. Run: node test/budget.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as sqlite from 'node:sqlite';
import { meterEnv, flushMeter, readsToday, writesToday, overJobBudget, resetBudgetMemo, pruneReadCounters, ensureIndexes, utcDay } from '../src/d1meter.js';

for (const f of ['src/d1meter.js', 'src/index.js']) assert.ok(!readFileSync(new URL('../' + f, import.meta.url), 'utf8').includes(String.fromCharCode(0x2014)), `${f} has no em dash`);

// A D1 stand-in on SQLite that reports rows_read like D1 does (here: rows returned, at least 1).
const db = new sqlite.DatabaseSync(':memory:');
db.exec(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'));
const stmt = (sql, args = []) => ({
  bind: (...a) => stmt(sql, a),
  first: async () => db.prepare(sql).get(...args) ?? null,
  all: async () => {
    if (/^\s*(SELECT|WITH)|RETURNING/i.test(sql)) {
      const results = db.prepare(sql).all(...args);
      return { results, meta: { rows_read: Math.max(1, results.length), rows_written: 0 } };
    }
    const w = db.prepare(sql).run(...args).changes;
    return { results: [], meta: { rows_read: 1, rows_written: w } };
  },
  run: async () => ({ meta: { rows_read: 1, rows_written: db.prepare(sql).run(...args).changes } }),
});
const kv = new Map();
const env = {
  DB: { prepare: (sql) => stmt(sql), batch: async (l) => Promise.all(l.map((s) => s.run())), exec: async (s) => db.exec(s) },
  CACHE: { get: async (k) => kv.get(k) ?? null, put: async (k, v) => kv.set(k, v) },
  JOB_READ_BUDGET: '10',
};
db.exec("INSERT INTO tickers (ticker, cik, name) VALUES ('AAPL', '1', 'Apple'), ('MSFT', '2', 'Microsoft'), ('NVDA', '3', 'Nvidia')");

// Every way of querying is counted.
const a = meterEnv(env, 'job:test');
assert.equal((await a.DB.prepare('SELECT * FROM tickers').all()).results.length, 3);
assert.equal((await a.DB.prepare('SELECT name FROM tickers WHERE ticker = ?').bind('MSFT').first()).name, 'Microsoft', 'first() still returns the row');
assert.equal(await a.DB.prepare('SELECT name FROM tickers WHERE ticker = ?').bind('NVDA').first('name'), 'Nvidia', 'first(col) returns the value');
assert.equal(await a.DB.prepare('SELECT name FROM tickers WHERE ticker = ?').bind('NONE').first(), null);
await a.DB.batch([a.DB.prepare("UPDATE tickers SET name = 'Apple Inc.' WHERE ticker = 'AAPL'")]);
assert.equal(a.DB.meter.rows, 3 + 1 + 1 + 1 + 1);
assert.equal(a.DB.meter.written, 1, 'rows written are counted too');

// Flushing adds to today's counter; a second env for the same label adds up.
await flushMeter(a);
assert.equal(a.DB.meter.rows, 0);
const b = meterEnv(a, 'job:test'); // wraps the raw DB, never a metered one
await b.DB.prepare('SELECT * FROM tickers').all();
await flushMeter(b);
const c = meterEnv(env, 'api:auth');
await c.DB.prepare('SELECT 1').all();
await flushMeter(c);
const t = await readsToday(env);
assert.deepEqual(t.by, { 'job:test': 10, 'api:auth': 1 });
assert.equal(t.total, 11);
// job:test wrote 1 row plus its two counter upserts; b and c wrote nothing,
// so their read counter upserts stay pending for the next writes flush.
assert.deepEqual((await writesToday(env)).by, { 'job:test': 3 });
const d = meterEnv(env, 'job:w');
await d.DB.prepare("UPDATE tickers SET name = 'Nvidia Corp' WHERE ticker = 'NVDA'").run();
await flushMeter(d);
assert.deepEqual((await writesToday(env)).by, { 'job:test': 3, 'job:w': 3, meter: 3 }, 'pending counter writes land under meter');
// Undo d's reads so the read budget checks below see the same totals.
db.prepare("UPDATE kvstate SET v = '0' WHERE k = ?").run(`reads:${utcDay()}:job:w`);

// Over the budget (10 here), background jobs pause.
resetBudgetMemo();
assert.equal(await overJobBudget(env), true);
resetBudgetMemo();
assert.equal(await overJobBudget({ ...env, JOB_READ_BUDGET: '100' }), false);
// Over the write budget (9 rows written so far), background jobs pause too.
resetBudgetMemo();
assert.equal(await overJobBudget({ ...env, JOB_READ_BUDGET: '100', JOB_WRITE_BUDGET: '9' }), true);
resetBudgetMemo();
assert.equal(await overJobBudget({ ...env, JOB_READ_BUDGET: '100', JOB_WRITE_BUDGET: '50' }), false);

// Old counters are pruned, today's are kept.
db.prepare('INSERT INTO kvstate (k, v) VALUES (?, ?)').run('reads:2020-01-01:job:old', '5');
await pruneReadCounters(env);
assert.equal(db.prepare("SELECT COUNT(*) AS n FROM kvstate WHERE k LIKE 'reads:2020%'").get().n, 0);
db.prepare('INSERT INTO kvstate (k, v) VALUES (?, ?)').run('writes:2020-01-01:job:old', '5');
await pruneReadCounters(env);
assert.equal(db.prepare("SELECT COUNT(*) AS n FROM kvstate WHERE k LIKE 'writes:2020%'").get().n, 0);
assert.equal(db.prepare('SELECT COUNT(*) AS n FROM kvstate WHERE k LIKE ?').get(`reads:${utcDay()}%`).n, 3);

// The migration indexes are created once, then skipped.
db.exec('DROP INDEX idx_tickers_cik; DROP INDEX idx_ctx_unpriced');
await ensureIndexes(env);
assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'idx_tickers_cik'").get());
assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'idx_ctx_unpriced'").get());
assert.equal(kv.get('schema:indexes:v1'), '1');

// A scheduled run over budget starts no job: the only D1 work is the budget check.
const { default: worker } = await import('../src/index.js');
resetBudgetMemo();
const seen = [];
const spyEnv = { ...env, DB: { ...env.DB, prepare: (sql) => (seen.push(sql), stmt(sql)) } };
const waits = [];
await worker.scheduled({ cron: '*/10 * * * *', scheduledTime: Date.parse('2026-11-23T15:10:00Z') }, spyEnv, { waitUntil: (p) => waits.push(p) });
await Promise.all(waits);
assert.ok(seen.length > 0 && seen.every((s) => /kvstate WHERE k >= \?/.test(s)), `only the budget check ran: ${seen.join(' | ')}`);
assert.ok(!kv.has('job:form4'), 'no ingest while over budget');

// An API request's reads are recorded under api:<route>.
resetBudgetMemo();
const waits2 = [];
const r = await worker.fetch(new Request('https://x/api/auth/config'), env, { waitUntil: (p) => waits2.push(p) });
assert.equal(r.status, 200);
await Promise.all(waits2);
assert.ok((await readsToday(env)).by['api:auth'] > 1, 'login config reads counted');
console.log('budget: all tests passed');
