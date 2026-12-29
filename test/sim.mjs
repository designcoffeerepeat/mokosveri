// Offline test for the paper trading simulator: account rules, order fills,
// covered calls, expirations, splits, and the whole API against a made up
// Yahoo. Run: node test/sim.mjs
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import * as sqlite from 'node:sqlite';
import { cleanTrade, tradeText, itemLabel, optValue, impliedVol, optDelta, profileOf, markOf, expDay, tradable, ok } from '../public/simcommon.js';
import { newState, copy, review, applyFill, fillFromBars, fillFromQuote, available, reserved, valueOf, sharesFor, corporate, expire, heldQty } from '../src/sim/engine.js';
import { sessionAt, lastClosed, openOf, closeOf } from '../src/sim/clock.js';
import { occ, scoreboard, cleanReport, START_CASH } from '../src/sim/store.js';
import worker, { alertJobsAt } from '../src/index.js';
import { runSim } from '../src/sim/store.js';

globalThis.window = { addEventListener() {} };
globalThis.document = { getElementById: () => null, addEventListener() {} };
const { tilesHtml, ordersHtml, holdingsHtml, watchHtml, watchTrack, logHtml, checksHtml, scoreHtml, warnHtml, pastHtml } = await import('../public/sim.js');

const dash = String.fromCharCode(0x2014);
for (const f of ['public/sim.js', 'public/sim.css', 'public/simcommon.js', 'migrations/0016_paper_simulator.sql', ...readdirSync(new URL('../src/sim/', import.meta.url)).map((x) => `src/sim/${x}`)]) assert.ok(!readFileSync(new URL('../' + f, import.meta.url), 'utf8').includes(dash), `${f} has no em dash`);

const at = (s) => Date.parse(s);
const near = (a, b, m = '', d = 0.011) => assert.ok(Math.abs(a - b) <= d, `${m} ${a} vs ${b}`);
const JAN = Date.UTC(2027, 0, 15) / 1000; // a Friday expiration
const S = (action, qty, x = {}) => ({ kind: 'stock', ticker: 'AAA', action, qty, otype: 'market', tif: 'day', ...x });
const O = (action, type, strike, x = {}) => ({ kind: 'option', ticker: 'AAA', action, type, strike, exp: JAN, qty: 1, otype: 'market', tif: 'day', ...x });
let T = at('2026-12-28T15:00:00Z'); // Monday 10 AM in New York
const fill = (s, t, px, x = {}) => {
  const r = review(s, t, { px, spot: x.spot ?? 100, allowUncovered: x.uncovered });
  assert.ok(!r.error, r.error);
  const o = { ...r.order, id: s.next++, at: T, spot: x.spot ?? 100 };
  s.orders.push(o);
  const ev = [];
  applyFill(s, o, { px, at: T }, ev);
  return ev[0];
};
const no = (s, t, px, re, x = {}) => assert.match(review(s, t, { px, spot: 100, ...x }).error || 'ALLOWED', re);

// --- the clock
assert.equal(new Date(openOf('2026-12-28')).toISOString(), '2026-12-28T14:30:00.000Z');
assert.equal(new Date(closeOf('2026-07-01')).toISOString(), '2026-07-01T20:00:00.000Z', 'daylight time');
assert.equal(new Date(closeOf('2026-12-24')).toISOString(), '2026-12-24T18:00:00.000Z', 'half day');
assert.deepEqual([sessionAt(at('2026-12-26T21:00:00Z')).day, sessionAt(at('2026-12-26T21:00:00Z')).on], ['2026-12-28', false], 'Saturday points at Monday');
assert.equal(sessionAt(T).on, true);
assert.equal(sessionAt(at('2026-12-31T22:00:00Z')).day, '2027-01-04', 'skips New Year');
assert.equal(lastClosed(at('2026-12-28T15:00:00Z')), '2026-12-24');
assert.deepEqual(alertJobsAt(at('2026-12-28T21:43:00Z')), ['sim'], '4:43 PM in winter');
assert.deepEqual(alertJobsAt(at('2026-07-01T20:43:00Z')), ['sim'], '4:43 PM in summer');
assert.ok(!alertJobsAt(at('2026-12-28T20:43:00Z')).includes('sim'));

// --- reading a ticket
assert.equal(tradeText(cleanTrade({ ...S('buy', '100'), ticker: ' aapl ' }).trade), 'Buy 100 shares of AAPL, market price');
assert.equal(itemLabel(O('sto', 'C', 35)), 'AAA Jan 15, 2027 $35 call');
assert.equal(occ(O('sto', 'C', 35.5)), 'AAA270115C00035500');
for (const bad of [null, S('buy', 0), S('buy', 1.5), S('buy', 1, { otype: 'limit' }), S('bto', 1), O('buy', 'C', 35), O('bto', 'X', 35), O('bto', 'C', 35, { otype: 'stop', stop: 1 }), S('buy', 1, { ticker: '^SPX' }), S('buy', 1, { ticker: 'BTC-USD' })]) assert.ok(cleanTrade(bad).error, JSON.stringify(bad));
assert.ok(tradable('BRK.B') && !tradable('ES=F'));

// --- option math
near(optValue('C', 100, 100, 1, 0.2), 9.925, 'Black Scholes', 0.01);
near(impliedVol('P', optValue('P', 100, 95, 0.5, 0.33), 100, 95, 0.5), 0.33, 'round trip', 0.001);
near(optDelta('C', 100, 100, 1, 0.2) - optDelta('P', 100, 100, 1, 0.2), 1, 'parity', 0.001);
assert.deepEqual(profileOf(O('sto', 'C', 110), 2), { total: 200, maxGain: 200, maxLoss: Infinity, breakeven: 112 });
assert.deepEqual(profileOf(O('bto', 'P', 90), 2), { total: 200, maxGain: 8800, maxLoss: 200, breakeven: 88 });
assert.equal(markOf({ strike: 90, bid: 0, ask: 0, last: 1 }, 'C', 100), 10, 'never under its exercise value');

// --- shares
let s = newState(10000);
let e = fill(s, S('buy', 50), 100);
assert.deepEqual([s.cash, e.amount, valueOf(s)], [5000, -5000, 10000]);
fill(s, S('buy', 50), 50);
assert.equal(s.pos[0].avg, 75);
no(s, S('buy', 100), 100, /needs about \$10,000/);
no(s, S('sell', 101), 100, /You own 100 shares/);
no(s, S('short', 1), 100, /already own/);
no(s, S('sell', 1, { ticker: 'ZZZ' }), 100, /does not own/);
e = fill(s, S('sell', 40), 100);
assert.deepEqual([e.gain, s.stats.won, heldQty(s, S('sell', 1))], [1000, 1, 60]);

// --- covered and uncovered calls
s = newState(20000);
no(s, O('sto', 'C', 110), 2, /not covered/);
fill(s, S('buy', 100), 100);
e = fill(s, O('sto', 'C', 110), 2);
near(e.amount, 199.35, 'premium less the fee');
assert.equal(reserved(s), 0, 'covered: nothing set aside');
assert.equal(sharesFor(s, 'AAA').free, 0);
no(s, S('sell', 1), 100, /0 of your 100/);
no(s, O('sto', 'C', 115), 1, /not covered/);
{
  const u = copy(s);
  const o = review(u, O('sto', 'C', 110, { exp: JAN + 7 * 86400 }), { px: 2, spot: 100, allowUncovered: true });
  assert.ok(o.order.uncovered);
  near(o.order.hold, 1000 + 0.65, 'margin'); // the larger of 20 less 10 out of the money, or 10
}
const base = copy(s);
let ev = [];
expire(s, s.pos[1], 105, T, ev);
assert.deepEqual([ev[0].kind, heldQty(s, S('buy', 1))], ['worthless', 100]);
near(ev[0].gain, 199.35);
s = copy(base);
ev = [];
expire(s, s.pos[1], 120, T, ev);
assert.equal(ev[0].kind, 'assigned');
near(s.cash, 20000 + 1000 + 199.35, 'shares sold at the strike, premium kept');
assert.equal(s.pos.length, 0);
near(ev[0].gain, 1199.35);

// --- puts sold against cash, options bought
s = newState(10000);
fill(s, O('sto', 'P', 95), 3);
near(available(s), 10000 + 299.35 - 9500);
no(s, O('sto', 'P', 95), 3, /available/);
ev = [];
expire(s, s.pos[0], 90, T, ev);
assert.deepEqual([ev[0].kind, s.pos[0].qty, s.pos[0].avg], ['assigned', 100, 95]);
s = newState(1000);
fill(s, O('bto', 'C', 100), 5);
ev = [];
expire(s, s.pos[0], 112, T, ev);
assert.equal(ev[0].kind, 'settled');
near(s.cash, 1000 - 500.65 + 1200);
near(ev[0].gain, 699.35);
no(s, O('stc', 'C', 100), 5, /no position/);

// --- selling short
s = newState(10000);
fill(s, S('short', 100), 100);
assert.deepEqual([s.cash, reserved(s), available(s), valueOf(s)], [20000, 15000, 5000, 10000]);
e = fill(s, S('cover', 100), 90);
assert.deepEqual([e.gain, s.cash], [1000, 11000]);

// --- when an order fills
const bar = (i, o, h, l, c) => ({ t: T / 1000 + i * 300, o, h, l, c });
const bars = [bar(0, 100, 101, 99, 100), bar(1, 100, 103, 100, 102), bar(2, 97, 98, 95, 96)];
const f = (o) => (fillFromBars(o, bars) || {}).px ?? fillFromBars(o, bars);
assert.equal(f(S('buy', 1)), 100);
assert.equal(f(S('buy', 1, { otype: 'limit', limit: 99.5 })), 99.5);
assert.equal(f(S('buy', 1, { otype: 'limit', limit: 98.5 })), 97, 'opened below the limit: the better price');
assert.equal(f(S('buy', 1, { otype: 'limit', limit: 90 })), null);
assert.equal(f(S('sell', 1, { otype: 'limit', limit: 102.5 })), 102.5);
assert.equal(f(S('buy', 1, { otype: 'stop', stop: 102 })), 102);
assert.equal(f(S('sell', 1, { otype: 'stop', stop: 98.5 })), 97, 'gapped through the stop');
assert.equal(f(S('sell', 1, { otype: 'stoplimit', stop: 98.5, limit: 98.2 })).triggered, true, 'the gap skipped the limit');
assert.equal(fillFromQuote(O('bto', 'C', 1), { bid: 1, ask: 1.2, last: 1.1 }, T).px, 1.2);
assert.equal(fillFromQuote(O('sto', 'C', 1), { bid: 0, ask: 1.2, last: 1.1 }, T), null, 'nobody is bidding');
assert.equal(fillFromQuote(S('buy', 1), { bid: 80, ask: 130, last: 100 }, T).px, 100, 'a stale ask is ignored');

// --- splits and dividends
s = newState(100000);
fill(s, S('buy', 100), 100);
fill(s, O('sto', 'C', 110), 2);
ev = [];
corporate(s, 'AAA', { splits: [{ t: T / 1000 + 86400, ratio: 4 }], dividends: [{ t: T / 1000 + 2 * 86400, amount: 0.5 }, { t: T / 1000 - 86400, amount: 9 }] }, T + 5 * 864e5, ev);
assert.deepEqual([s.pos[0].qty, s.pos[0].avg, s.pos[1].qty, s.pos[1].strike], [400, 25, -4, 27.5]);
assert.deepEqual(ev.map((x) => [x.kind, x.amount]), [['split', undefined], ['dividend', 200]]);
assert.equal(sharesFor(s, 'AAA').free, 0, 'still covered');
corporate(s, 'AAA', { splits: [{ t: T / 1000 + 86400, ratio: 4 }], dividends: [{ t: T / 1000 + 2 * 86400, amount: 0.5 }] }, T + 6 * 864e5, ev);
assert.equal(ev.length, 2, 'never twice');

// ---------- the API ----------
const db = new sqlite.DatabaseSync(':memory:');
db.exec(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'));
// Running the migration on top must be harmless too.
db.exec(readFileSync(new URL('../migrations/0016_paper_simulator.sql', import.meta.url), 'utf8'));
const run = (sql, a) => {
  const q = db.prepare(sql);
  if (/^\s*SELECT|RETURNING/i.test(sql)) return { results: q.all(...a), meta: {} };
  const r = q.run(...a);
  return { results: [], meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } };
};
const stmt = (sql, a = []) => ({ bind: (...x) => stmt(sql, x), first: async () => run(sql, a).results[0] ?? null, all: async () => run(sql, a), run: async () => run(sql, a), now: () => run(sql, a) });
const kv = new Map();
const env = {
  CACHE: { get: async (k) => (kv.has(k) ? JSON.parse(kv.get(k)) : null), put: async (k, v) => void kv.set(k, v) },
  DB: {
    prepare: (sql) => stmt(sql),
    batch: async (l) => {
      db.exec('BEGIN');
      try {
        const r = l.map((x) => x.now());
        db.exec('COMMIT');
        return r;
      } catch (x) {
        db.exec('ROLLBACK');
        throw x;
      }
    },
  },
};
kv.set('yahoo:crumb', JSON.stringify({ crumb: 'x', cookie: 'y' }));

// A made up market.
const M = { px: { AAA: 100, SPY: 500 }, chain: { bid: 2, ask: 2.2 }, bars: {}, daily: {}, splits: {} };
const realNow = Date.now;
Date.now = () => T;
globalThis.fetch = async (url) => {
  const u = new URL(String(url));
  const on = sessionAt(T).on;
  if (u.pathname === '/v7/finance/quote') return Response.json({ quoteResponse: { result: u.searchParams.get('symbols').split(',').filter((t) => M.px[t]).map((t) => ({ symbol: t, shortName: t, regularMarketPrice: M.px[t], regularMarketChange: 1, regularMarketChangePercent: 1, regularMarketTime: T / 1000, marketState: on ? 'REGULAR' : 'CLOSED', bid: M.px[t] - 0.1, ask: M.px[t] + 0.1 })) } });
  if (u.pathname.startsWith('/v7/finance/options/')) {
    const c = [90, 100, 110].map((strike) => ({ strike, bid: M.chain.bid, ask: M.chain.ask, lastPrice: 2.1, openInterest: 5, volume: 5 }));
    return Response.json({ optionChain: { result: [{ underlyingSymbol: 'AAA', quote: { regularMarketPrice: M.px.AAA }, expirationDates: [JAN], options: [{ expirationDate: JAN, calls: c, puts: c }] }] } });
  }
  const m = u.pathname.match(/\/v8\/finance\/chart\/(.+)$/);
  if (m) {
    const t = decodeURIComponent(m[1]);
    const five = u.searchParams.get('interval') === '5m';
    const b = (five ? M.bars[t] : M.daily[t]) || [];
    if (!five && !b.length) for (let i = 30; i > 0; i--) b.push(bar(-288 * i, M.px[t], M.px[t], M.px[t], M.px[t]));
    const col = (k) => b.map((x) => x[k]);
    return Response.json({ chart: { result: [{ meta: { regularMarketPrice: M.px[t] }, timestamp: col('t'), events: { splits: M.splits[t] || {} }, indicators: { quote: [{ open: col('o'), high: col('h'), low: col('l'), close: col('c'), volume: b.map(() => 1000) }], adjclose: [{ adjclose: col('c') }] } }] } });
  }
  return new Response('no', { status: 404 });
};
const hash = async (x) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(x)))].map((b) => b.toString(16).padStart(2, '0')).join('');
for (const [id, name] of [[1, 'one'], [2, 'two']]) {
  db.prepare('INSERT INTO users (id, username, pass_hash, created_at) VALUES (?, ?, ?, ?)').run(id, name, 'x', T);
  db.prepare('INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)').run(await hash(name), id, T, T + 900 * 864e5);
}
const ctx = { waitUntil: (p) => p && p.catch && p.catch(() => {}) };
const call = async (method, path, body, who = 'one') => {
  const r = await worker.fetch(new Request(`https://x.test${path}`, { method, headers: { ...(who ? { cookie: `mk_session=${who}` } : {}), 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }), env, ctx);
  return { status: r.status, ...(await r.json()) };
};
const report = (light = 'green') => ({ px: 100, spot: 100, missing: [], lights: Object.fromEntries([['short', '2027-01-27'], ['mid', '2027-04-27'], ['long', '2027-12-28']].map(([h, day]) => [h, { light, day, win: 0.6, lo: -5, hi: 9, why: [{ tone: 'good', text: 'Because <b>' }] }])) });
const place = async (trade, x = {}) => {
  const c = await call('POST', '/api/sim/check', { trade, report: { ...report(x.light), px: x.px ?? 100 } });
  assert.ok(c.id, c.error);
  return { check: c.id, ...(await call('POST', '/api/sim/order', { trade, check: c.id, uncovered: x.uncovered })) };
};

assert.equal((await call('GET', '/api/sim', null, null)).status, 401);
assert.equal((await call('GET', '/api/sim/quote/AAA', null, null)).ask, 100.1, 'quotes work logged out');
assert.equal((await call('GET', '/api/sim/quote/%5ESPX', null, null)).status, 400);
let d = await call('GET', '/api/sim');
assert.deepEqual([d.cash, d.value, d.positions.length], [START_CASH, START_CASH, 0]);

// No trade without an analysis of exactly that trade.
assert.match((await call('POST', '/api/sim/order', { trade: S('buy', 1) })).error, /Run the analysis/);
{
  const c = await call('POST', '/api/sim/check', { trade: S('buy', 1), report: report() });
  assert.match((await call('POST', '/api/sim/order', { trade: S('buy', 2), check: c.id })).error, /changed/);
  assert.match((await call('POST', '/api/sim/order', { trade: S('buy', 1), check: c.id }, 'two')).error, /Run the analysis/, "someone else's analysis");
  await call('POST', '/api/sim/pass', { check: c.id });
  assert.match((await call('POST', '/api/sim/order', { trade: S('buy', 1), check: c.id })).error, /already used/);
}
assert.ok((await call('POST', '/api/sim/check', { trade: S('buy', 1), report: { lights: {} } })).error);
assert.equal(cleanReport({ ...report(), lights: { ...report().lights, mid: { light: 'pink' } } }, T), null);

let r = await place(S('buy', 200));
assert.ok(r.filled, r.error);
assert.match(r.text, /Bought 200 shares of AAA at \$100\.10/);
assert.match((await call('POST', '/api/sim/order', { trade: S('buy', 200), check: r.check })).error, /already used/, 'never placed twice');
r = await place(O('sto', 'C', 110), { px: 2 });
assert.match(r.text, /Sold to open 1 contract of AAA Jan 15, 2027 \$110 call at \$2\.00, \$0\.65 fee/);
r = await place(O('sto', 'C', 110, { qty: 2 }));
assert.match(r.error, /not covered/);

// A limit order waits, then fills from the bars that came after it.
r = await place(S('buy', 10, { otype: 'limit', limit: 95 }));
assert.ok(r.ok && !r.filled, r.error);
d = await call('GET', '/api/sim/live');
assert.deepEqual([d.orders.length, d.positions.length, d.positions[1].covered], [1, 2, true]);
near(d.available, d.cash - 950, 'cash held for the order');
near(d.value, 100000 - 20 - 0.65 - 10, 'spread and fees cost money at once', 0.02);
assert.equal((await call('GET', '/api/sim', null, 'two')).positions.length, 0, 'accounts are separate');
M.bars.AAA = [bar(-1, 90, 90, 90, 90), bar(1, 97, 97, 96, 96), bar(2, 96, 96, 94, 95)];
T += 20 * 60e3;
// Two requests at the same moment fill it once.
const two = await Promise.all([call('GET', '/api/sim'), call('GET', '/api/sim')]);
for (const x of two) assert.equal(x.positions[0].qty, 210);
d = await call('GET', '/api/sim');
assert.equal(d.log.filter((x) => /Bought 10 shares/.test(x.text)).length, 1);
assert.match(d.log[0].text, /Bought 10 shares of AAA at \$95\.00/, 'a bar from before the order never fills it');
near(d.positions[0].avg, (200 * 100.1 + 950) / 210);

// Cancel, day orders lapse, and orders placed while closed wait for the open.
r = await place(S('buy', 1, { otype: 'limit', limit: 50 }));
d = await call('GET', '/api/sim/live');
assert.equal((await call('POST', '/api/sim/cancel', { order: d.orders[0].id }, 'two')).status, 400);
assert.ok((await call('POST', '/api/sim/cancel', { order: d.orders[0].id })).ok);
await place(S('buy', 1, { otype: 'limit', limit: 50 }));
T = at('2026-12-28T21:43:00Z');
M.bars.AAA = [];
d = await call('GET', '/api/sim');
assert.equal(d.orders.length, 0);
assert.match(d.log[0].text, /not filled that day, so it lapsed/);
r = await place(S('buy', 5));
assert.ok(r.ok && !r.filled && !r.open);
assert.equal(r.opensAt, at('2026-12-29T14:30:00Z'));
assert.match(r.text, /market price/);

// The simulator's own watchlist.
assert.ok((await call('POST', '/api/sim/watch', { trade: S('buy', 1), lights: { short: 'green', mid: 'yellow', long: 'red' } })).ok);
assert.ok((await call('POST', '/api/sim/watch', { trade: O('bto', 'C', 100) })).ok);
assert.ok((await call('POST', '/api/sim/watch', { trade: S('buy', 1) })).had);

// After the close: the day is saved once, whoever runs it again.
let j = await runSim(env, T);
assert.deepEqual([j.day, j.saved, j.failed], ['2026-12-28', 1, undefined], 'the untouched account is skipped');
await runSim(env, T);
d = await call('GET', '/api/sim');
assert.equal(d.days.length, 1);
near(d.days[0].value, d.value);
near(d.days[0].spy, 100000);
assert.equal(d.watchDays.length, 1);
assert.deepEqual(watchTrack(d), [{ day: '2026-12-28', value: 1000, spy: 1000 }]);

// Tuesday: the waiting market order fills at the opening price.
T = at('2026-12-29T16:00:00Z');
M.px.AAA = 120;
M.bars.AAA = [{ t: at('2026-12-29T14:30:00Z') / 1000, o: 118, h: 121, l: 117, c: 120 }];
d = await call('GET', '/api/sim');
assert.equal(d.log[0].text, 'Bought 5 shares of AAA at $118.00');
assert.equal(d.watch.find((w) => w.trade.kind === 'stock').pct, 20);

// Just after the open every option bid and ask is still blank: the order waits,
// says why, and fills by itself once the delayed quotes arrive.
T = at('2026-12-30T14:42:00Z');
M.bars.AAA = [];
M.chain = { bid: 0, ask: 0 };
const PUT = O('bto', 'P', 90);
r = await place(PUT, { px: 2.1 });
assert.ok(r.ok && !r.filled && r.blank, JSON.stringify(r));
d = await call('GET', '/api/sim/live');
assert.ok(d.orders[0].blank);
assert.match(ordersHtml(d), /around 9:50 AM ET/);
T += 90e3;
M.chain = { bid: 2, ask: 2.2 };
d = await call('GET', '/api/sim');
assert.equal(d.orders.length, 0, 'a blank chain is not kept for five minutes');
assert.match(d.log[0].text, /\$90 put at \$2\.20/);
// Blank all day: a market order takes the closing quote, a limit order lapses.
M.chain = { bid: 0, ask: 0 };
T = at('2026-12-30T19:00:00Z');
r = await place(O('stc', 'P', 90), { px: 2.1 });
assert.ok(!r.filled && r.blank);
d = await call('GET', '/api/sim/live');
assert.match(ordersHtml(d), /no bid or ask right now/);
T = at('2026-12-30T21:10:00Z');
assert.equal((await call('GET', '/api/sim')).orders.length, 1, 'kept for the run after the close');
M.chain = { bid: 2, ask: 2.2 };
T = at('2026-12-30T21:43:00Z');
await runSim(env, T);
d = await call('GET', '/api/sim');
assert.equal(d.orders.length, 0);
assert.match(d.log[0].text, /Sold to close 1 contract of AAA Jan 15, 2027 \$90 put at \$2\.00/);
assert.equal(d.log[0].at, at('2026-12-30T21:00:00Z'));
// Never the next day's quote.
M.chain = { bid: 0, ask: 0 };
T = at('2026-12-31T19:00:00Z');
r = await place(PUT, { px: 2.1 });
M.chain = { bid: 2, ask: 2.2 };
T = at('2027-01-04T16:00:00Z');
d = await call('GET', '/api/sim');
assert.match(d.log[0].text, /not filled that day, so it lapsed/);

// Expiration: the covered call is assigned, the watched call ends.
M.daily.AAA = [{ t: at('2027-01-14T14:30:00Z') / 1000, o: 119, h: 119, l: 119, c: 119 }, { t: at('2027-01-15T14:30:00Z') / 1000, o: 125, h: 125, l: 125, c: 125 }];
M.px.AAA = 125;
M.bars.AAA = [];
T = at('2027-01-15T21:43:00Z');
j = await runSim(env, T);
assert.equal(j.failed, undefined);
d = await call('GET', '/api/sim');
assert.match(d.log.find((x) => x.kind === 'assigned').text, /AAA Jan 15, 2027 \$110 call was assigned: sold 100 AAA shares at \$110/);
assert.equal(d.positions.length, 1);
assert.equal(d.positions[0].qty, 115);
const w = d.watch.find((x) => x.trade.kind === 'option');
assert.deepEqual([w.ended, w.px], [true, 25]);
assert.equal(d.log.reduce((n, x) => n + (x.amount || 0), START_CASH).toFixed(2), d.cash.toFixed(2), 'the log adds up to the cash');

// Lights are scored when their day comes.
M.daily.AAA = [{ t: at('2027-01-27T14:30:00Z') / 1000, o: 130, h: 130, l: 130, c: 130 }];
T = at('2027-01-28T21:43:00Z');
while ((await runSim(env, T)).scored) await 0;
d = await call('GET', '/api/sim');
assert.ok(d.score.short.green.n >= 3 && d.score.short.green.won >= 3 && d.score.mid.green.n === 0, JSON.stringify(d.score));
{
  const c = d.checks.find((x) => x.trade.action === 'buy' && x.trade.qty === 200);
  assert.deepEqual(c.results.short, { pnl: 6000, px: 130 });
}
assert.deepEqual(scoreboard([{ lights: { short: { light: 'red' }, mid: { light: 'ended' }, long: {} }, results: { short: { pnl: -5 }, mid: { pnl: 3 } } }]).short.red, { n: 1, won: 0 });

// The page's own HTML, escaped, from a real answer.
for (const h of [tilesHtml(d), ordersHtml(d), holdingsHtml(d), watchHtml(d), logHtml(d), checksHtml(d), scoreHtml(d.score)]) {
  assert.ok(h.length > 40 && !/undefined|NaN|\[object/.test(h), h.slice(0, 400));
  assert.ok(!h.includes(dash));
}

// Starting over keeps the old account on record.
assert.ok((await call('POST', '/api/sim/reset', { cash: 5, account: d.id })).error);
r = await place(S('buy', 1, { otype: 'limit', limit: 50 }));
assert.ok(r.ok, r.error);
const before = await call('GET', '/api/sim');
const warn = warnHtml(before, 25000);
assert.ok(warn.includes('1 position and 1 waiting order') && /Nothing is deleted/.test(warn) && /not sold/.test(warn));
assert.match((await call('POST', '/api/sim/reset', { cash: 25000 })).error, /already closed/);
r = await call('POST', '/api/sim/reset', { cash: 25000, account: before.id });
assert.deepEqual([r.ok, r.past], [true, before.id]);
assert.ok((await call('POST', '/api/sim/reset', { cash: 25000, account: before.id })).error, 'a second tap cannot close the new account');
d = await call('GET', '/api/sim');
assert.deepEqual([d.cash, d.positions.length, d.log.length, d.past.length, d.watch.length], [25000, 0, 0, 1, 2]);
assert.ok(pastHtml(d.past).includes(`#/sim/past/${before.id}`));
M.px.AAA = 1;
const old = await call('GET', `/api/sim/past/${before.id}`);
assert.deepEqual([old.value, old.cash, old.positions.length, old.positions[0].px, old.log.length], [before.value, before.cash, 1, before.positions[0].px, before.log.length + 1], 'frozen as it stood');
assert.match(old.log[0].text, /canceled because you started a new account/);
assert.equal(old.days[old.days.length - 1].value, old.value);
assert.ok(old.checks.length && ok(old.spyValue));
assert.ok(!/<button/.test(holdingsHtml(old, true)) && !/undefined|NaN/.test(holdingsHtml(old, true)));
assert.equal((await call('GET', `/api/sim/past/${before.id}`, null, 'two')).status, 404, 'only your own');
assert.equal((await call('GET', `/api/sim/past/${d.id}`)).status, 404, 'an open account is not a past one');
// An account nothing happened in is not worth listing.
r = await call('POST', '/api/sim/reset', { cash: 5000, account: d.id });
assert.equal(r.past, null);
assert.equal((await call('GET', '/api/sim')).past.length, 1);
Date.now = realNow;
console.log('Simulator: account rules, fills, API and daily run passed');
