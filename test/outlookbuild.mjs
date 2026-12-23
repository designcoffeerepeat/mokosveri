// The outlook's data layer and pages, with every source faked: the five parts
// of a stock, the stored copies, the board, the hourly run and the addresses.
// Run: node test/outlookbuild.mjs
import assert from 'node:assert/strict';
import * as sqlite from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import { bsPrice } from '../src/longopts.js';
import { BOOK_KEY, allBooks, allInvestors, bookOf, mergeBooks, refreshBooks, INVESTORS, MORE_INVESTORS } from '../src/sources/thirteenf.js';

let NOW = Date.parse('2026-12-22T17:30:00Z');
const T = '2026-12-22';
const HOUR = 36e5;
const DAY = 864e5;
Date.now = () => NOW;

const { AGES, PARTS, VERSION, holdingsOf, partKey, outlookBoard, outlookPart, outlookRow, runOutlook, staleParts } = await import('../src/outlook/build.js');
const { canDig, fetchPosts } = await import('../src/outlook/crowd.js');
const { shapeSignals, withSaved } = await import('../src/outlook/signals.js');
const { savePicks, AIPICKS_KEY, HELD_KEY } = await import('../src/aipicks.js');
const { default: worker, browserMaxAge } = await import('../src/index.js');

// ---------- D1 and KV stand-ins ----------
function makeEnv() {
  const db = new sqlite.DatabaseSync(':memory:');
  db.exec(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'));
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a.map((x) => (x === undefined ? null : x))),
    first: async () => db.prepare(sql).get(...args) ?? null,
    all: async () => ({ results: db.prepare(sql).all(...args), meta: {} }),
    run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...args).changes) } }),
  });
  const kv = new Map();
  return {
    kv,
    stored: (k) => {
      const r = db.prepare('SELECT v FROM cache WHERE k = ?').get(k);
      return r ? JSON.parse(r.v) : null;
    },
    DB: {
      prepare: (sql) => stmt(sql),
      batch: async (list) => {
        const out = [];
        for (const s of list) out.push(await s.run());
        return out;
      },
    },
    CACHE: { get: async (k, t) => (kv.has(k) ? (t === 'json' ? JSON.parse(kv.get(k)) : kv.get(k)) : null), put: async (k, v) => kv.set(k, v), delete: async (k) => kv.delete(k) },
  };
}

// ---------- the sources ----------
const J = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } });
const raw = (x) => ({ raw: x, fmt: String(x) });
const STOCKS = { NVDA: ['NVIDIA Corporation', 135, 3.28e12], SPY: ['State Street SPDR S&P 500 ETF Trust', 684, null], SPX: ['S&P 500', 6858, null] };
const symbolOf = (s) => (s === '^GSPC' ? 'SPX' : s);
const friday = (days) => {
  let e = Math.floor((NOW + days * DAY) / DAY) * 86400;
  while (new Date(e * 1000).getUTCDay() !== 5) e += 86400;
  return e;
};
const EXPIRIES = [3, 31, 115, 360].map(friday);
function chainOf(t, date) {
  const [name, price] = STOCKS[t];
  const e = Number(date) || EXPIRIES[0];
  const y = Math.max(1 / 365, (e * 1000 + 21 * HOUR - NOW) / DAY / 365);
  const side = (type) =>
    Array.from({ length: 40 }, (_, i) => Math.round(price * (0.5 + i * 0.035))).map((strike) => {
      const x = bsPrice(type, price, strike, y, 0.04, 0, 0.45);
      return { strike, bid: Math.max(0, x * 0.98), ask: x * 1.02 + 0.01, lastPrice: x, openInterest: 200, volume: 20, impliedVolatility: 0.45, expiration: e };
    });
  return { optionChain: { result: [{ underlyingSymbol: t, expirationDates: EXPIRIES, quote: { regularMarketPrice: price, longName: name }, options: [{ expirationDate: e, calls: side('C'), puts: side('P') }] }] } };
}
function chartOf(t, weekly) {
  const [name, price] = STOCKS[t];
  const n = weekly ? 520 : 250;
  const close = Array.from({ length: n }, (_, i) => price * 1.002 ** (i - n + 1) * (1 + 0.03 * Math.sin(i * 2.4) - 0.03 * Math.sin((n - 1) * 2.4)));
  const timestamp = close.map((_, i) => Math.floor(NOW / 1000) - (n - 1 - i) * (weekly ? 604800 : 126000));
  return { chart: { result: [{ timestamp, meta: { regularMarketPrice: price, longName: name, instrumentType: t === 'SPY' ? 'ETF' : t === 'SPX' ? 'INDEX' : 'EQUITY', currency: 'USD', firstTradeDate: 9e8 }, indicators: { quote: [{ close, open: close, high: close, low: close, volume: close.map(() => 1e6) }] } }] } };
}
const estimate = (period, end, eps, up, down) => ({ period, endDate: end, growth: raw(0.4), earningsEstimate: { avg: raw(eps), growth: raw(0.4), numberOfAnalysts: raw(40) }, revenueEstimate: { avg: raw(6e10), growth: raw(0.5) }, epsTrend: { current: raw(eps), '30daysAgo': raw(eps * 0.97), '90daysAgo': raw(eps * 0.94) }, epsRevisions: { upLast30days: raw(up), downLast30days: raw(down), upLast7days: raw(2), downLast7days: raw(0) } });
function summaryOf(t) {
  const [name, price, cap] = STOCKS[t];
  const kind = t === 'SPY' ? 'ETF' : t === 'SPX' ? 'INDEX' : 'EQUITY';
  const stock = kind === 'EQUITY' ? {
    calendarEvents: { earnings: { earningsDate: [raw(friday(64))], isEarningsDateEstimate: false } },
    financialData: { targetMeanPrice: raw(151), targetHighPrice: raw(220), targetLowPrice: raw(90), recommendationMean: raw(1.6), recommendationKey: 'buy', numberOfAnalystOpinions: raw(52) },
    recommendationTrend: { trend: [{ period: '0m', strongBuy: 14, buy: 30, hold: 9, sell: 2, strongSell: 1 }] },
    upgradeDowngradeHistory: { history: [{ epochGradeDate: Math.floor(NOW / 1000) - 8 * 86400, firm: 'UBS', action: 'main', fromGrade: 'Buy', toGrade: 'Buy', priceTargetAction: 'Raises', currentPriceTarget: 160, priorPriceTarget: 150 }] },
    earningsTrend: { trend: [estimate('0q', '2027-01-31', 1.52, 28, 2), estimate('+1q', '2027-04-30', 1.6, 22, 4), estimate('0y', '2027-01-31', 6, 30, 1), estimate('+1y', '2028-01-31', 8, 31, 3)] },
    earningsHistory: { history: [] },
  } : {};
  return { quoteSummary: { result: [{ price: { regularMarketPrice: raw(price), longName: name, shortName: name, ...(cap ? { marketCap: raw(cap) } : {}) }, quoteType: { quoteType: kind }, summaryDetail: {}, defaultKeyStatistics: {}, ...stock }] } };
}
const HEADLINES = [
  ['Gene Munster names Nvidia his top 2027 pick, sees over 75% revenue growth despite \'whisper numbers\' of 55%-65%', '2026-12-18'],
  ['Dan Ives raises Nvidia price target to $250 as Jensen Huang heads to Congress', '2026-12-15'],
  ['Michael Burry says he won\'t buy Nvidia stock \'at any price\' now', '2026-12-12'],
  ['Dan Niles Dumps Nvidia Stock and Warns of $8.4 Billion in AI Losses', '2026-12-10'],
  ['Fundstrat\u2019s Tom Lee Says 2027 Could Bring a 20% Gain for the S&P 500', '2026-12-15'],
  ['Paul Tudor Jones Says He\u2019ll Be Short Stocks All of 2027', '2026-12-09'],
  ['Micron Stock \u2014 Jim Cramer Says Buy', '2026-12-09'],
];
const rss = () => `<?xml version="1.0"?><rss><channel>${HEADLINES.map(([t, d], i) => `<item><title>${t.replace(/&/g, '&amp;')}</title><link>https://www.bing.com/news/apiclick.aspx?url=${encodeURIComponent(`https://news.example.com/${i}?utm_source=x`)}</link><pubDate>${new Date(`${d}T12:00:00Z`).toUTCString()}</pubDate><News:Source>CNBC</News:Source></item>`).join('')}</channel></rss>`;
const stream = (t) => ({
  messages: ['200 by the end of 2027', 'going to 180 next year', 'this hits 170 in 2027, adding', 'back to 90 in 2027', '150 EOW', 'nice day'].map((s, i) => ({ id: 9e8 - i, body: `$${t} ${s} <b>&amp;</b>`, created_at: `${T}T15:00:00Z`, user: { username: `trader${i}`, followers: 50 }, likes: { total: i }, entities: { sentiment: null } })),
});
const pollMsg = { id: 77, created_at: '2026-12-20T15:00:00Z', symbols: [{ symbol: 'NVDA' }], entities: { discussable: { poll: { question: 'Where does $NVDA go in January?', total_votes: 4410, expires_at: '2026-12-22T15:00:00Z', choices: [{ title: 'Up', percent: 65 }, { title: 'Down', percent: 35 }] } } } };
// A busy stock's stream: numbered posts, newest first, 30 to a page. One in 25
// looks ahead.
let tape = null;
const post = (id, daysAgo) => ({ id, body: id % 25 ? '$TSLA what a day' : '$TSLA 500 by the end of 2027', created_at: new Date(NOW - daysAgo * DAY).toISOString(), user: { username: `trader${id}` }, entities: { sentiment: null } });
const tapePage = (u) => {
  if (u.searchParams.get('filter')) return J({ messages: [] });
  const max = Number(u.searchParams.get('max')) || Infinity;
  return J({ messages: tape.filter((m) => m.id <= max).slice(0, 30) });
};
const event = { slug: 'nvda-december', title: 'Will NVIDIA (NVDA) close above ___ end of December?', endDate: '2026-12-31T00:00:00Z', active: true, closed: false, markets: [['$130', 0.7], ['$140', 0.3]].map(([groupItemTitle, p]) => ({ groupItemTitle, question: groupItemTitle, outcomePrices: JSON.stringify([String(p), String(1 - p)]), spread: 0.02, closed: false })) };

// Two filings per fund: the newest holds Nvidia and Apple, the one before only Nvidia.
let newest = '0001-26-000002';
const holding = (name, value, shares) => `<infoTable><nameOfIssuer>${name}</nameOfIssuer><titleOfClass>COM</titleOfClass><cusip>${name.slice(0, 9)}</cusip><value>${value}</value><shrsOrPrnAmt><sshPrnamt>${shares}</sshPrnamt></shrsOrPrnAmt></infoTable>`;
function sec(u) {
  if (u.host === 'data.sec.gov') return J({ filings: { recent: { form: ['13F-HR/A', '13F-HR', '4', '13F-HR'], accessionNumber: ['x', newest, 'y', '0001-26-000001'], filingDate: ['2026-11-20', '2026-11-14', '2026-10-01', '2026-08-14'], reportDate: ['2026-09-30', '2026-09-30', '', '2026-06-30'] } } });
  if (u.pathname.endsWith('/index.json')) return J({ directory: { item: [{ name: 'primary_doc.xml', size: '900' }, { name: 'infotable.xml', size: '100' }] } });
  return new Response(`<informationTable>${holding('NVIDIA CORP', 6e6, 40000)}${u.pathname.includes('000126000001') ? '' : holding('APPLE INC', 2e6, 9000)}</informationTable>`);
}

let calls = [];
let down = null; // a host that is not answering
globalThis.fetch = async (url) => {
  const u = new URL(String(url && url.url ? url.url : url));
  calls.push(u.host + u.pathname);
  if (down && down.test(u.host)) return new Response('busy', { status: 503 });
  const sym = symbolOf(decodeURIComponent(u.pathname.split('/').pop()).toUpperCase());
  if (/^(?:fc|finance)\.yahoo/.test(u.host)) return new Response('', { headers: { 'set-cookie': 'A1=x; path=/' } });
  if (u.pathname.includes('getcrumb')) return new Response('crumb');
  if (/quoteSummary/.test(u.pathname)) return STOCKS[sym] ? J(summaryOf(sym)) : J({}, 404);
  if (/finance\/options/.test(u.pathname)) return STOCKS[sym] ? J(chainOf(sym, u.searchParams.get('date'))) : J({}, 404);
  if (/finance\/chart/.test(u.pathname)) return STOCKS[sym] ? J(chartOf(sym, u.searchParams.get('interval') === '1wk')) : J({}, 404);
  if (u.host === 'www.bing.com') return new Response(rss());
  if (u.pathname.includes('StocktwitsPolls')) return J({ messages: [pollMsg] });
  if (u.host === 'api.stocktwits.com' && tape) return tapePage(u);
  if (u.host === 'api.stocktwits.com') return J(stream(u.pathname.match(/symbol\/(\w+)/)[1]));
  if (u.host === 'gamma-api.polymarket.com') return J({ events: [event] });
  if (u.host === 'api.manifold.markets') return J([]);
  if (/finance\/search/.test(u.pathname)) return J({ news: [], quotes: [] });
  if (/sec\.gov$/.test(u.host)) return sec(u);
  return J({ error: 'not faked' }, 503);
};

// ---------- the five parts ----------
const env = makeEnv();
const books = mergeBooks({ funds: { tepper: { period: '2026-09-30' } }, rows: { NVIDIA: [['tepper', 'l', 1, 1, 1]] } }, [
  { id: 'gerstner', period: '2026-09-30', filed: '2026-11-14', url: 'https://www.sec.gov/x', totals: { long: 7e9 }, book: bookOf([{ name: 'NVIDIA CORP', kind: 'long', value: 1.4e9, shares: 1e7 }], [{ name: 'NVIDIA CORPORATION', kind: 'long', value: 2e9, shares: 1.3e7 }]) },
  { id: 'burry', period: '2025-09-30', filed: '2025-11-03', url: 'https://www.sec.gov/y', totals: { long: 1e9 }, book: bookOf([{ name: 'NVIDIA CORP', kind: 'put', value: 1.8e8, shares: 1e6 }], []) },
  { id: 'tepper', period: '2026-09-30', filed: '2026-11-14', url: 'https://www.sec.gov/z', totals: { long: 7e9 }, book: bookOf([], [{ name: 'NVIDIA CORP', kind: 'long', value: 2e8, shares: 1.5e6 }]) },
]);
await env.DB.prepare('INSERT INTO cache (k, v, exp) VALUES (?, ?, ?)').bind(BOOK_KEY, JSON.stringify(books), NOW + 60 * DAY).run();

const got = {};
for (const p of PARTS) {
  calls = [];
  got[p] = await outlookPart(env, 'NVDA', p, { now: NOW });
  assert.ok(calls.length < 20, `${p} made ${calls.length} fetches`);
  assert.equal(got[p].stale, undefined);
  assert.equal(got[p].kept || got[p].posts || got[p].busy, undefined, 'working notes stay on the server');
}
const { likely, analysts, people, crowd, bets } = got;
assert.deepEqual(Object.values(likely.odds).map((o) => o.basis), ['options', 'options', 'options']);
assert.ok(likely.odds.weeks.lo > 105 && likely.odds.weeks.hi < 165 && likely.odds.long.lo < likely.odds.near.lo && likely.odds.long.hi > likely.odds.near.hi, 'the range widens with time');
assert.ok(likely.odds.long.history && likely.odds.long.history.n > 0 && likely.since < '2018-01-01');
assert.ok(likely.dates.near.some((d) => d.label === 'Earnings report' && d.own));
assert.deepEqual([analysts.weeks, analysts.near.lean, analysts.near.word, analysts.long.target, analysts.long.lean], [null, 1, 'rising', 151, 1], 'a 12 month target is never used for a shorter time frame');
assert.ok(!calls.some((c) => c.startsWith('news.google.com')), 'never waits on Google News');
assert.deepEqual(people.votes.long.up.sort(), ['Dan Ives', 'Gene Munster']);
assert.deepEqual(people.votes.none.down, ['Michael Burry']);
assert.deepEqual(people.votes.weeks, { up: [], down: [], fence: [], lean: null }, 'nobody named the next few weeks, so it says nobody did');
assert.ok(people.views.every((v) => v.title && v.pub === 'CNBC' && v.date && v.link === `https://news.example.com/${v.link.split('/').pop()}`), 'every view has its headline, outlet, date and link');
assert.ok(people.views.some((v) => v.who === 'niles' && v.kind === 'did' && v.dir === null), 'a trade is not a forecast');
assert.deepEqual(people.holds.map((h) => [h.fund, h.change, h.pct, h.weight]), [['Altimeter Capital', 'trimmed', -23, 20], ['Appaloosa', 'sold', null, 0]], 'a filing over 200 days old is left out');
assert.deepEqual([crowd.long.up, crowd.long.down, crowd.long.lean, crowd.long.target], [3, 1, 1, 175]);
assert.deepEqual([crowd.polls.length, crowd.polls[0].h, crowd.polls[0].lean], [1, 'weeks', { up: 65, down: 35 }]);
assert.deepEqual([bets.bets.length, bets.bets[0].kind, bets.bets[0].h], [1, 'above', 'weeks']);

// Every part also fills its piece of the stock's row.
const row = await outlookRow(env, 'NVDA', NOW);
assert.deepEqual([row.t, row.n, row.k, row.p, row.due], ['NVDA', 'NVIDIA Corporation', 'Stock', 135, []]);
assert.deepEqual(Object.keys(row.at).sort(), [...PARTS].sort());
assert.deepEqual([row.analysts.near[0], row.analysts.near[4]], [1, 'rising']);
assert.deepEqual([row.analysts.long[1], row.people.long[1].length, row.crowd.long[1], row.crowd.poll[1], row.likely.weeks[3]], [151, 2, 3, 65, 'options']);
assert.deepEqual((await outlookRow(env, 'AMD', NOW)).due, PARTS.filter((p) => p !== 'bets'), 'a stock nobody looked up yet');

// Funds and indexes have no analysts of their own. SPY shows calls on the market.
assert.equal((await outlookPart(env, 'SPY', 'analysts', { now: NOW })).na, 'Fund');
assert.equal((await outlookPart(env, 'SPX', 'bets', { now: NOW })).na, 'Index');
await env.DB.prepare('INSERT OR REPLACE INTO cache (k, v, exp) VALUES (?, ?, ?)').bind('voices:v1', JSON.stringify({ people: { lee: { at: NOW, items: [[HEADLINES[4][0], 'https://news.example.com/4', 'CNBC', '2026-12-15T12:00:00Z']] } } }), NOW + DAY).run();
const spy = await outlookPart(env, 'SPY', 'people', { now: NOW });
assert.deepEqual([spy.market, spy.votes.long.up], [true, ['Tom Lee']]);
assert.equal((await outlookRow(env, 'SPY', NOW)).analysts, null);

// ---------- stored copies ----------
calls = [];
assert.equal((await outlookPart(env, 'NVDA', 'likely', { now: NOW })).at, likely.at);
assert.equal(calls.length, 0, 'a fresh copy is answered from storage');
const jobs = [];
const later = NOW + AGES.likely.fresh + 60e3;
NOW = later;
const old = await outlookPart(env, 'NVDA', 'likely', { now: later, waitUntil: (p) => jobs.push(p) });
assert.deepEqual([old.stale, old.at, jobs.length], [true, likely.at, 1], 'an older copy shows at once while a new one builds');
await outlookPart(env, 'NVDA', 'likely', { now: later + 1000, waitUntil: (p) => jobs.push(p) });
assert.equal(jobs.length, 1, 'only one rebuild at a time');
await Promise.all(jobs);
assert.equal((await outlookPart(env, 'NVDA', 'likely', { now: later })).at, later);
// The page that compares many stocks settles for a copy from the same day.
calls = [];
await outlookPart(env, 'NVDA', 'analysts', { now: NOW + 5 * HOUR, wait: true });
assert.equal(calls.length, 0);
// A source that is down never wipes out what was there.
down = /stocktwits/;
NOW += 5 * DAY;
const kept = await outlookPart(env, 'NVDA', 'crowd', { now: NOW });
assert.deepEqual([kept.stale, !!kept.problem, kept.long.up], [true, true, 3]);
const lateRow = await (await worker.fetch(new Request('https://x/api/outlook/NVDA/crowd?for=page'), env, { waitUntil: (p) => p.catch(() => {}) })).json();
assert.deepEqual([lateRow.late, lateRow.crowd.long[1]], [1, 3], 'the page is told that it got the older copy');
await assert.rejects(outlookPart(env, 'SPY', 'crowd', { now: NOW }));
down = null;
NOW -= 5 * DAY;

// ---------- reading further back ----------
tape = Array.from({ length: 1000 }, (_, i) => post(1000 - i, i < 700 ? 0 : i < 900 ? 9 : 30));
const from = { price: 400, today: T, earnings: null };
const total = (s) => Object.values(s.days).reduce((n, x) => n + x, 0);
const visit = async (known, how) => {
  calls = [];
  const s = await fetchPosts('TSLA', { ...from, known, ...how });
  return [s, s.spans, total(s), s.views.length, calls.length];
};
let [sofar, ...seen] = await visit(null, { pages: 2 });
assert.deepEqual(seen, [[[942, 1000]], 59, 3, 3], 'two pages and the most liked');
[sofar, ...seen] = await visit(sofar, { pages: 0, extra: 4 });
assert.deepEqual(seen, [[[826, 1000]], 175, 7, 4], 'then further back, never the same post twice');
tape.unshift(...Array.from({ length: 200 }, (_, i) => post(1200 - i, 0)));
[sofar, ...seen] = await visit(sofar, { pages: 2 });
assert.deepEqual(seen, [[[1142, 1200], [826, 1000]], 234, 10, 3], 'a busy day leaves a gap');
[sofar, ...seen] = await visit(sofar, { pages: 0, extra: 6 });
assert.deepEqual([seen[0], seen[1]], [[[797, 1200]], 404], 'which is filled first, jumping over what was read');
assert.deepEqual([sofar.views.length, canDig(sofar)], [17, false], 'enough of them look ahead now');
assert.deepEqual((await visit(sofar, { pages: 0, extra: 4 }))[4], 0);
// A quiet stock: the reading ends where posts get too old to count.
tape = Array.from({ length: 70 }, (_, i) => post(2000 - i * 7 - 1, i < 50 ? 2 : 40));
[sofar, ...seen] = await visit(null, { pages: 3, extra: 3 });
assert.deepEqual([total(sofar), sofar.end, canDig(sofar), seen[3]], [50, true, false, 3]);
tape = null;
// The same through a stock's page: only when there is more to read.
const more = { ...env.stored(partKey('crowd', 'NVDA')) };
assert.equal(more.more, false);
calls = [];
await outlookPart(env, 'NVDA', 'crowd', { now: NOW, more: true });
assert.equal(calls.length, 0, 'nothing older to read, so nothing is asked');
tape = Array.from({ length: 300 }, (_, i) => ({ ...post(5000 - i, 0), body: (5000 - i) % 25 ? '$NVDA hm' : '$NVDA 200 by the end of 2027' }));
await env.DB.prepare('DELETE FROM cache WHERE k = ?').bind(partKey('crowd', 'NVDA')).run();
const thin = await outlookPart(env, 'NVDA', 'crowd', { now: NOW, wait: true, quick: true });
assert.deepEqual([thin.read, thin.long.up, thin.more, (await outlookRow(env, 'NVDA', NOW)).crowd.more], [59, 3, true, 1]);
const deeper = await outlookPart(env, 'NVDA', 'crowd', { now: NOW + 60e3, wait: true, quick: true, more: true });
assert.deepEqual([deeper.read, deeper.long.up, deeper.at], [175, 7, thin.at], 'the newest posts are no newer for it');
tape = null;
await env.DB.prepare('DELETE FROM cache WHERE k = ?').bind(partKey('crowd', 'NVDA')).run();
await outlookPart(env, 'NVDA', 'crowd', { now: NOW });

// ---------- the board ----------
const sig = shapeSignals({ desk: [{ ticker: 'NVDA', name: 'NVIDIA' }, { ticker: 'MU' }], yolo: [{ ticker: 'MU' }, { ticker: 'SPY' }, { ticker: 'QQQ', type: 'ETF' }, { ticker: 'GC=F' }], buzz: [{ ticker: 'NVDA' }, { ticker: 'NVDA' }, { ticker: 'GME' }] });
assert.deepEqual(sig.map((s) => [s.ticker, s.on]), [['MU', ['desk', 'yolo']], ['NVDA', ['desk', 'buzz']], ['GME', ['buzz']]], 'on the most pages first, stocks only');
assert.deepEqual(withSaved(sig, ['GME', 'AAPL', 'BTC-USD', '^VIX']).map((s) => [s.ticker, s.on.join()]), [['GME', 'saved,buzz'], ['MU', 'desk,yolo'], ['NVDA', 'desk,buzz'], ['AAPL', 'saved']], 'saved stocks join ahead of others on as many pages, coins and indexes do not');
// Strategies' own page is kept only minutes, so what they hold is kept apart.
await savePicks(env, { pending: 0, strategies: [{ holdings: [{ ticker: 'LMT', name: 'Lockheed Martin' }, { ticker: 'SGOV' }] }, { holdings: [{ ticker: 'LMT' }] }] });
env.kv.delete(AIPICKS_KEY);
await savePicks(env, { pending: 3, strategies: [] }); // a half built page changes nothing
assert.deepEqual(env.stored(HELD_KEY).map((h) => h.ticker), ['LMT', 'SGOV']);
env.kv.set('buzz:v1', JSON.stringify({ positive: [{ ticker: 'NVDA', name: 'NVIDIA Corporation' }, { ticker: 'GME', name: 'GameStop' }], negative: [] }));
const board = await outlookBoard(env, { now: NOW, saved: ['NVDA'] });
assert.deepEqual([board.stocks[0].t, board.stocks.some((s) => s.t === 'GME')], ['NVDA', true]);
assert.deepEqual([board.stocks.find((s) => s.t === 'LMT').on, board.stocks.some((s) => s.t === 'SGOV')], [['strategies'], false], 'stocks the strategies hold, without their cash fund');
assert.ok(board.stocks[0].likely.weeks && board.stocks[0].on.includes('saved') && board.stocks.find((s) => s.t === 'GME').at === undefined);
assert.equal(board.pages.find((p) => p.id === 'saved').n, 1);
assert.ok(board.stale.some(([t, parts]) => t === 'GME' && !parts.includes('bets') && parts.length === 4) && !board.stale.some(([t]) => t === 'NVDA'));
assert.ok(board.market.views.some((v) => v.name === 'Tom Lee') && board.market.row.t === 'SPY');
assert.equal((await outlookBoard(env, { now: NOW + 10 * DAY })).stocks.find((s) => s.t === 'NVDA').likely, undefined, 'a view over nine days old is not shown');
const rowsAt = (at, v = VERSION) => new Map([['X', { at, v }]]);
const allNow = Object.fromEntries(PARTS.map((p) => [p, NOW]));
assert.deepEqual(staleParts(['X'], rowsAt(allNow), NOW), []);
assert.deepEqual([staleParts(['X'], rowsAt({ ...allNow, bets: 0 }), NOW), staleParts(['X'], rowsAt({ ...allNow, bets: 0 }), NOW, PARTS)], [[], [['X', ['bets']]]], 'a stock that only lacks bets is not waiting on the page');
assert.deepEqual(staleParts(['X'], rowsAt(allNow, { ...VERSION, crowd: VERSION.crowd - 1 }), NOW), [['X', ['crowd']]], 'a part that is read in a new way is read again');
// A row that lost a part gets it back from what is stored, without a fetch.
await env.DB.prepare("UPDATE cache SET v = json_remove(v, '$.at.analysts', '$.analysts') WHERE k LIKE 'olrow:%:NVDA'").run();
assert.deepEqual((await outlookRow(env, 'NVDA', NOW)).due, ['analysts']);
calls = [];
await outlookPart(env, 'NVDA', 'analysts', { now: NOW, wait: true });
const mended = await outlookRow(env, 'NVDA', NOW);
assert.deepEqual([mended.due, mended.analysts.long[1], calls.length], [[], 151, 0]);

// ---------- what the funds hold ----------
const fundEnv = makeEnv();
calls = [];
assert.deepEqual(await refreshBooks(fundEnv, 2, NOW), { read: 2, failed: 0 });
assert.equal(calls.length, 10, 'five requests for a fund that is not in yet');
let held = await allBooks(fundEnv);
assert.deepEqual([Object.keys(held.funds), held.rows.APPLE[0]], [['burry', 'buffett'], ['burry', 'l', 2000000, 9000, 0]]);
assert.deepEqual(holdingsOf(held, 'NVIDIA Corporation', T).map((h) => [h.fund, h.change, h.weight]), [['Scion Asset Management', 'held', 75], ['Berkshire Hathaway', 'held', 75]]);
down = /sec\.gov/;
assert.deepEqual(await refreshBooks(fundEnv, 1, NOW), { read: 0, failed: 1 });
down = null;
assert.deepEqual(await refreshBooks(fundEnv, 14, NOW), { read: 11, failed: 0 }, 'the one that failed waits an hour, the rest are read');
assert.deepEqual(await refreshBooks(fundEnv, 14, NOW + 61 * 60e3), { read: 1, failed: 0 });
calls = [];
assert.deepEqual([await refreshBooks(fundEnv, 14, NOW + 2 * HOUR), calls.length], [{ read: 0, failed: 0 }, 0]);
assert.deepEqual([(await refreshBooks(fundEnv, 1, NOW + DAY)).read, calls.length], [1, 1], 'nothing new filed, so one request');
newest = '0001-26-000003';
await refreshBooks(fundEnv, 1, NOW + DAY);
held = await allBooks(fundEnv);
assert.deepEqual([held.funds.buffett.accession, held.rows.NVIDIA.length, held.rows.APPLE.length], ['0001-26-000003', 14, 14], 'a new filing replaces the old one');
const investors = await allInvestors(fundEnv, 1);
assert.deepEqual([investors.length, investors[0].totals.positions, investors[0].book, investors[1].pending], [10, 2, undefined, true], 'the sentiment page keeps its own short summaries');

// ---------- the hourly run ----------
calls = [];
const run = await runOutlook(env, { now: NOW });
assert.ok(calls.length <= 50, `the hourly run made ${calls.length} fetches, and a request may make 50`);
assert.equal(run.people, 4, 'four people searched');
assert.equal(run.funds, 1, 'and one fund');
assert.ok(run.stocks.SPY || Object.keys(run.stocks).length === 2, JSON.stringify(run.stocks));
// A stock that could not be read goes to the back of the line, so that one too
// heavy for a run does not hold up the others.
down = /yahoo|stocktwits|bing|polymarket|manifold/;
const [first, second] = [await runOutlook(env, { now: NOW + 3 * DAY, stocks: 1 }), await runOutlook(env, { now: NOW + 3 * DAY + HOUR, stocks: 1 })].map((r) => Object.keys(r.stocks));
down = null;
assert.deepEqual([first.length, second.length, first[0] === second[0]], [1, 1, false], `${first} was read twice in a row`);

// ---------- the addresses ----------
const ctx = { waitUntil: (p) => p.catch(() => {}) };
const get = async (path) => {
  const r = await worker.fetch(new Request(`https://x${path}`), env, ctx);
  return [r.status, await r.json(), r.headers.get('cache-control')];
};
const [s1, part, cc] = await get('/api/outlook/NVDA/analysts');
assert.deepEqual([s1, part.part, part.long.target], [200, 'analysts', 151]);
assert.match(cc || '', /max-age=600/);
const [s2, small, cc2] = await get('/api/outlook/NVDA/crowd?for=page&more=1');
assert.match(cc2 || '', /max-age=600/);
assert.deepEqual([browserMaxAge('/api/outlook/NVDA/crowd', { more: true }), browserMaxAge('/api/outlook/NVDA/crowd', { crowd: { more: 1 } })], [0, 0], 'asked again next time while there is more to read');
assert.deepEqual([s2, small.t, small.crowd.long[1], small.posts], [200, 'NVDA', 3, undefined], 'the outlook page gets only the row');
assert.equal((await get('/api/outlook/NVDA/row'))[1].t, 'NVDA');
assert.equal((await get('/api/outlook/NVDA/bogus'))[0], 400);
assert.equal((await get('/api/outlook/%3Cb%3E/likely'))[0], 400);
assert.equal((await get('/api/outlook/ZZZZ/likely'))[0], 502);
assert.ok((await get('/api/outlook?with=GME,%3Cb%3E,'))[1].stocks.some((s) => s.t === 'GME' && s.on.includes('saved')));
assert.deepEqual([browserMaxAge('/api/outlook/NVDA/likely', { at: 1 }), browserMaxAge('/api/outlook/NVDA/likely', { stale: true }), browserMaxAge('/api/outlook/NVDA/row', { t: 'NVDA' })], [600, 0, 0]);

// ---------- funds ----------
assert.equal(new Set([...INVESTORS, ...MORE_INVESTORS].map((i) => i.cik)).size, 14);
assert.equal(INVESTORS.length, 10, 'the market sentiment score keeps its ten funds');
assert.deepEqual(bookOf([{ name: 'ALPHABET INC', kind: 'long', value: 10, shares: 1 }, { name: 'ALPHABET INC', kind: 'long', value: 5, shares: 2 }], []), [['ALPHABET', 'l', 15, 3, 0]], 'share classes are added together');
assert.deepEqual(holdingsOf(books, 'NVIDIA Corporation', '2027-06-01'), [], 'old filings drop out');
assert.ok(!holdingsOf({ funds: { buffett: { period: '2026-09-30', long: 100 } }, rows: { APPLE: [['buffett', 'l', 20, 5, 5]] } }, 'Apple Inc.', T)[0].by, 'Berkshire is shown as a company, not as one person');

// ---------- what the pages show ----------
const { viewItem } = await import('../public/outlook.js');
const { cellHtml, readAhead, sortRows } = await import('../public/outlookpage.js');
const cell = cellHtml(row, 'weeks');
assert.match(cell, /<b>\$1\d\d to \$1\d\d<\/b>/);
assert.match(cell, /two times out of three/);
assert.match(cell, /Poll 65% up/);
assert.equal(cellHtml({ t: 'GME' }, 'weeks'), '');
const nasty = viewItem({ who: 'cramer', name: 'Jim Cramer', known: 'host', kind: 'said', dir: 1, h: null, title: '<img src=x onerror=alert(1)> "Buy"', pub: 'A & B', link: 'https://example.com/?a="b"', date: T });
assert.ok(!nasty.includes('<img') && nasty.includes('&lt;img') && nasty.includes('A &amp; B') && !nasty.includes('?a="b"'), 'headlines are shown as text');
const r = (t, analystLean, upside, crowdUp) => ({ t, p: 10, analysts: { long: [analystLean, 12, upside, 20] }, crowd: { long: [crowdUp, 5, 1, null] } });
const list = [r('A', 1, 5, -1), r('B', 1, 60, 1), r('C', -1, -8, -1), { t: 'D' }];
const order = (by) => sortRows(list, by).map((x) => x.t).join('');
assert.deepEqual([order('pages'), order('up'), order('down')[0], order('clash')[0], order('upside')], ['ABCD', 'BACD', 'C', 'A', 'BACD']);

// A source that fails a few times in a row is left alone for the rest of a visit.
globalThis.document = { hidden: false };
const asked = [];
const jobsDue = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'].map((t) => [t, ['likely', 'crowd', 'bets']]);
let rowsRead = 0;
const steps = await readAhead(jobsDue, {
  live: () => true,
  api: async (path) => {
    asked.push(path);
    if (path.includes('/crowd')) throw new Error('HTTP 429 for api.stocktwits.com');
    return { t: path.split('/')[3] };
  },
  onRow: () => rowsRead++,
});
const misses = asked.filter((x) => x.includes('/crowd')).length;
assert.deepEqual([steps, rowsRead, asked.filter((x) => x.includes('/bets')).length], [24, 16, 8]);
assert.ok(misses >= 4 && misses <= 6, `asked the failing source ${misses} times`);
asked.length = 0;
await readAhead(['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'].map((t) => [t, ['crowd']]), { live: () => true, more: true, onRow: () => {}, api: async (path) => (asked.push(path), { late: 1 }) });
assert.deepEqual([asked[0], asked.length <= 3], ['/api/outlook/A/crowd?for=page&more=1', true], 'an older copy counts as a miss, and going further back stops at the first');
// Too few posts to call, and a poll without a date.
const small2 = { t: 'X', p: 10, crowd: { weeks: [null, 1, 0, null], none: null, poll: ['none', 70, 30, 900] }, likely: { long: [0.4, 14, 0.4, 'options', '2027-12-17'] } };
assert.match(cellHtml(small2, 'weeks'), /Only 1 social post, up</);
assert.match(cellHtml(small2, 'none'), /Poll 70% up/);
assert.match(cellHtml(small2, 'long'), /Near \$0 to \$14\.00.*-90% or worse to \+40%/);

// No em dash in any file this feature added or touched (house rule).
const at = (p) => new URL(`../${p}`, import.meta.url);
const files = [...readdirSync(at('src/outlook')).map((f) => `src/outlook/${f}`), 'public/outlook.js', 'public/outlookchart.js', 'public/outlooklogic.js', 'public/outlookpage.js', 'public/outlook.css', 'src/sources/thirteenf.js', 'src/sources/news.js', 'src/analyze.js', 'public/deskdetail.js', 'public/yolo.js', 'public/yolo.css', 'test/outlook.mjs', 'test/outlookbuild.mjs'];
for (const f of files) assert.ok(!readFileSync(at(f), 'utf8').includes(String.fromCharCode(0x2014)), `em dash in ${f}`);
console.log('outlook build ok');
