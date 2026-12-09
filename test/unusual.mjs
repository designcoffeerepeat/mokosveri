// Offline tests for the unusual options scanner and banner.
// Run: node test/unusual.mjs
import assert from 'node:assert/strict';
import { findUnusual, pickExpirations, scanUnusual, alertsFrom, marketOpen, sideHint, tierOf, CORE } from '../src/unusual.js';
import { bannerHtml, headline, money } from '../public/unusual.js';

// Wed 2026-12-09 11:00 New York (16:00 UTC)
const NOW = Date.parse('2026-12-09T16:00:00Z');
const sec = (iso) => Date.parse(iso) / 1000;
const TODAY = sec('2026-12-09T21:00:00Z');
const FRI = sec('2026-12-11T21:00:00Z');
const MONTHLY = sec('2026-12-18T21:00:00Z');
const JAN = sec('2027-01-15T21:00:00Z');
const FAR = sec('2027-06-18T21:00:00Z');

assert.ok(marketOpen(NOW));
assert.ok(!marketOpen(Date.parse('2026-12-12T16:00:00Z')), 'Saturday');
assert.ok(!marketOpen(Date.parse('2026-12-09T13:00:00Z')), 'before the open');
assert.deepEqual(pickExpirations([TODAY, FRI, MONTHLY, JAN, FAR], NOW), [FRI, MONTHLY, JAN], 'skips same day and far out');

assert.equal(sideHint({ bid: 1, ask: 1.2, last: 1.2 }), 'ask');
assert.equal(sideHint({ bid: 1, ask: 1.2, last: 1.0 }), 'bid');
assert.equal(sideHint({ bid: 1, ask: 1.2, last: 1.1 }), null);
assert.equal(tierOf(6e6), 'huge');
assert.equal(tierOf(2e6), 'large');
assert.equal(tierOf(6e5), 'notable');

const chainOf = (sym, exp, calls, puts = []) => ({ symbol: sym, price: 100, expiration: exp, expirations: [TODAY, FRI, MONTHLY, JAN], calls, puts });
const hits = findUnusual(
  chainOf('XYZ', FRI, [
    { strike: 110, bid: 2.0, ask: 2.2, last: 2.2, oi: 1000, vol: 12000, iv: 0.5 }, // 12x OI, $2.52M: flagged
    { strike: 105, bid: 3.0, ask: 3.2, last: 3.1, oi: 20000, vol: 15000 }, // under 2x OI
    { strike: 130, bid: 0.01, ask: 0.03, last: 0.02, oi: 0, vol: 90000 }, // too cheap
    { strike: 120, bid: 1, ask: 1.1, last: 1, oi: 10, vol: 300 }, // too few contracts
  ], [{ strike: 90, bid: 5, ask: 5.4, last: 5, oi: 0, vol: 2000 }]), // new position, $1.04M
  NOW
);
assert.equal(hits.length, 2);
const call = hits.find((h) => h.type === 'C');
assert.equal(call.strike, 110);
assert.equal(call.ratio, 12);
assert.equal(call.premium, 2_520_000);
assert.equal(call.tier, 'large');
assert.equal(call.otmPct, 10);
assert.equal(call.side, 'ask');
assert.equal(call.dte, 2);
const put = hits.find((h) => h.type === 'P');
assert.equal(put.oi, 0);
assert.equal(put.otmPct, 10);

// A scan run: rotates through the list inside its fetch budget, keeps the
// last good result when Yahoo fails, and builds the banner data.
{
  const store = new Map();
  const env = { CACHE: { get: async (k) => (store.has(k) ? JSON.parse(store.get(k)) : null), put: async (k, v) => store.set(k, v) } };
  const body = (sym, date) => {
    const exp = date ? Number(date) : TODAY;
    const big = sym === 'AAA' && exp === MONTHLY;
    return {
      optionChain: {
        result: [{
          underlyingSymbol: sym,
          expirationDates: [TODAY, FRI, MONTHLY, JAN],
          quote: { symbol: sym, regularMarketPrice: 100 },
          options: [{ expirationDate: exp, calls: big ? [{ strike: 105, bid: 4, ask: 4.2, lastPrice: 4.2, openInterest: 500, volume: 20000 }] : [], puts: [] }],
        }],
      },
    };
  };
  let calls = 0;
  let failBBB = true;
  const deps = {
    now: NOW,
    tickers: ['AAA', 'BBB', 'CCC'],
    getCrumb: async () => ({ crumb: 'c', cookie: 'x=1' }),
    sleep: async () => {},
    fetch: async (url) => {
      calls++;
      const u = new URL(url);
      const sym = u.pathname.split('/').pop();
      if (sym === 'BBB' && failBBB) return { status: 503, ok: false, json: async () => ({}) };
      return { status: 200, ok: true, json: async () => body(sym, u.searchParams.get('date')) };
    },
  };
  const r = await scanUnusual(env, deps);
  assert.ok(r.scanned >= 2, 'scanned the batch');
  assert.ok(r.fetches <= 26, 'stays inside the fetch budget');
  let d = alertsFrom(JSON.parse(store.get('unusual:v1')), NOW);
  assert.equal(d.alerts.length, 1);
  assert.equal(d.alerts[0].ticker, 'AAA');
  assert.equal(d.alerts[0].exp, MONTHLY);
  assert.equal(d.alerts[0].tier, 'huge', '20,000 x $4.10 x 100 = $8.2M');
  assert.ok(d.errors && d.errors.some((e) => e.startsWith('BBB')), 'failure is recorded');

  // Second run the same day reuses the expiration list (3 fetches a ticker)
  failBBB = false;
  calls = 0;
  await scanUnusual(env, { ...deps, now: NOW + 120e3 });
  const st = JSON.parse(store.get('unusual:v1'));
  assert.ok(st.tickers.BBB && st.tickers.AAA, 'both tickers stored');
  d = alertsFrom(st, NOW + 120e3);
  assert.equal(d.alerts[0].ticker, 'AAA', 'earlier hit kept');

  // After the close: one sweep, then it rests
  const night = Date.parse('2026-12-10T02:00:00Z');
  let skipped = 0;
  for (let i = 0; i < 6; i++) if ((await scanUnusual(env, { ...deps, now: night + i * 120e3 })).skipped) skipped++;
  assert.ok(skipped >= 3, 'rests once the post-close sweep is done');
}

// Banner
{
  const a = { ticker: 'NVDA', type: 'C', strike: 150, exp: MONTHLY, dte: 9, volume: 12400, oi: 1500, ratio: 8.3, price: 5, premium: 6_200_000, tier: 'huge', otmPct: 4.2, side: 'ask', at: NOW };
  assert.equal(money(6_200_000), '$6.2M');
  assert.equal(money(25_000_000), '$25M');
  assert.match(headline(a), /^NVDA \$150 calls, Dec 18: 12,400 contracts, about \$6\.2M in premium, 8\.3x open interest$/);
  const html = bannerHtml({ alerts: [a, { ...a, ticker: 'TSLA', type: 'P', tier: 'large', premium: 1.5e6 }], total: 2, updated: NOW, session: '2026-12-09', universe: 45, scanned: 45, rules: { minVolume: 500, minRatio: 2, minPremium: 5e5 } });
  assert.match(html, /uoa-huge/);
  assert.match(html, /#\/options\?t=NVDA&exp=\d+&k=150&type=C/);
  assert.match(html, /TSLA/);
  assert.match(html, /Delayed about 15 minutes/);
  assert.match(html, /sweep or block/);
  assert.equal(bannerHtml({ alerts: [] }), '', 'nothing before the first scan');
  assert.match(bannerHtml({ alerts: [], updated: NOW, session: '2026-12-09', universe: 45, scanned: 30 }), /No unusual options orders flagged/);
  for (const s of [html, bannerHtml({ alerts: [], updated: NOW, universe: 1, scanned: 1 })]) assert.ok(!/—/.test(s), 'no em dashes in the banner');
}

assert.ok(CORE.includes('SPY') && new Set(CORE).size === CORE.length);
console.log('unusual options tests passed');
