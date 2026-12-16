// Offline tests for the top strikes lookup.
// Run: node test/topstrikes.mjs
import assert from 'node:assert/strict';
import { rankStrikes, topStrikes, MAX_EXPS } from '../src/topstrikes.js';

const DAY = 86400;
const now = Date.UTC(2026, 11, 16) ;
const e1 = now / 1000 + 2 * DAY;
const e2 = now / 1000 + 9 * DAY;
const old = now / 1000 - 3 * DAY;
const c = (strike, oi, vol, last = 1) => ({ strike, oi, vol, last, bid: null, ask: null, iv: 0.3 });
const chains = [
  { expiration: e1, calls: [c(100, 500, 20), c(105, 900, 10)], puts: [c(95, 300, 400), c(90, 50, 5)] },
  { expiration: e2, calls: [c(110, 900, 3000), c(100, 10, 0)], puts: [c(95, 1200, 0), c(80, null, null)] },
  { expiration: old, calls: [c(100, 99999, 99999)], puts: [] },
];
const r = rankStrikes(chains, 100, now);
// Tie on OI (900): the nearer expiration wins.
assert.equal(r.callOi[0].strike, 105);
assert.equal(r.callOi[0].exp, e1);
assert.equal(r.callOi[1].strike, 110);
assert.equal(r.callVol[0].strike, 110);
assert.equal(r.callVol[0].pct, 10);
assert.equal(r.putOi[0].strike, 95);
assert.equal(r.putOi[0].exp, e2);
assert.equal(r.putVol[0].strike, 95);
assert.equal(r.putVol[0].exp, e1);
assert.equal(r.putVol[0].pct, -5);
// Zero volume rows are left out of the volume ranking; expired chains are ignored.
assert.ok(r.callVol.every((x) => x.vol > 0));
assert.equal(r.totals.callOi, 500 + 900 + 900 + 10);
assert.equal(r.totals.putVol, 405);
assert.equal(r.byExp.length, 2);
assert.equal(r.byExp[1].callOi.strike, 110);
assert.equal(r.byExp[1].putVol, null);

// topStrikes reads the nearest MAX_EXPS expirations and reuses the base chain.
const exps = Array.from({ length: 20 }, (_, i) => now / 1000 + (i + 1) * DAY);
const asked = [];
const fake = async (env, t, date) => {
  asked.push(date || 'base');
  const exp = date || exps[0];
  return { symbol: t, name: 'Test', price: 100, chain: true, expirations: exps, expiration: exp, at: now, calls: [c(100, exp === exps[3] ? 5000 : 10, 1)], puts: [c(90, 1, 1)] };
};
const out = await topStrikes({}, 'TST', { optionChain: fake, now });
assert.equal(out.scanned, MAX_EXPS);
assert.equal(out.available, 20);
assert.equal(asked.length, MAX_EXPS);
assert.equal(out.callOi[0].exp, exps[3]);
await assert.rejects(topStrikes({}, 'X', { optionChain: async () => ({ chain: false, chainError: 'No option chain' }), now }), /No listed options/);

console.log('topstrikes tests passed');
