// Both pages load the site's look: its script before anything paints, its
// stylesheet after every other one, so it wins.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

for (const page of ['index.html', 'yolo.html']) {
  const html = readFileSync(new URL(`../public/${page}`, import.meta.url), 'utf8');
  assert.match(html, /<html[^>]* data-look="new"/, `${page} turns the look on`);
  assert.ok(html.indexOf('/redesign.js') > 0 && html.indexOf('/redesign.js') < html.indexOf('rel="stylesheet"'), `${page} sets the theme first`);
  const sheets = [...html.matchAll(/<link rel="stylesheet" href="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(sheets.at(-1), '/redesign.css', `${page} loads redesign.css last`);
}
console.log('look ok');
