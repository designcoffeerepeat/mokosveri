// Offline test for the Congress scorecard: the copyability score, price
// lookups, exits, the Capitol Trades mapper, the page helpers and (when
// node:sqlite is available) a full run against an in-memory D1 stand-in.
// Run: node test/scorecard.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { copyScore, priceOn, priceTicker, fromCapitolTrades, seriesFrom, runCongressBoard, readBoard, writeCap, bucketValidation, BOARD_EVERY_MS, BOARD_KEY, RUN_KEY } from '../src/congressboard.js';
import { filterMembers, sortMembers, tableHtml, freshState, coverageNote, pctFmt, verdict, checkHtml } from '../public/scorecard.js';

for (const f of ['src/congressboard.js', 'public/scorecard.js', 'migrations/0006_congress_scorecard.sql', 'public/trades.css']) assert.ok(!readFileSync(new URL('../' + f, import.meta.url), 'utf8').includes('—'), `${f} has no em dash`);

// ---------- score: the guide's examples ----------
const base = { buys: 40, spy: 66, spyD: 66, sameShare: 0, delay: 25 };
assert.equal(copyScore({ ...base, roi: 336.4, roiD: 67.5 }).score, 1, 'huge gap: avoid');
assert.equal(copyScore({ ...base, roi: 137.7, roiD: 138.6 }).score, 5, 'no gap');
assert.equal(copyScore({ ...base, roi: 231.8, roiD: 279.5 }).score, 5, 'delay-adjusted better is fine');
assert.equal(copyScore({ ...base, roi: 242.7, roiD: 182.3 }).score, 4, 'gap but still strong after the delay');
assert.equal(copyScore({ ...base, roi: 242.7, roiD: 182.3, sameShare: 0.3 }).score, 2, 'same-day filers capped at 2');
assert.equal(copyScore({ ...base, roi: 137.7, roiD: 138.6, delay: 60 }).score, 4, 'late filers lose a step');
assert.equal(copyScore({ ...base, buys: 3, roi: 10, roiD: 10 }), null, 'too few buys');
assert.equal(copyScore({ ...base, roi: 5, roiD: 2, spy: 8, spyD: 8 }).score, 3, 'small returns use a 10 point floor');
assert.ok(copyScore({ ...base, roi: 336.4, roiD: 67.5 }).why[0].includes('loses 268.9 points'));
for (let s = 1; s <= 5; s++) assert.ok(!/—/.test(JSON.stringify(copyScore({ ...base, roi: 100, roiD: 100 - s * 15, sameShare: s / 10, delay: 30 + s * 5 }))));

// ---------- prices ----------
const px = { d: ['2024-01-02', '2024-01-03', '2024-01-05', '2024-01-08'], c: [10, 11, 12, 13] };
assert.equal(priceOn(px, '2024-01-01'), null, 'before listing');
assert.equal(priceOn(px, '2024-01-02'), 10);
assert.equal(priceOn(px, '2024-01-04'), 12, 'holiday rolls to the next trading day');
assert.equal(priceOn(px, '2024-01-06'), 13, 'weekend rolls forward');
assert.equal(priceOn(px, '2024-02-01'), 13, 'after the end uses the last close');
const s = seriesFrom({ timestamp: [1704205800, 1704292200, 1704378600], indicators: { quote: [{ close: [10, null, 12] }] }, meta: { gmtoffset: -18000, regularMarketPrice: 12.5 } });
assert.deepEqual(s.d, ['2024-01-02', '2024-01-04']);
assert.equal(s.last, 12.5);

// Buys closed by the member's next sale; the follower trades on disclosure dates.
const spy = { d: px.d, c: [100, 101, 102, 103] };
const priced = priceTicker(
  [
    { k: 'b1', mkey: 'a', type: 'buy', tx_date: '2024-01-02', filed_date: '2024-01-03' },
    { k: 's1', mkey: 'a', type: 'sell', tx_date: '2024-01-05', filed_date: '2024-01-08' },
    { k: 'b2', mkey: 'b', type: 'buy', tx_date: '2024-01-02', filed_date: '2024-01-05' },
    { k: 'b3', mkey: 'c', type: 'buy', tx_date: '2024-01-02', filed_date: '2024-01-08' },
    { k: 's3', mkey: 'c', type: 'sell', tx_date: '2024-01-03', filed_date: '2024-01-08' },
  ],
  px,
  spy
);
const P = Object.fromEntries(priced.map((p) => [p.k, p]));
assert.deepEqual([P.b1.px_in, P.b1.px_out, P.b1.pxd_in, P.b1.pxd_out, P.b1.is_open, P.b1.sameday], [10, 12, 11, 13, 0, 0]);
assert.deepEqual([P.b1.spy_in, P.b1.spy_out, P.b1.spyd_in, P.b1.spyd_out], [100, 102, 101, 103]);
assert.deepEqual([P.b2.px_in, P.b2.px_out, P.b2.pxd_in, P.b2.is_open], [10, null, 12, 1], 'other members sales do not close a buy');
assert.deepEqual([P.b3.pxd_in, P.b3.pxd_out, P.b3.sameday], [13, 13, 1], 'buy and sale disclosed together: no delayed gain');
assert.deepEqual(P.s1, { k: 's1', priced: 1 });

// ---------- Capitol Trades rows ----------
const ct = (o = {}) => ({ _txId: 7, _politicianId: 'P1', politician: { firstName: 'Pat', lastName: 'Lee', chamber: 'house', party: 'democrat' }, issuer: { issuerTicker: 'NVDA:US' }, asset: { assetType: 'stock' }, txType: 'buy', value: 8000, txDate: '2024-03-01', pubDate: '2024-03-20T13:00:00Z', ...o });
assert.deepEqual(fromCapitolTrades(ct()), { k: 'ct:7', mkey: 'ct:P1', member: 'Pat Lee', chamber: 'house', party: 'democrat', ticker: 'NVDA', type: 'buy', value: 8000, tx_date: '2024-03-01', filed_date: '2024-03-20' });
assert.equal(fromCapitolTrades(ct({ asset: { assetType: 'stock-option' } })), null, 'options left out');
assert.equal(fromCapitolTrades(ct({ txType: 'exchange' })), null);
assert.equal(fromCapitolTrades(ct({ issuer: { issuerTicker: null } })), null);
assert.equal(fromCapitolTrades(ct({ pubDate: '2024-02-01' })).filed_date, '2024-03-01', 'disclosure never before the trade');

// ---------- page helpers ----------
const mem = (o) => ({ key: o.member, chamber: 'house', party: 'democrat', why: [], holdings: [], y1: null, ...o });
const list = [
  mem({ member: 'Alpha', score: 5, label: 'Easy to copy', y3: { buys: 10, roi: 50, roiD: 55, spy: 30, spyD: 30, openValue: 2e6, delay: 20 }, y1: { buys: 5, roi: 10, roiD: 9, spy: 8, spyD: 8 } }),
  mem({ member: 'Beta', party: 'republican', chamber: 'senate', score: 1, label: 'Avoid copying', y3: { buys: 12, roi: 300, roiD: 20, spy: 40, spyD: 40, openValue: 5e5, delay: 30 }, holdings: [{ ticker: 'NVDA', value: 1e5 }] }),
  mem({ member: 'Gamma', score: null, label: 'Too few trades', y3: { buys: 2, roi: 5, roiD: 5, spy: 5, spyD: 5, openValue: 0, delay: 10 } }),
];
const st = (o) => ({ ...freshState(), ...o });
assert.deepEqual(filterMembers(list, st({ beats: true })).map((m) => m.member), ['Alpha']);
assert.deepEqual(filterMembers(list, st({ big: true })).map((m) => m.member), ['Alpha']);
assert.deepEqual(filterMembers(list, st({ party: 'R' })).map((m) => m.member), ['Beta']);
assert.deepEqual(filterMembers(list, st({ q: 'nvda' })).map((m) => m.member), ['Beta'], 'search finds held tickers');
assert.deepEqual(filterMembers(list, st({ win: '1y' })).map((m) => m.member), ['Alpha'], '12 month view needs 12 month buys');
assert.deepEqual(sortMembers(list, 'score', false, '3y').map((m) => m.member), ['Alpha', 'Beta', 'Gamma']);
assert.deepEqual(sortMembers(list, 'roi', false, '3y').map((m) => m.member), ['Beta', 'Alpha', 'Gamma']);
assert.deepEqual(sortMembers(list, 'gap', true, '3y').map((m) => m.member), ['Beta', 'Gamma', 'Alpha'], 'biggest delay cost first');
const html = tableHtml(list, st({}));
assert.ok(html.includes('5/5') && html.includes('Too few trades') && html.includes('-280.0 pts'));
assert.equal(pctFmt(12.345), '+12.3%');
assert.ok(coverageNote({ coverage: { trades: 1200, members: 80, oldest: '2023-12-01', backfillDone: false, backfilledTo: '2025-01-01', waiting: 30 } }).includes('still being loaded'));
assert.ok(!tableHtml(list, st({})).includes('—'));

// ---------- out of sample check ----------
const prior = new Map([['a', { score: 5 }], ['b', { score: 4 }], ['c', { score: 1 }]]);
const later = new Map([
  ['a', { buys: 20, invested: 100, gain: 30, spy: 10, hits: 15 }],
  ['b', { buys: 20, invested: 100, gain: 10, spy: 10, hits: 8 }],
  ['c', { buys: 40, invested: 200, gain: 0, spy: 20, hits: 10 }],
  ['new', { buys: 5, invested: 50, gain: 5, spy: 5, hits: 2 }],
]);
const vb = Object.fromEntries(bucketValidation(prior, later).map((b) => [b.key, b]));
assert.deepEqual([vb.high.members, vb.high.buys, vb.high.ret, vb.high.spy, vb.high.excess, vb.high.hitRate], [2, 40, 20, 10, 10, 57]);
assert.deepEqual([vb.low.members, vb.low.excess, vb.mid.members], [1, -10, 0]);
assert.equal(vb.all.members, 4, 'members without an earlier score still count in the baseline');
assert.equal(verdict({ buckets: Object.values(vb) }).ok, true);
assert.equal(verdict({ buckets: [{ ...vb.high, excess: -12 }, vb.low] }).ok, false);
assert.equal(verdict({ buckets: [{ ...vb.high, buys: 5 }, vb.low] }).ok, null, 'too few later buys');
assert.ok(checkHtml({ cutoff: '2025-11-30', scoredThen: 3, buckets: Object.values(vb) }).includes('held up'));
assert.ok(!checkHtml({ cutoff: '2025-11-30', scoredThen: 3, buckets: Object.values(vb) }).includes('—'));

// ---------- full run against an in-memory D1 ----------
let sqlite = null;
try {
  sqlite = await import('node:sqlite');
} catch {}
if (!sqlite) {
  console.log('scorecard: node:sqlite not available, skipped the D1 run');
} else {
  const db = new sqlite.DatabaseSync(':memory:');
  db.exec(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'));
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    first: async () => db.prepare(sql).get(...args) ?? null,
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    run: async () => {
      const r = db.prepare(sql).run(...args);
      return { meta: { changes: Number(r.changes) } };
    },
  });
  const DB = { prepare: (sql) => stmt(sql), batch: async (list) => Promise.all(list.map((s) => s.run())) };
  const env = { DB };

  const day = (n) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
  // Two members, six buys each, in AAA (steady climb) and SPY flat.
  // Smart buys before a jump and discloses quickly; Late buys the same way but
  // discloses only after the jump, and files the sale together with the buy.
  const trades = [];
  let id = 1;
  for (let i = 0; i < 6; i++) {
    const t = 400 - i * 50;
    trades.push({ _txId: id++, _politicianId: 'S', politician: { firstName: 'Sam', lastName: 'Smart', chamber: 'senate', party: 'republican' }, issuer: { issuerTicker: 'AAA:US' }, txType: 'buy', value: 50000, txDate: day(t), pubDate: day(t - 5) });
    trades.push({ _txId: id++, _politicianId: 'L', politician: { firstName: 'Lou', lastName: 'Late', chamber: 'house', party: 'democrat' }, issuer: { issuerTicker: 'AAA:US' }, txType: 'buy', value: 50000, txDate: day(t), pubDate: day(t - 40) });
    trades.push({ _txId: id++, _politicianId: 'L', politician: { firstName: 'Lou', lastName: 'Late', chamber: 'house', party: 'democrat' }, issuer: { issuerTicker: 'AAA:US' }, txType: 'sell', value: 50000, txDate: day(t - 30), pubDate: day(t - 40) });
  }
  // Daily bars for 500 days: AAA jumps 20% ten days after every buy date and holds; SPY is flat.
  const buyDays = new Set([0, 1, 2, 3, 4, 5].map((i) => 400 - i * 50));
  const bars = (tk) => {
    const ts = [];
    const c = [];
    let p = 100;
    for (let n = 500; n >= 0; n--) {
      if (tk === 'AAA' && buyDays.has(n + 10)) p *= 1.2;
      ts.push(Math.floor(Date.parse(day(n) + 'T14:30:00Z') / 1000));
      c.push(tk === 'SPY' ? 400 : p);
    }
    return { chart: { result: [{ timestamp: ts, meta: { gmtoffset: 0, regularMarketPrice: c[c.length - 1] }, indicators: { quote: [{ close: c }] } }] } };
  };
  let ctPages = 0;
  globalThis.fetch = async (url) => {
    const u = new URL(String(url));
    if (u.host.includes('capitoltrades')) {
      ctPages++;
      const p = Number(u.searchParams.get('page'));
      return new Response(JSON.stringify({ data: p === 1 ? trades : [] }), { status: 200 });
    }
    if (u.host.includes('yahoo')) {
      const tk = decodeURIComponent(u.pathname.split('/').pop());
      if (tk === 'ZZZ') return new Response('{}', { status: 404 });
      return new Response(JSON.stringify(bars(tk)), { status: 200 });
    }
    return new Response('nope', { status: 404 });
  };

  const r1 = await runCongressBoard(env);
  assert.equal(r1.sync.added, trades.length, 'all trades stored');
  assert.equal(r1.sync.pages, 7, 'two fresh pages plus five backfill pages');
  assert.equal(r1.prices.priced, 1);
  const bf = db.prepare("SELECT v FROM kvstate WHERE k = 'cboard:backfill:v2'").get();
  assert.equal(JSON.parse(bf.v).done, true, 'an empty backfill page ends the backfill');
  const b = await readBoard(env);
  assert.equal(b.members.length, 2);
  const smart = b.members.find((m) => m.member === 'Sam Smart');
  const late = b.members.find((m) => m.member === 'Lou Late');
  assert.ok(smart.y3.roi > 50 && Math.abs(smart.y3.roi - smart.y3.roiD) < 1, `smart keeps its return after the delay (${smart.y3.roi} vs ${smart.y3.roiD})`);
  assert.equal(smart.score, 5);
  assert.ok(late.y3.roi > 15 && Math.abs(late.y3.roiD) < 0.01, `late: real gain, nothing after the delay (${late.y3.roi} vs ${late.y3.roiD})`);
  assert.equal(late.score, 1);
  assert.equal(late.y3.sameday, 6);
  assert.ok(late.why.some((w) => w.includes('disclosed together')));
  assert.equal(smart.y3.spyD, 0, 'flat S&P');
  assert.ok(smart.y3.openValue > 300000 && smart.holdings[0].ticker === 'AAA');
  assert.equal(b.coverage.backfillDone, true);
  assert.equal(b.check.buckets.length, 4);
  assert.ok(b.check.buckets.find((x) => x.key === 'all').buys > 0, 'later buys counted in the check');
  assert.ok(db.prepare("SELECT COUNT(*) AS n FROM congress_tx WHERE type = 'sell' OR is_open = 1 OR exit_filed IS NOT NULL").get().n === trades.length, 'closed buys keep their exit date');
  assert.equal(b.coverage.waiting, 0);

  // A second run writes nothing new: unchanged prices are not rewritten.
  db.exec("UPDATE congress_px SET updated = 0 WHERE ticker = 'AAA'");
  // Caught up (backfill done, all priced): the next run waits 12 hours.
  const rs = await runCongressBoard(env);
  assert.equal(rs.skipped, 'caught up', 'runs at most twice a day once caught up (D1 daily read limit)');
  const due = () => db.exec(`DELETE FROM kvstate WHERE k = '${RUN_KEY}'`);
  due();
  const r2 = await runCongressBoard(env);
  assert.equal(r2.sync.added, 0);
  assert.equal(r2.prices.priced, 0);
  assert.equal(r2.prices.refreshed, 1, 'stale latest close refreshed');
  assert.equal(r2.sync.pages, 2, 'backfill finished, only fresh pages');
  assert.equal(r1.board, 'rebuilt');
  assert.equal(r2.board, 'kept', 'the board is not rebuilt every run (D1 daily read limit)');
  db.exec(`UPDATE cache SET exp = exp - ${BOARD_EVERY_MS + 1000} WHERE k = '${BOARD_KEY}'`);

  // A ticker with no price history is marked and skipped for a week.
  trades.push({ _txId: 999, _politicianId: 'S', politician: { firstName: 'Sam', lastName: 'Smart' }, issuer: { issuerTicker: 'ZZZ:US' }, txType: 'buy', value: 1000, txDate: day(20), pubDate: day(10) });
  due();
  const r3 = await runCongressBoard(env);
  assert.equal(r3.prices.nodata, 1);
  const r4 = await runCongressBoard(env);
  assert.equal(r4.skipped, 'caught up', 'a no-data ticker does not keep the hourly catch-up going');
  due();
  const r4b = await runCongressBoard(env);
  assert.equal(r4b.prices.nodata, 0, 'not retried right away');
  assert.equal((await readBoard(env)).members.find((m) => m.member === 'Sam Smart').y3.buys, 6, 'unpriced buy left out');

  // Past the daily write cap it neither fetches nor prices until the next UTC day.
  const today = new Date().toISOString().slice(0, 10);
  db.prepare('INSERT OR REPLACE INTO kvstate (k, v) VALUES (?, ?)').run(`writes:${today}:job:cboard`, String(writeCap(env)));
  db.prepare("UPDATE congress_tx SET priced = 0 WHERE ticker = 'AAA'").run();
  const pagesBefore = ctPages;
  const r5 = await runCongressBoard(env);
  assert.equal(r5.skipped, 'daily write cap', 'stops for the day once its D1 write share is used');
  assert.equal(ctPages, pagesBefore, 'no Capitol Trades fetches past the cap');
}

console.log('scorecard: all tests passed');
