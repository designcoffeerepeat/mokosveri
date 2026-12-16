// Pro desk: Composite Signal Score, insider rule, options, holders, social.
// Run: node test/desk.mjs
import assert from 'node:assert/strict';
import { deskScore, tierOf } from '../src/desk/score.js';
import { insiderRows, insiderNet, optionsSummary, institutionsFrom, squeezeRisk, mentionVelocity, updateMentionHist, rangeStats, orderTag, ivRankFrom, cardOf } from '../src/desk/report.js';
import { sampleDarkPool, seeded } from '../src/desk/providers.js';

// 1. Tiers at the edges.
assert.equal(tierOf(65).id, 'bull');
assert.equal(tierOf(64).id, 'neutral');
assert.equal(tierOf(40).id, 'neutral');
assert.equal(tierOf(39).id, 'bear');
assert.equal(tierOf(NaN).id, 'neutral');

// 2. No data at all is exactly neutral (50) with four pillars at midpoint.
{
  const s = deskScore({});
  assert.equal(s.score, 50);
  assert.equal(s.tier, 'neutral');
  assert.deepEqual(s.pillars.map((p) => p.points), [15, 15, 10, 10]);
  assert.equal(s.coverage, 0);
}

// 3. A strong setup scores green, a broken one red, pillars stay in bounds.
{
  const bull = deskScore({
    technicals: { price: 120, sma50: 110, sma200: 95, rsi14: 62, macdHist: 0.8, macdCross: 'bullish', relStrength3m: 12, hi52: 122, lo52: 70, rvol: 2, change1d: 2 },
    smart: { insider: { buyers: 3, buyValue: 4e6, sellValue: 0, netValue: 4e6, csuiteBuy: true, planBuys: 0 }, options: { putCallRatio: 0.5, callPremiumShare: 0.8, bullishOrders: 4, bearishOrders: 1 }, institutions: { changePct: 3 } },
    fundamentals: { upsidePct: 25, recMean: 1.8, forwardPe: 18, peerForwardPe: 25, revGrowth: 30, beats: 4, quarters: 4, revUp: 6, revDown: 1 },
    sentiment: { newsScore: 0.6, newsCount: 10, stBullShare: 0.8, stTagged: 30, mentionVelocity: 80, upgrades: 2, downgrades: 0 },
  });
  assert.equal(bull.tier, 'bull', JSON.stringify(bull.pillars.map((p) => p.points)));
  assert.ok(bull.score >= 80 && bull.score <= 100, String(bull.score));
  for (const p of bull.pillars) assert.ok(p.points >= 0 && p.points <= p.max);
  assert.equal(bull.score, bull.pillars.reduce((s, p) => s + p.points, 0));

  const bear = deskScore({
    technicals: { price: 50, sma50: 60, sma200: 70, rsi14: 38, macdHist: -0.5, macdCross: 'bearish', relStrength3m: -15, hi52: 90, lo52: 49 },
    smart: { insider: { buyers: 0, buyValue: 0, sellValue: 40e6, planSellValue: 0, netValue: -40e6 }, options: { putCallRatio: 1.6, callPremiumShare: 0.2, bullishOrders: 0, bearishOrders: 3 }, institutions: { changePct: -4 }, short: { shortPctFloat: 25 } },
    fundamentals: { upsidePct: -5, recMean: 3.2, forwardPe: 40, peerForwardPe: 20, revGrowth: -8, beats: 1, quarters: 4, revUp: 0, revDown: 5 },
    sentiment: { newsScore: -0.7, newsCount: 8, stBullShare: 0.3, stTagged: 20, mentionVelocity: 120, upgrades: 0, downgrades: 2 },
  });
  assert.equal(bear.tier, 'bear', String(bear.score));
  assert.ok(bear.score <= 20, String(bear.score));
  for (const p of bear.pillars) assert.ok(p.points >= 0 && p.points <= p.max);
}

// 4. Insider rule: only code P at a real price counts as buying. A, M, $0 and
//    compensation rows never do; 10b5-1 is flagged and buys count half.
{
  const rows = insiderRows(
    [
      { owner: 'CEO A', title: 'CEO', code: 'P', date: '2026-12-01', shares: 1000, price: 100, value: 100000 },
      { owner: 'Dir B', title: 'Director', code: 'A', date: '2026-12-01', shares: 5000, price: 0, value: 0 },
      { owner: 'CFO C', title: 'CFO', code: 'M', date: '2026-12-02', shares: 2000, price: 10, value: 20000 },
      { owner: 'Dir D', title: 'Director', code: 'P', date: '2026-12-03', shares: 100, price: 0, value: 0 },
      { owner: 'Dir E', title: 'Director', code: 'P', date: '2026-12-03', shares: 100, price: 50, value: 5000, comp: true },
      { owner: 'VP F', title: 'VP', code: 'S', date: '2026-12-04', shares: 3000, price: 100, value: 300000, plan10b5: true },
    ],
    [
      { owner: 'CEO A', title: 'CEO', code: 'P', tx_date: '2026-12-01', shares: 1000, price: 100, value: 100000 },
      { owner: 'Dir G', title: 'Director', code: 'P', tx_date: '2026-10-01', shares: 1000, price: 40, value: 40000, plan_10b5: 1 },
    ]
  );
  assert.deepEqual(rows.map((r) => `${r.owner}:${r.code}`).sort(), ['CEO A:P', 'Dir G:P', 'VP F:S']);
  const g = rows.find((r) => r.owner === 'Dir G');
  assert.equal(g.plan10b5, true);
  const n = insiderNet(rows);
  assert.equal(n.buyers, 2);
  assert.equal(n.buyValue, 100000 + 20000);
  assert.equal(n.sellValue, 300000);
  assert.equal(n.planSellValue, 300000);
  assert.equal(n.planBuys, 1);
  assert.equal(n.csuiteBuy, true);
  assert.equal(n.direction, 'Buying');
  assert.equal(insiderNet([]).direction, 'None');
  assert.equal(insiderNet([{ owner: 'X', code: 'S', value: 1e6, shares: 1, price: 1 }]).direction, 'Selling');
}

// 5. Options: put/call, premium split, ATM IV and large orders tagged.
{
  const now = Date.UTC(2026, 11, 16, 16);
  const exp = Math.floor((now + 9 * 864e5) / 1000);
  const chain = {
    chain: true,
    symbol: 'ACME',
    price: 100,
    expiration: exp,
    calls: [
      { strike: 100, bid: 2.9, ask: 3.1, last: 3.1, iv: 0.4, oi: 100, vol: 2000 },
      { strike: 110, bid: 0.9, ask: 1.1, last: 1, iv: 0.42, oi: 5000, vol: 300 },
    ],
    puts: [{ strike: 100, bid: 2.4, ask: 2.6, last: 2.4, iv: 0.44, oi: 900, vol: 1000 }],
  };
  const o = optionsSummary(chain, now);
  assert.equal(o.available, true);
  assert.equal(o.putCallRatio, +(1000 / 2300).toFixed(2));
  assert.equal(o.callPremium, Math.round(2000 * 3 * 100 + 300 * 1 * 100));
  assert.equal(o.atmIv, 42);
  assert.equal(o.orders.length, 1);
  assert.equal(o.orders[0].tag, 'Bullish');
  assert.equal(o.dte, 9);
  assert.equal(optionsSummary(null).available, false);
  assert.equal(orderTag('P', 'ask'), 'Bearish');
  assert.equal(orderTag('P', 'bid'), 'Bullish');
  assert.equal(orderTag('C', null), 'Bullish lean');
  assert.equal(ivRankFrom([]).ivRank, null);
  const hist = Array.from({ length: 40 }, (_, i) => [`d${i}`, 0.2 + i * 0.01]);
  hist.push(['z', 0.4]);
  assert.equal(ivRankFrom(hist).ivRank, Math.round(((0.4 - 0.2) / (0.59 - 0.2)) * 100));
}

// 6. Holders: aggregate change from each holder's % change.
{
  const q = {
    majorHoldersBreakdown: { institutionsPercentHeld: { raw: 0.65 }, insidersPercentHeld: { raw: 0.04 }, institutionsCount: { raw: 3000 } },
    institutionOwnership: {
      ownershipList: [
        { organization: 'Vanguard', pctHeld: { raw: 0.09 }, position: { raw: 1100 }, value: { raw: 110000 }, pctChange: { raw: 0.1 }, reportDate: { raw: 1759190400 } },
        { organization: 'Fund Z', pctHeld: { raw: 0.02 }, position: { raw: 900 }, value: { raw: 90000 }, pctChange: { raw: -0.1 }, reportDate: { raw: 1759190400 } },
      ],
    },
  };
  const i = institutionsFrom(q);
  assert.equal(i.instOwnPct, 65);
  const expected = +((2000 / (1000 + 1000) - 1) * 100).toFixed(1);
  assert.equal(i.changePct, expected);
  assert.equal(i.buyers[0].name, 'Vanguard');
  assert.equal(i.sellers[0].name, 'Fund Z');
  assert.equal(institutionsFrom(null), null);
}

// 7. Squeeze risk, mention velocity, ranges.
{
  assert.equal(squeezeRisk(25, 6).level, 'High');
  assert.equal(squeezeRisk(22, 2, true).level, 'High');
  assert.equal(squeezeRisk(12, 2).level, 'Elevated');
  assert.equal(squeezeRisk(3, 1).level, 'Low');
  assert.equal(squeezeRisk(null, 1).level, 'Unknown');
  assert.deepEqual(mentionVelocity([], '2026-12-16', 50, 25).velocity, 100);
  const h = [['2026-12-12', 10], ['2026-12-13', 20], ['2026-12-14', 30], ['2026-12-16', 99]];
  const v = mentionVelocity(h, '2026-12-16', 40, 10);
  assert.equal(v.velocity, 100);
  assert.match(v.basis, /3 day/);
  assert.equal(updateMentionHist(h, '2026-12-16', 41).filter((x) => x[0] === '2026-12-16')[0][1], 41);
  const bars = Array.from({ length: 40 }, (_, i) => ({ h: 100 + i + 1, l: 100 + i - 1, c: 100 + i }));
  const r = rangeStats(bars, 14);
  assert.equal(r.hi, 140);
  assert.equal(r.lo, 125);
  assert.ok(r.pos > 0.9 && r.pos <= 1);
}

// 8. Sample dark pool is stable per ticker and flagged as sample.
{
  const a = await sampleDarkPool({}, 'NVDA');
  const b = await sampleDarkPool({}, 'NVDA');
  assert.deepEqual(a, b);
  assert.equal(a.sample, true);
  assert.ok(a.offExchangePct > 25 && a.offExchangePct < 60);
  assert.notEqual(seeded('NVDA'), seeded('AAPL'));
}

// 9. Card slice keeps what the grid needs.
{
  const s = deskScore({});
  const c = cardOf({ ticker: 'X', name: 'X Corp', type: 'Stock', quote: { price: 10, change1d: 1 }, spark: [1, 2], signal: s, technicals: { rsi14: 50 }, social: { trend: 'Quiet', velocity: null }, insider: { applicable: true, net: { direction: 'None', netValue: 0 } }, ranges: { 30: { hi: 1 } }, asOf: 'x' });
  assert.equal(c.signal.score, 50);
  assert.equal(c.signal.pillars.length, 4);
  assert.equal(c.insider.direction, 'None');
}

console.log('desk tests passed');

import { pickFlowExpiry } from '../src/desk/report.js';
{
  const now = Date.UTC(2026, 11, 16, 16);
  const s = (d) => Math.floor((now + d * 864e5) / 1000);
  assert.equal(pickFlowExpiry({ expiration: s(0.2), expirations: [s(0.2), s(2.2), s(9)] }, now), s(2.2));
  assert.equal(pickFlowExpiry({ expiration: s(3), expirations: [s(3)] }, now), null);
  console.log('desk expiry ok');
}
