// Yahoo daily history with an empty row for the last finished session.
// Run: node test/gaps.mjs
import assert from 'node:assert/strict';
import { repairDaily } from '../src/sources/gaps.js';
import { fetchChart } from '../src/sources/yahoo.js';
import { priceHistory } from '../src/sources/history.js';
import { seriesFrom } from '../src/congressboard.js';
import { computeTechnicals, basicQuote } from '../src/analysis/technicals.js';

const DAY = 86400;
const open = Date.parse('2026-12-23T14:30:00Z') / 1000;
// SOXL on Dec 23, 2026: 40 sessions, Dec 21 at 44.24, Dec 22 (38.15) empty.
const N = 40;
const result = ({ price = 37.72, chg = (37.72 / 38.15 - 1) * 100, time = open + 6000, holes = [N - 2] } = {}) => {
  const close = Array.from({ length: N }, (_, i) => 30 + i * 0.1);
  close[N - 3] = 44.24;
  close[N - 1] = price;
  const vol = close.map(() => 1000);
  for (const h of holes) close[h] = vol[h] = null;
  return {
    meta: { gmtoffset: -18000, regularMarketPrice: price, regularMarketChangePercent: chg, regularMarketTime: time, regularMarketDayHigh: price + 1, regularMarketDayLow: price - 1, regularMarketVolume: 900 },
    timestamp: close.map((_, i) => open - (N - 1 - i) * DAY),
    indicators: { quote: [{ open: close, high: close, low: close, close, volume: vol }] },
  };
};
let reply;
globalThis.fetch = async () => new Response(JSON.stringify({ chart: { result: [reply] } }), { status: 200, headers: { 'content-type': 'application/json' } });
const near = (a, b, e = 0.01) => assert.ok(Math.abs(a - b) < e, `${a} is not close to ${b}`);

// During the session: yesterday comes back, today is measured from it.
reply = result();
let c = await fetchChart('SOXL');
assert.equal(c.bars.length, N);
near(c.bars[N - 2].c, 38.15);
let t = computeTechnicals(c.bars);
near(t.change1d, -1.127);
near(t.ret1m, (37.72 / (30 + (N - 22) * 0.1) - 1) * 100);
near(t.avgVolume20, 1000, 1e-9); // the unknown volume does not count as zero
near(basicQuote(c.bars, c.meta).change1d, -1.127);

// The chart and the Congress scorecard read the same repaired close.
near((await priceHistory({}, 'SOXL', '3mo')).bars.at(-2).c, 38.15);
near(seriesFrom(reply).c.at(-2), 38.15);

// Before the open the empty row is the last one, and the quote is its close.
reply = result({ price: 38.15, chg: (38.15 / 44.24 - 1) * 100, holes: [N - 1] });
reply.indicators.quote[0].close[N - 2] = 44.24;
c = await fetchChart('SOXL');
assert.equal(c.bars[N - 1].c, 38.15);
assert.equal(c.bars[N - 1].v, 900);
near(computeTechnicals(c.bars).change1d, -13.766);

// Same, with today's still empty row already listed: it stays out.
reply = result({ price: 38.15, time: open - DAY + 6.5 * 3600, holes: [N - 2, N - 1] });
c = await fetchChart('SOXL');
assert.equal(c.bars.length, N - 1);
assert.equal(c.bars.at(-1).c, 38.15);

// No day change to work from: say nothing rather than show a two day move.
reply = result({ chg: null });
c = await fetchChart('SOXL');
assert.equal(c.bars.length, N - 1);
assert.equal(computeTechnicals(c.bars).change1d, null);
assert.equal(basicQuote(c.bars, c.meta).change1d, null);

// Complete data and other intervals are left alone.
reply = result({ holes: [] });
assert.deepEqual(repairDaily(reply, '1d').q.close, reply.indicators.quote[0].close);
assert.equal(repairDaily(result(), '1wk').q.close[N - 2], null);

console.log('gaps ok');
