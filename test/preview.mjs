// The redesign preview (src/preview.js): only /new is a preview, its links
// stay in it, and the live pages never load the new look.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isPreview, previewHref } from '../src/preview.js';

for (const p of ['/new', '/new/', '/new/yolo']) assert.equal(isPreview(p), true, p);
for (const p of ['/', '/news', '/yolo', '/api/news']) assert.equal(isPreview(p), false, p);

const links = { '/': '/new', '/#/desk': '/new#/desk', '/yolo': '/new/yolo', '/yolo?t=NVDA': '/new/yolo?t=NVDA', '#/desk': '#/desk', 'https://www.sec.gov/': 'https://www.sec.gov/' };
for (const [from, to] of Object.entries(links)) assert.equal(previewHref(from), to);

for (const page of ['index.html', 'yolo.html']) {
  const html = readFileSync(new URL(`../public/${page}`, import.meta.url), 'utf8');
  assert.ok(!/redesign\.|data-look/.test(html), `${page} must not load the redesign until it goes live`);
}
console.log('preview ok');
