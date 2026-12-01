// D1 read meter and daily budget.
//
// D1's free plan allows 5 million rows read per account per UTC day. Once that
// is used up every query fails until midnight UTC, logins included. Twice a
// background job (the Congress scorecard, then the insider buying query) ate
// the whole allowance in the first hours of the day and took the login page
// down for the rest of it.
//
// Every request and every job now counts the rows its queries read (D1 returns
// meta.rows_read with each result) and adds them to a per day, per source
// counter in kvstate. Background jobs stop for the rest of the UTC day once
// the day's total passes JOB_READ_BUDGET (3.5 million by default), which keeps
// the last 1.5 million reads for logins, watchlists and page views.
// /api/status shows the totals, so the next hog is easy to spot.
//
// Writes work the same way. The free plan allows 100,000 rows written per day
// (every index on a table adds a row per write), and once that is used up
// every write fails, which takes logins (new sessions) down too. Rows written
// are counted from meta.rows_written under writes:<day>:<label>, and
// background jobs also stop once the day's writes pass JOB_WRITE_BUDGET
// (60,000 by default), which keeps the rest for logins and watchlists.

export const DEFAULT_JOB_READ_BUDGET = 3_500_000;
export const DEFAULT_JOB_WRITE_BUDGET = 60_000;

const RAW = Symbol('rawDB');

class Meter {
  constructor(label) {
    this.label = label;
    this.rows = 0;
    this.written = 0;
  }
  add(meta) {
    const n = meta && Number(meta.rows_read);
    if (n > 0) this.rows += n;
    const w = meta && Number(meta.rows_written);
    if (w > 0) this.written += w;
  }
}

class MeteredStatement {
  constructor(stmt, meter) {
    this.stmt = stmt;
    this.meter = meter;
  }
  bind(...args) {
    return new MeteredStatement(this.stmt.bind(...args), this.meter);
  }
  async all() {
    const r = await this.stmt.all();
    this.meter.add(r && r.meta);
    return r;
  }
  async run() {
    const r = await this.stmt.run();
    this.meter.add(r && r.meta);
    return r;
  }
  // first() does not report rows read, so it runs as all() and takes the first
  // row. D1's first() does not add LIMIT 1 either, so this reads the same rows.
  async first(col) {
    if (typeof this.stmt.all !== 'function') return this.stmt.first(col);
    const r = await this.stmt.all();
    this.meter.add(r && r.meta);
    const row = (r && r.results && r.results[0]) || null;
    if (!row) return null;
    return col === undefined ? row : row[col] ?? null;
  }
  raw(opts) {
    return this.stmt.raw(opts);
  }
}

class MeteredDB {
  constructor(db, meter) {
    this[RAW] = db;
    this.meter = meter;
  }
  prepare(sql) {
    return new MeteredStatement(this[RAW].prepare(sql), this.meter);
  }
  async batch(stmts) {
    const rs = await this[RAW].batch(stmts.map((s) => (s instanceof MeteredStatement ? s.stmt : s)));
    for (const r of rs || []) this.meter.add(r && r.meta);
    return rs;
  }
  exec(sql) {
    return this[RAW].exec(sql);
  }
  withSession(...a) {
    return this[RAW].withSession(...a);
  }
  dump() {
    return this[RAW].dump();
  }
}

export const rawDB = (env) => (env && env.DB instanceof MeteredDB ? env.DB[RAW] : env && env.DB);

// A copy of env whose DB counts rows read under `label`.
export function meterEnv(env, label) {
  const db = rawDB(env);
  if (!db) return env;
  return { ...env, DB: new MeteredDB(db, new Meter(label)) };
}

export const utcDay = (ms = Date.now()) => new Date(ms).toISOString().slice(0, 10);
const keyPrefix = (day, kind = 'reads') => `${kind}:${day}:`;

// Adds this env's counted rows to today's totals for its label. The counter
// upserts are writes too. To avoid a second counter write on every page view,
// a request that wrote nothing else leaves its one counter write pending in
// this isolate, and the next flush that does record writes adds them under
// the "meter" label.
let pendingMeterWrites = 0;
export async function flushMeter(env) {
  const db = rawDB(env);
  const m = env && env.DB instanceof MeteredDB ? env.DB.meter : null;
  if (!db || !m || (!m.rows && !m.written)) return;
  const n = m.rows;
  const day = utcDay();
  const up = db.prepare('INSERT INTO kvstate (k, v) VALUES (?1, ?2) ON CONFLICT(k) DO UPDATE SET v = CAST(CAST(kvstate.v AS INTEGER) + ?2 AS TEXT)');
  const stmts = [];
  if (n) stmts.push(up.bind(keyPrefix(day) + m.label, n));
  if (m.written) {
    stmts.push(up.bind(keyPrefix(day, 'writes') + m.label, m.written + stmts.length + 1));
    if (pendingMeterWrites) stmts.push(up.bind(keyPrefix(day, 'writes') + 'meter', pendingMeterWrites + 1));
    pendingMeterWrites = 0;
  } else pendingMeterWrites += stmts.length;
  m.rows = 0;
  m.written = 0;
  try {
    if (stmts.length === 1) await stmts[0].run();
    else await db.batch(stmts);
  } catch {
    // Out of reads or writes: nothing to record into.
  }
}

// Today's rows read (or written), in total and by source. A small primary key
// range read. Writes under "meter" are the read counters' own upserts.
export async function writesToday(env, day = utcDay()) {
  return readsToday(env, day, 'writes');
}
export async function readsToday(env, day = utcDay(), kind = 'reads') {
  const db = rawDB(env);
  if (!db) return { day, total: 0, by: {} };
  const p = keyPrefix(day, kind);
  const r = await db.prepare('SELECT k, v FROM kvstate WHERE k >= ? AND k < ?').bind(p, `${kind}:${day};`).all();
  const by = {};
  let total = 0;
  for (const x of r.results || []) {
    const n = Number(x.v) || 0;
    by[x.k.slice(p.length)] = n;
    total += n;
  }
  return { day, total, by };
}

export const jobReadBudget = (env) => {
  const n = parseInt((env && env.JOB_READ_BUDGET) || '', 10);
  return n > 0 ? n : DEFAULT_JOB_READ_BUDGET;
};
export const jobWriteBudget = (env) => {
  const n = parseInt((env && env.JOB_WRITE_BUDGET) || '', 10);
  return n > 0 ? n : DEFAULT_JOB_WRITE_BUDGET;
};

// True once today's reads or writes pass the background job budget. Kept a minute per
// isolate so checking costs one small read per minute, not one per job.
let memo = { at: 0, day: '', over: false };
export async function overJobBudget(env) {
  const now = Date.now();
  const day = utcDay(now);
  if (memo.day === day && now - memo.at < 60e3) return memo.over;
  let over = false;
  try {
    over = (await readsToday(env, day)).total >= jobReadBudget(env) || (await writesToday(env, day)).total >= jobWriteBudget(env);
  } catch {
    over = false; // let the job try; it fails on its own if D1 is out of reads
  }
  memo = { at: now, day, over };
  return over;
}
export const resetBudgetMemo = () => {
  memo = { at: 0, day: '', over: false };
};

// Counter rows older than a week.
export async function pruneReadCounters(env, keepDays = 7) {
  const db = rawDB(env);
  if (!db) return;
  const cut = utcDay(Date.now() - keepDays * 864e5);
  await db.batch([
    db.prepare("DELETE FROM kvstate WHERE k >= 'reads:' AND k < ?").bind(`reads:${cut}`),
    db.prepare("DELETE FROM kvstate WHERE k >= 'writes:' AND k < ?").bind(`writes:${cut}`),
  ]);
}

// The indexes from migrations 0010 and 0011, made by the Worker itself in
// case the deploy skipped `d1 migrations apply`. Without them two queries that
// run every hour or more scan whole tables. IF NOT EXISTS makes this a no-op
// once they exist, and the migrations stay no-ops too.
const INDEX_SQL = [
  'CREATE INDEX IF NOT EXISTS idx_ctx_unpriced ON congress_tx(priced, ticker)',
  'CREATE INDEX IF NOT EXISTS idx_tickers_cik ON tickers(cik)',
];
const INDEX_FLAG = 'schema:indexes:v1';
let indexesOk = false;
export async function ensureIndexes(env) {
  const db = rawDB(env);
  if (indexesOk || !db || !env.CACHE) return;
  if (await env.CACHE.get(INDEX_FLAG).catch(() => null)) {
    indexesOk = true;
    return;
  }
  await db.batch(INDEX_SQL.map((s) => db.prepare(s)));
  await env.CACHE.put(INDEX_FLAG, '1').catch(() => {});
  indexesOk = true;
}
