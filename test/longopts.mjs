// Offline tests for the long-term options signal. Run: node test/longopts.mjs
import assert from 'node:assert/strict';
import { analyzeLong, bsPrice, solveIv, pickExpirations, realizedVol, insiderCheck, verdict, ivLevel, addIvReading, daysTo } from '../src/longopts.js';

const DAY = 864e5;
const now = Date.UTC(2026, 11, 8, 18);

// IV round trip
const p = bsPrice('C', 100, 105, 0.5, 0.04, 0, 0.3);
assert.ok(Math.abs(solveIv('C', p, 100, 105, 0.5, 0.04, 0) - 0.3) < 1e-4, 'iv round trip');

// Expirations: nearest to each target, two weeks out or more, no repeats
const exps = [5, 12, 26, 33, 61, 89, 124, 152, 180, 243, 375, 404, 768].map((d) => Math.floor((now + d * DAY) / 1000 / 86400) * 86400);
const pick = pickExpirations(exps, now).map((e) => Math.round(daysTo(e, now)));
assert.deepEqual(pick.map((d) => Math.round(d)), [33, 61, 124, 180, 375, 404], 'expiration pick');
assert.ok(!pick.includes(5) && !pick.includes(12));

// Realized vol of a steady 1% a day zig-zag is about 16% a year
const zz = [100];
for (let i = 0; i < 60; i++) zz.push(zz[zz.length - 1] * (i % 2 ? 1.01 : 1 / 1.01));
assert.ok(Math.abs(realizedVol(zz, 30) - 0.158) < 0.01, 'realized vol');

// Insider rule: only code P with a real price counts, 10b5-1 is flagged not counted
const ins = insiderCheck([
  { code: 'P', price: 50, value: 250000, owner: 'Jane CEO', owner_cik: '1', tx_date: '2026-11-20', plan_10b5: 0 },
  { code: 'P', price: 50, value: 90000, owner: 'Plan Guy', owner_cik: '2', tx_date: '2026-11-21', plan_10b5: 1 },
  { code: 'A', price: 0, value: 0, owner: 'Grant', owner_cik: '3', tx_date: '2026-11-21', plan_10b5: 0 },
  { code: 'P', price: 0, value: 0, owner: 'Zero', owner_cik: '4', tx_date: '2026-11-21', plan_10b5: 0 },
]);
assert.equal(ins.score, 1);
assert.match(ins.detail, /10b5-1/);
assert.equal(ins.rows.length, 2);
assert.equal(insiderCheck([{ code: 'P', price: 50, value: 90000, owner: 'P', tx_date: '2026-11-21', plan_10b5: 1 }]).score, 0, 'plan buys alone do not count');
assert.equal(insiderCheck(null).value, 'n/a');

// IV level gate
assert.equal(ivLevel({ iv: 0.6, hv30: 0.3, pct: 50 }).level, 'pricey');
assert.equal(ivLevel({ iv: 0.2, hv30: 0.25, pct: 20 }).level, 'cheap');
assert.equal(ivLevel({ iv: 0.3, hv30: 0.27, pct: 55 }).level, 'fair');
assert.equal(ivLevel({ iv: 0.3, hv30: 0.27, pct: 55, rank: { value: 90, days: 40 } }).level, 'pricey', 'own IV rank wins');

// Verdict: moderate lean plus pricey options becomes no trade
const ch = (score, id = 'x') => ({ id, score });
const v1 = verdict([ch(2, 'trend'), ch(1)], { ivLevelName: 'pricey' });
assert.equal(v1.side, 'none');
assert.equal(v1.wouldBe, 'calls');
assert.equal(verdict([ch(2, 'trend'), ch(1), ch(1), ch(1)], { ivLevelName: 'pricey' }).side, 'calls');
assert.equal(verdict([ch(-2, 'trend'), ch(-1)], { ivLevelName: 'fair' }).side, 'puts');
assert.equal(verdict([ch(0, 'trend'), ch(1), ch(1), ch(1)], { ivLevelName: 'fair' }).side, 'none', 'no trend, no lean');

// IV history keeps one reading a day
let h = addIvReading([], '2026-12-07', 0.31);
h = addIvReading(h, '2026-12-08', 0.3);
h = addIvReading(h, '2026-12-08', 0.29);
assert.deepEqual(h, [['2026-12-07', 0.31], ['2026-12-08', 0.29]]);

// Full run on a synthetic uptrending stock with a fairly priced chain
const closes = [];
let px = 60;
for (let i = 0; i < 500; i++) {
  px *= 1 + 0.0012 + (i % 2 ? 0.012 : -0.011);
  closes.push(px);
}
const spy = closes.map((_, i) => 400 * (1 + 0.0003 * i));
const S = closes[closes.length - 1];
const chainAt = (days, iv, skew = 0.04) => {
  const exp = Math.floor((now + days * DAY) / 1000 / 86400) * 86400;
  const T = daysTo(exp, now) / 365;
  const strikes = [];
  for (let k = Math.round(S * 0.5); k <= S * 1.6; k += Math.max(1, Math.round(S / 50))) strikes.push(k);
  const mk = (type) =>
    strikes.map((k) => {
      const v = iv + skew * (S - k) / S;
      const m = bsPrice(type, S, k, T, 0.04, 0, v);
      return { strike: k, bid: +(m * 0.98).toFixed(2), ask: +(m * 1.02).toFixed(2), last: m, iv: v, oi: 500, vol: type === 'C' ? 300 : 120 };
    });
  return { expiration: exp, calls: mk('C'), puts: mk('P') };
};
const r = analyzeLong({
  ticker: 'TEST',
  name: 'Test Co',
  price: S,
  dividendYield: 0,
  closes,
  spyCloses: spy,
  chains: [chainAt(33, 0.19), chainAt(61, 0.19), chainAt(124, 0.2), chainAt(180, 0.2), chainAt(375, 0.21)],
  earn: { at: now + 40 * DAY, estimate: false },
  insiders: [],
  ivHist: [],
  now,
});
assert.equal(r.checks.find((c) => c.id === 'trend').score, 2, 'strong uptrend');
assert.equal(r.checks.find((c) => c.id === 'flow').value, 'Mostly calls');
assert.equal(r.verdict.side, 'calls', JSON.stringify(r.verdict));
assert.ok(r.samples.call, 'sample call');
assert.ok(Math.abs(r.samples.call.delta - 0.65) < 0.08, `delta ${r.samples.call.delta}`);
assert.ok(r.samples.call.days >= 75 && r.samples.call.days <= 270);
assert.ok(r.samples.call.strike < S, 'in the money');
assert.equal(r.samples.call.cost, Math.round(r.samples.call.mid * 100));
assert.ok(r.leaps && r.leaps.days > 300, 'LEAPS sample');
// Funds: skew and put/call trading are shown but not scored
const rf = analyzeLong({ fund: true, ticker: 'FUND', name: 'F', price: S, dividendYield: 0, closes, spyCloses: spy, chains: [chainAt(33, 0.19), chainAt(124, 0.2), chainAt(180, 0.2)], earn: null, insiders: null, ivHist: [], now });
assert.equal(rf.checks.find((c) => c.id === 'flow').score, 0);
assert.match(rf.checks.find((c) => c.id === 'flow').plain, /not counted/);
// No em dashes anywhere in what the page shows
assert.ok(!JSON.stringify(r).includes('—'), 'no em dashes');
if (process.env.SHOW) console.log(JSON.stringify(r, null, 1));
console.log('longopts tests passed');
