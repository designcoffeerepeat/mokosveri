// "What if I had invested?" figures and split adjusted add prices. Run: node test/whatif.mjs
import assert from 'node:assert/strict';
import { parseAmount, whatIf, whatIfHtml } from '../public/whatif.js';
import { splitAdjusted, closeAtAdd } from '../src/watchlist.js';
import { fetchChart } from '../src/sources/yahoo.js';

const now = Date.parse('2026-12-22T17:00:00Z');
const ago = (d) => now - d * 864e5;

// Amounts.
assert.equal(parseAmount('$2,500'), 2500);
assert.equal(parseAmount(' 99.5 '), 99.5);
for (const bad of ['', '0', '-5', 'abc', '1e5', '1.2.3', '9999999999', null]) assert.equal(parseAmount(bad), null, String(bad));

// Same amount in each ticker, best first, rows without a price left out of the total.
const items = [
  { ticker: 'DOWN', addedAt: ago(20), addedPrice: 100, price: 90 },
  { ticker: 'UP', addedAt: ago(30), addedPrice: 50, price: 75 },
  { ticker: 'OLD', addedAt: ago(500), price: 10 },
  { ticker: 'NEW', addedAt: ago(5), price: 10 },
  { ticker: 'GONE', addedAt: ago(5), addedPrice: 5, price: null, error: 'No price data' },
  { ticker: 'ZERO', addedAt: ago(5), addedPrice: 0, price: 5 },
];
const w = whatIf(items, 1000, now);
assert.deepEqual(w.rows.slice(0, 2).map((r) => [r.ticker, r.value, Math.round(r.pct)]), [['UP', 1500, 50], ['DOWN', 900, -10]]);
assert.deepEqual([w.total.count, w.total.skipped, w.total.invested, w.total.value, Math.round(w.total.pct)], [2, 4, 2000, 2400, 20]);
const note = (t) => w.rows.find((r) => r.ticker === t).note;
assert.match(note('OLD'), /over a year ago/);
assert.equal(note('NEW'), 'No price for the Added date');
assert.equal(note('GONE'), 'No current price');
assert.equal(whatIf([items[2]], 1000, now).total.pct, null);

const html = whatIfHtml(items, 1000, false, now);
assert.match(html, /\$2,400/);
assert.match(html, /\+\$400\.00 \(\+20\.00%\)/);
assert.match(html, /-10\.00%/);
assert.doesNotMatch(html, /NaN|Infinity|undefined|\u2014/);
// A move that rounds to nothing has no sign.
assert.doesNotMatch(whatIfHtml([{ ticker: 'F', addedAt: ago(1), addedPrice: 1, price: 0.9999999 }], 1000, false, now), /-\$0\.00|-0\.00%/);

// Splits: 4 for 1 on Nov 18, bars already adjusted.
const sec = (iso) => Date.parse(iso) / 1000;
const px = {
  bars: [
    { t: sec('2026-11-13T14:30:00Z'), c: 100 },
    { t: sec('2026-11-17T14:30:00Z'), c: 102 },
    { t: sec('2026-11-18T14:30:00Z'), c: 105 },
  ],
  splits: [{ t: sec('2026-11-18T14:30:00Z'), ratio: 4 }],
};
const sat = Date.parse('2026-11-14T16:00:00Z');
assert.equal(closeAtAdd(px.bars, sat).price, 100); // a weekend uses Friday's close
assert.equal(splitAdjusted(404, sat, px), 101); // quote saved before the split
assert.equal(splitAdjusted(100, sat, px), 100); // filled in from adjusted bars after it
assert.equal(splitAdjusted(splitAdjusted(404, sat, px), sat, px), 101); // safe to run again
assert.equal(splitAdjusted(105, Date.parse('2026-11-19T16:00:00Z'), px), 105); // added after it
assert.equal(splitAdjusted(404, Date.parse('2025-01-02T16:00:00Z'), px), 101); // before the history
assert.equal(splitAdjusted(10, sat, { ...px, splits: [{ t: px.splits[0].t, ratio: 0.1 }] }), 100); // reverse split
assert.equal(splitAdjusted(404, sat, { bars: px.bars }), 404); // cached chart without splits
assert.equal(splitAdjusted(404, sat, null), 404);

// The chart call asks for splits and reads them.
const real = globalThis.fetch;
let url = '';
globalThis.fetch = async (u) => {
  url = String(u);
  return new Response(JSON.stringify({ chart: { result: [{ meta: {}, timestamp: [px.bars[0].t], indicators: { quote: [{ close: [100] }] }, events: { splits: { a: { date: 5, numerator: 4, denominator: 1, splitRatio: '4:1' }, b: { date: 3, numerator: 1, denominator: 10 }, c: { date: 4 } } } }] } }));
};
const c = await fetchChart('NFLX');
globalThis.fetch = real;
assert.match(url, /events=div%7Csplit/);
assert.deepEqual(c.splits, [{ t: 3, ratio: 0.1 }, { t: 5, ratio: 4 }]);
console.log('whatif ok');
