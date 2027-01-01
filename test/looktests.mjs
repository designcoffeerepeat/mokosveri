// The homepage tests are the live page plus one script and one stylesheet.
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { TESTS, testOf, testHtml } from '../src/looktests.js';

const live = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
assert.ok(!live.includes('looktest'), 'the live homepage loads none of it');
assert.equal(testOf('/'), null);
assert.equal(testOf('/test-a'), null);
assert.equal(testOf('/test-99'), null);
for (const n of Object.keys(TESTS)) {
  assert.equal(testOf(`/test-${n}`), n);
  assert.ok(existsSync(new URL(`../public/looktest-${n}.css`, import.meta.url)));
  const html = testHtml(live, n);
  assert.match(html, new RegExp(`<html data-test="${n}" [^>]*data-look="new"`));
  assert.ok(html.indexOf('/looktest.js') < html.indexOf('rel="stylesheet"'), 'its script runs before the page scripts');
  assert.equal([...html.matchAll(/rel="stylesheet" href="([^"]+)"/g)].at(-1)[1], `/looktest-${n}.css`, 'its stylesheet wins');
  assert.match(html, /class="lt-bar"/);
  assert.match(html, /noindex/);
}
console.log('looktests ok');
