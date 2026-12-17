// Offline test for the home page market news section: themes, tickers,
// merging copies of a story, ranking, social picks, this week's catalysts,
// the whole build with mocked feeds, and the HTML.
// Run: node test/marketnews.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { themesOf, tickersIn, mergeHeadlines, pickSocial, mentionSpikes, themeTally, buildMarketNews, FEEDS, parseBing, bingLink, parseRedditAtom } from '../src/marketnews.js';
import { decode } from '../src/sources/news.js';
import { marketNewsHtml, weekDays, weekCatalysts, catalystsHtml, itemHtml } from '../public/marketnews.js';

for (const f of ['src/marketnews.js', 'public/marketnews.js', 'public/marketnews.css']) assert.ok(!readFileSync(new URL('../' + f, import.meta.url), 'utf8').includes('—'), `${f} has no em dash`);

const NOW = Date.parse('2026-11-30T15:00:00Z'); // Monday 10 am New York
const hAgo = (h) => new Date(NOW - h * 36e5).toISOString();

// Themes and tickers
assert.deepEqual(themesOf('Powell signals rate cuts as inflation cools').slice(0, 2), ['fed', 'inflation']);
assert.ok(themesOf('Oil jumps as OPEC extends output cuts').includes('energy'));
assert.ok(themesOf('Goldman upgrades Apple to buy').includes('analyst'));
assert.deepEqual(tickersIn('Morgan Stanley upgrades Nvidia (NVDA) and cuts Intel (NASDAQ: INTC)'), ['NVDA', 'INTC']);
assert.deepEqual(tickersIn('$TSLA and $SPY ripping, CEO says AI (AI) is huge'), ['TSLA', 'SPY']);
assert.deepEqual(tickersIn('Stocks rise in the US'), []);

// Merge: copies of one story fold into one with an outlet count; noise and old stories go.
const merged = mergeHeadlines(
  [
    [
      { title: 'Stocks rally as Fed signals December rate cut', publisher: 'Reuters', time: hAgo(1), link: 'https://r/1' },
      { title: 'Best credit cards of December', publisher: 'Reuters', time: hAgo(1), link: 'https://r/x' },
      { title: 'Old story about the Fed', publisher: 'Reuters', time: hAgo(80), link: 'https://r/old' },
      { title: 'Company picnic photos released', publisher: 'Reuters', time: hAgo(1), link: 'https://r/p' },
    ],
    [
      { title: 'Stocks rally as Fed signals a December rate cut', publisher: 'CNBC', time: hAgo(0.5), link: 'https://c/1' },
      { title: 'Crude oil slips as OPEC meeting nears', publisher: 'CNBC', time: hAgo(3), link: 'https://c/2' },
    ],
  ],
  { now: NOW, maxAgeH: 36 }
);
const fed = merged.find((m) => /Fed signals/.test(m.title));
assert.equal(fed.sources, 2, 'two outlets carry the Fed story');
assert.deepEqual(fed.outlets, ['Reuters', 'CNBC']);
assert.equal(fed.time, hAgo(0.5), 'keeps the newest time');
assert.ok(!merged.some((m) => /credit cards|Old story/.test(m.title)), 'noise and stale stories dropped');
assert.equal(merged[0], fed, 'the Fed story ranks first');
assert.ok(fed.tone > 0);

// Social picks: ticker spam and old posts dropped, traction ranks higher.
const social = pickSocial(
  [
    { kind: 'social', platform: 'StockTwits', title: '$SPY $QQQ $IWM', likes: 900, time: hAgo(1) },
    { kind: 'social', platform: 'StockTwits', title: 'Futures ripping after the Fed comments, $SPY to new highs this week', likes: 40, followers: 20000, time: hAgo(1), sentiment: 'Bullish', tickers: ['SPY'] },
    { kind: 'social', platform: 'Reddit r/stocks', title: 'What does the jobs report on Friday mean for rate cuts?', likes: 3, comments: 1, time: hAgo(2) },
    { kind: 'social', platform: 'Reddit r/wallstreetbets', title: 'NVDA earnings were a bloodbath for my calls this week', likes: 8000, comments: 1200, time: hAgo(5) },
    { kind: 'social', platform: 'Reddit r/stocks', title: 'This is a post from three days ago about stocks', likes: 9000, time: hAgo(72) },
  ],
  NOW
);
assert.equal(social.length, 3);
assert.ok(/bloodbath/.test(social[0].title), 'the post with the most traction leads');
assert.equal(social.find((p) => /Futures/.test(p.title)).tone, 1, 'StockTwits tag sets the tone');

const spikes = mentionSpikes([
  { ticker: 'AAA', mentions: 400, mentions24hAgo: 100 },
  { ticker: 'BBB', mentions: 50, mentions24hAgo: 45 },
  { ticker: 'CCC', mentions: 10, mentions24hAgo: 1 },
]);
assert.deepEqual(spikes.map((s) => s.ticker), ['AAA', 'BBB']);
assert.equal(spikes[0].change, 300);

const tally = themeTally(merged);
assert.equal(tally[0].id, 'fed');

// This week's catalysts: Monday Nov 30 to Friday Dec 4; weekend rolls forward.
assert.deepEqual(weekDays(NOW), ['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04']);
assert.deepEqual(weekDays(Date.parse('2026-12-03T15:00:00Z')), ['2026-12-03', '2026-12-04']);
assert.equal(weekDays(Date.parse('2026-12-05T15:00:00Z'))[0], '2026-12-07');
const week = weekCatalysts(
  [
    { date: '2026-12-01', type: 'ismm', impact: 2, time: '10:00', title: 'ISM manufacturing' },
    { date: '2026-12-04', type: 'jobs', impact: 3, time: '08:30', title: 'Jobs report (nonfarm payrolls)' },
    { date: '2026-12-03', type: 'claims', impact: 1, time: '08:30', title: 'Weekly jobless claims' },
    { date: '2026-12-02', type: 'earnings', impact: 3, tickers: ['CRM'], title: 'CRM earnings' },
    { date: '2026-12-02', type: 'earnings', impact: 2, tickers: ['SMALL'], title: 'SMALL earnings' },
    { date: '2026-12-09', type: 'fomc', impact: 3, time: '14:00', title: 'FOMC rate decision' },
  ],
  NOW
);
assert.equal(week.length, 5);
assert.equal(week[1].events[0].title, 'ISM manufacturing');
assert.deepEqual(week[2].earnings, [{ t: 'CRM', session: null }]);
assert.equal(week[3].events.length, 0, 'low impact claims left out');
const ch = catalystsHtml(week, NOW);
assert.ok(ch.includes('Today') && ch.includes('8:30 am') && ch.includes('#/t/CRM') && ch.includes('No major events'));

// Full build with every feed mocked.
const rss = (items) => `<rss><channel>${items.map(([t, h, src]) => `<item><title>${t}</title><link>https://example.com/${encodeURIComponent(t)}</link><pubDate>${new Date(NOW - h * 36e5).toUTCString()}</pubDate>${src ? `<source url="https://x">${src}</source>` : ''}</item>`).join('')}</channel></rss>`;
globalThis.fetch = async (url) => {
  const u = String(url);
  const ok = (body, type = 'text/xml') => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status: 200, headers: { 'content-type': type } });
  if (u.includes('bing.com')) return new Response('down', { status: 503 }); // Google fallback path
  if (u.includes('site%3Areuters.com')) return ok(rss([['Wall Street rises as Treasury yields fall before jobs data - Reuters', 1, 'Reuters']]));
  if (u.includes('site%3Abloomberg.com')) return new Response('nope', { status: 503 });
  if (u.includes('upgrades')) return ok(rss([['JPMorgan upgrades Nvidia (NVDA) to overweight - Barron\'s', 3, "Barron's"]]));
  if (u.includes('strategist')) return ok(rss([['Goldman strategists raise S&amp;P 500 year-end target - Bloomberg', 20, 'Bloomberg']]));
  if (u.includes('news.google.com')) return ok(rss([['Stocks rise as Fed rate cut bets build - AP News', 2, 'AP News']]));
  if (u.includes('cnbc.com')) return ok(rss([['Stocks rise as Fed rate cut bets build', 1.5]]));
  if (u.includes('dowjones') || u.includes('yahoo.com/news')) return ok(rss([['Oil prices slide as OPEC talks drag', 4], ['This payment stock is a buy, UBS says', 5]]));
  if (u.includes('streams/trending')) return ok({ messages: [{ id: 5, body: 'Market looks strong into the jobs report Friday $SPY', created_at: hAgo(1), user: { username: 'trader1', followers: 5000 }, likes: { total: 12 }, symbols: [{ symbol: 'SPY' }], entities: { sentiment: { basic: 'Bullish' } } }] }, 'application/json');
  if (u.includes('trending/symbols')) return ok({ symbols: [{ symbol: 'NVDA', title: 'NVIDIA' }, { symbol: 'BTC.X', title: 'Bitcoin' }] }, 'application/json');
  if (u.includes('reddit.com/r/wallstreetbets')) return ok({ data: { children: [{ data: { title: 'Powell speaks Wednesday, positioning for a big move in QQQ', score: 2500, num_comments: 800, permalink: '/r/wallstreetbets/comments/abc/x/', created_utc: (NOW - 3 * 36e5) / 1000 } }] } }, 'application/json');
  if (u.includes('reddit.com')) return new Response('blocked', { status: 403 });
  if (u.includes('apewisdom')) return ok({ results: [{ ticker: 'GME', name: 'GameStop', rank: 1, mentions: 500, mentions_24h_ago: 100 }] }, 'application/json');
  return new Response('?', { status: 404 });
};
const env = { REDDIT_POSTS: '1', AI: { run: async () => ({ response: 'Stocks are rising as rate cut bets build ahead of Friday’s jobs data — while oil slides.' }) } };
const d = await buildMarketNews(env, { now: NOW });
assert.equal(d.feeds.bloomberg.ok, false);
assert.equal(d.feeds.rstocks.ok, false);
assert.ok(d.feeds.reuters.ok && d.feeds.cnbc.ok);
const rise = d.news.find((n) => /Fed rate cut bets/.test(n.title));
assert.ok(rise && rise.sources >= 2, 'AP and CNBC copies fold into one story');
assert.ok(d.news.some((n) => n.publisher === 'Reuters' && !/ - Reuters$/.test(n.title)), 'publisher split from the Google title');
assert.equal(d.analyst[0].tickers[0], 'NVDA');
assert.ok(d.analyst.some((a) => /UBS says/.test(a.title)) && !d.news.some((n) => /UBS says/.test(n.title)), 'analyst calls in the news feeds move to the analyst column');
assert.ok(d.analyst.some((a) => /S&P 500 year-end/.test(a.title)), 'entities decoded');
assert.equal(d.social.length, 2);
assert.ok(d.social.some((s) => s.platform === 'Reddit r/wallstreetbets' && s.link.startsWith('https://www.reddit.com/')));
assert.deepEqual(d.trending.map((t) => t.ticker), ['NVDA']);
assert.equal(d.spikes[0].ticker, 'GME');
assert.ok(d.brief && !d.brief.includes('—'), 'AI brief has no em dash');
assert.equal(FEEDS.length, 11);

// Entities, Bing and Reddit Atom parsing
assert.equal(decode('This biotech&amp;#x2019;s stock isn&#39;t &quot;done&quot;'), 'This biotech\u2019s stock isn\'t "done"');
assert.equal(bingLink('http://www.bing.com/news/apiclick.aspx?ref=FexRss&url=https%3a%2f%2fwww.reuters.com%2fmarkets%2fx&c=1'), 'https://www.reuters.com/markets/x');
const bi = parseBing('<rss><channel><item><title>Stocks climb as yields ease</title><link>http://www.bing.com/news/apiclick.aspx?url=https%3a%2f%2fwww.reuters.com%2fa</link><pubDate>Mon, 30 Nov 2026 14:00:00 GMT</pubDate><News:Source>Reuters</News:Source></item></channel></rss>');
assert.deepEqual(bi[0], { title: 'Stocks climb as yields ease', link: 'https://www.reuters.com/a', time: '2026-11-30T14:00:00.000Z', source: 'Reuters' });
const atom = parseRedditAtom('<feed><entry><author><name>/u/x</name></author><link href="https://www.reddit.com/r/stocks/comments/1/fed_week/" /><updated>2026-11-30T13:00:00+00:00</updated><title>Fed week: what to watch &amp;amp; why</title></entry><entry><link href="https://evil.example/x"/><title>spam</title></entry></feed>', 'stocks');
assert.equal(atom.length, 1);
assert.equal(atom[0].title, 'Fed week: what to watch & why');
assert.equal(atom[0].platform, 'Reddit r/stocks');

// HTML
const html = marketNewsHtml(d, week, NOW);
assert.ok(html.includes('What is moving the market'));
assert.ok(html.includes('Headlines') && html.includes('Analyst calls') && html.includes('Social chatter'));
assert.ok(html.includes('Scheduled this week'));
assert.ok(html.includes('Not loading right now: Bloomberg'));
assert.ok(html.includes('AI summary'));
assert.ok(html.includes('target="_blank" rel="noopener noreferrer"'));
assert.ok(html.includes('data-theme="fed"') || html.includes('data-theme="yields"'));
assert.ok(!html.includes('—'));
// Unsafe links are not rendered as links; text is escaped.
const bad = itemHtml({ kind: 'news', title: '<script>x</script>', link: 'javascript:alert(1)', publisher: 'X', time: hAgo(1) }, 0, NOW);
assert.ok(!bad.includes('<script>') && !bad.includes('javascript:') && !bad.includes('<a class="mn-title"'));
// Empty data still renders.
assert.ok(marketNewsHtml({ news: [], analyst: [], social: [], feeds: {} }, [], NOW).includes('Nothing from these sources'));

console.log('marketnews: all tests passed');
