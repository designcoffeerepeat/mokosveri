// Offline test for the paper trading lights, and the check that every part of
// the site is wired into them. Run: node test/tradecheck.mjs
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { FEEDS, READERS, FAMILIES, NOT_USED, TIMES, gather, readAll, evidence } from '../public/tradesignals.js';
import { checkTrade, quoteFor, dayFor, rules, spread } from '../public/tradecheck.js';
import { optValue } from '../public/simcommon.js';

const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
for (const f of ['public/tradesignals.js', 'public/tradecheck.js', 'CLAUDE.md']) assert.ok(!read(f).includes(String.fromCharCode(0x2014)), `${f} has no em dash`);

// --- everything on the site is either read by the lights or left out on purpose
const files = ['', 'sim/'].flatMap((d) => readdirSync(new URL(`../src/${d}`, import.meta.url)).filter((f) => f.endsWith('.js')).map((f) => `src/${d}${f}`));
const code = files.map(read).join('\n');
const routes = new Set([...code.matchAll(/['`]\/api\/([a-z0-9]+)/gi)].map((m) => m[1]));
for (const m of code.matchAll(/\^\\\/api\\\/(\(([^)]*)\)|[a-z0-9]+)/gi)) for (const r of (m[2] || m[1]).split('|')) routes.add(r.replace(/\\.*/, ''));
assert.ok(routes.size > 25 && routes.has('analyze') && routes.has('radar'), 'the scan found the routes');
const used = new Set([...Object.values(FEEDS)].filter((f) => f.url).map((f) => f.url('AAA').split('/')[2].split('?')[0]));
for (const r of routes) assert.ok(used.has(r) !== !!NOT_USED[r], `/api/${r} is new: read it in public/tradesignals.js (FEEDS and READERS) or name it in NOT_USED with the reason`);
for (const p of code.match(/outlook\\\/\[\^\/\]\+\\\/\(([a-z|]+)\)/)[1].split('|')) assert.ok(FEEDS[p] && FEEDS[p].url('AAA') === `/api/outlook/AAA/${p}`, `outlook part ${p} is read`);
for (const id of Object.keys(FEEDS)) assert.ok(READERS.some((r) => r.feed === id) || id === 'likely', `${id} has a reader`);
for (const r of READERS) assert.ok(FEEDS[r.feed] && FAMILIES[r.family], `${r.id} is complete`);
for (const t of TIMES) assert.ok(Math.abs(Object.values(FAMILIES).reduce((s, f) => s + f[t.id], 0) - 1) < 1e-9, `${t.id} weights add up to 1`);

// --- gathering: a failure is named and never stops the rest
{
  const seen = [];
  const g = await gather('AAA', async (u) => {
    if (u.includes('/farflow/')) throw new Error('down');
    return u.includes('/desk/') ? { error: 'later' } : { url: u };
  }, (n, of) => seen.push([n, of]));
  assert.ok(g.failed.includes('farflow') && g.failed.includes('desk') && g.data.analysis);
  assert.equal(seen.pop().join(), [Object.keys(FEEDS).length, Object.keys(FEEDS).length].join());
}
// Odd shapes give no readings instead of an error.
for (const x of [{}, { components: null, picks: null, checks: null }, []]) assert.ok(Array.isArray(readAll('AAA', Object.fromEntries(Object.keys(FEEDS).map((k) => [k, x])))));

// --- a chart pattern alone never moves a light
{
  const r = readAll('AAA', { analysis: { chartRead: { support: { price: 90 }, resistance: { price: 110 }, pattern: { status: 'confirmed', dir: 'up' } } } });
  assert.ok(r.length && r.every((x) => x.dir == null));
  assert.equal(evidence(r, 'short').coverage, 0);
}

// --- one kind of evidence counts once, however many repeat it
const NOW = Date.parse('2026-12-28T15:00:00Z');
const one = [{ family: 'trend', at: ['short'], dir: 1, text: 'a' }, { family: 'mood', at: ['short'], dir: -1, text: 'b' }];
assert.equal(evidence(one, 'short').lean.toFixed(4), evidence([...one, ...Array(9).fill(one[0])], 'short').lean.toFixed(4));

// --- lights
const comp = (score) => ['technical', 'insider', 'news', 'social', 'positioning', 'congress'].map((key) => ({ key, label: key, score, confidence: 1, signals: [{ text: `${key} says so`, impact: score }] }));
const odds = { iv: 0.3, basis: 'options' };
const world = (dir, x = {}) => ({
  analysis: { components: comp(dir * 0.6), ...x.analysis }, desk: { signal: { pillars: ['technicals', 'smart', 'fundamentals', 'sentiment'].map((id) => ({ id, label: id, hasData: true, points: 12.5 + dir * 8, neutral: 12.5, items: [] })) } },
  likely: { odds: { weeks: odds, near: odds, long: odds } }, ...x.data,
});
const exp = (days) => Math.floor(NOW / 864e5) * 86400 + days * 86400;
const Q = (px, w = 0.02) => ({ px, bid: px * (1 - w), ask: px * (1 + w), last: px, mark: px });
const opt = (action, type, strike, days, x = {}) => ({ trade: { kind: 'option', ticker: 'AAA', action, type, strike, exp: exp(days), qty: 1, otype: 'market', tif: 'day' }, quote: Q(optValue(type, 100, strike, (days + 0.25) / 365, x.iv || 0.3), x.w), ...x });
const stock = (action) => ({ trade: { kind: 'stock', ticker: 'AAA', action, qty: 10, otype: 'market', tif: 'day' }, quote: Q(100, 0) });
const run = (dir, t, x) => checkTrade({ spot: 100, now: NOW, data: world(dir, x), ...t });
const L = (r) => TIMES.map((t) => r.lights[t.id].light).join(' ');

assert.equal(L(run(1, stock('buy'))), 'green green green');
assert.equal(L(run(-1, stock('buy'))), 'red red red');
assert.equal(L(run(0, stock('buy'))), 'yellow yellow yellow');
assert.equal(L(run(-1, stock('sell'))), 'green green green', 'selling a weak stock is right');
assert.equal(L(run(1, stock('sell'))), 'red red red');
// It judges the trade: a put on a weak stock can be green, and a call there is red.
const put = run(-1, opt('bto', 'P', 100, 180));
assert.ok(['green', 'yellow'].includes(put.lights.mid.light) && L(run(-1, opt('bto', 'C', 100, 180))).startsWith('red red'));
assert.ok(put.lights.mid.win > run(1, opt('bto', 'P', 100, 180)).lights.mid.win);
// Time frames past the expiration end instead of guessing.
const weekly = run(1, opt('bto', 'C', 100, 18));
assert.deepEqual([weekly.lights.short.atExpiry, weekly.lights.mid.light, weekly.lights.long.light], [true, 'ended', 'ended']);
assert.equal(dayFor(TIMES[2], { kind: 'option', exp: exp(390) }, NOW), 365);
assert.equal(dayFor(TIMES[2], { kind: 'option', exp: exp(150) }, NOW), null);
// A far out of the money call on a strong stock is still a poor trade.
assert.notEqual(run(1, opt('bto', 'C', 150, 30)).lights.short.light, 'green');
assert.ok(run(1, opt('bto', 'C', 150, 30)).lights.short.win < 0.1);
// Uncovered calls: never green, and the risk comes first.
for (const d of [-1, 0, 1]) for (const k of [101, 120, 160]) assert.ok(!L(run(d, opt('sto', 'C', k, 40))).includes('green'));
assert.match(run(0, opt('sto', 'C', 110, 40)).notes[0].text, /not covered.*no limit/);
const cc = run(0, { ...opt('sto', 'C', 112, 40), account: { covered: true } });
assert.equal(cc.lights.short.light, 'green');
assert.ok(cc.style === 'sold' && !cc.notes.some((n) => /no limit/.test(n.text)));
// Closing a sold call flips the view: keeping a good one makes closing red.
assert.equal(run(0, { ...opt('btc', 'C', 112, 40), account: { covered: true } }).lights.short.light, 'red');
// Things that hold a green light back.
const green = opt('sto', 'P', 85, 40);
assert.equal(run(1, green).lights.short.light, 'green');
assert.equal(run(1, { ...green, quote: { ...green.quote, bid: green.quote.mark * 0.8, ask: green.quote.mark * 1.2 } }).lights.short.light, 'yellow', 'wide spread');
assert.equal(run(1, green, { analysis: { keyFacts: { earningsDate: '2027-01-05' } } }).lights.short.light, 'yellow', 'earnings next week');
assert.equal(run(1, green, { analysis: { keyFacts: { earningsDate: '2026-10-05' } } }).lights.short.light, 'green', 'an old report does not count');
assert.equal(checkTrade({ ...stock('buy'), spot: 100, now: NOW, data: { likely: world(0).likely, sentiment: { rating: { score: 90, label: 'Bullish' } } }, failed: ['analysis', 'desk'] }).lights.long.light, 'yellow', 'thin data never goes green');
{
  const r = checkTrade({ ...stock('buy'), spot: 100, now: NOW, data: {}, failed: ['analysis'] });
  assert.equal(L(r), 'none none none', 'no data, no light');
  assert.deepEqual(r.missing, ['Stock score']);
  assert.equal(L(run(1, { ...opt('bto', 'C', 100, 60), quote: {} })), 'none none ended', 'no option price, no light');
}
assert.equal(rules({ style: 'own', a: 0.5, win: 0.6, ev: 1, cover: 0.9, cautions: 1 }), 'yellow');
// With no lean the spread is fair: two in three inside the range.
const sp = spread(100, 0.3, 365, 0);
assert.ok(sp.lo > 70 && sp.lo < 78 && sp.hi > 128 && sp.hi < 138);
// Market orders are figured at the side of the quote they would really get.
assert.equal(quoteFor({ kind: 'option', action: 'sto', type: 'C' }, { last: 100 }, { strike: 110, bid: 2, ask: 2.4, last: 9 }).px, 2);
assert.equal(quoteFor({ kind: 'stock', action: 'buy' }, { last: 100, bid: 99, ask: 101 }).px, 101);
for (const r of [put, cc, weekly]) assert.ok(!/undefined|NaN/.test(JSON.stringify([r.lights, r.notes])));
console.log(`Trade check: ${routes.size} routes covered, lights passed`);
