// Offline tests for the home page VIX buy signal. Run: node test/vixsignal.mjs
import assert from 'node:assert/strict';
import { vixState, vixHtml } from '../public/vixsignal.js';
import { READERS } from '../public/tradesignals.js';

const NOW = Date.parse('2026-12-16T16:00:00Z');
const q = (price, ageMin = 5, marketState = 'REGULAR') => ({ ticker: 'VIX', price, quoteTime: NOW - ageMin * 60e3, marketState });
const st = (...a) => vixState(q(...a), NOW).state;

assert.equal(st(14.82), 'calm');
assert.equal(st(24.99), 'calm');
assert.equal(st(25), 'near');
assert.equal(st(29.99), 'near');
assert.equal(st(30), 'buy', '30 exactly counts');
assert.equal(st(29.9999), 'buy', 'reads 30.00 on the page');
assert.equal(st(45.1), 'buy');

// Missing or old data never signals.
for (const bad of [null, {}, { ticker: 'VIX', error: 'No quote' }, { ...q(40), price: null }, { ...q(40), price: NaN }, { ...q(40), quoteTime: null }]) assert.equal(vixState(bad, NOW).state, 'none');
assert.equal(st(40, 61), 'none', 'over an hour old while open');
assert.equal(st(40, 92 * 60, 'CLOSED'), 'buy', 'last close over a holiday weekend');
assert.equal(st(40, 97 * 60, 'CLOSED'), 'none');

const buy = vixHtml(q(34.2), NOW);
assert.ok(buy.includes('vix-buy') && buy.includes('Buy signal') && buy.includes('34.20') && buy.includes('broad market'));
const near = vixHtml(q(26.4), NOW);
assert.ok(!near.includes('vix-buy') && near.includes('26.40') && near.includes('Getting close'));
assert.equal(vixHtml(q(14.82), NOW), '', 'nothing when not close');
assert.equal(vixHtml(null, NOW), '', 'nothing without data');
for (const h of [buy, near]) assert.ok(!h.includes('\u2014'));

// The trade check shows it without moving a light.
const read = READERS.find((r) => r.id === 'vix').read;
assert.deepEqual(read({ vixSeries: [31, 29.9] }), []);
assert.deepEqual(read({ vixSeries: null }), []);
const hit = read({ vixSeries: [20, 30] });
assert.equal(hit.length, 1);
assert.equal(hit[0].dir, undefined);
console.log('VIX buy signal passed');
