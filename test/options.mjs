// Offline tests for the options calculator math and chain parsing.
// Run: node test/options.mjs
import assert from 'node:assert/strict';
import { parseChain } from '../src/sources/options.js';
import { bs, impliedVol } from '../public/options.js';

// Black-Scholes reference values (S=100, K=100, T=1, r=5%, sigma=20%)
assert.ok(Math.abs(bs('C', 100, 100, 1, 0.05, 0, 0.2) - 10.4506) < 0.01, 'call price');
assert.ok(Math.abs(bs('P', 100, 100, 1, 0.05, 0, 0.2) - 5.5735) < 0.01, 'put price');
// Put-call parity
const c = bs('C', 120, 110, 0.4, 0.04, 0.01, 0.35);
const p = bs('P', 120, 110, 0.4, 0.04, 0.01, 0.35);
assert.ok(Math.abs(c - p - (120 * Math.exp(-0.01 * 0.4) - 110 * Math.exp(-0.04 * 0.4))) < 1e-3, 'parity');
// At expiration: intrinsic
assert.equal(bs('C', 105, 100, 0, 0.05, 0, 0.2), 5);
assert.equal(bs('P', 105, 100, 0, 0.05, 0, 0.2), 0);
// Implied vol round trip
const iv = impliedVol('C', bs('C', 50, 55, 0.25, 0.03, 0, 0.42), 50, 55, 0.25, 0.03, 0);
assert.ok(Math.abs(iv - 0.42) < 1e-4, 'implied vol');
assert.equal(impliedVol('C', 0, 50, 55, 0.25, 0.03, 0), null);

// Yahoo chain parsing
const chain = parseChain({
  optionChain: {
    result: [
      {
        underlyingSymbol: 'AAPL',
        expirationDates: [1766102400, 1766707200],
        strikes: [190, 195],
        quote: { symbol: 'AAPL', longName: 'Apple Inc.', regularMarketPrice: 192.5, trailingAnnualDividendYield: 0.005 },
        options: [
          {
            expirationDate: 1766102400,
            calls: [{ strike: 190, bid: 4.1, ask: 4.3, lastPrice: 4.2, impliedVolatility: 0.25, openInterest: 100, volume: 5 }],
            puts: [{ strike: 195, bid: 3.9, ask: 4.0, lastPrice: 3.95, impliedVolatility: 0.24 }, { strike: null }],
          },
        ],
      },
    ],
  },
});
assert.equal(chain.symbol, 'AAPL');
assert.equal(chain.price, 192.5);
assert.equal(chain.expiration, 1766102400);
assert.equal(chain.calls.length, 1);
assert.equal(chain.puts.length, 1);
assert.equal(chain.calls[0].iv, 0.25);
assert.throws(() => parseChain({ optionChain: { result: [] } }));

console.log('options tests passed');

// Custom stock price bounds for the P/L table and chart
import { priceBounds } from '../public/options.js';
const auto = priceBounds(100, 0.3, 0.25);
assert.ok(auto.lo < 100 && auto.hi > 100 && !auto.custom);
assert.equal(priceBounds(100, 0.3, 0.25, 20).hi, 120, 'slider percent');
const up = priceBounds(100, 0.3, 0.25, 0, '', '400');
assert.equal(up.hi, 400, 'typed high price');
assert.ok(up.custom && up.lo < 100);
assert.deepEqual([priceBounds(100, 0.3, 0.25, 0, '150', '300').lo, priceBounds(100, 0.3, 0.25, 0, '150', '300').hi], [150, 300]);
const swapped = priceBounds(100, 0.3, 0.25, 0, '300', '150');
assert.ok(swapped.lo === 150 && swapped.hi === 300, 'low and high typed backwards');
const lowOnly = priceBounds(100, 0.3, 0.25, 0, '250', '');
assert.ok(lowOnly.hi > 250, 'low above the price still gets a window');
console.log('price bounds tests passed');

// Covered calls: 1000 shares, sell 2 calls
import { coveredCall } from '../public/options.js';
const cc = coveredCall({ price: 200, shares: 1000, contracts: 2, strike: 210, premium: 3.5, days: 30, basis: 150, iv: 0.25 });
assert.equal(cc.n, 2);
assert.equal(cc.covered, 200);
assert.equal(cc.uncovered, 800);
assert.equal(cc.upfront, 700);
assert.equal(cc.proceeds, 42000);
assert.equal(cc.totalIfCalled, 42700);
assert.equal(cc.effectiveSale, 213.5);
assert.equal(cc.breakeven, 196.5);
assert.equal(cc.gainIfCalledVsNow, 2700);
assert.equal(cc.gainVsBasis, 12700);
assert.ok(Math.abs(cc.staticRet - 0.0175) < 1e-9);
assert.ok(Math.abs(cc.staticAnn - 0.0175 * 365 / 30) < 1e-9);
assert.ok(cc.chanceCalled > 0.1 && cc.chanceCalled < 0.4, 'out of the money call: modest chance');
// Contracts are capped at shares / 100
assert.equal(coveredCall({ price: 50, shares: 250, contracts: 9, strike: 55, premium: 1, days: 30 }).n, 2);
assert.equal(coveredCall({ price: 50, shares: 80, contracts: 1, strike: 55, premium: 1, days: 30 }).n, 0);
console.log('covered call tests passed');

// Chain fetch: retries through 429 and 401 and serves the last good copy.
{
  const { fetchChain, storedChain } = await import('../src/sources/options.js');
  const body = { optionChain: { result: [{ underlyingSymbol: 'SPY', expirationDates: [1], quote: { regularMarketPrice: 500 }, options: [{ expirationDate: 1, calls: [{ strike: 500, bid: 1, ask: 2 }], puts: [] }] }] } };
  const resp = (status) => ({ status, ok: status === 200, json: async () => body });
  const seq = [429, 401, 200];
  const hosts = [];
  let forced = 0;
  const deps = {
    fetch: async (url) => {
      hosts.push(new URL(url).host);
      return resp(seq.shift());
    },
    getCrumb: async (_env, force) => {
      if (force) forced++;
      return { crumb: 'abc', cookie: 'A=1' };
    },
    sleep: async () => {},
  };
  const c = await fetchChain({}, 'SPY', '', deps);
  assert.equal(c.price, 500);
  assert.deepEqual(hosts, ['query2.finance.yahoo.com', 'query1.finance.yahoo.com', 'query2.finance.yahoo.com']);
  assert.equal(forced, 1, 'fresh crumb after 401');
  await assert.rejects(fetchChain({}, 'SPY', '', { ...deps, fetch: async () => resp(429) }), /429/);

  const kv = new Map();
  const env = { CACHE: { get: async (k) => (kv.has(k) ? JSON.parse(kv.get(k)) : null), put: async (k, v) => kv.set(k, v) } };
  const t0 = 1_000_000_000_000;
  const a = await storedChain(env, 'k', async () => ({ price: 500 }), t0);
  assert.equal(a.at, t0);
  const b = await storedChain(env, 'k', async () => { throw new Error('no'); }, t0 + 60e3);
  assert.equal(b.stale, undefined, 'fresh copy served without refetch');
  const s = await storedChain(env, 'k', async () => { throw new Error('Yahoo options HTTP 429'); }, t0 + 3600e3);
  assert.equal(s.stale, true);
  assert.equal(s.price, 500);
  await assert.rejects(storedChain(env, 'k', async () => { throw new Error('gone'); }, t0 + 3 * 86400e3), /gone/);
  const n = await storedChain(env, 'k', async () => ({ price: 510 }), t0 + 3600e3);
  assert.equal(n.price, 510);
  assert.equal(n.stale, undefined);
}
console.log('chain fetch retry and stale fallback ok');
