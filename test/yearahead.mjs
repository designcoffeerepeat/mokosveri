// The Year-ahead outlook: every edition passes its checks, the checks catch
// mistakes, and the page and scoreboard work. Run: node test/yearahead.mjs
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { check, sha } from '../scripts/yearahead.mjs';
import { statsOf, agreementOf, pageHtml, book, claimPanel, metricPanel, scoreOf, scoreHtml } from '../public/yearahead.js';
import { READERS, FEEDS } from '../public/tradesignals.js';

const load = (f) => JSON.parse(readFileSync(new URL(`../public/year-ahead/${f}`, import.meta.url), 'utf8'));
const { editions } = load('index.json');
assert.deepEqual(editions.map((x) => x.year), editions.map((x) => x.year).sort((a, b) => b - a), 'newest edition first');
for (const x of editions) {
  assert.ok(existsSync(new URL(`../public/year-ahead/${x.year}.json`, import.meta.url)), `${x.year} exists`);
  const d = load(`${x.year}.json`);
  assert.deepEqual([d.year, d.status], [x.year, x.status], 'index.json matches the edition');
  assert.deepEqual(check(d), [], `${x.year} passes`);
}

// --- each kind of mistake is caught
const base = load('2027.json');
const quote = 'the S&P 500 reaches 8,700 by the end of 2027';
assert.deepEqual(check(base, { texts: {}, quotes: Object.fromEntries(base.claims.map((c) => [c.id, null])) }).filter((x) => !x.endsWith('no quote on file')), []);
const caught = (name, change, re, opt) => {
  const d = structuredClone(base);
  change(d);
  assert.ok(check(d, opt).some((x) => re.test(x)), `${name}: ${check(d, opt)[0] || 'missed'}`);
};
const claim = (d, id) => d.claims.find((c) => c.id === `claim-${id}`);
caught('changed figure', (d) => { claim(d, 'ms-spx').value = 8900; }, /not in our wording/);
caught('changed quote', () => {}, /quote has changed/, { quotes: { 'claim-ms-spx': `${quote} or more` } });
caught('quote not in the source', () => {}, /not in the source/, { quotes: { 'claim-ms-spx': quote }, texts: { 'src-ms': 'something else' } });
caught('changed source', () => {}, /saved text has changed/, { texts: { 'src-ms': 'something else' } });
caught('typed number', (d) => { d.ideas[0].thesis = 'Up 20 percent.'; }, /typed number/);
caught('unknown claim in text', (d) => { d.ideas[0].thesis = '{{claim-nobody}}'; }, /unknown claim/);
caught('wrong middle', (d) => { d.consensus[0].stats.median += 50; }, /does not match/);
caught('old target counted', (d) => { d.consensus[0].claimIds.push('claim-jpm-spx-old'); }, /replaced by a newer one/);
caught('desk left out', (d) => { d.consensus[0].claimIds.pop(); }, /left out/);
caught('desk twice', (d) => { d.claims.push({ ...claim(d, 'ms-spx'), id: 'claim-twice' }); d.consensus[0].claimIds.push('claim-twice'); }, /counted twice/);
caught('twelve month target', (d) => { claim(d, 'ms-spx').horizon.kind = 'twelve-month'; }, /not comparable/);
caught('blog source', (d) => { d.sources.find((s) => s.id === 'src-ms').grade = 'C'; }, /grade C/);
caught('late forecast', (d) => { claim(d, 'ms-spx').madeAt = '2027-01-05'; }, /after the cutoff/);
caught('too few firms', (d) => { d.ideas[0].supportClaimIds = ['claim-jpm-chips', 'claim-jpmam-chips', 'claim-ubs-chips']; }, /fewer than three firms/);
caught('too crowded', (d) => { d.ideas[1].againstClaimIds.pop(); d.ideas[1].crowding.desksWithAView -= 1; }, /too crowded/);
caught('nobody against', (d) => { d.ideas[0].againstClaimIds = []; }, /nobody argues/);
caught('six ideas', (d) => { d.ideas = Array(6).fill(d.ideas[0]); }, /more than five/);
caught('published without a review', (d) => { d.status = 'published'; d.review = null; }, /no review/);
caught('em dash', (d) => { d.noise[0].theme = `a ${String.fromCharCode(0x2014)} b`; }, /em dash/);
assert.equal(sha('a').length, 64);

// --- the math
const c = (value, low = null, high = null) => ({ value, low, high });
assert.deepEqual(statsOf([c(1), c(null, 2, 4), c(8), c(9)]), { n: 4, median: 5.5, low: 1, high: 9 });
assert.equal(statsOf([c(1), c(2)]), null);
assert.equal(agreementOf('us10y', [c(4.5), c(4.6), c(4.7), c(4.8)]), 'tight');
assert.equal(agreementOf('us10y', [c(3), c(4), c(5), c(6)]), 'split');
assert.equal(agreementOf('us10y', [c(3)]), 'too-few');

// --- the page
const b = book(base);
const html = pageHtml(base, editions);
for (const t of ['Consensus', 'Shortlist', 'Where they disagree', 'What to ignore', 'Scoreboard', 'Sources']) assert.ok(html.includes(`<h2 class="section">${t}`), t);
const everything = html + base.claims.map((x) => claimPanel(b, x.id)).join('') + base.consensus.map((m) => metricPanel(b, m.metric)).join('');
assert.ok(!/undefined|NaN|\{\{|\u2014/.test(everything), 'no holes in the page');
for (const [, id] of html.matchAll(/data-claim="([^"]+)"/g)) assert.ok(b.claims.has(id), id);
for (const [, t] of html.matchAll(/data-term="([^"]+)"/g)) assert.ok(base.glossary.some((g) => g.term === t.replace('&amp;', '&')), `${t} is explained`);
assert.ok(pageHtml({ ...base, status: 'draft' }, editions).includes('class="ya-draft"') && !pageHtml({ ...base, status: 'published' }, editions).includes('class="ya-draft"'));
assert.ok(claimPanel(b, 'claim-jpm-spx').includes('8,200') && claimPanel(b, 'claim-jpm-spx-old').includes('now 7,700'), 'a changed target shows both figures');

// --- the scoreboard
const bar = (on, x) => ({ t: Date.parse(`${on}T14:30:00Z`) / 1000, c: x });
const bars = {
  '^GSPC': [bar('2026-12-31', 7500), bar('2027-06-30', 8000)], SPY: [bar('2026-12-31', 700), bar('2027-02-10', 710), bar('2027-06-30', 770)],
  SMH: [bar('2026-12-31', 450), bar('2027-02-10', 399), bar('2027-06-30', 540)], IEI: [bar('2026-12-31', 114), bar('2027-06-30', 115)], RSP: [bar('2026-12-31', 210), bar('2027-02-10', 211), bar('2027-06-30', 220)],
};
const before = scoreOf(base, bars, '2026-12-29');
assert.ok(!before.live && before.ideas.every((x) => x.ret == null && !x.wrongOn), 'nothing is scored before the start');
const fin = { ...base, startLevel: { ...base.startLevel, value: 7500, date: '2026-12-31', final: true } };
const auto = scoreOf(base, bars, '2027-07-01');
assert.deepEqual([auto.live, auto.start, auto.now], [true, 7500, 8000], 'the start is read from the last close of the old year');
assert.ok(!scoreOf(base, {}, '2027-07-01').live, 'no prices, no score');
const mid = scoreOf(fin, bars, '2027-07-01');
const got = Object.fromEntries(mid.ideas.map((x) => [x.ticker, x]));
assert.equal(got.SMH.ret.toFixed(1), '20.0');
assert.equal(got.SMH.edge.toFixed(1), '10.0');
assert.deepEqual([got.SMH.wrongOn, got.SMH.done, got.IEI.wrongOn, got.RSP.wrongOn, got.RSP.done], ['2027-02-10', true, null, null, false]);
assert.equal(mid.targets[0].gap.toFixed(1), '12.5');
for (const s of [before, auto, scoreOf(base, {}, '2027-07-01'), mid, scoreOf(fin, {}, '2027-07-01'), scoreOf(fin, bars, '2028-02-01')]) assert.ok(!/undefined|NaN/.test(scoreHtml(b, s)));

// --- the trade check shows it, never counts it, and never reads a draft
const read = READERS.find((r) => r.id === 'yearahead').read;
const said = read(base, { ticker: base.ideas[0].instruments[0].ticker });
assert.ok(said.length === 1 && said[0].dir == null && !read(base, { ticker: 'AAA' }).length);
const feed = (status) => FEEDS.yearahead.load('SMH', async (u) => (u.endsWith('index.json') ? { editions: [{ year: 2027, status }] } : base));
assert.deepEqual([await feed('draft'), (await feed('published')).year], [{}, 2027]);
console.log('year-ahead ok');
