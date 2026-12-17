// YOLO or not: light, market nudge and plain reasons. Run: node test/yolo.mjs
import assert from 'node:assert/strict';
import { yoloVerdict, marketMood, plainReasons } from '../public/yololight.js';

const base = (score, extra = {}) => ({ ticker: 'TEST', name: 'Test Co', quote: { price: 10, change1d: 1 }, signal: { score, coverage: 1 }, technicals: {}, ...extra });
const sent = (score, comps = []) => ({ rating: { score, components: comps } });

// Lights at the edges, no market read.
assert.equal(yoloVerdict(base(65)).light, 'green');
assert.equal(yoloVerdict(base(64)).light, 'yellow');
assert.equal(yoloVerdict(base(40)).light, 'yellow');
assert.equal(yoloVerdict(base(39)).light, 'red');
assert.equal(yoloVerdict({}), null);

// Market nudges: upbeat +3, nervous -4, gloomy -8 and caps green at yellow.
assert.equal(yoloVerdict(base(62), sent(30)).light, 'green');
assert.equal(yoloVerdict(base(66), sent(-30)).light, 'yellow');
{
  const v = yoloVerdict(base(90), sent(-70));
  assert.equal(v.light, 'yellow');
  assert.ok(v.notes.length);
}
// Thin data holds green back to yellow, never red.
assert.equal(yoloVerdict(base(80, { signal: { score: 80, coverage: 0.25 } })).light, 'yellow');
assert.equal(yoloVerdict(base(20, { signal: { score: 20, coverage: 0.25 } })).light, 'red');

// Market mood.
assert.equal(marketMood(null), null);
assert.equal(marketMood(sent(25)).light, 'green');
assert.equal(marketMood(sent(-25)).light, 'red');
assert.equal(marketMood(sent(0)).light, 'yellow');
assert.ok(marketMood(sent(0, [{ id: 'vix', available: true, score: -50 }])).reasons.some((r) => r.kind === 'bad'));

// Insider reasons use the desk report's code P numbers and flag plan buys.
{
  const r = plainReasons(base(70, { insider: { applicable: true, net: { buyers: 2, buyValue: 1.5e6, planBuys: 1, sellValue: 0, discretionaryNet: 1.5e6, csuiteBuy: true } } }));
  const ins = r.find((x) => /own money/.test(x.text));
  assert.ok(ins && ins.kind === 'good');
  assert.match(ins.text, /autopilot plan/);
  assert.match(ins.text, /\$1\.5 million/);
}
// Plan-only selling is not a bad sign.
{
  const r = plainReasons(base(50, { insider: { applicable: true, net: { buyers: 0, buyValue: 0, sellValue: 5e6, planSellValue: 5e6, discretionaryNet: 0 } } }));
  assert.ok(!r.some((x) => x.kind === 'bad'));
}
// Trend and stretched run.
{
  const r = plainReasons(base(70, { technicals: { price: 120, sma50: 110, sma200: 100, rsi14: 80 } }));
  assert.ok(r.some((x) => x.kind === 'good' && /climbing/.test(x.text)));
  assert.ok(r.some((x) => x.kind === 'bad' && /fast/.test(x.text)));
}
// No jargon and no em dashes in any text.
{
  const v = yoloVerdict(base(70, {
    technicals: { price: 120, sma50: 110, sma200: 100, rsi14: 25, relStrength3m: 9, rvol: 2, change1d: 3 },
    options: { available: true, putCallRatio: 1.5, bullishOrders: 0, bearishOrders: 3 },
    short: { shortPctFloat: 25 },
    fundamentals: { analyst: { upsidePct: 20, recMean: 3.2, upgrades: 0, downgrades: 2 }, metrics: [{ key: 'revGrowth', value: 30 }], earnings: { daysTo: 3 } },
    social: { trend: 'Bullish', velocity: 150 },
    news: [{ tone: 0.5 }, { tone: 0.4 }, { tone: 0.6 }],
    congress: { buys: 2, sells: 0 },
  }), sent(-30, [{ id: 'trend', available: true, score: -40 }]));
  const all = [...v.goods, ...v.bads, ...v.heads, ...v.market.reasons].map((x) => x.text).join(' ') + v.word + v.sub + v.market.line;
  assert.doesNotMatch(all, /RSI|MACD|put\/call|10b5|SMA|moving average|\u2014/i);
}
console.log('yolo tests passed');

// Breakouts from the report's own bars, and the list's ordering and colors.
import { breakoutOf, lightFor } from '../public/yololight.js';
import { shapeYoloList } from '../src/yololist.js';
{
  const up = breakoutOf({ technicals: { rvol: 2, change1d: 3 }, ranges: { 90: { offHighPct: 0, pos: 1 }, 252: { offHighPct: -10 } } });
  assert.equal(up.kind, 'up');
  assert.match(up.text, /3 months/);
  assert.equal(breakoutOf({ technicals: { rvol: 1, change1d: 1 }, ranges: { 90: { offHighPct: -2, pos: 0.9 } } }).kind, 'near');
  assert.equal(breakoutOf({ technicals: { rvol: 2, change1d: -4 }, ranges: { 90: { offHighPct: -30, pos: 0 } } }).kind, 'down');
  assert.equal(breakoutOf({ technicals: {}, ranges: { 90: { offHighPct: -20, pos: 0.4 } } }), null);
  // A breakout adds 3: 63 becomes green.
  assert.equal(yoloVerdict(base(63, { technicals: { rvol: 2, change1d: 3 }, ranges: { 90: { offHighPct: 0, pos: 1 } } })).light, 'green');
  const v = yoloVerdict(base(50), null, { picks: [{ ticker: 'TEST' }] });
  assert.ok(v.onWatch && /Breakout watch/.test(v.goods[0].text));
  assert.deepEqual(lightFor(null), { light: null, score: null });
  assert.equal(lightFor(70, marketMood(sent(-70))).light, 'yellow');
}
{
  const now = Date.now();
  const row = (t, score, cap) => ({ ticker: t, score, tier: 'bull', market_cap: cap, card: JSON.stringify({ name: t + ' Inc', ranges: { 90: { offHighPct: 0 } } }), updated_at: now });
  const l = shapeYoloList([row('ZZZZ', 70, 5e9), row('AAPL', 50, 3e12), { ...row('OLD', 90, 1e10), updated_at: now - 10 * 86400e3 }], { all: [{ ticker: 'ZZZZ', mentions: 500 }] }, now);
  assert.equal(l.items[0].ticker, 'ZZZZ'); // hot on Reddit goes first
  assert.ok(l.items.findIndex((x) => x.ticker === 'NVDA') < l.items.findIndex((x) => x.ticker === 'AAPL'));
  assert.ok(!l.items.find((x) => x.ticker === 'OLD'));
  assert.ok(l.items.find((x) => x.ticker === 'SPY').score === null);
  assert.ok(l.items[0].newHigh);
  assert.ok(l.items.length > 150);
}
console.log('yolo list and breakout tests passed');

// Back test: which stored rows count as green, and the page shape.
import { greenRows, shapeTrack } from '../src/yolotrack.js';
{
  const now = Date.now();
  const r = (t, score, extra = {}) => ({ ticker: t, score, tier: 'x', updated_at: now, ...extra });
  const g = greenRows([r('A', 70), r('B', 64), r('C', 90, { updated_at: now - 10 * 86400e3 }), r('D', 80, { tier: 'none' })], null, now);
  assert.deepEqual(g.map((x) => x.ticker), ['A']);
  // Upbeat market (+3) turns 62 green; gloomy holds 80 at yellow.
  assert.deepEqual(greenRows([r('B', 62)], marketMood(sent(30)), now).map((x) => x.ticker), ['B']);
  assert.equal(greenRows([r('A', 80)], marketMood(sent(-70)), now).length, 0);
  const t = shapeTrack(
    [{ ticker: 'A', first_day: '2026-12-10', last_day: '2026-12-16', days_seen: 5, score: 70, entry_px: 100, r5: 4, s5: 1 }, { ticker: 'B', first_day: '2026-12-01', last_day: '2026-12-03', days_seen: 3, score: 66, entry_px: 50, r5: -2, s5: 1 }],
    new Map([['A', { price: 110, name: 'A Inc' }]]),
    '2026-12-16',
  );
  assert.equal(t.picks, 2);
  assert.equal(t.since, '2026-12-01');
  assert.equal(t.rows[0].sinceListed, 10);
  assert.ok(t.rows[0].stillGreen && !t.rows[1].stillGreen);
  assert.equal(t.h5.n, 2);
  assert.equal(t.h5.beat, 1);
}
console.log('yolo back test tests passed');

// Put/call by volume and open interest count only when they agree.
{
  const opt = (v, oi) => base(60, { options: { available: true, putCallRatio: v, putCallOi: oi } });
  assert.ok(plainReasons(opt(0.5, 0.6)).some((x) => x.kind === 'good' && /both in today/.test(x.text)));
  assert.ok(plainReasons(opt(1.5, 1.5)).some((x) => x.kind === 'bad' && /goes down/.test(x.text)));
  const mixed = plainReasons(opt(0.5, 1.6));
  assert.ok(!mixed.some((x) => x.kind !== 'heads' && /betting with options/.test(x.text)));
  assert.ok(mixed.some((x) => x.kind === 'heads' && /mixed/.test(x.text)));
  // Old reports without open interest still work on volume alone.
  assert.ok(plainReasons(opt(0.5, undefined)).some((x) => x.kind === 'good' && /goes up\.$/.test(x.text)));
}

// Months-out flow: pick expirations, flag very unusual far bets, nudge the light.
{
  const { pickFarExpirations, farFlowFrom } = await import('../src/farflow.js');
  const now = Date.UTC(2026, 11, 17);
  const day = (d) => Math.round((now + d * 864e5) / 1000);
  const exps = [3, 10, 30, 58, 90, 125, 210, 400].map(day);
  assert.deepEqual(pickFarExpirations(exps, now), [day(58), day(125), day(210)]);

  const c = (strike, vol, oi, bid, ask, last) => ({ strike, vol, oi, bid, ask, last });
  const chain = {
    symbol: 'TEST', price: 100, expiration: day(125), chain: true,
    calls: [c(110, 5000, 400, 4.9, 5.1, 5.1), c(120, 50, 3000, 2, 2.2, 2.1)],
    puts: [c(90, 100, 2000, 3, 3.2, 3.1)],
  };
  const f = farFlowFrom([chain], now);
  assert.equal(f.available, true);
  assert.equal(f.unusualCount, 1);
  assert.equal(f.orders[0].lean, 'up');
  assert.equal(f.putCallOi, r2(2000 / 3400));
  assert.ok(f.upPremium >= 1e6);
  const v = yoloVerdict(base(63), null, null, f);
  assert.equal(v.light, 'green', 'big far call buying nudges a 63 to green');
  assert.equal(v.farBets.kind, 'up');
  assert.ok(v.goods.some((x) => /months from now/.test(x.text) && /Apr 2027/.test(x.text)));
  // Nothing unusual: no badge, no nudge.
  const quiet = farFlowFrom([{ ...chain, calls: [c(110, 10, 400, 4.9, 5.1, 5)] }], now);
  assert.equal(yoloVerdict(base(63), null, null, quiet).light, 'yellow');
  assert.equal(yoloVerdict(base(63), null, null, null).farBets, null);
}
function r2(x) {
  return Math.round(x * 100) / 100;
}
console.log('yolo options flow tests passed');
