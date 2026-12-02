// Price at add time from daily bars. Run: node test/watchadded.mjs
import assert from 'node:assert/strict';
import { closeAtAdd } from '../src/watchlist.js';

const day = (iso) => Date.parse(iso) / 1000;
// Daily bars stamped at the 9:30 ET open (14:30 UTC).
const bars = [
  { t: day('2026-11-16T14:30:00Z'), c: 100 },
  { t: day('2026-11-17T14:30:00Z'), c: 102 },
  { t: day('2026-11-18T14:30:00Z'), c: 105 },
];

// Added after the close: that day's close, and final since newer bars exist.
assert.deepEqual(closeAtAdd(bars, Date.parse('2026-11-16T22:00:00Z')), { price: 100, final: true });
// Added before the open: the prior close.
assert.deepEqual(closeAtAdd(bars, Date.parse('2026-11-17T12:00:00Z')), { price: 100, final: true });
// Added during today's session: newest bar, not final yet.
assert.deepEqual(closeAtAdd(bars, Date.parse('2026-11-18T16:00:00Z')), { price: 105, final: false });
// Added before the history starts, or no data.
assert.equal(closeAtAdd(bars, Date.parse('2025-01-01T00:00:00Z')), null);
assert.equal(closeAtAdd([], Date.now()), null);
assert.equal(closeAtAdd(bars, null), null);

console.log('watchadded ok');

// Added date history and restoring a date.
import { dateHistory, pickAddedDate } from '../src/watchlist.js';
{
  const cur = { added_at: 3000, added_price: 30 };
  const past = [
    { added_at: 2000, added_price: 20, removed_at: 2500 },
    { added_at: 1000, added_price: 10, removed_at: 1500 },
  ];
  const h = dateHistory(cur, past);
  assert.deepEqual(h.map((d) => d.addedAt), [1000, 2000, 3000]);
  assert.equal(h[0].first, true);
  assert.equal(h[2].current, true);
  assert.equal(h[1].first, undefined);
  // A past entry with the same date as the current one is shown once, as current.
  assert.equal(dateHistory(cur, [{ added_at: 3000, added_price: 30, removed_at: 9 }]).length, 1);
  assert.deepEqual(dateHistory(null, []), []);

  const now = Date.UTC(2026, 11, 2);
  // A saved past date brings its price back.
  assert.deepEqual(pickAddedDate(1000, past, now), { addedAt: 1000, addedPrice: 10 });
  // A date set by hand gets no price (filled from the daily close).
  const d = Date.UTC(2026, 5, 1, 12);
  assert.deepEqual(pickAddedDate(d, past, now), { addedAt: d, addedPrice: null });
  // Future, too old or junk is refused.
  assert.equal(pickAddedDate(now + 864e5, past, now), null);
  assert.equal(pickAddedDate(Date.UTC(1980, 0, 1), past, now), null);
  assert.equal(pickAddedDate('abc', past, now), null);
  assert.equal(pickAddedDate(undefined, past, now), null);
}
console.log('watchadded history ok');
