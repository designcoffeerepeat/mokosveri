// Offline test for the stock key numbers: next earnings, P/E and the
// estimated IPO lockup expiry. Run: node test/keyfacts.mjs
import assert from 'node:assert/strict';
import { stockKeyFacts, LOCKUP_DAYS } from '../src/analyze.js';

const now = Date.parse('2026-11-30T15:00:00Z');
const sec = (iso) => Date.parse(iso + 'T12:00:00Z') / 1000;

// Confirmed single date, trailing and forward P/E.
let k = stockKeyFacts({
  calendarEvents: { earnings: { earningsDate: [{ raw: sec('2027-01-28') }], isEarningsDateEstimate: false } },
  summaryDetail: { trailingPE: { raw: 31.456 }, forwardPE: { raw: 27.1 } },
}, { firstTradeDate: sec('1980-12-12') }, now);
assert.equal(k.earningsDate, '2027-01-28');
assert.equal(k.earningsEnd, null);
assert.equal(k.earningsEstimate, false);
assert.equal(k.earningsSession, 'bmo'); // noon UTC is 7 AM New York
assert.equal(k.peTrailing, 31.46);
assert.equal(k.peForward, 27.1);
assert.equal(k.lockupDate, null, 'old listings have no lockup');

// A window of two dates is an estimate; past dates are skipped.
k = stockKeyFacts({ calendarEvents: { earnings: { earningsDate: [{ raw: sec('2027-02-10') }, { raw: sec('2027-02-03') }] } } }, {}, now);
assert.equal(k.earningsDate, '2027-02-03');
assert.equal(k.earningsEnd, '2027-02-10');
assert.equal(k.earningsEstimate, true);
k = stockKeyFacts({ calendarEvents: { earnings: { earningsDate: [{ raw: sec('2026-10-30') }] } } }, {}, now);
assert.equal(k.earningsDate, null);

// Negative or missing P/E is not shown; losses come through as EPS.
k = stockKeyFacts({ summaryDetail: { trailingPE: { raw: -4 } }, defaultKeyStatistics: { trailingEps: { raw: -1.2 } } }, {}, now);
assert.equal(k.peTrailing, null);
assert.equal(k.eps, -1.2);

// Recent IPO: lockup 180 days after the first trading day.
k = stockKeyFacts({}, { firstTradeDate: sec('2026-09-15') }, now);
assert.equal(k.ipoDate, '2026-09-15');
assert.equal(k.lockupDate, new Date((sec('2026-09-15') + LOCKUP_DAYS * 86400) * 1000).toISOString().slice(0, 10));
// Falls back to the quote type module.
k = stockKeyFacts({ quoteType: { firstTradeDateEpochUtc: sec('2026-07-01') } }, {}, now);
assert.ok(k.lockupDate);
// Lockup ended within 90 days still shows; longer ago does not.
k = stockKeyFacts({}, { firstTradeDate: sec('2026-04-01') }, now);
assert.ok(k.lockupDate && k.lockupDate < '2026-11-30');
k = stockKeyFacts({}, { firstTradeDate: sec('2025-12-01') }, now);
assert.equal(k.lockupDate, null);

// Empty summary never throws.
k = stockKeyFacts({}, null, now);
assert.equal(k.earningsDate, null);
assert.equal(k.peTrailing, null);

console.log('keyfacts: ok');

// Confirmed with a time: 4:00 PM New York is after the close, 7:30 AM before the open.
{
  const now2 = Date.parse('2026-11-24T15:00:00Z');
  const at = (iso) => ({ calendarEvents: { earnings: { earningsDate: [{ raw: Date.parse(iso) / 1000 }], isEarningsDateEstimate: false } } });
  assert.equal(stockKeyFacts(at('2027-01-28T21:00:00Z'), {}, now2).earningsSession, 'amc');
  assert.equal(stockKeyFacts(at('2027-01-28T12:30:00Z'), {}, now2).earningsSession, 'bmo');
  console.log('earnings session ok');
}
