// Offline test for the AI strategies page: the math, each AI's rule, batched
// price loading, the insider query (Form 4 code P only) and the page HTML.
// Run: node test/aipicks.mjs
import assert from 'node:assert/strict';
import { rsi } from '../src/analysis/technicals.js';
import {
  rsiSeries, prep, statsAt, idxAt, replay, trackStats, BACKTEST_DAYS, BACKTEST_KEY, FOUR, closeCutoff, runAiPicksJob, AIPICKS_KEY, TRACK_START,
  smoothness, maxDrawdown, stats, grokRule, rsiRule, auroraRule, auroraSignals, AURORA_STOP, chatgptRule, geminiRule, claudeRule, runStrategies, overlap, loadCloses, insiderBuys, buildAiPicks,
  UNIVERSE, LARGE_CAPS, DRUGMAKERS, SECTOR_FUNDS, FETCH_PER_REQUEST, CLOSES_KEY,
} from '../src/aipicks.js';
import { aiPicksHtml, strategyCard, insiderCell, moneyHtml, balanceTile } from '../public/aipicks.js';

// Closes: n days compounding at `drift` with deterministic noise of size `noise`.
function series(n = 260, drift = 0.001, noise = 0.01, seed = 7, start = 100) {
  let s = seed, p = start;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647) - 0.5;
  const c = [];
  for (let i = 0; i < n; i++) c.push((p *= 1 + drift + rnd() * noise));
  return c;
}
const withTail = (c, tail) => [...c.slice(0, c.length - tail.length), ...tail.map((m) => c[c.length - tail.length - 1] * m)];

// Math.
const smooth = smoothness(series(260, 0.001, 0.002));
const rough = smoothness(series(260, 0.001, 0.06));
assert.ok(smooth.r2 > rough.r2, 'steady riser is smoother');
const line = smoothness(Array.from({ length: 252 }, (_, i) => 100 * Math.exp(0.001 * i)));
assert.ok(Math.abs(line.r2 - 1) < 1e-9 && Math.abs(line.annual - (Math.exp(0.252) - 1) * 100) < 1e-6);
assert.equal(smoothness([1, 2, 3]), null);
assert.equal(Math.round(maxDrawdown([100, 120, 90, 130])), -25);

// Build a stats map for a universe.
const mk = (spec) => new Map(Object.entries(spec).map(([t, c]) => [t, stats({ c })]));

// Grok: top 10 by smooth trend, falling stocks excluded.
{
  const spec = {};
  LARGE_CAPS.forEach((t, i) => (spec[t] = series(260, i < 12 ? 0.002 : -0.001, 0.004 + i * 0.001, i + 3)));
  const r = grokRule(mk(spec));
  assert.equal(r.holdings.length, 10);
  assert.ok(r.holdings.every((h) => h.weight === 10));
  assert.ok(r.holdings.every((h) => LARGE_CAPS.indexOf(h.ticker) < 12), 'only risers');
}

// RSI buyer: oversold in an uptrend only.
{
  const up = series(260, 0.002, 0.004, 5);
  const dip = withTail(up, [0.99, 0.975, 0.96, 0.95, 0.94, 0.93, 0.925, 0.92, 0.915, 0.91, 0.905, 0.9, 0.895, 0.89, 0.885]);
  const downtrend = withTail(series(260, -0.002, 0.004, 9), [0.99, 0.98, 0.97, 0.96, 0.95, 0.94, 0.93, 0.92, 0.91, 0.9, 0.89, 0.88, 0.87, 0.86, 0.85]);
  const S = mk({ AAPL: dip, MSFT: up, NVDA: downtrend });
  assert.ok(S.get('AAPL').rsi < 35 && S.get('AAPL').vs200 > 0);
  const r = rsiRule(S, ['AAPL', 'MSFT', 'NVDA']);
  assert.deepEqual(r.holdings.map((h) => h.ticker), ['AAPL']);
  assert.equal(r.cash, 80);
  assert.ok(!r.watch.some((w) => w.ticker === 'NVDA'), 'below 200 day never qualifies');
  const none = rsiRule(mk({ MSFT: up }), ['MSFT']);
  // Aurora-R1: uptrend (above the 50 day) with a dip below the 20 day buys;
  // a stock above its 20 day is only watched; a downtrend never qualifies.
  const adip = withTail(up, [0.995, 0.985, 0.98]);
  const SA = mk({ AAPL: adip, MSFT: up, NVDA: series(300, -0.002, 0.004, 9) });
  assert.ok(SA.get('AAPL').vs20 < 0 && SA.get('AAPL').vs50 > 0, 'AAPL is a pullback in an uptrend');
  const ar = auroraRule(SA, ['AAPL', 'MSFT', 'NVDA']);
  assert.deepEqual(ar.holdings.map((h) => h.ticker), ['AAPL']);
  assert.equal(ar.cash, 80);
  assert.equal(ar.cashTicker, 'SGOV');
  assert.ok(ar.watch.some((w) => w.ticker === 'MSFT') && !ar.watch.some((w) => w.ticker === 'NVDA'));
  assert.deepEqual(auroraSignals(SA, ['AAPL', 'MSFT', 'NVDA']).map((x) => x.t), ['AAPL']);
  assert.equal(none.holdings.length, 0);
  assert.equal(none.cash, 100);
}

// ChatGPT: three strongest sector funds above their 50 day; a slid fund goes to cash.
{
  const spec = {};
  Object.keys(SECTOR_FUNDS).forEach((t, i) => (spec[t] = series(260, 0.0005 + i * 0.0002, 0.004, i + 11)));
  // XLC (the strongest) breaks below its 50 day.
  spec.XLC = withTail(spec.XLC, Array.from({ length: 12 }, (_, i) => 1 - (i + 1) * 0.012));
  const r = chatgptRule(mk(spec));
  assert.equal(r.holdings.length, 3);
  assert.ok(!r.holdings.some((h) => h.ticker === 'XLC'));
  assert.equal(r.cash, 0);
  const allDown = {};
  Object.keys(SECTOR_FUNDS).forEach((t, i) => (allDown[t] = withTail(series(260, 0.001, 0.004, i + 2), Array.from({ length: 15 }, (_, k) => 1 - (k + 1) * 0.01))));
  allDown.XLV = series(260, 0.001, 0.003, 4);
  const r2 = chatgptRule(mk(allDown));
  assert.deepEqual(r2.holdings.map((h) => h.ticker), ['XLV']);
  assert.ok(Math.abs(r2.cash - 66.7) < 0.1, 'two thirds in cash');
}

// Gemini: five strongest drugmakers, sliding ones parked in T-bills.
{
  const spec = {};
  DRUGMAKERS.forEach((t, i) => (spec[t] = series(260, 0.002 - i * 0.0002, 0.003, i + 21)));
  spec.LLY = withTail(spec.LLY, Array.from({ length: 10 }, (_, i) => 1 - (i + 1) * 0.004));
  const S = mk(spec);
  const r = geminiRule(S);
  const five = DRUGMAKERS.map((t) => [t, S.get(t).ret6m]).sort((a, b) => b[1] - a[1]).slice(0, 5).map((x) => x[0]);
  const slid = five.filter((t) => S.get(t).vs50 <= 0);
  assert.equal(r.holdings.length, 5 - slid.length);
  assert.equal(r.cash, slid.length * 20);
  assert.equal(r.cashTicker, 'SGOV');
}

// Claude: stocks while SPY is above its 200 day, index only below it.
{
  const spec = { SPY: series(260, 0.001, 0.004, 3) };
  LARGE_CAPS.forEach((t, i) => (spec[t] = series(260, 0.0015, 0.004, i + 40)));
  const on = claudeRule(mk(spec));
  assert.equal(on.regime, 'stocks');
  assert.equal(on.holdings.length, 25);
  assert.ok(on.holdings.every((h) => h.weight === 4));
  spec.SPY = withTail(spec.SPY, Array.from({ length: 30 }, (_, i) => 1 - (i + 1) * 0.008));
  const off = claudeRule(mk(spec));
  assert.equal(off.regime, 'index');
  assert.deepEqual(off.holdings.map((h) => [h.ticker, h.weight]), [['SPY', 100]]);
  assert.match(off.status, /below its 200 day/);
}

// Batched price loading through one KV blob.
{
  const kv = new Map();
  const env = { CACHE: { get: async (k) => (kv.has(k) ? JSON.parse(kv.get(k)) : null), put: async (k, v) => kv.set(k, v) } };
  let calls = 0;
  const END = Date.parse('2026-12-02T21:00:00Z') / 1000;
  const fetcher = async (t) => ((calls += 1), { meta: { name: `${t} Inc` }, bars: series(500, 0.001, 0.01, t.length + 1).map((c, i, a) => ({ c, t: END - (a.length - 1 - i) * 86400 })) });
  const a = await loadCloses(env, UNIVERSE, 1e12, fetcher);
  assert.equal(calls, FETCH_PER_REQUEST);
  assert.equal(a.pending, UNIVERSE.length - FETCH_PER_REQUEST);
  let left = a.pending;
  while (left) left = (await loadCloses(env, UNIVERSE, 1e12, fetcher)).pending;
  assert.equal(Object.keys(JSON.parse(kv.get(CLOSES_KEY))).length, UNIVERSE.length);
  calls = 0;
  await loadCloses(env, UNIVERSE, 1e12 + 60e3, fetcher);
  assert.equal(calls, 0, 'fresh histories are not refetched');
  await loadCloses(env, UNIVERSE, 1e12 + 4 * 3600e3, fetcher);
  assert.equal(calls, FETCH_PER_REQUEST, 'stale ones are, in batches');

  // Whole build with a mock D1 for insider buys.
  let sql = '';
  env.DB = { prepare: (q) => ((sql = q), { bind: () => ({ all: async () => ({ results: [{ ticker: 'XLV', buys: 2, buyers: 1, value: 250000, plan_rows: 1, last: '2026-11-20' }] }) }) }) };
  const d = await buildAiPicks(env, { now: 1e12 + 4 * 3600e3 + 1, fetcher });
  assert.match(sql, /code = 'P'/);
  assert.match(sql, /price > 0 AND value > 0/);
  assert.equal(d.strategies.length, 6);
  assert.deepEqual([...new Set(d.strategies.map((s) => s.horizon))], ['near', 'medium', 'long']);
  assert.ok(d.market && d.market.price > 0);
  const html = aiPicksHtml(d);
  for (const label of ['Near term', 'Medium term', 'Long term', 'Grok', 'ChatGPT', 'Gemini', 'Claude', 'RSI buyer', 'Aurora-R1', 'In the experiment', 'In the Aurora-R1 article', 'nexustrade.io/blog/aurora-r1']) assert.ok(html.includes(label), label);
  assert.ok(html.includes('$10,000') || html.includes('$4,000'), 'dollar amounts of the $100k');
  assert.ok(d.track && d.track.start >= TRACK_START && d.track.end === '2026-12-02', 'track record from the start to the last close');
  assert.equal(d.track.days.length, d.strategies[0].track.nav.length);
  assert.ok(html.includes('What $100,000 became') && html.includes('$100,000 is now') && /Changed today|No changes today|No changes since/.test(html));
  // Past-year backtest: 253 replayed days, saved in KV, rendered as its own period.
  assert.ok(d.backtest && d.backtest.days.length === BACKTEST_DAYS + 1, 'one year backtest');
  assert.ok(d.backtest.start < d.track.start, 'backtest starts before the experiment');
  for (const id of FOUR) assert.equal(d.backtest.strategies[id].nav.length, d.backtest.days.length);
  assert.ok(kv.has(BACKTEST_KEY), 'backtest kept in KV');
  const yr = moneyHtml(d, 'year');
  assert.ok(yr.includes('Backtest:') && yr.includes('Past year (backtest)') && yr.includes('aria-selected="true" ') === false);
  assert.ok(moneyHtml(d, 'exp').includes('not the Reddit agents'), 'replays are labeled as not the post');
  // The four AIs lead; the extra rules sit apart and faint.
  const ex = moneyHtml(d, 'exp');
  assert.ok(ex.indexOf('Not one of the four AIs') > ex.indexOf('ChatGPT'));
  assert.match(ex, /ap-l-extra/);
  // A tile: $100,000 at +12.5% is $112,500.
  const tile = balanceTile('claude', 'Claude', { ret: 12.5, today: 1, maxDD: -3 }, 100000);
  assert.match(tile, /\$112,500/);
  assert.match(tile, /\+\$12,500/);
  // Visitors reuse the saved backtest instead of replaying a year again.
  const saved = JSON.parse(kv.get(BACKTEST_KEY));
  saved.marker = 'reused';
  kv.set(BACKTEST_KEY, JSON.stringify(saved));
  const d2 = await buildAiPicks(env, { now: 1e12 + 4 * 3600e3 + 2, fetcher });
  assert.equal(d2.backtest.marker, 'reused');

  // The after-close job refetches anything fetched before today's close and saves the page.
  calls = 0;
  const afterClose = Date.parse('2026-12-03T21:40:00Z');
  const j = await runAiPicksJob(env, { now: afterClose, fetcher });
  assert.equal(calls, FETCH_PER_REQUEST);
  assert.equal(j.staleLeft, UNIVERSE.length - FETCH_PER_REQUEST);
  assert.ok(kv.has(AIPICKS_KEY), 'page saved for visitors');
  left = j.staleLeft;
  while (left) left = (await runAiPicksJob(env, { now: afterClose + 60e3, fetcher })).staleLeft;
  assert.equal(closeCutoff(afterClose), Date.parse('2026-12-03T21:10:00Z'));
}

// Overlap and insider cell.
assert.deepEqual(overlap([{ model: 'A', holdings: [{ ticker: 'LLY' }, { ticker: 'SPY' }] }, { model: 'B', holdings: [{ ticker: 'LLY' }, { ticker: 'SPY' }] }]).map((o) => o.ticker), ['LLY']);
assert.match(insiderCell({ buys: 2, buyers: 1, value: 250000, plan10b5: true, last: '2026-11-20' }), /2 buys, \$250K.*10b5-1/);
assert.match(insiderCell(null), /None/);
// Escapes text.
assert.doesNotMatch(strategyCard({ id: 'x', model: '<i>', name: 'n', hold: 'h', rules: ['<script>'], status: 's', result: 'r', holdings: [], watch: [], cash: 0 }, 100000), /<script>|<i>/);
assert.equal(runStrategies({}).strategies.length, 6, 'runs with no data');

// Fast indicators match the plain ones.
{
  const c = series(300, 0.001, 0.03, 17);
  const rs = rsiSeries(c);
  for (const k of [14, 50, 299]) assert.ok(Math.abs(rs[k] - rsi(c.slice(0, k + 1))) < 1e-9, `rsi at ${k}`);
  const P = prep({ c });
  const a = statsAt(P, 299, true), b = stats({ c });
  for (const f of ['price', 'ret1m', 'ret6m', 'sma50', 'sma200', 'vs20', 'vs50', 'vs200']) assert.ok(Math.abs(a[f] - b[f]) < 1e-9, f);
  assert.ok(Math.abs(a.smooth.score - b.smooth.score) < 1e-9);
}

// Replay: Grok holds its list for 21 trading days, NAV follows the holdings,
// changes are logged, and the RSI buyer exits on time.
{
  const D0 = Math.floor(Date.parse(TRACK_START) / 864e5) - 300;
  const blob = {};
  const mkS = (drift, seed) => {
    const c = series(360, drift, 0.01, seed);
    return { c, d: c.map((_, i) => D0 + i) };
  };
  blob.SPY = mkS(0.0008, 1);
  LARGE_CAPS.forEach((t, i) => (blob[t] = mkS(i % 3 ? 0.001 : -0.0005, i + 50)));
  Object.keys(SECTOR_FUNDS).forEach((t, i) => (blob[t] = mkS(0.0005 + i * 0.0001, i + 90)));
  DRUGMAKERS.forEach((t, i) => (blob[t] = mkS(0.0007, i + 120)));
  blob.SGOV = mkS(0.0002, 3);
  const P = Object.fromEntries(Object.entries(blob).map(([t, v]) => [t, prep(v)]));
  const R = replay(P);
  assert.equal(R.days[0], TRACK_START);
  assert.equal(R.days.length, 360 - 300);
  for (const id of ['grok', 'rsi', 'aurora', 'chatgpt', 'gemini', 'claude']) assert.equal(R.nav[id].length, R.days.length);
  const grokDays = new Set(R.changes.grok.map((c) => R.days.indexOf(c.day)));
  for (const i of grokDays) assert.equal(i % 21, 0, 'Grok only trades on rebuy days');
  assert.equal(R.grokNext, 21 - ((R.days.length - 1) % 21));
  for (const p of R.rsiPos) assert.ok(p.daysHeld < 10);
  // Aurora-R1: at most five open positions, none below its stop today, and
  // every buy was a pullback (below the 20 day, above the 50 day) that day.
  assert.ok(R.auroraPos.length <= 5);
  const lastK = (t) => P[t].c.length - 1;
  for (const p of R.auroraPos) assert.ok(P[p.t].c[lastK(p.t)] >= p.entry * AURORA_STOP, `${p.t} above its stop`);
  for (const ch of R.changes.aurora) for (const t of ch.buys) {
    const s = statsAt(P[t], idxAt(P[t], Math.floor(Date.parse(ch.day) / 864e5)));
    assert.ok(s.vs20 < 0 && s.vs50 > 0, `${t} bought on a pullback ${ch.day}`);
  }
  assert.ok(R.changes.aurora.length > 0, 'Aurora-R1 traded in the replay');
  // NAV check for one day by hand (ChatGPT holds funds equal weight plus cash).
  const t = trackStats([100, 110, 99]);
  assert.equal(t.ret, -1);
  assert.equal(t.maxDD, -10);
  assert.equal(t.worstDay, -10);
  // SPY line starts at 100.
  assert.equal(R.spy[0], 100);
}
console.log('aipicks: ok');
