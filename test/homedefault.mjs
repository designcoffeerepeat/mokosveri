// Offline test for the logged out home sidebar: futures tickers, the news
// picks, the endpoint with mocked caches, and the HTML.
// Run: node test/homedefault.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cleanTicker, isIndex, yahooSymbol } from '../src/util.js';
import { pickNewsTickers, homeDefault, BENCHMARKS, NEWS_MAX } from '../src/homedefault.js';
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
  news: [{ tickers: ['NVDA', 'SPY'] }, { tickers: ['NVDA', 'INTC'] }],
  analyst: [{ tickers: ['AAPL'] }],
  spikes: [{ ticker: 'GME' }, { ticker: 'QQQ' }],
  trending: [{ ticker: 'PLTR' }, { ticker: 'NQ=F' }],
};
const buzz = { mostTalked: [{ ticker: 'TSLA' }, { ticker: 'AMD' }], all: [{ ticker: 'SOFI', reasons: ['Insider buying'] }, { ticker: 'HOOD' }] };
const picks = pickNewsTickers(news, buzz);
assert.deepEqual(picks.map((p) => p.ticker), ['NVDA', 'INTC', 'AAPL', 'GME', 'PLTR', 'TSLA', 'AMD', 'SOFI']);
assert.equal(picks.length, NEWS_MAX);
assert.equal(picks[0].why, 'In the headlines');
assert.equal(picks[2].why, 'Analyst call');
assert.equal(picks[7].why, 'Insider buying');
assert.deepEqual(pickNewsTickers(null, null), []);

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
assert.ok(puts.includes('homedef:picks:v1'));

// HTML: both groups, links, names, the log in invite, and empty states.
const html = defaultHtml(d);
assert.ok(html.includes('Market watch'));
assert.ok(html.includes('href="#/t/NQ%3DF"'));
assert.ok(html.includes('Nasdaq 100 futures'));
assert.ok(html.includes('In the news'));
assert.ok(html.includes('In the headlines'));
assert.ok(html.includes('href="#/login"'));
assert.ok(html.includes('class="up"') && html.includes('class="down"'));
const empty = defaultHtml({ groups: [{ id: 'markets', name: 'Markets', items: [] }, { id: 'news', name: 'In the news', items: [] }] });
assert.ok(empty.includes('Gathering the stocks in the news'));
assert.ok(!html.includes('—') && !empty.includes('—'));

// Signed in: same card, no log in invite.
assert.ok(!defaultHtml(d, true).includes('href="#/login"'));

console.log('homedefault: ok');
