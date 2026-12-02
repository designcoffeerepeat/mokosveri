// Offline test for the ticker hover card: summary trimming, profile shaping,
// futures and index profiles, the KV cached lookup, and the front end helpers.
// Run: node test/profile.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { briefSummary, shapeProfile, staticProfile, tickerProfile } from '../src/profile.js';
import { tickerFromHref, isSymbolText, cardHtml } from '../public/tickercard.js';

for (const f of ['src/profile.js', 'public/tickercard.js']) assert.ok(!readFileSync(new URL('../' + f, import.meta.url), 'utf8').includes('—'), `${f} has no em dash`);

// Summaries: first sentence or two, abbreviations do not end a sentence.
const apple = 'Apple Inc. designs, manufactures, and markets smartphones, personal computers, tablets, wearables, and accessories worldwide. The company offers iPhone, a line of smartphones; Mac, a line of personal computers; iPad, a line of multi-purpose tablets. It also provides AppleCare support. Apple Inc. was founded in 1976.';
const a = briefSummary(apple);
assert.ok(a.startsWith('Apple Inc. designs, manufactures'), a);
assert.ok(!a.includes('founded'), a);
assert.ok(a.length <= 280, a);
assert.equal(briefSummary('Short one. Second bit here.'), 'Short one. Second bit here.');
assert.equal(briefSummary(''), null);
assert.ok(briefSummary('x '.repeat(400)).endsWith('…'));
assert.ok(briefSummary('The U.S. Bancorp offers banking services in the U.S. and abroad. More text.').startsWith('The U.S. Bancorp offers banking services in the U.S. and abroad.'));

// Shaping: stock, ETF, crypto.
const st = shapeProfile('AAPL', { quoteType: { quoteType: 'EQUITY', longName: 'Apple Inc.' }, assetProfile: { sector: 'Technology', industry: 'Consumer Electronics', longBusinessSummary: apple } });
assert.equal(st.type, 'Stock');
assert.equal(st.name, 'Apple Inc.');
assert.equal(st.sector, 'Technology');
assert.ok(st.summary.startsWith('Apple Inc.'));
const etf = shapeProfile('SPY', { quoteType: { quoteType: 'ETF', longName: 'SPDR S&P 500 ETF Trust' }, summaryProfile: { longBusinessSummary: 'The Trust seeks to achieve its investment objective by holding a portfolio of the common stocks that are included in the index.' }, fundProfile: { categoryName: 'Large Blend', family: 'SPDR State Street Global Advisors' } });
assert.equal(etf.type, 'ETF');
assert.equal(etf.category, 'Large Blend');
assert.equal(etf.sector, null);
const btc = shapeProfile('BTC-USD', { quoteType: { quoteType: 'CRYPTOCURRENCY', shortName: 'Bitcoin USD' } });
assert.equal(btc.type, 'Crypto');
assert.ok(btc.summary.includes('Bitcoin is a cryptocurrency'));

// Futures and indices are built in.
assert.equal(staticProfile('ES=F').type, 'Future');
assert.ok(staticProfile('NQ=F').name.includes('Nasdaq 100'));
assert.equal(staticProfile('ZZ=F').name, 'ZZ futures');
assert.equal(staticProfile('VIX').type, 'Index');
assert.equal(staticProfile('AAPL'), null);

// Lookup: KV hit, Yahoo fetch then KV write, bad symbol.
const store = new Map([['yahoo:crumb', JSON.stringify({ crumb: 'c', cookie: 'k' })]]);
const env = {
  CACHE: {
    get: async (k, t) => (store.has(k) ? (t === 'json' ? JSON.parse(store.get(k)) : store.get(k)) : null),
    put: async (k, v, o) => store.set(k, v) && (store.ttl = o && o.expirationTtl),
  },
};
let calls = 0;
globalThis.fetch = async (url) => {
  calls++;
  assert.ok(String(url).includes('quoteSummary/MSFT'), url);
  return new Response(JSON.stringify({ quoteSummary: { result: [{ quoteType: { quoteType: 'EQUITY', longName: 'Microsoft Corporation' }, assetProfile: { longBusinessSummary: 'Microsoft Corporation develops and supports software, services, devices and solutions worldwide.' } }] } }), { status: 200 });
};
const ms = await tickerProfile(env, 'msft');
assert.equal(ms.name, 'Microsoft Corporation');
assert.equal(calls, 1);
assert.equal(store.ttl, 30 * 86400);
const again = await tickerProfile(env, 'MSFT');
assert.equal(again.name, 'Microsoft Corporation');
assert.equal(calls, 1, 'second lookup comes from KV');
assert.equal((await tickerProfile(env, 'ES=F')).type, 'Future');
assert.equal(calls, 1, 'futures never hit Yahoo');
assert.equal((await tickerProfile(env, '!!')).status, 400);

// Front end helpers.
assert.equal(tickerFromHref('#/t/BRK.B'), 'BRK.B');
assert.equal(tickerFromHref('#/t/NQ%3DF'), 'NQ=F');
assert.equal(tickerFromHref('#/trades/x'), null);
assert.ok(isSymbolText(' AAPL ', 'AAPL'));
assert.ok(isSymbolText('$TSLA', 'TSLA'));
assert.ok(isSymbolText('NVDA ▲', 'NVDA'));
assert.ok(!isSymbolText('AAPL Apple Inc.', 'AAPL'));
assert.ok(!isSymbolText('AAPLX', 'AAPL'));
const html = cardHtml('AAPL', st);
assert.ok(html.includes('Apple Inc.') && html.includes('Stock') && html.includes('Technology · Consumer Electronics'));
assert.ok(cardHtml('X', null).includes('Loading'));
assert.ok(cardHtml('<b>', { name: '<i>', summary: '<s>' }).includes('&lt;s&gt;'));

console.log('profile tests passed');
