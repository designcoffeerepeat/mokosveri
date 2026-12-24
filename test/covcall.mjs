// Offline tests for the covered call calculator (public/covcall.js).
// Run: node test/covcall.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { coveredCall, findCalls, ladderPlan, goalTarget, windowExps, expClose, callOdds, sellPrice, ivFor } from '../public/covcall.js';

const DAY = 864e5;
const now = Date.UTC(2026, 11, 21, 15);
const exp = (days) => Math.floor((now + days * DAY) / 1000 / 86400) * 86400; // midnight UTC, closes 21:00
const mkChain = (days, price = 100, ivv = 0.3) => {
  const e = exp(days);
  const T = (expClose(e) - now) / (365 * DAY);
  const calls = [];
  for (let k = 80; k <= 140; k += 5) {
    // Rough premium that falls with strike and grows with time
    const intrinsic = Math.max(0, price - k);
    const tv = Math.max(0.05, price * ivv * Math.sqrt(T) * 0.4 * Math.exp(-Math.abs(k - price) / (price * ivv * Math.sqrt(T) * 1.6 + 1)));
    const mid = +(intrinsic + tv).toFixed(2);
    calls.push({ strike: k, bid: +(mid - 0.05).toFixed(2), ask: +(mid + 0.05).toFixed(2), last: mid, iv: ivv, oi: 100, vol: 10 });
  }
  return { symbol: 'TEST', price, dividendYield: 0, expiration: e, expirations: [], calls, puts: [], chain: true };
};

// Classic: the numbers the old Options Research card had, plus max profit and basis
const cc = coveredCall({ price: 200, shares: 1000, contracts: 2, strike: 210, premium: 3.5, days: 30, basis: 150, iv: 0.25 });
assert.equal(cc.n, 2);
assert.equal(cc.covered, 200);
assert.equal(cc.uncovered, 800);
assert.equal(cc.upfront, 700);
assert.equal(cc.totalIfCalled, 42700);
assert.equal(cc.effectiveSale, 213.5);
assert.equal(cc.breakeven, 196.5);
assert.equal(cc.breakevenBasis, 146.5);
assert.equal(cc.maxProfit, (210 + 3.5 - 150) * 200, 'max profit from the cost basis');
assert.ok(Math.abs(cc.cushionPct - 0.0175) < 1e-9, 'downside protection');
assert.ok(Math.abs(cc.calledRet - 13.5 / 200) < 1e-9);
assert.ok(Math.abs(cc.calledAnn - (13.5 / 200) * (365 / 30)) < 1e-9);
assert.ok(cc.chanceCalled > 0.1 && cc.chanceCalled < 0.4);
assert.ok(cc.delta > cc.chanceCalled, 'delta runs above the chance of finishing in the money');
const noBasis = coveredCall({ price: 200, shares: 100, contracts: 1, strike: 210, premium: 3.5, days: 30 });
assert.equal(noBasis.maxProfit, 1350, 'without a cost, max profit is from today');
assert.equal(coveredCall({ price: 50, shares: 250, contracts: 9, strike: 55, premium: 1, days: 30 }).n, 2);
assert.equal(coveredCall({ price: 50, shares: 80, contracts: 1, strike: 55, premium: 1, days: 30 }).n, 0);

// Premium and IV helpers
assert.deepEqual(sellPrice({ bid: 1.2, ask: 1.4 }), { v: 1.2, src: 'bid' });
assert.deepEqual(sellPrice({ bid: 0, ask: 1.4 }), { v: 0.7, src: 'mid' });
assert.equal(sellPrice(null).v, 0);
assert.equal(ivFor({ strike: 100, iv: 0.35 }, 100, 0.1), 0.35);
const solved = ivFor({ strike: 100, iv: 0.00001, bid: 3.9, ask: 4.1 }, 100, 0.1);
assert.ok(solved > 0.3 && solved < 0.45, 'junk IV is solved from the price');
const o = callOdds(100, 110, 0.25, 0.3);
assert.ok(o.chance > 0.2 && o.chance < 0.35);

// Goal targets
assert.equal(goalTarget({ kind: 'usd', amount: 500 }, { price: 100, shares: 500, days: 30 }), 500);
assert.equal(goalTarget({ kind: 'pct', amount: 2 }, { price: 100, shares: 500, days: 30 }), 1000);
assert.ok(Math.abs(goalTarget({ kind: 'month', amount: 300 }, { price: 100, shares: 500, days: 60.875 }) - 600) < 1e-9);

// Expiration window: spread out, keeps the last, nearest when none fit
const exps = Array.from({ length: 20 }, (_, i) => exp(3 + i * 7));
const w = windowExps(exps, now + 100 * DAY, now, 8);
assert.equal(w.exps.length, 8);
assert.equal(w.exps[0], exps[0]);
assert.ok(expClose(w.exps[7]) <= now + 100 * DAY && w.exps[7] === exps.filter((e) => expClose(e) <= now + 100 * DAY).pop());
const none = windowExps(exps, now + DAY, now);
assert.ok(none.none && none.exps[0] === exps[0]);

// Goal search
const chains = [mkChain(10), mkChain(31), mkChain(59)];
const base = { price: 100, shares: 500, otmOnly: true, maxChance: 1, now, sort: 'safe' };
const f = findCalls(chains, { ...base, goal: { kind: 'usd', amount: 300 } });
assert.equal(f.maxN, 5);
assert.ok(f.hits.length > 0);
for (const r of f.hits) {
  assert.ok(r.n <= 5 && r.total >= 300 - 0.005 && r.strike > 100, 'every hit reaches the goal within the shares, above the price');
  assert.equal(r.n, Math.ceil(300 / (r.premium * 100) - 1e-9), 'fewest contracts that reach it');
}
for (let i = 1; i < f.hits.length; i++) assert.ok((f.hits[i - 1].chance ?? 1) <= (f.hits[i].chance ?? 1), 'safe sort: least chance first');
assert.ok(f.best.length <= 3 && new Set(f.best.map((r) => r.exp)).size === f.best.length, 'one best per expiration');
// A longer expiration reaches the goal at a higher strike than a shorter one
const bestBy = new Map(f.best.map((r) => [r.exp, r]));
if (bestBy.get(chains[0].expiration) && bestBy.get(chains[2].expiration)) assert.ok(bestBy.get(chains[2].expiration).strike >= bestBy.get(chains[0].expiration).strike);
// Chance cap filters
const capped = findCalls(chains, { ...base, maxChance: 0.2, goal: { kind: 'usd', amount: 300 } });
assert.ok(capped.hits.every((r) => r.chance <= 0.2));
// Unreachable goal: nothing hits, closest is reported
const huge = findCalls(chains, { ...base, goal: { kind: 'usd', amount: 1e6 } });
assert.equal(huge.hits.length, 0);
assert.ok(huge.closest && huge.closest.maxTotal > 0);
// Too few shares
assert.equal(findCalls(chains, { ...base, shares: 50, goal: { kind: 'usd', amount: 10 } }).hits.length, 0);
// Monthly goal scales with time: the 59 day chain needs about twice the 31 day one
const fm = findCalls(chains, { ...base, goal: { kind: 'month', amount: 150 }, sort: 'fewest' });
for (const r of fm.hits) assert.ok(Math.abs(r.target - (150 * r.days) / 30.4375) < 1e-6);

// Ladder: contracts split across dates, each rung pays its share
const L = ladderPlan(chains, { ...base, goal: { kind: 'usd', amount: 300 } });
assert.ok(L.ok);
assert.equal(L.rungs.length, 3);
assert.equal(L.rungs.reduce((s, r) => s + r.n, 0), 5);
assert.ok(Math.abs(L.goalTotal - 300) < 1e-9);
for (const r of L.rungs) if (!r.short) assert.ok(r.row.total >= r.target - 0.005);
assert.equal(ladderPlan(chains, { ...base, shares: 100, goal: { kind: 'usd', amount: 50 } }).ok, false, 'one contract cannot ladder');

// No em dashes in UI copy
assert.ok(!readFileSync(new URL('../public/covcall.js', import.meta.url), 'utf8').includes('\u2014'));
console.log('covered call tests passed');

// Chance called: IV comes from the quotes, not Yahoo's junk figure
{
  const { bsCall, chainIvs } = await import('../public/covcall.js');
  const S = 100;
  const T = 30 / 365;
  const q = (k, iv, junk) => {
    const m = bsCall(S, k, T, iv);
    return { strike: k, bid: +(m - 0.02).toFixed(2), ask: +(m + 0.02).toFixed(2), iv: junk };
  };
  // Yahoo says 3% overnight on a live 40% vol call: solve from the mid instead
  const v = ivFor(q(110, 0.4, 0.03), S, T);
  assert.ok(Math.abs(v - 0.4) < 0.02, `solved ${v}`);
  // Flat 0.5 placeholder is ignored when there is a two-sided quote
  assert.ok(Math.abs(ivFor(q(105, 0.25, 0.5), S, T) - 0.25) < 0.02);
  // No quote and junk IV: none
  assert.equal(ivFor({ strike: 120, bid: 0, ask: 0, iv: 0.00001 }, S, T), null);
  // Missing strikes are filled from neighbours
  const ch = { calls: [q(100, 0.3), { strike: 105, bid: 0, ask: 0, iv: 0 }, q(110, 0.34), { strike: 130, bid: 0, ask: 0, iv: 0 }] };
  const m = chainIvs(ch, S, T);
  assert.ok(Math.abs(m.get(105) - 0.32) < 0.02, 'interpolated');
  assert.ok(Math.abs(m.get(130) - m.get(110)) < 1e-9, 'flat past the end');
  // Behaviour: chance falls as the strike rises and rises with more time
  const c = (k, t) => callOdds(S, k, t, 0.3).chance;
  assert.ok(c(100, T) > c(105, T) && c(105, T) > c(115, T));
  assert.ok(c(115, 90 / 365) > c(115, T));
  assert.ok(Math.abs(c(100, T) - 0.5) < 0.03, 'at the money is about a coin flip');
  // A real-looking case: S=100, K=110, 3 months, 30% vol: about 26%
  assert.ok(Math.abs(callOdds(100, 110, 0.25, 0.3).chance - 0.26) < 0.01);
  // Goal search with a chance cap leaves out calls with no IV
  const e = exp(30);
  const bad = { symbol: 'X', price: S, expiration: e, calls: [{ strike: 110, bid: 1, ask: 0, iv: 0 }], chain: true };
  assert.equal(findCalls([bad], { price: S, shares: 100, goal: { kind: 'usd', amount: 10 }, otmOnly: true, maxChance: 0.3, now }).hits.length, 0);
  assert.equal(findCalls([bad], { price: S, shares: 100, goal: { kind: 'usd', amount: 10 }, otmOnly: true, maxChance: 1, now }).hits[0].chance, null);
}
console.log('chance called tests passed');
