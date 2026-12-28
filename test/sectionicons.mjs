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

for (const t of ['Holdings', 'All holdings', 'Fund profile', 'Company profile', 'Near term', 'Medium term', 'Long term', 'All 42 matching aristocrats', 'Breakout watch', 'Breakout watchlist', 'What is moving the market', 'Profit and loss calculator', 'What if I had invested?', 'Green right now', 'Chart and technicals', 'Smart money and institutional flow', 'Fundamentals and Wall Street consensus', 'How staying power works', 'How this page works']) assert.ok(styleFor(t).known, t);

for (const [re, icon, tone] of RULES) {
  assert.ok(!iconSvg(icon).includes('undefined'), `${re} has no icon ${icon}`);
  assert.ok(['blue', 'violet', 'cyan', 'magenta', 'slate'].includes(tone), `${re} tone ${tone}`);
}
console.log('section icons ok');
