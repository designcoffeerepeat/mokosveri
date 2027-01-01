// Every section title on the site has its own icon and color. Run: node test/sectionicons.mjs
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { RULES, styleFor, iconSvg } from '../public/sectionicons.js';

const dir = new URL('../public/', import.meta.url);
const missing = [];
let seen = 0;
for (const f of readdirSync(dir).filter((n) => n.endsWith('.js') && n !== 'sectionicons.js')) {
  const src = readFileSync(new URL(f, dir), 'utf8');
  for (const m of src.matchAll(/<h[23][^>]*class="(?:section|rg-title)"[^>]*>([^<]*)/g)) {
    const title = m[1].trim();
    // Titles that start with a template value are covered by the list below.
    if (!title || title.startsWith('${')) continue;
    seen++;
    if (!styleFor(title).known) missing.push(`${f}: ${title}`);
  }
}
assert.ok(seen > 50, `only found ${seen} section titles`);
assert.deepEqual(missing, [], 'add these section titles to RULES in public/sectionicons.js');

for (const t of ['Holdings', 'All holdings', 'Fund profile', 'Company profile', 'Near term', 'Medium term', 'Long term', 'All 42 matching aristocrats', 'Breakout watch', 'Breakout watchlist', 'What is moving the market', 'What the market is buzzing about', 'Profit and loss calculator', 'What if I had invested?', 'Green right now', 'Chart and technicals', 'Smart money and institutional flow', 'Fundamentals and Wall Street consensus', 'How staying power works', 'How this page works']) assert.ok(styleFor(t).known, t);

for (const [re, icon, tone] of RULES) {
  assert.ok(!iconSvg(icon).includes('undefined'), `${re} has no icon ${icon}`);
  assert.ok(['blue', 'violet', 'cyan', 'magenta', 'slate'].includes(tone), `${re} tone ${tone}`);
}
// Page stylesheets must not restyle section titles: one shared style only.
// redesign.css is the site's look, one sheet for every page, so its one title
// style applies everywhere too. looktest-1.css and the like belong to the
// homepage tests, which the live page never loads (test/looktests.mjs checks).
for (const f of readdirSync(dir).filter((n) => n.endsWith('.css') && n !== 'sectionicons.css' && n !== 'redesign.css' && !/^looktest-\d\.css$/.test(n))) {
  for (const line of readFileSync(new URL(f, dir), 'utf8').split('\n')) {
    if (/(h2\.section|\.rg-title|\.bo-head h2|\.pp-head h2|\.lw-method h2|\.wi-head h2|\.ox-pl-h h3|\.desk h2)[^{]*\{[^}]*font/.test(line)) assert.fail(`${f} restyles section titles: ${line.trim().slice(0, 90)}`);
  }
}
console.log('section icons ok');
