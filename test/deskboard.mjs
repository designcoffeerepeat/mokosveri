// Pro desk Green list: filters, cap bands and the refresh queue.
// Run: node test/deskboard.mjs
import assert from 'node:assert/strict';
import { shapeBoard, capBand } from '../src/desk/board.js';
const now = Date.UTC(2026, 11, 16, 19);
const row = (ticker, score, tier, cap, ageH) => ({ ticker, score, tier, market_cap: cap, card: JSON.stringify({ ticker, name: ticker }), updated_at: now - ageH * 3600e3 });
const b = shapeBoard([row('AAA', 80, 'bull', 50e9, 1), row('BBB', 70, 'bull', 5e9, 2), row('CCC', 90, 'bull', 1e9, 1), row('DDD', 75, 'bull', 20e9, 200), row('EEE', 50, 'neutral', 3e9, 1), row('FFF', 0, 'none', 0, 1)], now, ['AAA', 'BBB', 'ZZZ', 'DDD', 'EEE'], 8);
assert.deepEqual(b.green.map((r) => r.ticker), ['AAA', 'BBB']); // small cap and old rows left out
assert.equal(b.green[0].cap, 'Large');
assert.equal(b.green[1].cap, 'Mid');
assert.equal(b.scored, 3);
assert.deepEqual(b.counts, { bull: 2, neutral: 1, bear: 0 });
assert.deepEqual(b.stale, ['ZZZ', 'DDD']); // never scored first, then oldest
assert.equal(capBand(1.9e9), null);
assert.equal(capBand(2e9), 'Mid');
assert.equal(capBand(10e9), 'Large');
console.log('desk board tests passed');
