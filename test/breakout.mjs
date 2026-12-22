// Offline test for the breakout watch: mocks every feed and checks the run
// filter, the setup score, the picks and the home page panels.
// Run: node test/breakout.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setupFacts, recentRun, insiderPart, congressPart, socialPart, setupScore, pickCandidates, buildBreakout, MAX_RUN_PCT, pastBreakouts, reliability, MIN_SCORE } from '../src/breakout.js';
import { breakoutHtml, sparkWithTrigger, trackHtml } from '../public/breakout.js';
import { spellOutcome, summarize, horizonStats, nyDay } from '../src/botrack.js';

for (const f of ['src/breakout.js', 'src/botrack.js', 'public/breakout.js', 'public/breakout.css']) assert.ok(!readFileSync(new URL('../' + f, import.meta.url), 'utf8').includes('—'), `${f} has no em dash`);

const dAgo = (n) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
// Daily bars from a close function f(i) over n days.
function series(n, f, vol = () => 1e6) {
  const t0 = Math.floor(Date.now() / 1000) - n * 86400;
  const out = { t: [], o: [], h: [], l: [], c: [], v: [] };
  for (let i = 0; i < n; i++) {
    const c = f(i);
    out.t.push(t0 + i * 86400);
    out.o.push(c);
    out.c.push(c);
    out.h.push(c * 1.005);
    out.l.push(c * 0.995);
    out.v.push(vol(i));
  }
  return out;
}
const toBars = (s) => s.c.map((c, i) => ({ t: s.t[i], o: s.o[i], h: s.h[i], l: s.l[i], c, v: s.v[i] }));
const wiggle = (i) => Math.sin(i / 3) * 0.4;
const SHAPES = {
  // Flat for months, tight range lately, near its 3 month high.
  ACME: series(260, (i) => (i < 200 ? 18 + i * 0.01 + wiggle(i) * 1.5 : 20 + wiggle(i) * (i > 240 ? 0.3 : 1)), (i) => (i > 250 ? 1.6e6 : 1e6)),
  // Up 40% in two months: must be dropped.
  RUNR: series(260, (i) => (i < 218 ? 10 : 10 + (i - 218) * 0.1)),
  // Fell then bounced 30% off the low: also dropped (moved off its 3 month low).
  BNCE: series(260, (i) => (i < 220 ? 30 : i < 240 ? 30 - (i - 220) * 0.5 : 20 + (i - 240) * 0.3)),
  // Quiet stock with Congress buying.
  CNGR: series(260, (i) => 50 + wiggle(i)),
  // Social only, drifting.
  SOCL: series(260, (i) => 12 + i * 0.002 + wiggle(i) * 0.2),
  // Penny stock: too thin.
  PNNY: series(260, () => 0.5),
  // An ETF.
  FUND: series(260, (i) => 100 + wiggle(i)),
};

function mockFetch(url) {
  const u = String(url);
  const J = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } });
  if (u.includes('/v8/finance/chart/')) {
    const sym = decodeURIComponent(u.split('/chart/')[1].split('?')[0]);
    const s = sym === 'SPY' ? series(260, (i) => 500 + i * 0.1) : SHAPES[sym];
    if (!s) return J({ chart: { result: null } }, 404);
    return J({ chart: { result: [{ meta: { currency: 'USD', instrumentType: sym === 'FUND' || sym === 'SPY' ? 'ETF' : 'EQUITY', regularMarketPrice: s.c.at(-1), longName: `${sym} Inc` }, timestamp: s.t, indicators: { quote: [{ open: s.o, high: s.h, low: s.l, close: s.c, volume: s.v }] } }] } });
  }
  if (u.includes('/v1/finance/search')) {
    const q = new URL(u).searchParams.get('q');
    return J({ news: q === 'ACME' ? [{ title: 'Acme wins record contract with the Navy', publisher: 'Wire', link: 'https://x', providerPublishTime: Math.floor(Date.now() / 1000) - 3600 }] : [] });
  }
  if (u.includes('apewisdom')) {
    return J({
      results: u.endsWith('/1')
        ? [
            { rank: 12, ticker: 'SOCL', name: 'Social Co', mentions: 60, upvotes: 300, rank_24h_ago: 40, mentions_24h_ago: 15 },
            { rank: 30, ticker: 'ACME', name: 'Acme', mentions: 20, upvotes: 50, rank_24h_ago: 60, mentions_24h_ago: 8 },
          ]
        : [],
    });
  }
  if (u.includes('stocktwits.com/api/2/trending')) return J({ symbols: [{ symbol: 'SOCL', title: 'Social Co' }, { symbol: 'BTC.X', title: 'Bitcoin' }] });
  if (u.includes('capitoltrades')) {
    return J({
      data: [
        { txDate: dAgo(20), pubDate: dAgo(3), txType: 'buy', value: 50000, issuer: { issuerTicker: 'CNGR:US' }, politician: { firstName: 'Nancy', lastName: 'Example', chamber: 'house' } },
        { txDate: dAgo(18), pubDate: dAgo(2), txType: 'buy', value: 15000, issuer: { issuerTicker: 'CNGR:US' }, politician: { firstName: 'Tom', lastName: 'Sample', chamber: 'senate' } },
        { txDate: dAgo(18), pubDate: dAgo(2), txType: 'buy', value: 15000, issuer: { issuerTicker: 'ACME:US' }, politician: { firstName: 'Tom', lastName: 'Sample', chamber: 'senate' } },
      ],
    });
  }
  if (u.includes('openinsider')) {
    const row = (tk, co, who, title, val) => `<tr><td></td><td>${dAgo(2)} 16:01:02</td><td>${dAgo(3)}</td><td><a>${tk}</a></td><td>${co}</td><td>${who}</td><td>${title}</td><td>P - Purchase</td><td>$20</td><td>+1</td><td>1</td><td>+5%</td><td>+$${val}</td></tr>`;
    const body = [
      row('ACME', 'Acme Corp', 'Doe Jane', 'CEO', '400,000'),
      row('ACME', 'Acme Corp', 'Roe Rick', 'Dir', '150,000'),
      row('ACME', 'Acme Corp', 'Poe Pat', 'CFO', '90,000'),
      row('RUNR', 'Runner Inc', 'Fast Fred', 'CEO', '2,000,000'),
      row('RUNR', 'Runner Inc', 'Quick Q', 'Dir', '900,000'),
      row('BNCE', 'Bounce Co', 'Up Ursula', 'CEO', '500,000'),
      row('PNNY', 'Penny Co', 'Small Sam', 'CEO', '50,000'),
      row('FUND', 'A Fund', 'Some One', 'Dir', '50,000'),
    ].join('');
    const head = '<tr><th>X</th><th>Filing&nbsp;Date</th><th>Trade&nbsp;Date</th><th>Ticker</th><th>Company&nbsp;Name</th><th>Insider&nbsp;Name</th><th>Title</th><th>Trade&nbsp;Type</th><th>Price</th><th>Qty</th><th>Owned</th><th>&Delta;Own</th><th>Value</th></tr>';
    return new Response(`<table class="tinytable"><thead>${head}</thead><tbody>${body}</tbody></table>`, { status: 200 });
  }
  return new Response('not mocked: ' + u, { status: 500 });
}
globalThis.fetch = async (url) => mockFetch(url);
const mem = new Map();
const env = {
  INSIDER_DAYS: '30',
  CACHE: {
    async get(k, type) {
      const v = mem.get(k);
      return v == null ? null : type === 'json' ? JSON.parse(v) : v;
    },
    async put(k, v) {
      mem.set(k, v);
    },
  },
};

// --- run filter
const run = (s) => recentRun(setupFacts(toBars(s)));
assert.ok(run(SHAPES.RUNR) >= MAX_RUN_PCT, 'a 40% run is caught');
assert.ok(run(SHAPES.BNCE) >= MAX_RUN_PCT, 'a 30% bounce off the 3 month low is caught');
assert.ok(run(SHAPES.ACME) < MAX_RUN_PCT, `flat stock passes (${run(SHAPES.ACME)})`);
assert.ok(setupFacts(toBars(SHAPES.ACME)).squeezePct <= 25, 'tight recent range reads as a squeeze');

// --- parts
assert.equal(insiderPart(null), null);
const cl = insiderPart({ buyers: 3, csuite: 2, total_value: 640000, last_date: dAgo(3) });
assert.ok(cl.pts > insiderPart({ buyers: 1, csuite: 0, total_value: 20000, last_date: dAgo(25) }).pts, 'cluster beats a lone small buy');
assert.ok(cl.pts <= 35);
assert.equal(cl.tag, 'Insider cluster');
assert.ok(congressPart([{ type: 'buy', member: 'A', amountMin: 50000 }]).pts > 0);
assert.ok(congressPart([{ type: 'sell', member: 'A', amountMin: 50000 }]).pts < 0);
const hype = socialPart({ rank: 2, rank24hAgo: 3, mentions: 900, mentions24hAgo: 850 }, false, { rsi14: 80 });
assert.ok(hype.pts < 0, 'crowded hype on an overbought chart counts against');
assert.equal(setupScore([{ pts: 20 }, { pts: 10 }, { pts: 6 }]), 46, 'three agreeing parts earn the bonus');
assert.equal(setupScore([{ pts: -30 }]), 0, 'score floors at 0');

// --- candidates: multi signal names first, no crypto or index funds
const cands = pickCandidates({ insiders: [{ ticker: 'ACME' }, { ticker: 'SPY' }, { ticker: 'ZED' }], congress: [{ ticker: 'ACME', type: 'buy' }, { ticker: 'XX', type: 'sell' }], ape: [], trending: [{ ticker: 'BTC-USD' }] });
assert.deepEqual(cands, ['ACME', 'ZED']);

// --- full build
const d = await buildBreakout(env);
const got = d.picks.map((p) => p.ticker);
assert.equal(got[0], 'ACME', `ACME leads (${got.join(', ')})`);
for (const t of ['RUNR', 'BNCE', 'PNNY', 'FUND']) assert.ok(!got.includes(t), `${t} is filtered out`);
assert.ok(!got.includes('SOCL'), 'social chatter alone does not make the list');
assert.ok(d.leftOff.weak >= 1, `weak names are counted as left off (${JSON.stringify(d.leftOff)})`);
assert.ok(d.picks.every((p) => p.score >= MIN_SCORE && p.reliability && p.reliability.grade !== 'D'), 'every pick clears the score and grade bar');
assert.ok(d.picks.every((p) => p.reliability.checks.length >= 3 && p.onList && p.history), 'every pick carries its evidence');
assert.ok(d.status.skipped.ran >= 2 && d.status.skipped.etf >= 1 && d.status.skipped.thin >= 1, JSON.stringify(d.status.skipped));
const acme = d.picks[0];
assert.ok(acme.reasons.some((r) => /Cluster buy: 3 insiders/.test(r)), acme.reasons.join(' | '));
assert.ok(acme.breakdown.news > 0, 'positive headline counts');
assert.ok(acme.trigger > acme.price * 0.99);
assert.ok(d.picks.every((p) => p.run < MAX_RUN_PCT && p.score >= 0 && p.score <= 100));

// --- panels
const html = breakoutHtml(d);
assert.ok(html.includes('Breakout watch'));
assert.equal((html.match(/class="bo-card card"/g) || []).length, d.picks.length);
assert.ok(html.includes('href="#/t/ACME"'));
assert.ok(!/not financial advice|risk/i.test(html), 'no warnings in the panels');
assert.ok(breakoutHtml({ picks: [] }).includes('No stock passes'));
assert.ok(sparkWithTrigger([1, 2, 3], 4).includes('bo-trig'));


// --- past breakouts: one that sticks, one that fails
const stepBars = (n, f) => toBars(series(n, f));
const sticks = pastBreakouts(stepBars(300, (i) => (i < 100 ? 10 + wiggle(i) * 0.2 : i < 200 ? 13 + wiggle(i) * 0.2 : 16 + wiggle(i) * 0.2)), null);
assert.ok(sticks.n >= 2 && sticks.held === sticks.n, `step ups count as held breakouts (${JSON.stringify(sticks)})`);
const fails = pastBreakouts(stepBars(300, (i) => (i % 100 > 70 && i % 100 < 74 ? 12 : 10 + wiggle(i) * 0.1)), null);
assert.ok(fails.n >= 2 && fails.held === 0, `pops that fade count as failed (${JSON.stringify(fails)})`);

// --- reliability grade
const goodTech = { price: 20, sma50: 19, sma200: 18, relVolume5: 1.5, obvTrend: 0.2, relStrength3m: 4, rsi14: 58 };
const badTech = { price: 20, sma50: 22, sma200: 23, relVolume5: 0.8, obvTrend: -0.1, relStrength3m: -6, rsi14: 40 };
const goodHist = { n: 5, held: 4, beat: 4, avgExcess20: 3.1, years: 2, recent: null };
const strong = reliability({ parts: { insider: { pts: 30 } }, tech: goodTech, hist: goodHist, daysOnList: 4 });
assert.equal(strong.grade, 'A', JSON.stringify(strong));
assert.equal(reliability({ parts: { social: { pts: 10 } }, tech: badTech, hist: { n: 1, held: 0, years: 2 }, daysOnList: 1 }).grade, 'D', 'hype only on a weak chart is graded D');
assert.equal(reliability({ parts: { insider: { pts: 30 } }, tech: goodTech, hist: { n: 1, held: 1, years: 2 }, daysOnList: 4 }).grade, 'B', 'no usable history caps the grade at B');
const prone = reliability({ parts: { insider: { pts: 30 } }, tech: goodTech, hist: { n: 5, held: 1, beat: 1, avgExcess20: -4, years: 2 }, daysOnList: 4 });
assert.ok(prone.checks.some((c) => c.ok === false && /False breakout prone/.test(c.text)) && prone.grade !== 'A', JSON.stringify(prone));
const faded = reliability({ parts: { insider: { pts: 30 } }, tech: goodTech, hist: { ...goodHist, recent: { daysAgo: 6, level: 21, holding: false } }, daysOnList: 4 });
assert.ok(faded.checks.some((c) => /fallen back/.test(c.text)) && faded.points < strong.points);

// --- track record: outcomes from bars
const t0 = Date.parse('2026-10-01T20:00:00Z') / 1000;
const fwdBars = Array.from({ length: 30 }, (_, i) => ({ t: t0 + i * 86400, c: 100 + i, h: 100 + i, l: 100 + i, v: 1 }));
const spyFwd = fwdBars.map((b) => ({ ...b, c: 500 }));
const o = spellOutcome({ first_day: nyDay(t0 * 1000), entry_px: 100, entry_spy: 500, trigger_px: 110 }, fwdBars, spyFwd);
assert.equal(o.r5, 5);
assert.equal(o.s5, 0);
assert.equal(o.r20, 20);
assert.equal(o.broke, 1);
assert.equal(o.done, 1);
const early = spellOutcome({ first_day: nyDay((t0 + 26 * 86400) * 1000), entry_px: 100, entry_spy: 500, trigger_px: 200 }, fwdBars, spyFwd);
assert.deepEqual(early, {}, 'nothing to score until 5 trading days pass');
assert.deepEqual(horizonStats([{ r5: 4, s5: 1 }, { r5: -2, s5: 1 }], 5), { n: 2, avg: 1, spy: 1, excess: 0, medianExcess: 0, beat: 1, up: 1 });
const sum = summarize([
  { ticker: 'AAA', first_day: '2026-10-01', last_day: '2026-10-03', grade: 'A', r5: 4, s5: 1, r20: 9, s20: 2, broke: 1, done: 1 },
  { ticker: 'BBB', first_day: '2026-10-02', last_day: '2026-10-02', grade: 'C', r5: -3, s5: 1, r20: -5, s20: 2, broke: 0, done: 1 },
  { ticker: 'CCC', first_day: '2026-11-27', last_day: nyDay(), grade: 'B', r5: null, s5: null, r20: null, s20: null, broke: null, done: 0 },
]);
assert.equal(sum.picks, 3);
assert.equal(sum.since, '2026-10-01');
assert.equal(sum.waiting, 1);
assert.equal(sum.active, 1);
assert.deepEqual(sum.brokeOut, { n: 2, yes: 1 });
assert.equal(sum.byGrade.strong.h20.n, 1);
const th = trackHtml(sum);
assert.ok(/Too early to call/.test(th), 'small samples are called out');
assert.ok(/Does the grade mean anything/.test(th));
assert.ok(/Logging started/.test(trackHtml({ picks: 0 })));

// --- feed health and drop reasons, read by the Breakout watchlist
assert.equal(d.feeds.spy, true);
assert.equal(typeof d.feeds.openInsider, 'boolean');
assert.match(d.why.RUNR, /past the 20% limit/);
assert.ok(d.picks.every((p) => !d.why[p.ticker]), 'no drop reason for a stock on the list');
assert.ok(Array.isArray(d.unsure));

// --- list length follows what qualifies
const fake = (n) => ({ picks: Array.from({ length: n }, (_, i) => ({ ...d.picks[0], ticker: `T${i}` })), rules: { maxRunPct: 20, minScore: 30 }, updated: new Date().toISOString(), leftOff: { weak: 2, lowScore: 1 } });
const h8 = breakoutHtml(fake(8));
assert.equal((h8.match(/class="bo-card card"/g) || []).length, 6, 'six shown first');
assert.ok(h8.includes('Show 2 more'));
assert.equal((breakoutHtml(fake(8), 12).match(/class="bo-card card"/g) || []).length, 8, 'show more reveals the rest');
const h3 = breakoutHtml(fake(3));
assert.equal((h3.match(/class="bo-card card"/g) || []).length, 3, 'fewer qualify, fewer shown');
assert.ok(!h3.includes('data-bo-more') && /3 stocks qualify/.test(h3) && /3 other candidates were left off/.test(h3));
assert.ok(/Last rebuilt/.test(h3) && /every hour/.test(h3));
assert.ok(!/—/.test(h8 + th), 'no em dashes in the panels');

// --- D1 round trip: log, extend a spell, score it, summarize
let sqlite = null;
try {
  sqlite = await import('node:sqlite');
} catch {}
if (sqlite) {
  const { openSpells, logPicks, evalPicks, trackSummary } = await import('../src/botrack.js');
  const db = new sqlite.DatabaseSync(':memory:');
  db.exec(readFileSync(new URL('../migrations/0007_breakout_picks.sql', import.meta.url), 'utf8'));
  db.exec(readFileSync(new URL('../migrations/0009_pick_lists.sql', import.meta.url), 'utf8'));
  db.exec(readFileSync(new URL('../migrations/0012_pick_days.sql', import.meta.url), 'utf8'));
  db.exec('CREATE TABLE cache (k TEXT PRIMARY KEY, v TEXT, exp INTEGER)');
  const stmt = (sql) => {
    let args = [];
    const o = { bind: (...a) => ((args = a), o), first: async () => db.prepare(sql).get(...args) ?? null, all: async () => ({ results: db.prepare(sql).all(...args) }), run: async () => db.prepare(sql).run(...args) };
    return o;
  };
  const denv = { ...env, DB: { prepare: (sql) => stmt(sql), batch: async (l) => Promise.all(l.map((x) => x.run())) } };
  const pick = { ticker: 'ACME', price: 20, trigger: 21, score: 70, reliability: { grade: 'B' } };
  await logPicks(denv, [pick], 500, await openSpells(denv, '2026-10-01'), '2026-10-01');
  await logPicks(denv, [pick], 500, await openSpells(denv, '2026-10-01'), '2026-10-01');
  await logPicks(denv, [pick], 501, await openSpells(denv, '2026-10-02'), '2026-10-02');
  let rows = db.prepare('SELECT * FROM breakout_picks').all();
  assert.equal(rows.length, 1, 'same stock on later days extends one spell');
  assert.equal(rows[0].days_seen, 2);
  await logPicks(denv, [pick], 510, await openSpells(denv, '2026-10-20'), '2026-10-20');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM breakout_picks').get().n, 2, 'back after a gap starts a new spell');
  // Mocked ACME chart ends today, so a pick dated 40 days ago has 20+ forward bars.
  db.prepare('UPDATE breakout_picks SET first_day = ? WHERE id = 1').run(nyDay(Date.now() - 60 * 864e5));
  const ev = await evalPicks(denv);
  assert.ok(ev.evaluated >= 1, JSON.stringify(ev));
  rows = db.prepare('SELECT * FROM breakout_picks WHERE id = 1').all();
  assert.ok(rows[0].r5 != null && rows[0].r20 != null && rows[0].done === 1, JSON.stringify(rows[0]));
  const ts = await trackSummary(denv);
  assert.equal(ts.picks, 2);
  assert.equal(ts.h20.n, 2, "both spells are old enough to score");
  assert.equal(ts.brokeOut.n, 2);
}

console.log(`breakout: ok (${got.join(', ')}; scores ${d.picks.map((p) => p.score).join(', ')})`);
