// Offline tests for the regime board forward log (src/regimelog.js).
// Run: node test/regimelog.mjs
import assert from 'node:assert/strict';
import { isRegimeLogTime, summarize, finalCall, scoreCalls } from '../src/regimelog.js';
import { alertJobsAt } from '../src/index.js';

const at = (s) => Date.parse(s);
// 10:41 to 10:49 AM New York time on weekdays, winter and summer
assert.ok(isRegimeLogTime(at('2026-12-28T15:41:00Z')));
assert.ok(isRegimeLogTime(at('2026-07-01T14:49:00Z')));
assert.ok(!isRegimeLogTime(at('2026-12-28T15:51:00Z')));
assert.ok(!isRegimeLogTime(at('2026-12-27T15:41:00Z'))); // Sunday
assert.deepEqual(alertJobsAt(at('2026-12-28T15:43:00Z')), ['regimelog']);
assert.ok(!alertJobsAt(at('2026-12-28T15:53:00Z')).includes('regimelog'));

// Summarize one index from a chain
const now = at('2026-12-28T15:45:00Z');
const exp = Date.UTC(2027, 0, 1) / 1000;
const c = (strike, oi) => ({ strike, oi, iv: 0.2, vol: 0, bid: 1, ask: 1.2, last: 1.1 });
const chains = [{ expiration: exp, calls: [c(600, 1000), c(606, 20000), c(608, 3000), c(900, 50000)], puts: [c(594, 4000), c(600, 1000), c(300, 50000)] }];
const s = summarize('SPY', 600, chains, now);
assert.equal(s.regime, 'absorbing');
assert.equal(s.levels.callWall, 606);
assert.ok(s.em.move > 0);

// The call: SPY and SPX absorbing with size above, QQQ extending with size below
const node = (k, net, spot) => ({ k, net, from: k, to: k, edge: k, inside: false, side: k > spot ? 'above' : 'below' });
const rows = [
  { id: 'SPY', spot: 600, regime: 'absorbing', em: { move: 6 }, levels: { nodes: [node(606, 9e9, 600), node(597, -1e9, 600)] } },
  { id: 'QQQ', spot: 500, regime: 'extending', em: { move: 6 }, levels: { nodes: [node(490, -9e9, 500)] } },
  { id: 'SPX', spot: 6000, regime: 'absorbing', em: { move: 60 }, levels: { nodes: [node(6100, 9e9, 6000), node(5995, -1e9, 6000)] } },
];
const call = finalCall(rows);
assert.equal(call.agree.state, 'absorbing');
const es = call.actions.find((a) => a.label === 'ES');
const nq = call.actions.find((a) => a.label === 'NQ');
assert.deepEqual([es.act, es.src, es.ready], ['calls', 'SPX', true]); // 5995 edge is within 0.15%
assert.deepEqual([nq.act, nq.weak], ['puts', true]); // QQQ itself disagrees
assert.ok(['green', 'yellow', 'red'].includes(call.verdict.color));
assert.equal(finalCall([{ id: 'SPY', error: 'x' }, rows[1], rows[2]]).actions.find((a) => a.label === 'ES').src, 'SPX');

// Scoring against the close
const mk = (day, esAct, nqAct, color, state, ready = false) => ({ day, call: { agree: { state }, verdict: { color, solid: true, title: 't' }, spots: { SPX: 6000, QQQ: 500 }, actions: [{ label: 'ES', act: esAct, ready, weak: false, src: 'SPX' }, { label: 'NQ', act: nqAct, ready: false, weak: false, src: 'QQQ' }] } });
const days = [mk('2026-12-01', 'calls', 'puts', 'green', 'absorbing', true), mk('2026-12-02', 'calls', 'none', 'green', 'absorbing'), mk('2026-12-03', 'none', 'none', 'yellow', 'disagree'), mk('2026-12-04', 'puts', 'puts', 'red', 'extending'), mk('2026-12-05', 'calls', 'calls', 'green', 'absorbing')];
const closes = { SPX: { '2026-12-01': 6030, '2026-12-02': 5990, '2026-12-03': 6120, '2026-12-04': 5880 }, QQQ: { '2026-12-01': 495, '2026-12-02': 505, '2026-12-03': 500, '2026-12-04': 490 } };
const sc = scoreCalls(days, closes);
assert.equal(sc.days, 4);
assert.equal(sc.pending, 1); // no close yet for 12-05
assert.deepEqual([sc.leans.ES.n, sc.leans.ES.right], [3, 2]); // right on 12-01 and 12-04, wrong on 12-02
assert.deepEqual([sc.leans.NQ.n, sc.leans.NQ.right], [2, 2]);
assert.deepEqual([sc.upShare.ES.n, sc.upShare.ES.up], [4, 2]);
assert.deepEqual(sc.ready, { n: 1, right: 1 });
assert.equal(sc.sitOut.n, 1);
assert.ok(Math.abs(sc.sitOut.avgMove - 2) < 1e-9);
assert.ok(Math.abs(sc.regime.extending.avgMove - 2) < 1e-9);
assert.equal(sc.recent[0].day, '2026-12-04');

console.log('regimelog: all tests passed');
