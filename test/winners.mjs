// Offline test for Lasting winners: staying power, streaks, windows, the
// fell off list and the page HTML.
// Run: node test/winners.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { leaderboard, stayingPower, tier, needHits, dayStatements } from '../src/winners.js';
import { winnersHtml, stripHtml, trendHtml } from '../public/winners.js';

for (const f of ['src/winners.js', 'public/winners.js', 'public/winners.css', 'migrations/0012_pick_days.sql']) assert.ok(!readFileSync(new URL('../' + f, import.meta.url), 'utf8').includes('—'), `${f} has no em dash`);

// 60 weekdays ending on a Friday, newest last.
const days = [];
for (let d = new Date('2026-11-27T12:00:00Z'); days.length < 60; d = new Date(d - 864e5)) if (![0, 6].includes(d.getUTCDay())) days.unshift(d.toISOString().slice(0, 10));
const rows = [];
const put = (ticker, idxs, score = 50, grade = 'B') => idxs.forEach((i, k) => rows.push({ day: days[i], ticker, score: score + (k % 3), grade, price: 10 + k * 0.1, name: `${ticker} Inc` }));
const range = (a, b) => Array.from({ length: b - a }, (_, i) => a + i);
put('LONG', range(0, 60), 60, 'A'); // every day
put('NEW', range(57, 60), 70, 'A'); // just arrived
put('CHOP', range(0, 60).filter((i) => i % 2 === 0), 45, 'C'); // every other day, on today (59 is odd... adjust below)
put('GONE', range(20, 50), 55, 'B'); // long run, left 10 days ago
put('ONCE', [30], 80, 'A'); // one day wonder
rows.push({ day: '2026-11-28', ticker: 'WKND', score: 90, grade: 'A', price: 1, name: '' }); // Saturday row is ignored

const b = leaderboard(rows);
assert.equal(b.days, 60);
assert.deepEqual(b.windows, { d5: 5, d20: 20, d60: 60 });
assert.equal(b.latest, '2026-11-27');
const by = Object.fromEntries(b.winners.map((w) => [w.ticker, w]));
assert.ok(by.LONG, 'daily name is ranked');
assert.equal(b.winners[0].ticker, 'LONG', 'longest runner ranks first');
assert.equal(by.LONG.streak, 60);
assert.equal(by.LONG.h20, 20);
assert.equal(by.LONG.tier, 'Core');
assert.equal(by.LONG.strip.length, 20);
assert.ok(by.LONG.strip.every(Boolean));
assert.ok(by.LONG.ret > 0);
assert.ok(!by.NEW, 'three days is not enough to be ranked');
assert.ok(!by.ONCE, 'one day wonder is not ranked');
assert.ok(!by.WKND, 'weekend rows are ignored');
// CHOP is on even indexes; 58 is the last, so it was seen one build ago.
assert.ok(by.CHOP, 'on half the days and seen recently');
assert.equal(by.CHOP.streak, 0);
assert.equal(by.CHOP.h20, 10);
assert.equal(by.CHOP.tier, 'Steady');
assert.ok(by.CHOP.staying < by.LONG.staying);
assert.ok(!by.GONE, 'names off the list are not ranked');
assert.deepEqual(b.fellOff.map((r) => r.ticker), ['GONE']);
assert.equal(b.fellOff[0].bestStreak, 30);

// Short history lowers the bar.
assert.equal(needHits(20), 5);
assert.equal(needHits(3), 2);
const short = leaderboard(rows.filter((r) => r.day >= days[57]));
assert.equal(short.days, 3);
assert.deepEqual(short.winners.map((w) => w.ticker).sort(), ['LONG', 'NEW']);

// Staying power bounds.
assert.equal(stayingPower({ h20: 20, d20: 20, h60: 60, d60: 60, streak: 30, avgScore: 90 }), 100);
assert.equal(stayingPower({ h20: 0, d20: 20, h60: 0, d60: 60, streak: 0, avgScore: 20 }), 0);
assert.equal(tier({ rate20: 0.3, streak: 2 }), 'Emerging');

// Empty history.
const e = leaderboard([]);
assert.equal(e.days, 0);
assert.deepEqual(e.winners, []);
assert.ok(winnersHtml(e, 'Breakout watch').includes('No list days on record yet'));

// Day log statements: weekdays only, one per pick.
const calls = [];
const env = { DB: { prepare: (sql) => ({ bind: (...a) => (calls.push([sql, a]), { sql, a }) }) } };
assert.equal(dayStatements(env, [{ ticker: 'X', score: 50, price: 3, reliability: { grade: 'B' } }], '2026-11-27', 'breakout').length, 1);
assert.match(calls[0][0], /ON CONFLICT/);
assert.deepEqual(calls[0][1], ['breakout', '2026-11-27', 'X', 50, 'B', 3, null]);
assert.equal(dayStatements(env, [{ ticker: 'X' }], '2026-11-28', 'breakout').length, 0, 'no log on Saturday');

// Page HTML.
const html = winnersHtml(b, 'Breakout watch');
assert.ok(html.includes('LONG'));
assert.ok(html.includes('Recently fell off'));
assert.ok(html.includes('Staying power'));
assert.ok(!html.includes('—'));
assert.equal((stripHtml([true, false, true]).match(/class="on"/g) || []).length, 2);
assert.ok(trendHtml(5).includes('Rising'));
assert.ok(trendHtml(-5).includes('Fading'));
assert.ok(trendHtml(1).includes('Steady'));
console.log('winners: ok');
