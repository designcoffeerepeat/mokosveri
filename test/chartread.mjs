// Offline test for the chart read: patterns drawn by hand are found, the rules
// that keep false ones out hold, and the score is left alone.
// Run: node test/chartread.mjs
import assert from 'node:assert/strict';
import { chartRead, finishedBars, swings } from '../src/analysis/chartread.js';
import { chartReadHtml, leadLine, simpleRead } from '../public/chartread.js';
import { readLines } from '../public/chart.js';
import { buildPlainFacts } from '../src/analysis/summary.js';

const T0 = Date.UTC(2026, 0, 5, 14, 30) / 1000;
// Straight legs through the given [bar, close] points, with a little wobble.
function draw(points, { vol = () => 1e6 } = {}) {
  const out = [];
  for (let k = 0; k + 1 < points.length; k++) {
    const [a, pa] = points[k];
    const [b, pb] = points[k + 1];
    for (let i = a; i < b; i++) out.push(pa + ((pb - pa) * (i - a)) / (b - a));
  }
  out.push(points[points.length - 1][1]);
  return out.map((c, i) => {
    const o = i ? out[i - 1] : c;
    return { t: T0 + i * 86400, o, h: Math.max(o, c) * 1.006, l: Math.min(o, c) * 0.994, c, v: vol(i) };
  });
}
const names = (r) => r.patterns.map((p) => `${p.name} ${p.status}`);

// ---------- head and shoulders ----------
const top = [[0, 60], [100, 100], [112, 90], [126, 112], [140, 90.5], [152, 101]];
{
  const forming = chartRead(draw([...top, [160, 93]]));
  assert.ok(names(forming).includes('Head and shoulders top forming'), names(forming).join());
  assert.equal(leadLine(forming), null, 'a shape still forming never leads the summary');

  const done = chartRead(draw([...top, [166, 85]]));
  const p = done.patterns[0];
  assert.equal(p.name, 'Head and shoulders top');
  assert.equal(p.status, 'confirmed');
  assert.ok(Math.abs(p.level - 90) < 2, `neckline near 90: ${p.level}`);
  assert.ok(p.target > 62 && p.target < 72, `head to neckline, taken down from the neckline: ${p.target}`);
  assert.equal(p.volumeOk, true, 'a downside break needs no volume');

  // Under the neckline, but by less than 3%: not a break.
  const poke = chartRead(draw([...top, [163, 88.8]]));
  assert.ok(!poke.patterns.some((q) => q.status === 'confirmed'), names(poke).join());
  // Broke, then closed back over the neckline: gone.
  const failed = chartRead(draw([...top, [166, 85], [174, 95]]));
  assert.ok(!failed.patterns.some((q) => q.name === 'Head and shoulders top'), names(failed).join());
}

// The same chart upside down is a bottom, and there volume matters.
{
  const bottom = [...top, [166, 85]].map(([i, p]) => [i, 8000 / p]);
  const quiet = chartRead(draw(bottom)).patterns[0];
  assert.equal(quiet.name, 'Head and shoulders bottom');
  assert.equal(quiet.volumeOk, false);
  assert.ok(/without the volume/.test(leadLine({ patterns: [quiet] })));
  const loud = chartRead(draw(bottom, { vol: (i) => (i >= 158 ? 3e6 : 1e6) })).patterns[0];
  assert.equal(loud.volumeOk, true);
  // No volume at all (some indices): say nothing about it.
  const none = chartRead(draw(bottom, { vol: () => 0 })).patterns[0];
  assert.equal(none.volumeOk, null);
  assert.equal(none.volume, null);
}

// ---------- double top: silent until the valley breaks ----------
{
  const base = [[0, 60], [100, 100], [115, 85], [135, 100]];
  assert.ok(!names(chartRead(draw([...base, [145, 90]]))).some((x) => /Double/.test(x)));
  const r = chartRead(draw([...base, [153, 80]]));
  assert.ok(names(r).includes('Double top confirmed'), names(r).join());
}

// ---------- triangle and rectangle ----------
{
  const asc = [[0, 60], [80, 100], [90, 84], [102, 100], [112, 89], [122, 100], [130, 94]];
  const r = chartRead(draw([...asc, [134, 98]]));
  assert.ok(names(r).includes('Ascending triangle forming'), names(r).join());
  const html = chartReadHtml(r);
  assert.ok(/Not broken yet/.test(html));
  const rect = chartRead(draw([[0, 60], [80, 100], [90, 88], [102, 100], [114, 88], [126, 100], [136, 88], [142, 95]]));
  assert.ok(names(rect).includes('Rectangle forming'), names(rect).join());
}

// ---------- trend, stop, and nothing forced ----------
{
  const up = chartRead(draw([[0, 50], [40, 70], [55, 62], [95, 85], [110, 75], [150, 100]]));
  assert.equal(up.trend.dir, 1);
  assert.ok(up.stop && !up.stop.hit && Math.abs(up.stop.price - 75 * 0.994 * 0.95) < 0.5, JSON.stringify(up.stop));
  const down = chartRead(draw([[0, 100], [40, 75], [55, 85], [95, 62], [110, 70], [150, 50]]));
  assert.equal(down.trend.dir, -1);
  assert.equal(down.stop, null, 'no stop for longs in a downtrend');
  const calm = chartRead(draw([[0, 100], [200, 101]]));
  assert.deepEqual(calm.patterns, []);
  assert.ok(/No clear pattern right now/.test(chartReadHtml(calm)));
  assert.equal(chartRead(draw([[0, 100], [60, 120]])), null, 'too little history');
  assert.ok(/Not enough trading history/.test(chartReadHtml(null)));
}

// ---------- today's unfinished session is left out ----------
{
  const bars = draw([[0, 100], [10, 110]]);
  const last = bars[10].t; // 9:30 AM New York
  assert.equal(finishedBars(bars, (last + 3 * 3600) * 1000).length, 10, 'midday');
  assert.equal(finishedBars(bars, (last + 7 * 3600) * 1000).length, 11, 'after the close');
  assert.equal(finishedBars(bars, (last + 86400) * 1000).length, 11, 'next day');
}

// ---------- chart lines ----------
{
  const bars = draw([...top, [166, 85]]);
  const r = chartRead(bars);
  const l = readLines(r, bars.slice(130));
  const pat = l.find((x) => x.kind === 'pat');
  assert.equal(pat.a, 0, 'a line that starts off screen is cut at the edge');
  assert.ok(Math.abs(pat.pa - 90) < 1.5);
  assert.deepEqual(readLines(null, bars), []);
}

// ---------- plain English ----------
{
  const say = (r) => simpleRead(r).map((x) => x.join(' ')).join(' ');
  const bad = say(chartRead(draw([...top, [166, 85]])));
  assert.ok(/a bad sign/.test(bad) && /had been holding it up/.test(bad), bad);
  assert.ok(/coin flip/.test(bad));
  const good = say(chartRead(draw([...top, [166, 85]].map(([i, p]) => [i, 8000 / p]))));
  assert.ok(/a good sign/.test(good) && /not much trading backed it up/.test(good), good);
  const calm = say(chartRead(draw([[0, 100], [200, 101]])));
  assert.ok(/Nothing on the chart stands out/.test(calm), calm);
  for (const x of [bad, good, calm]) assert.ok(!/neckline|resistance|support|pattern|breakout|NaN|undefined|null|[\u2013\u2014]/i.test(x), x);
}

// ---------- the summary ----------
{
  const r = chartRead(draw([...top, [166, 85]]));
  const f = buildPlainFacts({ ticker: 'ACME', type: 'Stock', technicals: {}, chartRead: r, score: 10 });
  assert.ok(/^Head and shoulders top broke down/.test(f.watch[0]), f.watch[0]);
  assert.ok(!f.bad.concat(f.good).some((x) => /shoulders/.test(x)));
  assert.ok(!/[\u2013\u2014]|NaN|undefined|Infinity/.test(chartReadHtml(r) + f.watch.join()));
}

// Swings alternate, starting from the first bar, and wait for price to turn.
{
  const x = [1, 2, 3, 4, 3, 2, 3, 4, 5, 4];
  const { piv, last } = swings(x, x, 1.5);
  assert.deepEqual(piv.map((p) => p.k + p.i), ['L0', 'H3', 'L5']);
  assert.equal(last.k + last.i, 'H8');
}
console.log('chartread ok');
