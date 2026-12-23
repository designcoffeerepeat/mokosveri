// The outlook's readers and math: time frames, headlines about well-known
// investors, posts that look ahead, bets, and the odds in options prices.
// Headlines are real ones, posts are made up. Run: node test/outlook.mjs
import assert from 'node:assert/strict';
import { whenOf, horizonOf } from '../src/outlook/horizons.js';
import { bareName, issuerKey, nameMatcher, namedIn, tokenize } from '../src/outlook/names.js';
import { marketViews, peopleIn, peopleViews, peopleVotes, readHeadline } from '../src/outlook/people.js';
import { crowdView, lean, mergePosts, partFor, pollLean, pollsFor, quoteOf, readPost } from '../src/outlook/crowd.js';
import { manifoldBets, pickBets, polyBets } from '../src/outlook/bets.js';
import { historyStats, impliedOdds, likely, pickExpiries, priced } from '../src/outlook/odds.js';
import { analystView, revisions } from '../src/outlook/analysts.js';
import * as L from '../public/outlooklogic.js';

const T = '2026-12-22'; // a Tuesday
const NOW = Date.parse('2026-12-22T17:30:00Z');

// ---------- time frames ----------
assert.deepEqual([0, 45, 46, 200, 201, 4000].map(horizonOf), ['weeks', 'weeks', 'near', 'near', 'long', 'long']);
assert.equal(horizonOf(null), null);
const when = (s, opts) => {
  const w = whenOf(s, T, opts);
  return w && [w.h, w.end];
};
for (const [s, want] of [
  ['Why the S&P 500 can reach 8,500 by May', ['near', '2027-05-31']],
  ['Will soar 1,031% by 2031. Time to buy?', ['long', '2031-12-31']],
  ['2027 could bring a 20% gain', ['long', '2027-12-31']],
  ['Could be in play by mid-2027', ['near', '2027-06-30']],
  ['With just 6 to 9 months to go until stage 2', ['long', '2027-09-22']],
  ['Positioned for a bull run to finish 2026', ['weeks', '2026-12-31']],
  ['Owners will be more than rewarded a year from now', ['long', '2027-12-22']],
  ['A decision within 4 weeks', ['weeks', '2027-01-19']],
  ['Higher over the next few months', ['near', '2027-03-23']],
  ['It will double in two weeks', ['weeks', '2027-01-05']],
  ['Good or bad for the stock long term?', ['long', null]],
  ['Headwinds by summer', ['near', '2027-06-30']],
  // Words that look back, or say too little.
  ['The fund boosted its stake by 14% in two weeks', null],
  ['Stocks to buy before 2027', null],
  ['Targets $30 billion of fiscal 2027 cash flow', null],
  ['Hits a 12-month low', null],
  ['In October it was over $28', null],
  ['This may be the best stock to own', null],
  ['Up 150% by Aug 26 it was the winner', null],
  ['TSLA Is Up 14% in a Week as Elon Musk says', null],
  ['The stock is down 36.5% in two months', null],
  ['It could be up 50% in a year', ['long', '2027-12-22']],
  ['Trades at 5x 2027 earnings', null],
  ['Only One Has the 2027 Cash-Flow Math', null],
  ['Sees a Year-End Deal, warns it could fall up to 20%', null],
  ['Says SPCX Stock Is His Top 10-Year Pick', ['long', '2036-12-19']],
  ['The 10-year yield rises', null],
  ['Report due February 19 2027', ['near', '2027-02-19']],
  ['December 22, 2026: what to know', null],
  ['It was $118 in Jan \'24', null],
  ['They met three times this fall', null], // it ended in November
  ['A comeback this spring', ['near', '2027-05-31']],
  ['By next Christmas', ['long', '2027-12-25']],
  ['Cheap for the long term, shorting it short term', null],
  ['A cut could come early next year', ['near', '2027-03-31']],
  ['Turning by the first half of next year', ['near', '2027-06-30']],
  ['Much higher six months from now', ['near', '2027-06-22']],
  ['Give it two weeks', ['weeks', '2027-01-05']],
  ['Growth over the next two quarters', ['near', '2027-06-22']],
  ['Calm for the rest of the year', ['weeks', '2026-12-31']],
  ['Ditched it all in less than a week', null],
  ['Posts its best gain in 2 months', null],
  ['Went from $18.46 to $20.55 in three weeks', null],
  ['Trades at 20 times earnings for 2027', null],
  ['Will be the biggest company in 5 years', ['long', '2031-12-21']],
]) assert.deepEqual(when(s), want, s);
for (const [s, want] of [
  ['150 EOW', ['weeks', '2026-12-25']],
  ['back over 140 tmrw', ['weeks', '2026-12-23']],
  ['1/16 $140c lets go', ['weeks', '2027-01-16']],
  ['Jan 2028 200 calls', ['long', '2028-01-31']],
  ['see you at 160 after earnings', ['near', '2027-02-24']],
  ['green into eoy', ['weeks', '2026-12-31']],
  ['Happy Friday everyone', null],
  ['sold last week', null],
  ['huge rally incoming in the new year', ['weeks', '2027-01-31']],
  ['by new years', ['weeks', '2027-01-04']],
  ['strong momentum following the holidays', ['weeks', '2027-01-10']],
  ['Santa rally on the table', ['weeks', '2027-01-05']],
  ['In on june calls at the low here.', ['near', '2027-06-20']],
  ['this may calls for caution', null],
  ['green week ahead', ['weeks', '2026-12-25']],
  ['big news Jan 2nd', ['weeks', '2027-01-02']],
  ['down again tommorow', ['weeks', '2026-12-23']],
  ['long term holders are taking profits', null],
  ['31 DEC 26 $80 CALL', ['weeks', '2026-12-31']],
  ['200 by 15 Jan', ['weeks', '2027-01-15']],
  ['these 5 may run', null],
  ['going to 470 in <1 year', ['long', '2027-12-22']],
  ['the only bearish ticker in 6 years running', null],
  ['closed $31.25 after the earnings beat', null],
  ['ready to pop within the next 5 trading days', ['weeks', '2026-12-27']],
  ['the copay went up to $175 for ER', null],
]) assert.deepEqual(when(s, { social: true, earnings: '2027-02-24' }), want, s);
// Three months before the next report, "after earnings" means the last one.
assert.equal(when('see you at 160 after earnings', { social: true, earnings: '2027-03-19' }), null);
assert.deepEqual(when('see you at 160 after next earnings', { social: true, earnings: '2027-03-19' }), ['near', '2027-03-19']);
// Counted from today, and dropped once the time is up.
assert.equal(whenOf('Stock will double next week', '2026-10-01', { today: T }).past, true);
assert.equal(whenOf('A buy in 2027', '2026-09-01', { today: T }).h, 'long');
assert.equal(whenOf('A buy for the near term', '2026-06-01', { today: T }).past, true);

// ---------- company names ----------
assert.equal(bareName('Micron Technology, Inc.'), 'Micron Technology');
assert.equal(bareName('The Goldman Sachs Group, Inc.'), 'Goldman Sachs');
assert.equal(bareName('Amazon.com, Inc.'), 'Amazon');
const tok = (t, n, s) => tokenize(s, nameMatcher(t, n));
assert.equal(tok('MU', 'Micron Technology, Inc.', 'Micron (MU) stock, $MU and MU Stock Slides; MUTUAL'), '@@ stock, @@ and @@ Stock Slides; MUTUAL');
assert.equal(tok('ORCL', 'Oracle Corporation', "The 'Oracle of Omaha' on Oracle\u2019s climb"), "The 'Oracle of Omaha' on @@'s climb");
assert.equal(tok('GS', 'The Goldman Sachs Group, Inc.', 'Goldman Values SpaceX at $3T; Goldman Sachs stock falls'), 'Goldman Values SpaceX at $3T; @@ stock falls');
assert.equal(tok('TGT', 'Target Corporation', 'Price Target raised; Target stock drops'), 'Price Target raised; @@ stock drops');
// A person's name, a broker's note or a plain word is not the company.
for (const [t, n, h, want] of [
  ['SWK', 'Stanley Black & Decker, Inc.', 'Stanley Druckenmiller buys Delta Air Lines stock in Q2', false],
  ['SWK', 'Stanley Black & Decker, Inc.', 'Jim Cramer likes Stanley Black & Decker', true],
  ['BRO', 'Brown & Brown, Inc.', 'Josh Brown buys IBM', false],
  ['ROST', 'Ross Stores, Inc.', 'Ross Gerber Calls Micron Stock a buy', false],
  ['HHH', 'Howard Hughes Holdings Inc.', 'Howard Marks warns on markets', false],
  ['HHH', 'Howard Hughes Holdings Inc.', 'Bill Ackman raises Howard Hughes stake', true],
  ['JEF', 'Jefferies Financial Group Inc.', 'Jefferies raises Nvidia target, Jim Cramer reacts', false],
  ['JEF', 'Jefferies Financial Group Inc.', 'Jim Cramer says Jefferies stock is a buy', true],
  ['XYZ', 'Block, Inc.', 'Cathie Wood sells Block, buys Toast', true],
  ['XYZ', 'Block, Inc.', 'Cathie Wood Sells Block Of Tesla Shares', false],
]) assert.equal(namedIn(h, nameMatcher(t, n)), want, `${t}: ${h}`);
for (const [a, b] of [
  ['BANK OF AMERICA CORP /DE/', 'BK OF AMERICA CORP'],
  ['OCCIDENTAL PETROLEUM CORP /DE/', 'OCCIDENTAL PETE CORP'],
  ['ELI LILLY & Co', 'LILLY ELI & CO'],
  ['Amazon.com, Inc.', 'AMAZON COM INC'],
  ["McDonald's Corporation", 'MCDONALDS CORP'],
  ['Applied Materials Inc', 'APPLIED MATLS INC'],
]) assert.equal(issuerKey(a), issuerKey(b), a);
assert.notEqual(issuerKey('CONSTELLATION BRANDS INC'), issuerKey('CONSTELLATION ENERGY CORP'));

// ---------- headlines about well-known investors ----------
const NAME = { NVDA: 'NVIDIA Corporation', PLTR: 'Palantir Technologies Inc.', MU: 'Micron Technology, Inc.', ORCL: 'Oracle Corporation', TSLA: 'Tesla, Inc.', NKE: 'NIKE, Inc.', HOOD: 'Robinhood Markets, Inc.', AMZN: 'Amazon.com, Inc.', UBER: 'Uber Technologies, Inc.', MSFT: 'Microsoft Corporation', GOOGL: 'Alphabet Inc.', AMD: 'Advanced Micro Devices, Inc.', CRWV: 'CoreWeave, Inc.', IREN: 'IREN Limited', WDC: 'Western Digital Corporation', SPCX: 'Space Exploration Technologies Corp.', META: 'Meta Platforms, Inc.', COIN: 'Coinbase Global, Inc.', IBM: 'International Business Machines Corporation', AAPL: 'Apple Inc.', TMO: 'Thermo Fisher Scientific Inc.' };
const read = (h, t, who, price = null) => (peopleIn(h).includes(who) ? readHeadline(h, tok(t, NAME[t], h), who, T, { price }) : null);
const head = (h, t, who) => {
  const r = read(h, t, who);
  return r && [r.kind, r.dir, r.act, r.h];
};
// [headline, ticker, person, [kind, direction, trade, time frame] or null]
for (const [h, t, who, want] of [
  // Trades say what someone did, never where it goes.
  ['Michael Burry Dumped His Nvidia Calls in Under a Week and Is Shorting Palantir Again', 'NVDA', 'burry', ['did', null, 'sold', null]],
  ['Michael Burry Dumped His Nvidia Calls in Under a Week and Is Shorting Palantir Again', 'PLTR', 'burry', ['did', null, 'short', null]],
  ['Bill Ackman Owns 30 Million Uber Shares. Jim Cramer Says Avoid the Stock as Waymo and Tesla Robotaxis Close In', 'UBER', 'ackman', ['did', null, 'owns', null]],
  ['Stanley Druckenmiller Opened a New Western Digital Stake in the Third Quarter. Today It\u2019s Sliding 5% on Micron\u2019s Demand Warning', 'WDC', 'druckenmiller', ['did', null, 'bought', null]],
  ['Stanley Druckenmiller Opened a New Western Digital Stake in the Third Quarter. Today It\u2019s Sliding 5% on Micron\u2019s Demand Warning', 'MU', 'druckenmiller', null],
  ['Philippe Laffont cuts Alphabet 12% and lifts SpaceX 5%', 'GOOGL', 'laffont', ['did', null, 'sold', null]],
  ['Billionaire David Tepper\u2019s Appaloosa Opened a $172 Million Stake in Oracle', 'ORCL', 'tepper', ['did', null, 'bought', null]],
  ['Dan Loeb\u2019s Third Point Exits Its Entire Stake in Amazon Stock. Where It Invested Instead.', 'AMZN', 'loeb', ['did', null, 'left', null]],
  ['SpaceX vs. Oracle: David Tepper Just Loaded Up on Both\u2014Only One Has the 2027 Cash-Flow Math', 'ORCL', 'tepper', ['did', null, 'bought', null]],
  ['Billionaire Dan Loeb of Third Point Dumped Nvidia, Broadcom, and Meta, but Increased His Stake in This Virtual Monopoly by Almost 500%', 'META', 'loeb', ['did', null, 'sold', null]],
  ['$10,000 in Coinbase in January Is Now $4,300. Cathie Wood Kept Buying, and Here\u2019s the 2027 Bull Case', 'COIN', 'wood', ['did', null, 'bought', null]],
  ['Trade Tracker: Josh Brown buys IBM and Palantir', 'IBM', 'brown', ['did', null, 'bought', null]],
  ['Billionaire Ron Baron\u2019s Baron Capital Has 36.6% of Its $59.8 Billion Stock Portfolio in One Stock, SpaceX', 'SPCX', 'baron', ['did', null, 'owns', null]],
  // Views, dated only when the headline gives a time.
  ['Cathie Wood\u2019s Ark Invest Predicts Tesla Stock Will Soar 1,031% by 2031. Time to Buy?', 'TSLA', 'wood', ['said', 1, null, 'long']],
  ['Gene Munster names Nvidia his top 2027 pick, sees over 75% revenue growth despite \'whisper numbers\' of 55%-65%', 'NVDA', 'munster', ['said', 1, null, 'long']],
  ['Dan Ives raises Nvidia price target to $250 as Jensen Huang heads to Congress', 'NVDA', 'ives', ['said', 1, null, 'long']],
  ['Tesla Stock Price: Gary Black cuts target to $342', 'TSLA', 'black', ['said', -1, null, 'long']],
  ['Nvidia stock faces \'a lot of headwinds\' heading into 2027, tech investor Dan Niles says', 'NVDA', 'niles', ['said', -1, null, 'long']],
  ['Michael Burry Says Oracle \'Could Fail.\' Oracle Stock Rises 1.3% Anyway', 'ORCL', 'burry', ['said', -1, null, null]],
  ['Jim Cramer Has a Warning for Anyone Betting Against Micron Stock. Michael Burry Isn\'t Listening.', 'MU', 'cramer', ['said', 1, null, null]],
  ['Jim Cramer Is Staying Away From NIKE (NKE) Stock After Losing Money', 'NKE', 'cramer', ['said', -1, null, null]],
  ['Lightning Round: Robinhood is too high right now, says Jim Cramer', 'HOOD', 'cramer', ['said', -1, null, null]],
  ['\'Big Short\' investor Steve Eisman warns CoreWeave may go bankrupt. Is IREN the safer AI cloud stock?', 'CRWV', 'eisman', ['said', -1, null, null]],
  ['\'Big Short\' investor Steve Eisman warns CoreWeave may go bankrupt. Is IREN the safer AI cloud stock?', 'IREN', 'eisman', null],
  ['Billionaire Bill Ackman Says He\u2019s Still Not Interested in Nvidia After Its Massive Sell-Off. Here\u2019s Why.', 'NVDA', 'ackman', ['said', 0, null, null]],
  ['Don\'t Bet Against Nvidia, Says Jim Cramer', 'NVDA', 'cramer', ['said', 1, null, null]],
  ['Jim Cramer Says Don\'t Buy Nvidia Here', 'NVDA', 'cramer', ['said', -1, null, null]],
  ['Billionaire Bill Ackman Sold 2 Million Shares of Microsoft Stock. But Here\'s Why He Says He\'s Still Bullish', 'MSFT', 'ackman', ['said', 1, 'sold', null]],
  ['\u2018Own SpaceX\u2019: Jim Cramer Says SPCX Stock Is His Top 10-Year Pick, Calls It an \u2018Amazing Company\u2019', 'SPCX', 'cramer', ['said', 1, null, 'long']],
  ['Jim Cramer Isn\'t Buying SpaceX Stock Yet. Cathie Wood Keeps Buying. Here\u2019s Who\u2019s Right.', 'SPCX', 'cramer', ['said', 0, null, null]],
  ['Jim Cramer Isn\'t Buying SpaceX Stock Yet. Cathie Wood Keeps Buying. Here\u2019s Who\u2019s Right.', 'SPCX', 'wood', ['did', null, 'bought', null]],
  ['Jim Cramer Once Said, \u2018Own Nvidia, Don\u2019t Trade It.\u2019 Now He Says It\u2019s \u2018Worth Selling.\u2019 Cathie Wood Is Trimming Too', 'NVDA', 'cramer', ['said', -1, null, null]],
  ['Will SpaceX Buy Tesla? Gary Black Sees a Year-End Deal, Warns SpaceX Stock Could Fall Up to 20%', 'SPCX', 'black', ['said', -1, null, null]],
  // No clear side: shown as a headline, never counted as up or down.
  ['Cathie Wood Isn\'t Worried About Tesla\'s Falling Sales', 'TSLA', 'wood', ['said', null, null, null]],
  ['Brad Gerstner Says Nvidia Is Trading at Under 10 Times Earnings After Its Latest Selloff', 'NVDA', 'gerstner', ['said', null, null, null]],
  // Not about the person's own view of the stock.
  ['Billionaire investor Warren Buffett, the \'Oracle of Omaha\', dies at 96', 'ORCL', 'burry', null],
  ['Palantir CEO Alex Karp slams Michael Burry over short bet', 'PLTR', 'burry', null],
  ['Billionaire David Tepper is invoking 1929 to warn about AI spending. Should you sell Nvidia and Micron stock?', 'NVDA', 'tepper', null],
  ['Nvidia Stock Is \u201cNot Coming Back,\u201d Warns Dan Nathan. Gene Munster Sees 80% Growth. Who\u2019s Right?', 'NVDA', 'nathan', ['said', -1, null, null]],
  ['Nvidia Stock Is \u201cNot Coming Back,\u201d Warns Dan Nathan. Gene Munster Sees 80% Growth. Who\u2019s Right?', 'NVDA', 'munster', null],
]) assert.deepEqual(head(h, t, who), want, `${t} ${who}: ${h}`);

// A price they name is up or down against today's price.
for (const [h, t, who, price, want] of [
  ['Dan Ives Has a $400 Price Target on Apple. After WWDC, Here\'s Whether He\'s Right.', 'AAPL', 'ives', 270, [1, 'long', 400]],
  ['Tesla Stock Price: Gary Black cuts target to $342', 'TSLA', 'black', 400, [-1, 'long', 342]],
  ['Tesla Stock Price: Gary Black cuts target to $342', 'TSLA', 'black', 280, [1, 'long', 342]],
  ['Jim Cramer says Thermo Fisher stock is going to $1,000', 'TMO', 'cramer', 600, [1, null, 1000]],
  ['Michael Burry warns Palantir could fall to $50', 'PLTR', 'burry', 45, null], // already there
  ['Jim Cramer says Micron can hit $1 trillion', 'MU', 'cramer', 770, [null, null, null]], // not a share price
]) {
  const r = read(h, t, who, price);
  assert.deepEqual(r && [r.dir, r.h, r.target], want, `${t} at ${price}, ${who}: ${h}`);
}

const story = (title, time, link = `https://example.com/${encodeURIComponent(title.slice(0, 30))}`) => ({ title, link, pub: 'CNBC', time: `${time}T12:00:00Z` });
const pv = peopleViews('NVDA', NAME.NVDA, [
  story('Dan Ives raises Nvidia price target to $250 as Jensen Huang heads to Congress', '2026-12-18'),
  story('Dan Ives raises Nvidia price target to $250 before earnings, report says', '2026-12-10'),
  story('Michael Burry says he won\'t buy Nvidia stock \'at any price\' now', '2026-12-01'),
  story('Jim Cramer Says Don\'t Buy Nvidia Here', '2026-08-01'), // an undated call goes stale
  story('Jim Cramer Says Don\'t Buy Nvidia Here', '2026-12-20', 'javascript:alert(1)'),
  story('Micron rallies as Jim Cramer says buy Micron', '2026-12-20'),
], NOW);
assert.deepEqual(pv.map((v) => [v.name, v.dir, v.h, v.also || 0, v.pub, v.date]), [['Dan Ives', 1, 'long', 1, 'CNBC', '2026-12-18'], ['Michael Burry', -1, null, 0, 'CNBC', '2026-12-01']], 'one entry per call, sourced and dated');
assert.deepEqual(peopleVotes(pv, 'long'), { up: ['Dan Ives'], down: [], fence: [] });
assert.deepEqual(peopleVotes(pv, null), { up: [], down: ['Michael Burry'], fence: [] });

// Calls on the whole market, with a stated level read against today's.
const mv = (title, level = 6900) => marketViews([story(title, '2026-12-20')], { now: NOW, level }).map((v) => [v.name, v.dir, v.h, v.target])[0] || null;
for (const [h, want] of [
  ['Fundstrat\u2019s Tom Lee Says 2027 Could Bring a 20% Gain for the S&P 500', ['Tom Lee', 1, 'long', null]],
  ['Why history suggests the S&P 500 can reach 8,500 by May, according to Tom Lee', ['Tom Lee', 1, 'near', 8500]],
  ['Paul Tudor Jones Says He\u2019ll Be Short Stocks All of 2027', ['Paul Tudor Jones', -1, 'long', null]],
  ['Elite investor Jeremy Grantham warns stocks are poised to crash \u2014 and a recession seems inevitable', ['Jeremy Grantham', -1, null, null]],
  ['Mark Cuban\'s top wealth-building bet isn\'t the stock market', null],
  ['Michael Burry makes bold call on the stock market in 2027', null],
]) assert.deepEqual(mv(h), want, h);

// ---------- posts that look ahead ----------
const post = (body, ticker, price, tag = null) => {
  const r = readPost(body, { ticker, price, said: T, today: T, earnings: '2027-02-24', tag });
  return r && [r.dir, r.target, r.h];
};
// [post, ticker, price, tag, [direction, price named, time frame] or null]
for (const [body, t, price, tag, want] of [
  ['$PLTR short it to 180', 'PLTR', 204, null, [-1, 180, null]],
  ['$SOFI this could see $20 again in 12 months or so', 'SOFI', 13, 'Bullish', [1, 20, 'long']],
  ['$SOFI adding. it will be a winner in 2027.', 'SOFI', 13, 'Bullish', [1, null, 'long']],
  ['$SOFI maybe 17 by April 2027.', 'SOFI', 13, 'Bullish', [1, 17, 'near']],
  ['$NVDA 150 EOW', 'NVDA', 135, 'Bullish', [1, 150, 'weeks']],
  ['$NVDA 120 by January. told you', 'NVDA', 135, 'Bearish', [-1, 120, 'weeks']],
  ['$NVDA Jan 2028 200 calls loaded, long term hold', 'NVDA', 135, 'Bullish', [1, null, 'long']],
  ['$NVDA not going to 100 lol. 200 by summer', 'NVDA', 135, 'Bullish', [1, 200, 'near']],
  ['$HOOD $125 target by March 31, 2027', 'HOOD', 74.5, 'Bullish', [1, 125, 'near']],
  ['$NKE 40 dollars by the end of this year', 'NKE', 32, 'Bullish', [1, 40, 'weeks']],
  ['$HIMS this is going to rip by early next week', 'HIMS', 13.5, null, [1, null, 'weeks']],
  ['$MU grabbed March 800 calls. $72 each', 'MU', 770, null, [1, null, 'near']],
  ['$TSLA heading to 350 for a rest', 'TSLA', 387, 'Bearish', [-1, 350, null]],
  ['Two stocks that will do really well in 2027: $TSLA $PLTR', 'PLTR', 201, null, [1, null, 'long']],
  ['$MU end of week $800+', 'MU', 770, null, [1, 800, 'weeks']],
  ['$NFLX let\'s go back to $58 !!', 'NFLX', 63, 'Bearish', [-1, 58, null]],
  ['$PLTR nobody needs this. Going sub 100$ next year', 'PLTR', 204, 'Bearish', [-1, 100, 'long']],
  ['$SMCI huge rally incoming in the new year.', 'SMCI', 26, null, [1, null, 'weeks']],
  // The price and the far-off time are two separate thoughts.
  ['$NVDA back to 150 soon. Will be huge in 2030', 'NVDA', 135, 'Bullish', [1, null, 'long']],
  ['$RDDT 130 soon !', 'RDDT', 112.4, 'Bullish', [1, 130, null]],
  ['$RDDT breaking out. 145 next', 'RDDT', 112, null, [1, 145, null]],
  ['$RDDT Over $200 soon. Could hit $300 in 2027', 'RDDT', 112.4, 'Bullish', [1, 300, 'long']], // the price that has a date
  ['$RDDT 80 within a few months', 'RDDT', 113, 'Bearish', [-1, 80, 'near']],
  ['$RDDT 120+ this coming week', 'RDDT', 109, 'Bullish', [1, 120, 'weeks']],
  ['$PLTR Breakout trade watch above 212.72 Target: 233.13, stop 199.26', 'PLTR', 207, null, [1, 233.13, null]], // where it goes, not what it has to pass
  ['$NET is struggling to break above $400. Shorts look great under $375 to target $362', 'NET', 387, null, [-1, 362, null]],
  ['$TSLA if it breaks 400 we go to 430', 'TSLA', 390, null, [1, 430, null]],
  ['Rotating out of $NVDA and into $AMD, 600 by March', 'AMD', 472, null, [1, 600, 'near']],
  ['$RDDT growth is falling hard. 90 dollars next earnings', 'RDDT', 113.7, 'Bearish', [-1, 90, 'near']],
  ['$SOFI looks ready to melt up into eoy', 'SOFI', 12.9, null, [1, null, 'weeks']],
  // Every number near today's price is judged by the words around it.
  ['$NVDA is a 50 dollar stock in 2027.', 'NVDA', 135, 'Bearish', [-1, 50, 'long']],
  ["$NVDA let's short this to $100 for Xmas", 'NVDA', 135, null, [-1, 100, 'weeks']],
  ["$HOOD if we get past 78 and dont fall back down we're going to $90", 'HOOD', 75.5, 'Bullish', [1, 90, null]],
  ["$HOOD could do 85 fast, then I'll look again", 'HOOD', 75.5, null, [1, 85, null]],
  ['$SMCI 15-10 end of 2027', 'SMCI', 25.6, null, [-1, 15, 'long']],
  ["$SMCI don't stop until 50!", 'SMCI', 25.6, 'Bullish', [1, 50, null]],
  ['$SMCI this should be 200/210 by summer', 'SMCI', 60, null, [1, 200, 'near']],
  ['$CRWV 70 will come fast', 'CRWV', 57, null, [1, 70, null]],
  ['$CRWV $100 very very soon', 'CRWV', 57, null, [1, 100, null]],
  ["$NFLX the way back to ATH's at $135 will be hated", 'NFLX', 62, null, [1, 135, null]],
  ['$IREN black Christmas, SEE YOU BELOW 5!!!', 'IREN', 13.6, 'Bearish', [-1, 5, null]],
  ['$UNH see ya at 500$', 'UNH', 372, null, [1, 500, null]],
  ['$ONDS agreed, next stop $3.00', 'ONDS', 5.2, 'Bearish', [-1, 3, null]],
  ['$SHOP this is easily a $250 stock over the next 12 months', 'SHOP', 132, null, [1, 250, 'long']],
  ["$LUNR let's go after the 200 DMA which is $18.43, we might get there in January", 'LUNR', 10.8, null, [1, 18.43, 'weeks']],
  ['$SMR nothing will stop it diving towards $1.90', 'SMR', 3.95, null, [-1, 1.9, null]],
  ["$WULF wouldn't be surprised to see this at 20 in the first half of 2027", 'WULF', 13.9, null, [1, 20, 'near']],
  ['$MU 1k next year', 'MU', 770, null, [1, 1000, 'long']],
  ['$BABA green week ahead', 'BABA', 96, 'Bullish', [1, null, 'weeks']],
  ['$BABA $CMPS $NVDA $AMD still feeling it on $TEM $85 by year end!!!', 'TEM', 71, null, [1, 85, 'weeks']],
  ['New products come out in 2027. $AAPL is going well over 400.', 'AAPL', 342, null, [1, 400, null]], // the date is for the products
  // Numbers that are not where it is going.
  ["$NIO can't even manage to get back to $3", 'NIO', 2.77, null, null],
  ["$NIO I don't think we ever get to see 5 again next year", 'NIO', 2.77, null, null],
  ['$UBER talked about 100 this year and we can not hold 60 in December', 'UBER', 59, null, null],
  ['$UBER barring a roaring Santa Claus rally this ends flat', 'UBER', 59, null, null],
  ['$ONDS for the patient one this will be a 10-bagger', 'ONDS', 5.2, null, null],
  ['$ORCL time to bank 40-75% and rotate into leaps', 'ORCL', 126, null, null],
  ['$MARA sell covered calls for Dec 31st $6', 'MARA', 5.3, null, null],
  ['$LULU if i spend 300$ on calls expiring this friday', 'LULU', 105, null, null],
  ['$MU EPS will be $120 in 2027', 'MU', 770, null, null],
  ['$SMCI by January 30 we will know', 'SMCI', 25.6, null, null],
  ['$AMZN going to 275', 'AMZN', 273, null, null], // that is just today
  ['$SNDK back to 80s tomor', 'SNDK', 93, null, null],
  ['$ASTS they will send this to $31.50 before close', 'ASTS', 30.5, null, null],
  // A choice between up and down, and a wish.
  ['$RDDT rug pull this week or straight to $125', 'RDDT', 113.3, null, null],
  ['$SOFI a squeeze into eoy would be the funniest outcome', 'SOFI', 13, null, null],
  ['$RDDT might go up till $130 before major pull back', 'RDDT', 113.6, null, null],
  // A condition, what others say, what already happened, and other companies.
  ['$SMCI if this hits 40, I will buy my family a puppy.', 'SMCI', 25.4, null, null],
  ['$PLTR the guys who are saying 220 coming soon will cry manipulation', 'PLTR', 205, null, null],
  ['$COST it fell to 997.06 by Wednesday', 'COST', 1037, null, null],
  ['$PLTR slid back sub 200 this week', 'PLTR', 206, null, null],
  ['$FLO met with them three times this fall', 'FLO', 5.4, null, null],
  ['Going higher next week, similar to $CVNA', 'CVNA', 80, null, null],
  ['$TSLA Agility Robotics (AGLT) is a baby Optimus, AGLT could 10x in a few years', 'TSLA', 387, null, null],
  ['$TSLA someone said it would be worth 700 PE in the future', 'TSLA', 388, null, null],
  ['$CCL running straight into its 52-week high where supply shows up', 'CCL', 30.5, null, null],
  ['$VST moves toward its November 30, 2027 deadline and opens a 90-day lane', 'VST', 148, null, null],
  ["$COIN popcorn ready for 12 o'clock dump", 'COIN', 97, null, null],
  ['$NVDA Citadel knows! 33 Mil $ 150 FEB 27 Calls', 'NVDA', 135, null, null],
  ['$TMC is in the 5-10 year plan for the company', 'TMC', 2.06, null, null],
  ['$WMT gap filled, now to test the 100 Weekly SMA', 'WMT', 123, null, null],
  ['$ANET In May it traded as low as $135.13', 'ANET', 226, null, null],
  ['$AMZN bounced off 259.52 on Friday and held', 'AMZN', 273, null, null],
  ['$RDDT that sudden drop to $90 a week back or so was the sign!', 'RDDT', 114, null, null],
  ['$COST went from being down about $3K on it to closing it Friday', 'COST', 1047, null, null],
  ['$DAL six open-market buys between 79.40 and 81.97, the last on Friday', 'DAL', 84, null, null],
  ['$SPOT broke out of a double bottom at 405, and that points to about 736', 'SPOT', 619, null, [1, 736, null]],
  ['$COHR buyers need to hold $267 and clear $300.', 'COHR', 248, null, null],
  ['$CCL 32 has to hold or this area will push us back towards $29', 'CCL', 30.5, null, null],
  ['$WMT holds the 50 day, otherwise down to $109.50', 'WMT', 123, null, null],
  ['$GOOGL trying to break $300 for the ten thousandth time', 'GOOGL', 290, null, null],
  ['$UBER $NFLX making a comeback, UBER$94 PT in 2027', 'NFLX', 63, null, null],
  ['$EONR no dilution, low double digit % for 5 years', 'EONR', 0.23, null, null],
  ["$SPY doesn't seem to be ready to give any Santa rally", 'SPY', 728, null, null],
  ['$AAPL would not consider the long-term trend to be bearish', 'AAPL', 341, null, null],
  ['$NIO a break above 2.90 should confirm it.', 'NIO', 2.74, null, null],
  ['$ORCL back over 125 and 130 is next', 'ORCL', 118, null, [1, 130, null]],
  ['$PLTR ran from 186.46 to 209.55 in three sessions', 'PLTR', 203, null, null],
  ["$BABA I've seen this go up fast to 150 in a flash", 'BABA', 85, null, null],
  ['$SOUN I thought this would break $2 by Christmas, I was wrong.', 'SOUN', 2.6, null, null],
  ['$PFE took an entire year to recover just to crash again in December', 'PFE', 26, null, null],
  ['$SOUN is trading near ~$2.94 with the 2027 plan out', 'SOUN', 2.6, null, null],
  ['$SNAP they will have $15+billion in revenue by 2029', 'SNAP', 5.9, null, null],
  ['$SNAP can this go to 15 already', 'SNAP', 5.9, null, null],
  ['$SMCI if it holds here over the next three days, that would be a breakout', 'SMCI', 26, null, null],
  // Where it stands, where it has been, what it would take, and what is waved away.
  ['$DKNG unbelievable, we are down into the $15 range', 'DKNG', 15.72, null, null],
  ['$FCEL 6 to 30, and back to 6', 'FCEL', 6.81, null, null],
  ['$JPM fell hard after the print, dropping to 280', 'JPM', 300, null, null],
  ['$JPM looks weak, dropping to 280 soon', 'JPM', 300, null, [-1, 280, null]],
  ['$JOBY forming a double bottom. Needs a break above the $4.11 area for confirmation.', 'JOBY', 3.82, null, null],
  ['$GS still weak, need to get back over 1k in 1Q27', 'GS', 801, null, null],
  ['$PANW a quick drop to 400 would be a gift', 'PANW', 490, null, null],
  ['$PANW the next leg down to 400 will be brutal', 'PANW', 490, null, [-1, 400, null]],
  ['$F this only ends green next year if the Fed stops hiking', 'F', 12.5, null, null],
  ['$JPM well so much for 400 this year which we were on our way to', 'JPM', 295.6, null, null],
  ['$LULU bears are the worst. 0.01% chance of going bankrupt in the next 10 years', 'LULU', 93.8, null, null],
  ['$CHWY took profit thinking it would go back to 22-23. Big mistake.', 'CHWY', 27, null, null],
  ['$KWEB cut in half in just a year and still no letting up on the selling', 'KWEB', 26, null, null],
  // A range on both sides of today's price, averages, filings and other counts.
  ['$F 12-13 EOY', 'F', 12.26, null, null],
  ['$FSLR 9 about to cross the 20 and ATR lows', 'FSLR', 150.58, null, null],
  ['$LYFT buyback slowed a lot in Q3, per the Q3 10-Q', 'LYFT', 15.17, null, null],
  ['$BAC Markets expect a 25 bp hike, but the bigger question is what 2027 looks like', 'BAC', 46.7, null, null],
  ['$SBUX going to 90 stores in 2027', 'SBUX', 85, null, null],
  ['$CHWY somebody sold over 16 million shares 10 Dec 2026 trade at your own risk', 'CHWY', 27.6, null, null],
  // About the market, or another company, in a post tagged with this one.
  ["$DKNG plenty of holiday cheer for '27, history shows the market loves to bounce back after a flat year", 'DKNG', 17.3, null, null],
  ['$TTD ZETA likely to 3x it in market cap next year', 'TTD', 14.9, null, null],
  ['$RIVN Part of the rally was due to the $GS bullish forecast of a 20% rise in car profits next year', 'GS', 819, null, null],
  ['$TKO just got a $255 pt from $MS. I see $225 before next er in late Feb', 'MS', 162, null, null],
  ['$TKO just got a $255 pt from $MS. I see $225 before next er in late Feb', 'TKO', 200, null, [1, 225, 'near']],
  ['$NKE $LULU Long term, these will continue to squeeze downward', 'LULU', 92, null, [-1, null, 'long']],
  // Without a price, the direction has to stand near the date in a plain sentence.
  ['$FCEL has a CFO who will not repeat the goal for the year, after the dilution of last summer, and the plan for the plant in Germany now runs into 2027', 'FCEL', 7.4, null, null],
  ["$SOFI I'm afraid it gets smacked down again after the hot print, and then comes the sell-off next week after everyone is back", 'SOFI', 12.96, null, [-1, null, 'weeks']],
  ['$ASML capacity goes up 30% in 2027', 'ASML', 1335, null, null],
  ['$LMT I see SPY falling back to the lows in Jan', 'LMT', 608, null, null],
  ['$T Watching for a breakout this week', 'T', 23.5, null, null],
  // Oil has a price too, and some numbers only say how far.
  ['$AAL oil prices may slide towards $40', 'AAL', 12.1, null, null],
  ['$AAL $40 oil could send AAL flying past $18', 'AAL', 12.1, null, [1, 18, null]],
  ['$VKTX down 15 bucks in 3 days', 'VKTX', 27.4, null, null],
  ['$APLD down %14 this week already on nothing', 'APLD', 10.6, null, null],
  ['$LMT the risk reward is 20 down to 100 up', 'LMT', 606, null, null],
  ['$CRWD the catch: breakeven is 528.06 by Dec 2027', 'CRWD', 253, null, null],
  ['$CLF I see over $10.75 would confirm a reversal', 'CLF', 10.5, null, null],
  ['$GILD Break over 155.66 close, bulls keep it above that', 'GILD', 161, null, null],
  ['$DDOG was just about to dive into the $200s', 'DDOG', 167, null, null],
  ['$MDB a low of 254 compared to the low of 215 in April', 'MDB', 271, null, null],
  ['$RTX after falling from $226 in August to $179 in October it is back', 'RTX', 206, null, null],
  ['$ZETA may go parabolic thanks to $PLTR and $SNOW deals. 100 to 150 in 2027', 'SNOW', 295, null, null],
  ['$ZETA may go parabolic thanks to $PLTR and $SNOW deals. 100 to 150 in 2027', 'ZETA', 40, null, [1, 100, 'long']],
  // Deals already done, spans of days, and what has to happen first.
  ['$ANET Entry 17 Apr at $164.23, last close $230.67 (21 Dec).', 'ANET', 225.8, null, null],
  ['$ASTS ~45 needed by mid-2027 Dec 15 to 21: +42.9% to $32.83', 'ASTS', 31.3, null, null],
  ['$ASTS back to 21 by Dec 28', 'ASTS', 31.3, null, [-1, 21, 'weeks']],
  ['$HOOD I will be bullish, if this can surpass 79', 'HOOD', 76.9, null, null],
  ['$HOOD if this can hold 75 we go to 90', 'HOOD', 76.9, null, [1, 90, null]],
  ['$NVDA saving $100k margin in the case we retest 120.', 'NVDA', 136, null, null],
  ['$COST A retest of ~$1,000-1,010 would be PRIMED LONG ENTRY!', 'COST', 1028, null, null],
  ["$ZIM It gets to $70 and I swear I'll buy one of their containers", 'ZIM', 33.5, null, null],
  ['$IREN this could report 10 billion in earnings next year and still trade red', 'IREN', 12.2, null, null],
  ['$IREN this could dip to 11 and still go to 20 by March', 'IREN', 12.2, null, [1, 20, 'near']],
  ['$NVDA after January 15th the 118 plunge people will buy back in.', 'NVDA', 136, null, null],
  ["$ANET with the market increasingly turning bearish we might have to wait until 2027", 'ANET', 189, null, null],
  ['$KODK By the end of 2027 I imagine they will be doing about 5-10x that.', 'KODK', 10, null, null],
  // Another stock without its cashtag, and a bank's target passed on.
  ['$CVNA theres another opporunity over at OPEN, its cheap right now and may run up before spring', 'CVNA', 79, null, null],
  ['$REGN PLX a star is born buy and put it away 10X 2027', 'REGN', 1054, null, null],
  ['$TSLA JAN 2027 will be huge', 'TSLA', 392, null, [1, null, 'weeks']],
  ['$VST signs with $AMZN and $XE ! Bernstein reiterated an Outperform rating on $VST with a price target of $182.', 'VST', 149, null, null],
  ['$TEM initiated at Equalweight w/ $64 PT at $WFC', 'TEM', 61.8, null, null],
  ['$RXRX JPM raises PT to 8 from 7.', 'RXRX', 3, null, null],
  ['$ACHR According to Benzinga Pro data, Archer Aviation shares were down 1.84% to $2.67 on Thursday.', 'ACHR', 3, null, null],
  ['$ACHR shares were down 1.84% to $2.67 during overnight trading on Thursday.', 'ACHR', 3, null, null],
  ['Late session, someone bought $15 puts Four $15 January put trades hit for $581K as $UPST traded $16.27', 'UPST', 16.5, null, null],
  ['$ONON jeffries said when it went to 26.50 that it would go to 20.', 'ONON', 30.3, null, null],
  ["$JBLU a group holding the 2031 bonds hired advisers, bankruptcy is close", 'JBLU', 3.4, null, null],
  // A habit, a handle it is already in, what it would take, and strikes.
  ['$CIFR everytime this hits $8 we collapse again', 'CIFR', 6.5, null, null],
  ['$LMT EVERY time this gets over $600 it drop back under $500', 'LMT', 605, null, [-1, 500, null]],
  ['$ACHR back to $2.X baby!', 'ACHR', 2.93, null, null],
  ["$MSTR back to 60's. Show's over", 'MSTR', 63.3, null, null],
  ["$RXRX Headed back to the low $2's", 'RXRX', 3.01, null, [-1, 2, null]],
  ['$PANW huge GAP to fill in the $400S', 'PANW', 490, null, [-1, 400, null]],
  ['$SMR need 100 percent to get back to 5 lol', 'SMR', 2.9, null, null],
  ['$SMR loading heavy $3.X calls here $4.X for january also', 'SMR', 2.8, null, [1, null, 'weeks']],
  ['$SMR sell any green day and you will do like 50% in one week', 'SMR', 2.8, null, null],
  ['$RIOT my 43 Calls I sold expire today. Oh well, maybe my 38s and 41s will next month.', 'RIOT', 17.9, null, null],
  ['$TEM Call trigger at a break above $73', 'TEM', 71.5, null, null],
  ["$CIFR The only gap I'm really concerned about is the one back to $30, and even that isn't guaranteed.", 'CIFR', 7.1, null, null],
  // Hopes, and a date that belongs to something else.
  ['$LUNR $15 this week would be a Christmas miracle', 'LUNR', 11.3, null, null],
  ['$LUNR Fingers crossed for 15 by Q2 next year.', 'LUNR', 10.8, null, null],
  ['$JBLU now get back up to $4.38. So I can be back at my average.', 'JBLU', 4, null, null],
  ['$RIOT Needs to retest $11.63 and it will if the federal reserve raises interest rates and signals inflation is not being tamed leaving the door open for more rate increases in 2027.', 'RIOT', 17.7, null, [-1, 11.63, null]],
  ['$PATH Same thing every day. dead money until next year.', 'PATH', 9, null, [-1, null, 'weeks']],
  // A day that has just gone by is not next year's, and some write the day first.
  ['$DASH, Opened 11/1 $195C @ $0.75 BULLISH', 'DASH', 179.7, null, [1, null, 'weeks']],
  ['$DASH holding my Oct 20 $195 calls, printing', 'DASH', 179.7, null, null],
  ['$DASH grabbed some 1/15 $170p', 'DASH', 179.7, null, [-1, null, 'weeks']],
  ['$DASH sold 1/15 $195C bullish', 'DASH', 179.7, null, null],
  ["$WOLF I had leaps that got wrecked. 29 days left on my leaps 2 of 1/100 at .01.", 'WOLF', 29, null, null],
  // How fast it went, a level on a chart, and a price that comes second.
  ['$NNE $30, >$6 in just 6 months, insane', 'NNE', 6.6, null, null],
  ['$NNE this will double in just 6 months', 'NNE', 6.6, null, [1, null, 'near']],
  ['$RDW The price is running a falling wedge and very close to long term supports.', 'RDW', 6.1, null, null],
  ['$WOLF Fills gap at 23 before it breaks 31.84 again.', 'WOLF', 30.1, null, null],
  ['$WOLF fills gap at 23 soon', 'WOLF', 30.1, null, [-1, 23, null]],
  ['$WEN Closed previous downside gap to $6.25. The downside gap will fill.', 'WEN', 9.24, null, null],
  ['$CLOV MMs were just letting it fall while retail sold for Christmas presents.', 'CLOV', 4.2, null, null],
  ["$CAVA algos won't let cava run on the piper upgrade with $78 target.", 'CAVA', 54.5, null, null],
  ['$ENVX Time to exit swing just need it to spike to $1.27', 'ENVX', 1.11, null, null],
  ['$TSLA the premiums need another 50-70% drop .. for Thursday', 'TSLA', 392, null, null],
  ['$MU as a long term holder, I WANT MU to be around $750 to facilitate buybacks.', 'MU', 780, null, null],
  ['$ANET she wants 250 by March', 'ANET', 224, null, [1, 250, 'near']],
  // The first weeks of a year, a day that is coming, and a date on its own.
  ['$AI just keeps dropping. At $11 only 2 weeks ago. Should be a $1 by the 1st of the year', 'AI', 4.42, null, [-1, 1, 'weeks']],
  ['$EONR I will not be suprise to start 2027 at 0.5/0.6$', 'EONR', 0.23, null, [1, 0.5, 'weeks']],
  ['$KODK i think we will have a good 2027 start', 'KODK', 11, null, [1, null, 'weeks']],
  ['$MU $1000 coming Thursday', 'MU', 775, null, [1, 1000, 'weeks']],
  ['$COST 1100 first target. Before Christmas.', 'COST', 1016, null, [1, 1100, 'weeks']],
  // More ways to say it.
  ["$HOOD wouldn't be surprised if this rips next week", 'HOOD', 75, null, [1, null, 'weeks']],
  ["$VKTX couldn't be more bearish into year end", 'VKTX', 27.5, null, [-1, null, 'weeks']],
  ['$CHPT this will do well in 27 with new rules', 'CHPT', 8.3, null, [1, null, 'long']],
  ['$MDB back to $400 by 1Q 2027!', 'MDB', 263, null, [1, 400, 'near']],
  ['$APLD I expect it to be back to 12 dollars in the first week of January', 'APLD', 10.5, null, [1, 12, 'weeks']],
  ["$PANW next stop $600, wouldn't be surprised if we see $1000 by end of 2027", 'PANW', 490, null, [1, 1000, 'long']],
  ['$JD will move and breakout to 40', 'JD', 26.4, null, [1, 40, null]],
  ['$ADBE then it goes down to low $100 in 3-5 yrs', 'ADBE', 203, null, [-1, 100, 'long']],
  ['$ADBE this makes it a 250 dollar stock', 'ADBE', 192, null, [1, 250, null]],
  ['$DKNG around $22 by Super Bowl 2-14-27 IMHO', 'DKNG', 15.65, null, [1, 22, 'near']],
  // The price beside a date is the one meant for it, and the other way round.
  ['$TSLA going to 450 tomorrow and 500 by March', 'TSLA', 390, null, [1, 500, 'near']],
  ['$PYPL big savings by year-end, my target is $61 in a few months', 'PYPL', 55, null, [1, 61, 'near']],
  // Somebody else's words: quotes, shared headlines, and what Wall Street says.
  ['$BABA the clown again: "after their bullish predictions for this year failed" lol', 'BABA', 85, null, null],
  ["$CRM Nasdaq Sell-Off: You'll Regret Not Buying These 3 Stocks Heading Into 2027", 'CRM', 155, null, null],
  ["$ORCL Wall Street's average target is sitting around $207", 'ORCL', 118, null, null],
  // What they hope for is not what they expect.
  ['$SOFI hoping 14 plus by this month end if we get lucky', 'SOFI', 13, 'Bullish', null],
  ['$MSTR would love to see over 70$ by Thursday', 'MSTR', 61, null, null],
  ['$RDDT nice day. Go to $120+ please', 'RDDT', 114, null, null],
  ['$ASTS i need to hit $37 by feb 27. Wish me luck', 'ASTS', 31, null, null],
  ['$COST Will Costco be included with a Santa Rally', 'COST', 1047, null, null],
  ['$CHWY Come on, get back to $30 so I can break even', 'CHWY', 26.4, null, null],
  ['$DKNG May as well just go to $3 already', 'DKNG', 16, null, null],
  ['$RUN all im asking for is $9 next week', 'RUN', 8, null, null],
  ['$RGTI could this see 16 next week', 'RGTI', 13.7, null, null],
  ['$RGTI Thought this would creep up to 14 this week', 'RGTI', 12.9, null, null],
  // A tag or a mood alone, day trades, questions, looking back, support levels.
  ['$NVDA to the moon', 'NVDA', 135, 'Bullish', null],
  ['$PLTR 224 or more before end of day', 'PLTR', 207, 'Bullish', null],
  ['$PLTR new highs tomorrow', 'PLTR', 207, 'Bullish', null],
  ['$PLTR is this going to 140 again?', 'PLTR', 202, null, null],
  ['$HOOD cut in half. $126 in September, $61 in November', 'HOOD', 74.5, null, null],
  ['$PLTR 199.83 is the first support, then 194.68', 'PLTR', 202.9, null, null],
  ['$RKLB my average is $50, stop set to 56.50', 'RKLB', 56.6, null, null],
  ['$MU I bought back at $750', 'MU', 770, null, null],
  ['$MU no santa rally this year', 'MU', 770, null, null],
  ['$COIN will bulls defend $90 or buy back at $80?', 'COIN', 93, null, null],
  ['$PLTR I bet this thing shoots straight to $115.', 'PLTR', 205, null, null], // a rise that ends lower is a slip
  // Feeds, adverts and someone else's target.
  ['FLOW ALERT $MU $5.74M in the Dec 23 $780 calls', 'MU', 768, null, null],
  ['$GE Short Trade Target 1: 306.59 Profit: 9% Cover: 343.38 Loss: 1.9% P/L ratio: 4.7 : 1, Excellent', 'GE', 336, null, null],
  ['Puts are piling onto $JD Two $27 January put prints hit the ask, a bearish bet before the January 15 expiry', 'JD', 26.3, null, null],
  ['$NKE Jefferies kept its Buy rating and $60 price target', 'NKE', 32, null, null],
  ['$CELH Buy Rating Reaffirmed, $38 Price Target', 'CELH', 33, null, null],
  ['$CCL $6.9M call, open interest was 591, betting it climbs past $33 by April', 'CCL', 31, null, null],
  ['$HIMS 2030 forecast https://example.com/hims-forecast', 'HIMS', 13.6, null, null],
  // A tag that says the opposite means it was sarcasm or misread.
  ['$SOFI this is going to rip by next week, sure', 'SOFI', 13, 'Bearish', null],
]) assert.deepEqual(post(body, t, price, tag), want, body);
assert.equal(partFor('$CHWY looking for a great 2027! Hopefully nothing odd with $GME', 'GME').text, '', 'text belongs to the ticker before it');
assert.equal(partFor('Both look good: $TSLA $PLTR next year', 'TSLA').text, 'Both look good: | next year', 'what stands in front belongs to both');
assert.equal(partFor('$AMD will do better than $NVDA in 2027', 'NVDA').text, '');
assert.deepEqual(['AMD', 'NVDA'].map((t) => partFor('$AMD $NVDA AMD to 500, NVDA to 200', t).text), ['to 500,', 'to 200'], 'a bare name tells them apart too');
// A long post is shown from the sentence that was read, and says it was cut.
const talk = 'The new plant opens on time and orders keep coming in. '.repeat(6);
assert.equal(quoteOf('$SOFI 20 by June', '20 by June'), '$SOFI 20 by June');
assert.equal(quoteOf(`$SOFI ${talk}I think $SOFI goes to 20 by June.`, 'I think goes to 20 by June.'), '... I think $SOFI goes to 20 by June.');
assert.match(quoteOf(`$SOFI 20 by June. ${talk}`, '20 by June.'), /^\$SOFI 20 by June\. The new plant .{100,215} \.\.\.$/);

const msg = (id, body, user, day = T, extra = {}) => ({ id, body, created_at: `${day}T15:00:00Z`, user: { username: user, followers: 10 }, entities: { sentiment: null }, ...extra });
const kept = mergePosts('SOFI', [
  msg(9, '$SOFI 20 by the end of 2027', 'ann'),
  msg(8, '$SOFI 25 by the end of 2027', 'ann'), // the same person's older post
  msg(7, '$SOFI going to 18 next year', 'bo'),
  msg(6, '$SOFI in 2027 this runs past $22', 'cy'),
  msg(5, '$SOFI back to 8 in 2027', 'di'),
  msg(4, '$SOFI 15 EOW', 'ed', '2026-11-01'), // over three weeks old
  msg(3, '$SOFI hello', 'flo'),
], { price: 13, today: T, earnings: null, known: null });
const cv = crowdView(kept, { price: 13, today: T, horizonOf });
assert.deepEqual([cv.long.up, cv.long.down, cv.long.lean, cv.long.target, cv.long.low, cv.long.high, cv.long.targets], [3, 1, 1, 19, 8, 22, 4], 'one vote per person and the middle price named');
assert.equal(cv.weeks.lean, null, 'too few posts to call a side');
assert.deepEqual([18.5, 7].map((price) => crowdView(kept, { price, today: T, horizonOf }).long).map((h) => [h.up, h.down]), [[2, 1], [3, 0]], 'a price it has reached since no longer counts');
assert.equal(cv.read, 6, 'counts what was read');
assert.equal(cv.long.posts[0].link.startsWith('https://stocktwits.com/'), true);
assert.deepEqual([lean(3, 0), lean(4, 0), lean(2, 2), lean(1, 4)], [null, 1, 0, -1]);
const rude = crowdView(mergePosts('SOFI', [msg(2, '$SOFI this shit goes to 20 next year', 'gus'), msg(1, '$SOFI going to 21 next year', 'hal')], { price: 13, today: T, known: null }), { price: 13, today: T, horizonOf });
assert.deepEqual([rude.long.up, rude.long.posts.map((p) => p.user)], [2, ['hal']], 'a foul post counts but is not shown');
// Reading the same posts again adds nothing.
assert.equal(mergePosts('SOFI', [msg(9, '$SOFI 20 by the end of 2027', 'ann')], { price: 13, today: T, known: kept }).views.length, kept.views.length);

const polls = [
  { i: 1, d: '2026-12-19', s: ['SPY'], q: "What do you think the S&P 500's ($SPY) return will be next week?", n: 6120, c: [['Up more than 3%', 21], ['Flat to up 3%', 47], ['Flat to down 3%', 20], ['Down more than 3%', 12]], x: '2026-12-21' },
  { i: 2, d: '2026-12-07', s: ['TSLA'], q: 'Is this good or bad for Tesla stock long term? $TSLA', n: 17466, c: [['Good', 31], ['Bad', 42], ['No difference', 27]], x: '2026-12-09' },
  { i: 3, d: '2026-10-01', s: ['TSLA'], q: 'Where will $TSLA go next week?', n: 5000, c: [['Up', 60], ['Down', 40]], x: '2026-10-03' },
  { i: 4, d: '2026-12-20', s: ['TSLA'], q: 'Will $TSLA rise in January?', n: 40, c: [['Up', 60], ['Down', 40]], x: '2026-12-22' },
  { i: 5, d: '2026-12-01', s: ['MU'], q: 'Where is $MU going from here?', n: 900, c: [['Up', 70], ['Down', 30]], x: '2026-12-03' },
  { i: 6, d: '2026-12-01', s: ['MU'], q: 'Which chip stock will you own next? $MU', n: 900, c: [['Micron', 70], ['Another', 30]], x: '2026-12-03' },
  { i: 7, d: '2026-11-15', s: ['MU'], q: 'Do you think $MU goes up or down?', n: 900, c: [['Up', 70], ['Down', 30]], x: '2026-11-17' },
];
assert.deepEqual(pollsFor(polls, 'MU', T).map((p) => [p.q, p.h]), [['Where is $MU going from here?', null]], 'without a date in it a poll goes stale: a month with a clear up or down, ten days without');
assert.deepEqual(pollsFor(polls, 'TSLA', T).map((p) => [p.h, p.votes]), [['long', 17466]], 'a poll whose time is up, or with few votes, is left out');
assert.deepEqual(pollsFor(polls, null, T).map((p) => p.h), ['weeks']);
assert.deepEqual(pollLean(polls[0].c), { up: 68, down: 32 });
assert.deepEqual(pollLean(polls[1].c), { up: 31, down: 42 });

// ---------- bets ----------
const mk = (label, p, spread) => ({ groupItemTitle: label, question: label, outcomePrices: JSON.stringify([String(p), String(1 - p)]), spread, closed: false });
const ev = (slug, title, end, markets) => ({ slug, title, endDate: `${end}T00:00:00Z`, active: true, closed: false, markets });
const ctx = { ticker: 'NVDA', name: 'NVIDIA Corporation', price: 135, marketCap: 3.28e12, today: T, now: NOW };
const poly = polyBets({ events: [
  ev('a', 'Will NVIDIA (NVDA) close above ___ end of December?', '2026-12-31', [mk('$120', 0.94, 0.04), mk('$130', 0.7, 0.04), mk('$140', 0.3, 0.03), mk('$150', 0.08, 0.05)]),
  ev('b', 'What will NVIDIA (NVDA) hit in December 2026?', '2027-01-01', [mk('\u2191 $160', 0.08, 0.01), mk('\u2191 $152', 0.14, 0.01), mk('\u2193 $112', 0.04, 0.03)]),
  ev('c', 'Nvidia market cap above $4T end of 2027?', '2028-01-01', [mk('', 0.585, 0.03)]),
  ev('d', 'NVIDIA above its launch day close ($165.05) by...?', '2027-04-01', [mk('January 29, 2027', 0.2, 0.01), mk('March 31, 2027', 0.4, 0.02)]),
  ev('e', 'NVIDIA (NVDA) Up or Down on December 24?', '2026-12-24', [mk('', 0.5, 0.01)]),
  ev('f', 'Will NVIDIA (NVDA) close above ___ on January 8?', '2027-01-08', [mk('$130', 0.7, 0.4), mk('$140', 0.3, 0.5)]),
  ev('g', 'Will Tesla (TSLA) close above ___ end of December?', '2026-12-31', [mk('$400', 0.5, 0.01), mk('$420', 0.2, 0.01)]),
] }, ctx);
assert.deepEqual(poly.map((b) => [b.link.split('/').pop(), b.kind, b.end]), [['a', 'above', '2026-12-31'], ['b', 'touch', '2027-01-01'], ['c', 'yes', '2028-01-01'], ['d', 'touch', '2027-01-29'], ['d', 'touch', '2027-03-31']], 'day bets, wide spreads and other companies are left out');
assert.deepEqual([poly[0].mid, poly[0].side, poly[0].rows], [135, 0, [[130, 0.7], [140, 0.3]]]);
assert.deepEqual([poly[1].up, poly[1].down], [[152, 0.14], [112, 0.04]]);
assert.deepEqual([Math.round(poly[2].level), poly[2].side], [165, 1], 'a market value is read as a price per share');
// One answer left: its own question fills in the blank. Songs, scoreboards and
// bets that are all but settled are left out.
const lone = (slug, title, q, p) => ev(slug, title, '2027-02-24', [{ ...mk('', p, 0.02), question: q }]);
assert.deepEqual(polyBets({ events: [
  lone('h', 'Will NVIDIA (NVDA) Q4 Data Center revenue be above __?', 'Will NVIDIA (NVDA) Q4 Data Center revenue be above $60B?', 0.75),
  lone('i', 'Will Nvidia (NVDA) beat quarterly earnings?', 'Will Nvidia (NVDA) beat quarterly earnings?', 0.77),
  lone('j', 'Another critical NVIDIA incident by...?', 'Another critical NVIDIA incident by...?', 0.13),
  lone('k', "Will NVIDIA's top song be a Christmas one?", '', 0.4),
  lone('l', 'Will an NVIDIA model reach the top Arena score?', '', 0.4),
  lone('m', 'Will NVIDIA acquire Intel?', '', 0.01),
  lone('n', 'Nvidia vs Apple, higher valuation on December 31?', '', 0.4),
] }, ctx).map((b) => [b.title, b.kind, b.p]), [['Will NVIDIA (NVDA) Q4 Data Center revenue be above $60B?', 'event', 0.75], ['Will Nvidia (NVDA) beat quarterly earnings?', 'event', 0.77]]);
const mq = (question, probability, n, close) => ({ question, outcomeType: 'BINARY', probability, uniqueBettorCount: n, closeTime: Date.parse(close), createdTime: Date.parse('2026-02-01'), isResolved: false, url: 'https://manifold.markets/x/y' });
const mani = manifoldBets([
  mq('Nvidia stock at $100 or below by 2028', 0.16, 13, '2027-12-31'),
  mq('Will Tesla overtake NVIDIA in market cap before 2030?', 0.14, 79, '2030-01-01'),
  mq('Will Jensen Huang be NVIDIA CEO at EOY 2027?', 0.56, 32, '2027-12-31'),
  mq('Will Nvidia (NVDA) close above $150 in 2027?', 0.6, 3, '2027-12-31'),
  mq('Will Nvidia (NVDA) close above $900 in 2027?', 0.02, 50, '2027-12-31'),
  mq('Will Nvidia outperform the S&P 500 after the scandal?', 0.6, 50, '2027-12-31'),
], ctx);
assert.deepEqual(mani.map((b) => [b.kind, b.level, b.below, b.side, b.people]), [['yes', 100, true, null, 13]], 'only plain price questions with enough forecasters');
assert.deepEqual(pickBets([...poly, ...mani], T).map((b) => [b.h, b.src, b.kind]), [['weeks', 'Polymarket', 'above'], ['weeks', 'Polymarket', 'touch'], ['near', 'Polymarket', 'touch'], ['long', 'Polymarket', 'yes'], ['long', 'Manifold', 'yes']]);

// ---------- the odds in options prices, against theory ----------
const erf = (x) => {
  const t = 1 / (1 + 0.3275911 * Math.abs(x));
  const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return x >= 0 ? y : -y;
};
const cdf = (z) => 0.5 * (1 + erf(z / Math.SQRT2));
const RATE = 0.04;
const callAt = (S, K, y, v) => {
  const s = v * Math.sqrt(y);
  const d = (Math.log(S / K) + (RATE + (v * v) / 2) * y) / s;
  return S * cdf(d) - K * Math.exp(-RATE * y) * cdf(d - s);
};
// Options priced from a known curve of volatility, with a gap between bid and
// ask, and what that curve says the true odds are.
function market(S, v, slope, bend, days, gap = 0.03) {
  const y = days / 365;
  const reach = Math.exp(2 * v * Math.sqrt(y)); // strikes run about two standard deviations out
  const iv = (K) => Math.max(0.1, v + slope * Math.log(K / S) + bend * Math.log(K / S) ** 2);
  const below = (K) => 1 + (Math.exp(RATE * y) * (callAt(S, K * 1.001, y, iv(K * 1.001)) - callAt(S, K * 0.999, y, iv(K * 0.999)))) / (K * 0.002);
  const at = (p) => {
    let [a, b] = [S * 0.01, S * 15];
    for (let i = 0; i < 60; i++) below((a + b) / 2) < p ? (a = (a + b) / 2) : (b = (a + b) / 2);
    return (a + b) / 2;
  };
  const side = (type) => {
    const out = [];
    for (let m = 1 / reach; m <= reach; m += reach / 60) {
      const K = Math.round(S * m);
      const call = callAt(S, K, y, iv(K));
      const x = type === 'C' ? call : call - S + K * Math.exp(-RATE * y);
      const h = Math.max(0.01, x * gap);
      out.push({ strike: K, bid: Math.max(0, x - h), ask: x + h, last: x, oi: 120, vol: 14 });
    }
    return out;
  };
  const chain = { price: S, expiration: Math.round((NOW + days * 864e5) / 1000), calls: side('C'), puts: side('P') };
  return { chain, lo: at(0.16), mid: at(0.5), hi: at(0.84), up: 1 - below(S) };
}
for (const [S, v, slope, bend, days] of [[135, 0.45, 0, 0, 31], [135, 0.45, -0.18, 0.15, 115], [135, 0.45, -0.18, 0.15, 360], [390, 0.7, -0.2, 0.1, 360], [684, 0.16, -0.25, 0.3, 115]]) {
  const m = market(S, v, slope, bend, days);
  const o = impliedOdds(m.chain, NOW, { step: 0.1 });
  const note = `S ${S}, volatility ${v}, ${days} days`;
  assert.ok(Math.abs(o.lo / m.lo - 1) < 0.02, `low end, ${note}: ${o.lo} against ${m.lo}`);
  assert.ok(Math.abs(o.mid / m.mid - 1) < 0.02, `middle, ${note}: ${o.mid} against ${m.mid}`);
  assert.ok(Math.abs(o.hi / m.hi - 1) < 0.02, `high end, ${note}: ${o.hi} against ${m.hi}`);
  assert.ok(Math.abs(o.up - m.up) < 0.02, `chance up, ${note}: ${o.up} against ${m.up}`);
  assert.ok(o.upBig < o.up && o.downBig < 1 - o.up, note);
}
// Too few contracts gives nothing rather than a guess.
assert.equal(impliedOdds({ price: 45, expiration: Math.round(NOW / 1000 + 100 * 86400), calls: [{ strike: 50, bid: 0, ask: 5, last: null, oi: 0, vol: 0 }], puts: [] }, NOW), null);

// Prices of options that hardly trade can say almost anything, so they are not used.
{
  const y = 23 / 365;
  const quote = (type, strike, bid, ask, last = (bid + ask) / 2, vol = 0, oi = 40) => ({ type, strike, bid, ask, last, vol, oi });
  const chain = (calls, puts) => ({ price: 15.6, expiration: Math.round(NOW / 1000 + 23 * 86400), calls, puts });
  // A real one: no buyers at all, and a last trade from who knows when.
  assert.equal(impliedOdds(chain([quote('C', 20, 0, 0.25, 0.22, 1, 25), quote('C', 22.5, 0, 0.5, 0.11, 30, 78)], [quote('P', 15, 0, 1, 0.5, 0, 5)]), NOW), null);
  const fairly = (gap, vol, quoted = true) => [16, 17, 18, 19].map((k) => [k, callAt(15.6, k, y, 0.6)]).map(([k, x]) => quote('C', k, quoted ? x * (1 - gap) : 0, quoted ? x * (1 + gap) : 0, x, vol));
  const under = (gap, vol, quoted = true) => [15, 14, 13].map((k) => [k, callAt(15.6, k, y, 0.6) - 15.6 + k * Math.exp(-RATE * y)]).map(([k, x]) => quote('P', k, quoted ? x * (1 - gap) : 0, quoted ? x * (1 + gap) : 0, x, vol));
  assert.ok(Math.abs(impliedOdds(chain(fairly(0.1, 5), under(0.1, 5)), NOW).iv - 0.6) < 0.03);
  assert.equal(impliedOdds(chain(fairly(0.7, 5), under(0.7, 5)), NOW), null, 'buyers and sellers too far apart');
  assert.equal(impliedOdds(chain(fairly(0.1, 5), []), NOW), null, 'calls alone say nothing about a fall');
  // While the market is closed Yahoo shows no quotes, so contracts that traded count.
  assert.ok(impliedOdds(chain(fairly(0.1, 40, false), under(0.1, 40, false)), NOW));
  assert.equal(impliedOdds(chain(fairly(0.1, 2, false), under(0.1, 2, false)), NOW), null);
  assert.equal(priced([]), false);
}

const exp = (days) => Math.floor((NOW + days * 864e5) / 1000 / 86400) * 86400;
const picks = pickExpiries([3, 10, 31, 52, 115, 178, 360, 757].map(exp), NOW);
assert.deepEqual([picks.weeks, picks.near, picks.long], [exp(31), exp(115), exp(360)]);
assert.equal(pickExpiries([17, 24, 31, 38].map(exp), NOW).weeks, exp(24), 'the monthly options, the third Friday, before a weekly that is a little closer');
const few = pickExpiries([24, 59, 177].map(exp), NOW);
assert.deepEqual([few.long, few.stretch], [null, exp(177)], 'the longest one stands in when nothing runs a year');

// Weekly prices that rise 0.3% a week with a steady wobble.
const bars = Array.from({ length: 520 }, (_, i) => ({ t: 1.48e9 + i * 604800, c: 50 * 1.003 ** i * (1 + 0.04 * Math.sin(i * 2.4)) }));
const hist = historyStats(bars);
assert.equal(hist.long.up, 1);
assert.ok(hist.weeks.up > 0.5 && hist.weeks.up < 0.8 && hist.vol > 0.2);
assert.equal(historyStats(bars.slice(0, 40)), null);
const near = market(135, 0.5, -0.1, 0.05, 115).chain;
const mixed = likely({ price: 135, chains: new Map([[1, near]]), picks: { weeks: null, near: 1, long: null, stretch: 1 }, hist, now: NOW });
assert.deepEqual([mixed.weeks.basis, mixed.near.basis, mixed.long.basis], ['swings', 'options', 'stretched'], 'each range says what it rests on');
assert.ok(mixed.weeks.end && mixed.long.end && mixed.long.from);
// A year out there is a contract, but nobody trades it.
const dead = { price: 135, expiration: Math.round(NOW / 1000 + 360 * 86400), calls: [{ strike: 150, bid: 0, ask: 9, last: 2, vol: 0, oi: 3 }], puts: [] };
const far = likely({ price: 135, chains: new Map([[1, near], [2, dead]]), picks: { weeks: null, near: 1, long: 2 }, hist, now: NOW });
assert.deepEqual([far.long.basis, far.long.from, Math.round(far.long.iv * 100)], ['stretched', far.near.end, Math.round(far.near.iv * 100)]);
assert.deepEqual(likely({ price: 135, chains: new Map(), picks: {}, hist: null, now: NOW }), { weeks: null, near: null, long: null });

// ---------- analysts ----------
const trendOf = (t) => Object.values(revisions(t));
for (const [t, want] of [
  [{ up30: 28, down30: 2, eps: 1.5, eps30: 1.4 }, [1, 'rising']],
  [{ up30: 1, down30: 9, eps: 1.5, eps30: 1.499 }, [-1, 'falling']],
  [{ up30: 1, down30: 3, eps: 17.6, eps30: 17 }, [0, 'mixed']], // more cuts, yet the average rose
  [{ up30: 5, down30: 5, eps: 1.5, eps30: 1.495 }, [0, 'mixed']],
  [{ up30: 0, down30: 0, eps: 1.5, eps30: 1.5 }, [0, 'steady']],
  [{ up30: 0, down30: 0, eps: -0.2, eps30: -0.3 }, [1, 'rising']], // a smaller loss is better
  [{ up30: 1, down30: 0 }, [0, 'steady']],
  [{}, [null, null]],
  [null, [null, null]],
]) assert.deepEqual(trendOf(t), want, JSON.stringify(t));
const av = analystView({
  analyst: { targetMean: 151, targetHigh: 220, targetLow: 90, recMean: 1.6, numAnalysts: 52, trend: { strongBuy: 10, buy: 30, hold: 9, sell: 2, strongSell: 1 }, actions: [{ date: '2026-12-10', firm: 'UBS', action: 'main', target: 160, priorTarget: 150 }, { date: '2026-12-02', firm: 'Mizuho', action: 'main', target: 140, priorTarget: 155 }] },
  trend: [{ period: 'This quarter', eps: 1.52, epsGrowth: 43, up30: 28, down30: 2 }, { period: 'Next quarter', eps: 1.6, epsGrowth: 38, up30: 2, down30: 22 }, { period: 'This year', eps: 0.02 }, { period: 'Next year', eps: 1.9, epsGrowth: 9400, revGrowth: 39 }],
  facts: { earningsDate: '2027-01-28', earningsEstimate: false },
  price: 135,
  today: T,
});
assert.deepEqual([av.weeks.lean, av.weeks.reports[0].date, av.near.lean, av.near.reports[0].date, av.near.reports[0].estimate], [1, '2027-01-28', -1, '2027-04-29', true], 'each report sits in the time frame of its own date');
assert.deepEqual([av.long.lean, Math.round(av.long.upside), av.long.raised, av.long.cut, av.long.buy], [1, 12, 1, 1, 40]);
assert.deepEqual([av.weeks.word, av.near.word], ['rising', 'falling']);
assert.deepEqual([av.long.nextYear.epsGrowth, av.long.nextYear.epsBefore, av.long.nextYear.revGrowth], [null, 0.02, 39], 'growth from next to nothing is shown as two numbers');
assert.deepEqual(analystView({ analyst: { targetMean: null, numAnalysts: 0 }, trend: null, facts: null, price: 135, today: T }), { weeks: null, near: null, long: null });

// ---------- putting the groups side by side ----------
const agree = (analysts, people, crowd) => L.agree({ analysts, people, crowd });
assert.deepEqual([agree(1, 1, 1).head, agree(1, 1, null).head, agree(1, 1, 0).head, agree(1, -1, null).head, agree(null, null, 1).head, agree(null, null, null).head, agree(0, 0, null).head], ['All three point up', 'Both point up', 'Mostly up', 'They disagree', 'Up, social only', 'No dated views yet', 'No clear side']);
assert.equal(agree(1, -1, null).text, 'Analysts point up. Famous investors point down.');
assert.equal(agree(1, -1, null).tone, 'split');
assert.deepEqual([agree(0, null, null).head, agree(0, null, null).text], ['No clear side, analysts only', 'Analysts point neither way.']);
assert.equal(L.crowdLean(null, { up: 65, down: 35 }), 1);
assert.equal(L.crowdLean(-1, { up: 65, down: 35 }), -1, 'posts come before a poll');
assert.equal(L.crowdLean(null, null), null);
assert.deepEqual([L.money(1135.2), L.money(13.4), L.money(0.85), L.span(83.4, 199), L.span(8.6, 14.3), L.pct(-0.2), L.pct(12.4), L.pct(-3)], ['$1,135', '$13.40', '$0.85', '$83 to $199', '$8.60 to $14.30', '0%', '+12%', '-3%']);
assert.deepEqual([L.rangeText(118, 154, 135), L.rangeText(0.02, 5.22, 3.07), L.rangeText(0.02, 5.22, 3.07, 'and')], ['$118 to $154', 'Near $0 to $5.22', 'almost nothing and $5.22']);
assert.deepEqual([L.moveText(118, 154, 135), L.moveText(0.02, 5.22, 3.07)], ['-13% to +14%', '-90% or worse to +70%']);
assert.deepEqual([L.perShare(1.52), L.perShare(-0.2)], ['profit of $1.52 a share', 'a loss of $0.20 a share']);
assert.deepEqual([L.versus({ epsGrowth: 71 }, 'a year earlier'), L.versus({ epsGrowth: null, epsBefore: -0.3 }, 'a year earlier'), L.versus({}, 'a year earlier')], [', +71% from a year earlier', ', against a loss of $0.30 a year earlier', '']);
assert.deepEqual([L.monthAgo({ eps: 1.52, eps30: 1.4 }), L.monthAgo({ eps: 1.52, eps30: 1.521 }), L.monthAgo({ eps: 1.52 })], ['A month ago the estimate was $1.40.', 'The estimate has not moved in a month.', '']);
assert.deepEqual([L.revised({ up30: 1, down30: 3, eps: 17.6, eps30: 17 }), L.revised({ up30: 28, down30: 2, eps: 1.5, eps30: 1.4 }), L.revised({})], ['1 estimate raised and 3 cut in 30 days, though the average went up.', '28 estimates raised and 2 cut in 30 days.', '']);
assert.equal(L.few(['Ann', 'Bo', 'Cy', 'Di', 'Ed'], 3), 'Ann, Bo, Cy and 2 more');
assert.equal(L.day('2027-01-22', T), 'Jan 22');
assert.equal(L.day('2027-12-17', T), 'Dec 17, 2027');

const odds = { weeks: { lo: 118.2, mid: 135, hi: 154, days: 31, end: '2027-01-22', basis: 'options' }, near: { lo: 103, mid: 136, hi: 171, days: 115, end: '2027-04-16', basis: 'options' }, long: { lo: 83.4, mid: 133, hi: 199, days: 360, end: '2027-12-17', basis: 'options' } };
const text = L.gist({ ticker: 'NVDA', likely: { odds, price: 135 }, analysts: av, people: { views: pv }, crowd: cv }, T);
assert.match(text, /^Options prices give NVDA about a 2 in 3 chance of being between \$118 and \$154 on Jan 22, and between \$83 and \$199 on Dec 17, 2027\./);
assert.match(text, /Analysts' average target is \$151 in about a year, 12% above today\./);
assert.match(text, /Of the famous investors in the news, Dan Ives points up while Michael Burry points down\./);
assert.match(text, /On social, 3 posts that look ahead expect a rise and 1 a fall\./);
assert.match(L.gist({ ticker: 'X', likely: { price: 135, odds: { weeks: { ...odds.weeks, basis: 'swings' } } } }, T), /^Going by how much it usually moves/);
assert.match(L.gist({ ticker: 'X', likely: { price: 135, odds: { weeks: odds.weeks, long: { ...odds.long, basis: 'swings' } } } }, T), /^Options prices and its usual swings give X/);
assert.equal(L.gist({ ticker: 'X' }, T), '');

// The chart's range starts at today's price and passes through each date.
const cone = Object.values(odds);
assert.deepEqual(L.coneAt(135, cone, 0), { lo: 135, mid: 135, hi: 135 });
assert.deepEqual(Object.values(L.coneAt(135, cone, 31)).map((x) => Math.round(x * 10) / 10), [118.2, 135, 154]);
const half = L.coneAt(135, cone, 70);
assert.ok(half.lo < 118.2 && half.lo > 103 && half.hi > 154 && half.hi < 171);
assert.equal(L.coneAt(135, cone, 361), null, 'never drawn past the last date');
assert.deepEqual(L.ticks(83, 199, 5), [100, 125, 150, 175]);
const ys = L.spread([10, 12, 13, 90], 14, 0, 100);
assert.ok(ys.every((y, i) => i === 0 || y - ys[i - 1] >= 14 - 1e-9) && ys[3] <= 100);

// One stock's row on the outlook page.
const row = {
  t: 'NVDA', p: 135,
  likely: { weeks: [118, 154, 0.5, 'options', '2027-01-22'] },
  analysts: { weeks: [1, '2027-01-28', 43, 1.52, 'rising'], near: null, long: [1, 151, 12, 52] },
  people: { weeks: null, near: null, long: [-1, [], ['Dan Niles'], []], none: [1, ['Dan Ives'], [], []] },
  crowd: { weeks: null, near: null, long: [1, 12, 3, 180], none: null, poll: ['weeks', 65, 35, 4410] },
  bets: { weeks: null, near: null, long: [1, 'Polymarket'] },
};
assert.deepEqual(L.marksOf(row, 'weeks', T).map((m) => [m.v, m.text]), [[1, 'Profit estimates rising'], [1, 'Poll 65% up']]);
assert.deepEqual(L.marksOf(row, 'long', T).map((m) => [m.v, m.text]), [[1, '$151 target, +12%'], [-1, 'Dan Niles'], [1, 'Social 12 to 3'], [1, 'Real money bets']]);
assert.deepEqual(L.marksOf(row, 'near', T), []);
assert.deepEqual([[1, 0], [0, 2], [3, 0], [2, 1]].map(([up, down]) => L.marksOf({ crowd: { weeks: [null, up, down, null] } }, 'weeks', T)[0].text), ['Only 1 social post, up', 'Only 2 social posts, both down', 'Only 3 social posts, all up', 'Only 3 social posts, 2 up, 1 down']);
const score = L.rowScore(row);
assert.deepEqual([score.up, score.clash, score.views, score.upside], [3.5, 1, 5.5, 12]);
assert.deepEqual(L.mergeRow({ t: 'NVDA', n: 'NVIDIA', on: ['desk'], at: { likely: 1 } }, { t: 'NVDA', n: 'NVIDIA Corporation', at: { crowd: 2 }, crowd: null }), { t: 'NVDA', n: 'NVIDIA', on: ['desk'], at: { likely: 1, crowd: 2 }, crowd: null });
assert.equal(L.betText(poly[1], T), 'By Jan 1, 14% chance it touches $152 and 4% chance it drops to $112.');
assert.ok(L.hasOutlook('Stock', 'NVDA') && L.hasOutlook('ETF', 'SPY') && !L.hasOutlook('Stock', 'BTC-USD') && !L.hasOutlook('Index', 'SPX'));
console.log('outlook ok');
