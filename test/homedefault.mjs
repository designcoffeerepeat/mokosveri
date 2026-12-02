// Offline test for the logged out home sidebar: futures tickers, the news
// picks, the endpoint with mocked caches, and the HTML.
// Run: node test/homedefault.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cleanTicker, isIndex, yahooSymbol } from '../src/util.js';
import { pickNewsTickers, homeDefault, BENCHMARKS, NEWS_MAX, freshHeadline, spikeSummary } from '../src/homedefault.js';
import { defaultHtml } from '../public/homelists.js';

// session.js paints the header button once its login check settles.
globalThis.document = { getElementById: () => null };

for (const f of ['src/homedefault.js', 'public/homelists.js', 'public/account.css']) assert.ok(!readFileSync(new URL('../' + f, import.meta.url), 'utf8').includes('—'), `${f} has no em dash`);

// Futures pass the ticker cleaner, count as an index and go to Yahoo as is.
assert.equal(cleanTicker('nq=f'), 'NQ=F');
assert.equal(cleanTicker('RTY=F'), 'RTY=F');
assert.equal(cleanTicker('NQ=X'), null);
assert.ok(isIndex('ES=F'));
assert.ok(!isIndex('AAPL'));
assert.equal(yahooSymbol('YM=F'), 'YM=F');
assert.equal(cleanTicker('BRK.B'), 'BRK.B');

// News picks: headlines first, then analyst calls, Reddit spikes, StockTwits, buzz.
const news = {
  news: [{ title: 'Nvidia (NVDA) jumps on a new chip deal', tickers: ['NVDA', 'SPY'] }, { title: 'Intel (INTC) falls', tickers: ['NVDA', 'INTC'] }],
  analyst: [{ title: 'Goldman upgrades Apple (AAPL) to buy', tickers: ['AAPL'] }],
  spikes: [{ ticker: 'GME', mentions: 120, before: 40 }, { ticker: 'QQQ' }],
  trending: [{ ticker: 'PLTR' }, { ticker: 'NQ=F' }],
};
const buzz = { mostTalked: [{ ticker: 'TSLA', top: ['Heavy call buying', 'Above its 50 day average'] }, { ticker: 'AMD' }], all: [{ ticker: 'SOFI', reasons: ['Insider buying'] }, { ticker: 'HOOD' }] };
const picks = pickNewsTickers(news, buzz);
assert.deepEqual(picks.map((p) => p.ticker), ['NVDA', 'INTC', 'AAPL', 'GME', 'PLTR', 'TSLA', 'AMD', 'SOFI']);
assert.equal(picks.length, NEWS_MAX);
assert.equal(picks[0].why, 'In the headlines');
assert.equal(picks[2].why, 'Analyst call');
assert.equal(picks[7].why, 'Insider buying');
assert.equal(picks[0].summary, 'Nvidia (NVDA) jumps on a new chip deal');
assert.equal(picks[1].summary, 'Intel (INTC) falls');
assert.equal(picks[2].summary, 'Goldman upgrades Apple (AAPL) to buy');
assert.equal(picks[3].summary, '120 Reddit mentions in the last day, up from 40 the day before.');
assert.equal(picks[4].summary, '');
assert.equal(picks[5].summary, 'Heavy call buying. Above its 50 day average');
assert.equal(spikeSummary({ mentions: 30, before: 0 }), '30 Reddit mentions in the last day.');
assert.ok(pickNewsTickers({ news: [{ title: 'x '.repeat(200), tickers: ['NVDA'] }] }, null)[0].summary.length <= 140);
assert.deepEqual(pickNewsTickers(null, null), []);

// Summaries for the other picks: the newest headline from the last 3 days.
const T = Date.parse('2026-12-02T15:00:00Z');
assert.equal(freshHeadline([{ title: 'GameStop rallies after earnings', time: '2026-12-02T12:00:00Z' }, { title: 'older' }], T), 'GameStop rallies after earnings');
assert.equal(freshHeadline([{ title: 'Stale', time: '2026-11-20T12:00:00Z' }], T), '');
assert.equal(freshHeadline(null, T), '');

// Endpoint with mocked KV and D1 quote cache: benchmarks always listed, news
// picks without a quote dropped, picks cached only when the list is not empty.
const kv = new Map([['mnews:v5', JSON.stringify(news)], ['buzz:v1', JSON.stringify(buzz)]]);
const puts = [];
const quoted = new Set(['NQ=F', 'ES=F', 'VIX', 'NVDA', 'AAPL', 'TSLA']);
const env = {
  CACHE: { get: async (k, t) => (kv.has(k) ? (t === 'json' ? JSON.parse(kv.get(k)) : kv.get(k)) : null), put: async (k, v) => (puts.push(k), kv.set(k, v)) },
  DB: {
    prepare: (sql) => ({
      bind: (...a) => ({
        all: async () => ({ results: a.slice(1).map((k) => k.slice(3)).filter((t) => quoted.has(t)).map((t) => ({ k: `lq:${t}`, v: JSON.stringify({ name: `${t} name`, price: 100, change1d: t === 'VIX' ? -2 : 1.5, marketState: 'REGULAR' }) })) }),
        run: async () => ({}),
      }),
    }),
    batch: async () => [],
  },
};
// The quote fallbacks would go to the network: make them fail fast.
globalThis.fetch = async () => { throw new Error('offline'); };
const d = await homeDefault(env);
assert.equal(d.groups[0].items.length, BENCHMARKS.length);
assert.equal(d.groups[0].items[0].ticker, 'NQ=F');
assert.equal(d.groups[0].items[0].name, 'Nasdaq 100 futures');
assert.equal(d.groups[0].items[0].price, 100);
assert.equal(d.groups[0].items[3].price, undefined); // RTY=F had no quote
assert.deepEqual(d.groups[1].items.map((r) => r.ticker), ['NVDA', 'AAPL', 'TSLA']);
assert.equal(d.groups[1].items[0].name, 'NVDA name');
assert.equal(d.market, 'open');
assert.ok(d.refreshSec >= 30);
assert.ok(puts.includes('homedef:picks:v2'));

// HTML: both groups, links, names, the log in invite, and empty states.
const html = defaultHtml(d);
assert.ok(html.includes('Market watch'));
assert.ok(html.includes('href="#/t/NQ%3DF"'));
assert.ok(html.includes('Nasdaq 100 futures'));
assert.ok(html.includes('In the news'));
assert.ok(html.includes('In the headlines:</span> Nvidia (NVDA) jumps on a new chip deal'));
assert.ok(html.includes('side-why-row'));
assert.ok(!defaultHtml({ groups: [{ id: 'news', name: 'In the news', items: [{ ticker: 'PLTR', why: 'Trending on StockTwits', summary: '' }] }] }).includes('StockTwits:'));
assert.ok(html.includes('href="#/login"'));
assert.ok(html.includes('class="up"') && html.includes('class="down"'));
const empty = defaultHtml({ groups: [{ id: 'markets', name: 'Markets', items: [] }, { id: 'news', name: 'In the news', items: [] }] });
assert.ok(empty.includes('Gathering the stocks in the news'));
assert.ok(!html.includes('—') && !empty.includes('—'));

// Signed in: same card, no log in invite.
assert.ok(!defaultHtml(d, true).includes('href="#/login"'));

console.log('homedefault: ok');
