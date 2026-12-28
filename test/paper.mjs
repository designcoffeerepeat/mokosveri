// Offline test for the Breakout watchlist: buys, sells, outages, closed
// markets, duplicate runs and splits. Run: node test/paper.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as sqlite from 'node:sqlite';
import { planRun, phaseAt, runPaper, paperPage, paperLog, LOG_PAGE, cannotTell, START_CASH } from '../src/paper.js';
import { alertJobsAt, UNUSUAL_CRON } from '../src/index.js';
import { summaryHtml, holdingsHtml, totals, totalHtml, logHtml, joinLog, chartHtml, rulesHtml } from '../public/paper.js';

for (const f of ['src/paper.js', 'public/paper.js', 'public/paper.css', 'migrations/0015_paper_portfolio.sql']) assert.ok(!readFileSync(new URL('../' + f, import.meta.url), 'utf8').includes(String.fromCharCode(0x2014)), `${f} has no em dash`);

const at = (s) => Date.parse(s);
const T1 = at('2026-12-22T19:13:00Z'); // Tuesday 2:13 PM in New York
const HOUR = 3600e3;
const FEEDS = { sec: true, openInsider: false, congress: true, reddit: true, stocktwits: true, spy: true };
const pick = (ticker, breakdown = { insider: 30 }) => ({ ticker, name: `${ticker} Inc`, score: 40, reliability: { grade: 'B' }, breakdown });
const build = (ms, tickers, x = {}) => ({ updated: new Date(ms).toISOString(), picks: tickers.map((t) => (typeof t === 'string' ? pick(t) : t)), feeds: FEEDS, why: {}, unsure: [], ...x });
const quotes = (ms, px, x = {}) => new Map(Object.entries({ SPY: 500, ...px }).map(([t, p]) => [t, { price: p, prevClose: p, time: ms - 60e3, marketState: 'REGULAR', ...x }]));
const near = (a, b, m) => assert.ok(Math.abs(a - b) < 0.02, `${m || ''} ${a} vs ${b}`);
// Runs a plan and returns the next state.
const step = (s, args) => {
  const r = planRun({ state: s.state, positions: s.positions, splits: new Map(s.positions.map((p) => [p.ticker, []])), ...args });
  return r.skipped ? { ...s, r } : { state: r.mark, positions: r.positions, r };
};
const EMPTY = { state: null, positions: [] };

// --- when it runs
assert.equal(phaseAt(T1), 'trade');
assert.equal(phaseAt(at('2026-12-22T14:13:00Z')), null, 'before the open');
assert.equal(phaseAt(at('2026-12-22T21:13:00Z')), 'close');
assert.equal(phaseAt(at('2026-07-01T14:13:00Z')), 'trade', 'daylight time');
assert.equal(phaseAt(at('2026-12-19T17:13:00Z')), null, 'Saturday');
assert.deepEqual(alertJobsAt(T1), ['paper']);
assert.deepEqual(alertJobsAt(T1 + 120e3), ['unusual']);
assert.ok(alertJobsAt(at('2026-12-22T20:13:00Z')).includes('paper') && UNUSUAL_CRON.startsWith('1-59/2'), '3:13 PM still trades');

// --- start: buys the current list, a tenth each
let s = step(EMPTY, { build: build(T1 - 13 * 60e3, ['AAA', 'BBB']), quotes: quotes(T1, { AAA: 50, BBB: 8 }), now: T1 });
assert.deepEqual(s.r.trades.map((t) => [t.side, t.ticker, t.amount]), [['buy', 'AAA', 1000], ['buy', 'BBB', 1000]]);
assert.equal(s.state.cash, 8000);
assert.equal(s.state.value, START_CASH);
assert.match(s.r.trades[0].reason, /when the portfolio started/);
const s1 = s;

for (const b of [null, { ...build(T1, ['AAA']), feeds: undefined }, build(T1 - 5 * HOUR, ['AAA'])]) assert.ok(step(EMPTY, { build: b, quotes: quotes(T1, { AAA: 50 }), now: T1 }).r.skipped, 'does not start without a current list');

// --- nothing trades at a price nobody could get
assert.ok(step(EMPTY, { build: build(T1, ['AAA']), quotes: quotes(T1, { AAA: 50 }, { marketState: 'CLOSED' }), now: T1 }).r.skipped, 'does not start on a closed market');
assert.ok(step(s1, { build: build(T1, ['CCC']), quotes: quotes(T1 - 86400e3, { AAA: 50, BBB: 8, CCC: 5 }), now: T1 }).r.skipped, 'holiday: every quote is from an earlier day');
{
  const q = quotes(T1 + HOUR, { AAA: 50, BBB: 8 });
  q.set('CCC', { price: 5, prevClose: 5, time: T1 - 86400e3, marketState: 'REGULAR' });
  assert.equal(step(s1, { build: build(T1 + 1, ['AAA', 'BBB', 'CCC']), quotes: q, now: T1 + HOUR }).r.trades.length, 0, 'halted: no trade today, no buy');
}

// --- a removal needs two different rebuilds
s = step(s1, { build: build(T1 + HOUR, ['AAA'], { why: { BBB: 'Its reliability grade fell to D' } }), quotes: quotes(T1 + HOUR, { AAA: 55, BBB: 10 }), now: T1 + HOUR });
assert.equal(s.r.trades.length, 0, 'one miss is not a sell');
const oneMiss = s;
s = step(oneMiss, { build: build(T1 + HOUR, ['AAA']), quotes: quotes(T1 + HOUR, { AAA: 55, BBB: 10 }), now: T1 + HOUR + 60e3 });
assert.equal(s.r.trades.length, 0, 'the same rebuild read again is not a second miss');
s = step(oneMiss, { build: build(T1 + 2 * HOUR, ['AAA'], { why: { BBB: 'Its reliability grade fell to D' } }), quotes: quotes(T1 + HOUR + 1800e3, { AAA: 55, BBB: 10 }), now: T1 + HOUR + 1800e3 });
assert.deepEqual(s.r.trades.map((t) => [t.side, t.ticker, t.amount, t.gain, t.gain_pct]), [['sell', 'BBB', 1250, 250, 25]]);
assert.match(s.r.trades[0].reason, /Left Breakout watch\. Its reliability grade fell to D/);
assert.equal(s.state.cash, 9250);
near(s.state.value, 9250 + 1100);
s = step(oneMiss, { build: build(T1 + 2 * HOUR, ['AAA', 'BBB']), quotes: quotes(T1 + HOUR + 1800e3, { AAA: 55, BBB: 10 }), now: T1 + HOUR + 1800e3 });
assert.equal(s.positions.find((p) => p.ticker === 'BBB').misses, 0, 'back on the list resets the count');

// --- outages are not removals
let o = s1;
for (let i = 1; i <= 5; i++) o = step(o, { build: build(T1 + i, [], { feeds: { ...FEEDS, sec: false } }), quotes: quotes(T1, { AAA: 50, BBB: 8 }), now: T1 + i * 60e3 });
assert.equal(o.positions.length, 2, 'insider feed down: nothing sold');
assert.match(o.positions[0].why, /SEC insider filings did not answer/);
const late = at('2026-12-30T19:13:00Z');
for (let i = 1; i <= 2; i++) o = step(o, { build: build(late + i, [], { feeds: { ...FEEDS, sec: false } }), quotes: quotes(late, { AAA: 50, BBB: 8 }), now: late + i * 60e3 });
assert.equal(o.positions.length, 2, 'a week later it takes two more misses');
assert.equal(cannotTell('AAA', ['sec'], build(T1, [])), null, 'a feed that was already down when it was listed does not matter');
assert.ok(cannotTell('AAA', ['sec', 'openInsider'], build(T1, [])), 'one that worked then and fails now does');
assert.equal(cannotTell('AAA', ['sec'], build(T1, [], { feeds: { ...FEEDS, reddit: false } })), null, 'an unrelated feed does not block a sell');
assert.ok(cannotTell('AAA', ['sec'], build(T1, [], { unsure: ['AAA'] })));
assert.ok(cannotTell('AAA', ['sec'], build(T1, [], { feeds: { ...FEEDS, spy: false } })));
// A list saved by the old code (no feeds), a stale one, and none at all.
for (const b of [{ ...build(T1, []), feeds: undefined }, build(T1 - 5 * HOUR, []), null]) assert.equal(step(oneMiss, { build: b, quotes: quotes(T1 + HOUR, { AAA: 55, BBB: 10 }), now: T1 + HOUR }).r.trades.length, 0);
// No quote for a holding: kept at its last price.
{
  const r = step(oneMiss, { build: build(T1 + 2 * HOUR, ['AAA']), quotes: quotes(T1 + HOUR, { AAA: 55 }), now: T1 + HOUR + 1800e3 });
  assert.equal(r.r.trades.length, 0);
  near(r.state.value, 8000 + 1100 + 1250);
}

// --- cash runs out
const many = Array.from({ length: 12 }, (_, i) => `T${String.fromCharCode(65 + i)}`);
s = step(EMPTY, { build: build(T1, many), quotes: quotes(T1, Object.fromEntries(many.map((t) => [t, 10]))), now: T1 + 1 });
assert.equal(s.positions.length, 10);
assert.equal(s.state.cash, 0);
assert.equal(step(s, { build: build(T1 + HOUR, many), quotes: quotes(T1 + HOUR, Object.fromEntries(many.map((t) => [t, 11]))), now: T1 + HOUR }).r.trades.length, 0, 'never spends money it does not have');

// --- splits
{
  const day2 = at('2026-12-23T15:13:00Z');
  const closeAt = at('2026-12-22T21:13:00Z');
  const c = step(s1, { build: null, quotes: quotes(closeAt - 780e3, { AAA: 50, BBB: 8 }, { marketState: 'POST' }), now: closeAt });
  assert.equal(c.state.closing, 1);
  assert.equal(c.positions[1].close_px, 8);
  const q = quotes(day2, { AAA: 50, BBB: 80 });
  const both = build(day2 - 1, ['AAA', 'BBB']);
  const sp = new Map([['AAA', []], ['BBB', [{ t: at('2026-12-23T14:30:00Z') / 1000, ratio: 0.1 }]]]);
  const r = step(c, { build: both, quotes: q, splits: sp, now: day2 });
  near(r.state.value, START_CASH, '1 for 10 reverse split changes nothing');
  assert.equal(r.r.trades[0].side, 'split');
  assert.match(r.r.trades[0].reason, /1 for 10 reverse split/);
  const again = step(r, { build: both, quotes: q, splits: sp, now: day2 + HOUR });
  near(again.state.value, START_CASH, 'the same split is applied once');
  const hidden = step(c, { build: both, quotes: q, now: day2 });
  near(hidden.state.value, START_CASH, 'a split Yahoo has not listed yet is not a gain');
}

// --- D1 round trip
const db = new sqlite.DatabaseSync(':memory:');
db.exec(readFileSync(new URL('../migrations/0015_paper_portfolio.sql', import.meta.url), 'utf8'));
db.exec('CREATE TABLE cache (k TEXT PRIMARY KEY, v TEXT, exp INTEGER)');
const stmt = (sql, args = []) => ({
  bind: (...a) => stmt(sql, a),
  first: async () => db.prepare(sql).get(...args) ?? null,
  all: async () => ({ results: db.prepare(sql).all(...args) }),
  exec: () => (/^\s*SELECT/i.test(sql) ? { results: db.prepare(sql).all(...args) } : (db.prepare(sql).run(...args), { results: [] })),
});
const env = {
  CACHE: { get: async () => null, put: async () => {} },
  DB: {
    prepare: (sql) => stmt(sql),
    batch: async (l) => {
      db.exec('BEGIN');
      try {
        const r = l.map((x) => x.exec());
        db.exec('COMMIT');
        return r;
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
    },
  },
};
// The batch quote endpoint is refused, so quotes come from the chart fallback.
const PX = { SPY: 500, AAA: 50, BBB: 8 };
let clock = T1;
let down = false;
globalThis.fetch = async (u) => {
  const m = String(u).match(/\/chart\/([A-Z]+)\?/);
  if (!m || down) return new Response('{}', { status: 503 });
  const reg = { start: clock / 1000 - 3600, end: clock / 1000 + 3600 };
  return new Response(JSON.stringify({ chart: { result: [{ meta: { regularMarketPrice: PX[m[1]], chartPreviousClose: PX[m[1]], regularMarketTime: clock / 1000 - 60, currentTradingPeriod: { regular: reg } }, timestamp: [clock / 1000 - 86400], indicators: { quote: [{ close: [PX[m[1]]] }] } }] } }));
};
const realNow = Date.now;
Date.now = () => clock;
let pg = await paperPage(env, build(T1, ['AAA']));
assert.equal(pg.started, false);
assert.match(summaryHtml(pg) + holdingsHtml(pg) + logHtml(pg), /not invested yet/);
let r = await runPaper(env, { build: build(T1 - 1, ['AAA', 'BBB']), now: clock });
assert.deepEqual(r.trades, ['buy AAA', 'buy BBB']);
// Two overlapping runs from the same state: the second one changes nothing.
clock += HOUR / 2;
PX.CCC = 20;
const b3 = build(clock - 1, ['AAA', 'BBB', 'CCC']);
const both = await Promise.allSettled([runPaper(env, { build: b3, now: clock }), runPaper(env, { build: b3, now: clock })]);
assert.equal(both.filter((x) => x.status === 'fulfilled').length, 1, 'one of two overlapping runs wins');
assert.equal(db.prepare("SELECT COUNT(*) AS n FROM paper_trades WHERE ticker = 'CCC'").get().n, 1, 'bought once');
// Yahoo down: skipped, state untouched.
const before = db.prepare('SELECT COUNT(*) AS n FROM paper_marks').get().n;
down = true;
clock += HOUR / 2;
assert.ok((await runPaper(env, { build: build(clock - 1, []), now: clock })).skipped);
assert.equal(db.prepare('SELECT COUNT(*) AS n FROM paper_marks').get().n, before);
pg = await paperPage(env, b3);
near(pg.value, START_CASH, 'page still works on last known prices');
down = false;
// Sell CCC at a gain after two rebuilds without it.
PX.CCC = 24;
for (let i = 0; i < 2; i++) {
  clock += 120e3;
  r = await runPaper(env, { build: build(clock - 1, ['AAA', 'BBB'], { why: { CCC: 'It is up 24% in the last 1 to 3 months, past the 20% limit' } }), now: clock });
}
assert.deepEqual(r.trades, ['sell CCC']);
pg = await paperPage(env, build(clock - 1, ['AAA', 'DDD']));
near(pg.value, 10200);
near(pg.cash + pg.holdings.reduce((a, h) => a + h.value, 0), pg.value, 'parts add up');
near(START_CASH + pg.sold.gain + pg.holdings.reduce((a, h) => a + h.gain, 0), pg.value, 'gains explain the value');
assert.deepEqual([pg.sold.n, pg.sold.won, pg.log.length, pg.days.length], [1, 1, 4, 1]);
assert.deepEqual(pg.waiting, ['DDD']);
assert.equal(pg.holdings.find((h) => h.ticker === 'BBB').status, 'leaving');
const html = summaryHtml(pg) + holdingsHtml(pg) + logHtml(pg) + rulesHtml(pg.rules);
assert.match(html, /\$10,200\.00/);
assert.match(html, /Sold 50\.000 shares of .*CCC/);
assert.match(html, /\+\$200\.00 \(\+20\.00%\)/);
assert.match(logHtml(pg), /<ol class="pp-log"><li><span class="pp-side sell">/, 'newest first');
assert.ok(!html.includes(String.fromCharCode(0x2014)));
// The total under the log: sold plus still held, equal to the gain up top.
assert.deepEqual(totals(pg), { total: 200, sold: 200, held: 0, nSold: 1, nHeld: 2 });
assert.match(logHtml(pg), /so far<\/span>/, 'open buys show their gain so far');
assert.match(logHtml(pg), /^<dl class="pp-total"[\s\S]*<\/ol>[\s\S]*<dl class="pp-total"[\s\S]*<\/dl>$/, 'total above and below the log');
assert.match(logHtml(pg, 1), /all 3 trades/, 'the total counts trades the log is not showing');
{
  const x = { ...pg, value: 9950.004, holdings: pg.holdings.slice(0, 1), sold: { n: 2, won: 1, gain: 19.344 } };
  const t = totals(x);
  near(t.sold + t.held, t.total, 'parts add up as shown');
  assert.match(totalHtml(x), /class="down">-\$50\.00 <small>\(-0\.50%\)/);
  assert.match(summaryHtml(x), /-\$50\.00 \(-0\.50%\)/, 'same figure at the top');
  assert.equal(totalHtml({ ...x, started: false }), '');
}
assert.ok(!('log' in (await paperPage(env, null, false))), 'polling skips the log');
// Load more: older entries page in from the server, the total stays complete.
{
  const ins = db.prepare("INSERT INTO paper_trades (at, side, ticker, shares, price, amount, gain, gain_pct, reason) VALUES (?, 'sell', 'OLD', 1, 1, 1, 1, 1, 'x')");
  for (let i = 0; i < 120; i++) ins.run(clock);
  const p = await paperPage(env, null);
  assert.deepEqual([p.log.length, p.logTotal, p.sold.n], [LOG_PAGE, 124, 121]);
  assert.match(logHtml(p), /Load more <span class="muted">104 older/);
  assert.match(logHtml(p), /121 finished trades/, 'total counts what is not loaded');
  let all = p.log;
  for (let o; (o = (await paperLog(env, all[all.length - 1].id)).log).length; ) all = [...all, ...o];
  assert.deepEqual(all.map((t) => t.id), Array.from({ length: 124 }, (_, i) => 124 - i), 'every entry once, newest first');
  assert.ok(!/data-pp-more/.test(logHtml({ ...p, log: all }, 200)), 'no button once everything shows');
  const L = (...ids) => ids.map((id) => ({ id }));
  assert.deepEqual(joinLog(L(9, 8, 7), L(8, 7, 6, 5)).map((t) => t.id), [9, 8, 7, 6, 5]);
  assert.deepEqual(joinLog(L(9, 8), L(5, 4)).map((t) => t.id), [9, 8], 'never leaves a gap');
  for (const bad of [null, 'x', '-1', '1.5']) assert.equal(await paperLog(env, bad), null);
}
Date.now = realNow;

assert.match(chartHtml([{ day: '2026-12-22', value: 10000, spy: 10000 }], 10000), /after the second trading day/);
const ch = chartHtml([{ day: '2026-12-22', value: 10010, spy: 10000 }, { day: '2026-12-23', value: 10100, spy: 10050 }], 10000);
assert.ok(/class="pp-line me"/.test(ch) && !/NaN/.test(ch));
assert.match(logHtml({ log: [{ at: T1, side: 'buy', ticker: 'X', shares: 1, price: 1, amount: 1, reason: '<img src=x>' }] }), /&lt;img/);
console.log('paper portfolio: ok');
