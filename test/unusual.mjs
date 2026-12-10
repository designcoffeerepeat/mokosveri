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
assert.equal(findUnusual(chainOf('XOM', FRI, [{ strike: 80, bid: 20, ask: 20.4, last: 20.2, oi: 3, vol: 35000 }]), NOW).length, 0, 'deep in the money dividend style trade left out');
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
  assert.equal(d.alerts[0].newAt, undefined, 'first scan of the day is not "just hit"');
  assert.equal(d.fresh.length, 0);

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

// ---------- flow reads ----------
{
  const { analyzePrints, orderKind, inferSide, followUp } = await import('../src/flow.js');
  const { occSymbol } = await import('../src/sources/alpaca.js');
  assert.equal(occSymbol('NVDA', MONTHLY, 'C', 150), 'NVDA261218C00150000');
  assert.equal(occSymbol('BRK.B', MONTHLY, 'P', 512.5), 'BRKB261218P00512500');
  const t0 = Date.parse('2026-12-09T15:00:00Z');
  const at = (ms) => new Date(t0 + ms).toISOString();
  // A sweep: one burst over four exchanges, rising prices.
  const sweep = analyzePrints([
    { t: at(0), p: 2.0, s: 10, x: 'C', c: 'I' },
    { t: at(60000), p: 2.1, s: 400, x: 'C', c: 'S' },
    { t: at(60100), p: 2.12, s: 300, x: 'X', c: 'S' },
    { t: at(60200), p: 2.15, s: 250, x: 'N', c: 'I' },
    { t: at(60300), p: 2.15, s: 200, x: 'Q', c: 'I' },
    { t: at(90000), p: 2.0, s: 1, x: 'C', c: 'C' }, // a cancel, ignored
  ]);
  assert.equal(sweep.volume, 1160);
  assert.equal(sweep.sweepVol, 1150);
  assert.equal(orderKind(sweep).kind, 'sweep');
  assert.equal(orderKind(sweep).confidence, 'high');
  assert.equal(sweep.buyVol, 1150, 'upticks, then same price keeps the buy side');
  const r = inferSide({ volume: 1160, side: 'ask' }, null, sweep);
  assert.equal(r.side, 'bought');
  assert.equal(r.confidence, 'high');
  // A block: one 3,000 lot cross, then small selling.
  const block = analyzePrints([
    { t: at(0), p: 5.0, s: 5, x: 'C', c: 'I' },
    { t: at(10000), p: 4.9, s: 3000, x: 'C', c: 'c' },
    { t: at(20000), p: 4.8, s: 50, x: 'C', c: 'I' },
  ]);
  assert.equal(orderKind(block).kind, 'block');
  assert.equal(block.largest.size, 3000);
  assert.equal(inferSide({ volume: 3055, side: 'bid' }, null, block).side, 'sold');
  // Spread legs are named, and left out of the tick test.
  const spread = analyzePrints([{ t: at(0), p: 1, s: 800, x: 'C', c: 'f' }, { t: at(5), p: 1.2, s: 800, x: 'C', c: 'f' }]);
  assert.equal(orderKind(spread).kind, 'spread');
  assert.equal(spread.buyVol + spread.sellVol, 0);
  // Snapshot only: last at the ask and IV up 3 points on new volume = medium.
  const snap = inferSide({ volume: 9000, side: 'ask', ivRaw: 0.53 }, { volume: 4000, ivRaw: 0.5 });
  assert.equal(snap.side, 'bought');
  assert.equal(snap.confidence, 'medium');
  assert.match(snap.why.join(' '), /implied volatility rose 3\.0 points/);
  assert.equal(inferSide({ volume: 9000, side: 'ask', ivRaw: 0.47 }, { volume: 4000, ivRaw: 0.5 }).side, null, 'signals disagree');
  assert.equal(inferSide({ volume: 9000, side: 'bid' }).confidence, 'low');
  assert.equal(inferSide({ volume: 9000, side: null }).side, null);
  // Next day open interest
  assert.equal(followUp({ volume: 10000, oi: 1000 }, 9500).verdict, 'opened');
  assert.equal(followUp({ volume: 10000, oi: 8000 }, 4000).verdict, 'closed');
  assert.equal(followUp({ volume: 10000, oi: 1000 }, 3000).verdict, 'mixed');
}

// Next day check and trade prints inside a scan.
{
  const store = new Map();
  const env = { ALPACA_KEY_ID: 'k', ALPACA_SECRET: 's', CACHE: { get: async (k) => (store.has(k) ? JSON.parse(store.get(k)) : null), put: async (k, v) => store.set(k, v) } };
  let oi = 500;
  let vol = 20000;
  let alpacaUrl = null;
  const body = (sym, date) => {
    const exp = date ? Number(date) : TODAY;
    return { optionChain: { result: [{ underlyingSymbol: sym, expirationDates: [TODAY, FRI, MONTHLY, JAN], quote: { symbol: sym, regularMarketPrice: 100 }, options: [{ expirationDate: exp, calls: exp === MONTHLY ? [{ strike: 105, bid: 4, ask: 4.2, lastPrice: 4.2, openInterest: oi, volume: vol, impliedVolatility: 0.4 }] : [], puts: [] }] }] } };
  };
  const deps = {
    tickers: ['AAA'],
    getCrumb: async () => ({ crumb: 'c', cookie: 'x=1' }),
    sleep: async () => {},
    fetch: async (url) => {
      const u = new URL(url);
      if (u.host === 'data.alpaca.markets') {
        alpacaUrl = u;
        const t = Date.parse('2026-12-09T15:00:00Z');
        return { status: 200, ok: true, json: async () => ({ trades: { AAA261218C00105000: [{ t: new Date(t).toISOString(), p: 4.0, s: 100, x: 'C', c: 'I' }, { t: new Date(t + 60000).toISOString(), p: 4.2, s: 19000, x: 'C', c: 'S' }, { t: new Date(t + 60200).toISOString(), p: 4.2, s: 900, x: 'X', c: 'S' }] }, next_page_token: null }) };
      }
      return { status: 200, ok: true, json: async () => body(u.pathname.split('/').pop(), u.searchParams.get('date')) };
    },
  };
  await scanUnusual(env, { ...deps, now: NOW });
  assert.equal(alpacaUrl.searchParams.get('symbols'), 'AAA261218C00105000');
  {
    // Prints covering only a sliver of the volume are not read.
    const st0 = JSON.parse(store.get('unusual:v1'));
    assert.ok(st0.tickers.AAA.hits[0].kind, 'full coverage is read');
  }
  assert.equal(alpacaUrl.searchParams.get('start'), '2026-12-09');
  let d = alertsFrom(JSON.parse(store.get('unusual:v1')), NOW, 12, { prints: true });
  assert.equal(d.alerts[0].kind.kind, 'sweep');
  assert.equal(d.alerts[0].read.side, 'bought');
  assert.equal(d.prints, true);
  // Next morning, Yahoo still shows the old open interest: wait.
  const next = Date.parse('2026-12-10T15:00:00Z');
  vol = 300;
  await scanUnusual(env, { ...deps, now: next });
  let st = JSON.parse(store.get('unusual:v1'));
  assert.ok(st.pending.AAA, 'waits for the new open interest');
  assert.equal(alertsFrom(st, next).followups, null);
  // New open interest is out: 19,500 more contracts open.
  oi = 20000;
  await scanUnusual(env, { ...deps, now: next + 120e3 });
  st = JSON.parse(store.get('unusual:v1'));
  d = alertsFrom(st, next + 120e3);
  assert.equal(d.followups.day, '2026-12-09');
  assert.equal(d.followups.items[0].follow.verdict, 'opened');
  assert.equal(d.followups.items[0].follow.change, 19500);
  assert.ok(!st.pending.AAA);
  const html = bannerHtml({ ...d, alerts: [{ ...d.followups.items[0], ratio: 40, dte: 8, price: 4.1, at: next, otmPct: 5 }], total: 1, updated: next, universe: 1, scanned: 1, prints: true });
  assert.match(html, /checked against the next open interest/);
  assert.match(html, /New positions \(confirmed\)/);
  assert.match(html, /Sweep/);
  assert.match(html, /Bought \(high confidence\)/);
  assert.ok(!/—/.test(html));
}

// Just hit the radar: a contract that crosses the thresholds after the ticker's first scan.
{
  const store = new Map();
  const env = { CACHE: { get: async (k) => (store.has(k) ? JSON.parse(store.get(k)) : null), put: async (k, v) => store.set(k, v) } };
  let vol = 100;
  const deps = {
    tickers: ['AAA'],
    getCrumb: async () => ({ crumb: 'c', cookie: 'x=1' }),
    sleep: async () => {},
    fetch: async (url) => {
      const u = new URL(url);
      const exp = u.searchParams.get('date') ? Number(u.searchParams.get('date')) : TODAY;
      return { status: 200, ok: true, json: async () => ({ optionChain: { result: [{ underlyingSymbol: 'AAA', expirationDates: [TODAY, FRI, MONTHLY, JAN], quote: { symbol: 'AAA', regularMarketPrice: 100 }, options: [{ expirationDate: exp, calls: exp === FRI ? [{ strike: 102, bid: 3, ask: 3.2, lastPrice: 3.1, openInterest: 100, volume: vol }] : [], puts: [] }] }] } }) };
    },
  };
  await scanUnusual(env, { ...deps, now: NOW });
  vol = 9000;
  await scanUnusual(env, { ...deps, now: NOW + 600e3 });
  let d = alertsFrom(JSON.parse(store.get('unusual:v1')), NOW + 600e3);
  assert.equal(d.fresh.length, 1);
  assert.equal(d.fresh[0].newAt, NOW + 600e3);
  assert.match(bannerHtml({ ...d, updated: NOW }), /Just hit the radar/);
  await scanUnusual(env, { ...deps, now: NOW + 1200e3 });
  d = alertsFrom(JSON.parse(store.get('unusual:v1')), NOW + 1200e3);
  assert.equal(d.fresh[0].newAt, NOW + 600e3, 'keeps the time it first crossed');
  assert.equal(alertsFrom(JSON.parse(store.get('unusual:v1')), NOW + 600e3 + 31 * 60e3).fresh.length, 0, 'drops off after 30 minutes');
}

// Thin print coverage: no order type label.
{
  const store = new Map();
  const env = { ALPACA_KEY_ID: 'k', ALPACA_SECRET: 's', CACHE: { get: async (k) => (store.has(k) ? JSON.parse(store.get(k)) : null), put: async (k, v) => store.set(k, v) } };
  await scanUnusual(env, {
    now: NOW, tickers: ['AAA'], getCrumb: async () => ({ crumb: 'c', cookie: 'x=1' }), sleep: async () => {},
    fetch: async (url) => {
      const u = new URL(url);
      if (u.host === 'data.alpaca.markets') return { status: 200, ok: true, json: async () => ({ trades: { AAA261218C00105000: [{ t: '2026-12-09T15:00:00Z', p: 4, s: 10, x: 'C', c: 'f' }, { t: '2026-12-09T15:00:01Z', p: 4, s: 10, x: 'C', c: 'f' }] } }) };
      const exp = u.searchParams.get('date') ? Number(u.searchParams.get('date')) : TODAY;
      return { status: 200, ok: true, json: async () => ({ optionChain: { result: [{ underlyingSymbol: 'AAA', expirationDates: [TODAY, FRI, MONTHLY, JAN], quote: { symbol: 'AAA', regularMarketPrice: 100 }, options: [{ expirationDate: exp, calls: exp === MONTHLY ? [{ strike: 105, bid: 4, ask: 4.2, lastPrice: 4.2, openInterest: 500, volume: 20000 }] : [], puts: [] }] }] } }) };
    },
  });
  const h = JSON.parse(store.get('unusual:v1')).tickers.AAA.hits[0];
  assert.equal(h.kind, null, '20 of 20,000 contracts is too little to call it a spread');
  assert.equal(h.read.side, 'bought', 'falls back to the snapshot read');
}

assert.ok(CORE.includes('SPY') && new Set(CORE).size === CORE.length);
console.log('unusual options tests passed');
