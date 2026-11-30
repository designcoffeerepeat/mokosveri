// Market news: the stories most likely to drive the whole market today and
// this week, from three kinds of source, for the home page section below the
// breakout watch.
// 1. Hard news: Reuters, Bloomberg, AP and WSJ through Google News, plus the
//    CNBC, MarketWatch and Yahoo Finance RSS feeds.
// 2. Analysts: rating changes, price targets and strategist outlooks from the
//    big banks, found through Google News searches.
// 3. Social: StockTwits' trending stream and symbols, ApeWisdom (Reddit)
//    mention spikes, and top posts on r/stocks and r/wallstreetbets.
// Every feed is optional: one that fails is listed in `feeds` and the rest
// still show. Stories are tagged with a market theme and ranked by how
// market moving the theme is, how new the story is and how many outlets
// carry it.
import { getJSON, getText, BROWSER_UA, settle, withBudget } from './util.js';
import { parseRss, lexiconTone } from './sources/news.js';
import { apeWisdom, stocktwitsTrending } from './sources/social.js';

export const NEWS_KEY = 'mnews:v1';
export const FRESH_MS = 15 * 60e3;
export const STALE_MS = 12 * 3600e3;
const H = { 'User-Agent': BROWSER_UA };
const gn = (q) => `https://news.google.com/rss/search?q=${encodeURIComponent(q)}&hl=en-US&gl=US&ceid=US:en`;

// kind: news | analyst. `pub` overrides the publisher Google appends to titles.
export const FEEDS = [
  { id: 'reuters', kind: 'news', label: 'Reuters', url: gn('site:reuters.com (stocks OR markets OR Fed OR economy OR earnings) when:1d') },
  { id: 'bloomberg', kind: 'news', label: 'Bloomberg', url: gn('site:bloomberg.com (stocks OR markets OR Fed OR economy) when:1d') },
  { id: 'apwsj', kind: 'news', label: 'AP and WSJ', url: gn('(site:apnews.com OR site:wsj.com) (stocks OR "Wall Street" OR Fed OR economy) when:1d') },
  { id: 'gnmarkets', kind: 'news', label: 'Google News', url: gn('("stock market" OR "Wall Street" OR "S&P 500" OR Nasdaq OR "Dow Jones") when:1d') },
  { id: 'cnbc', kind: 'news', label: 'CNBC', pub: 'CNBC', url: 'https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=100003114' },
  { id: 'cnbcecon', kind: 'news', label: 'CNBC Economy', pub: 'CNBC', url: 'https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=20910258' },
  { id: 'marketwatch', kind: 'news', label: 'MarketWatch', pub: 'MarketWatch', url: 'https://feeds.content.dowjones.io/public/rss/mw_topstories' },
  { id: 'yahoo', kind: 'news', label: 'Yahoo Finance', pub: 'Yahoo Finance', url: 'https://finance.yahoo.com/news/rssindex' },
  { id: 'ratings', kind: 'analyst', label: 'Rating changes', url: gn('(upgrades OR downgrades OR "price target" OR "initiates coverage" OR "upgraded to" OR "downgraded to") stock when:2d') },
  { id: 'strategists', kind: 'analyst', label: 'Strategist outlooks', url: gn('(strategist OR strategists OR "S&P 500 target" OR "market outlook" OR "year-end target") (Goldman OR "Morgan Stanley" OR JPMorgan OR "Bank of America" OR Citi OR UBS OR "Wells Fargo" OR Barclays OR Deutsche) when:4d') },
];

// Market themes, strongest first. weight is how much a story on the theme
// tends to move the whole market.
export const THEMES = [
  ['fed', 'Fed and rates', 3, /\b(fed|fomc|powell|rate cuts?|rate hikes?|interest rates?|federal reserve|central bank|dot plot|monetary)\b/i],
  ['inflation', 'Inflation', 3, /\b(inflation|cpi|ppi|pce|consumer prices|price index|disinflation)\b/i],
  ['jobs', 'Jobs', 3, /\b(jobs report|payrolls?|unemployment|jobless|labor market|hiring|layoffs|jolts)\b/i],
  ['tariffs', 'Trade and tariffs', 3, /\b(tariffs?|trade war|trade deal|export controls?|sanctions)\b/i],
  ['growth', 'Economy', 2, /\b(gdp|recession|economy|economic|ism|retail sales|consumer (spending|confidence|sentiment)|manufacturing|housing)\b/i],
  ['yields', 'Bonds and the dollar', 2, /\b(treasur(y|ies)|yields?|bond market|bonds|dollar|currency|yen|euro)\b/i],
  ['earnings', 'Earnings', 2, /\b(earnings|results|quarterly|guidance|outlook|revenue|profit|beats|misses|eps)\b/i],
  ['ai', 'AI and chips', 2, /\b(ai|artificial intelligence|nvidia|chips?|semiconductors?|data cent(er|re)s?|openai)\b/i],
  ['energy', 'Oil and energy', 2, /\b(oil|crude|opec|brent|wti|natural gas|gasoline|energy prices)\b/i],
  ['geo', 'Geopolitics', 2, /\b(war|ukraine|russia|china|taiwan|israel|iran|middle east|missile|ceasefire|election)\b/i],
  ['fiscal', 'Washington', 2, /\b(congress|shutdown|debt ceiling|white house|trump|treasury secretary|budget|tax bill|supreme court)\b/i],
  ['deals', 'Deals', 1, /\b(merger|acquisition|acquire[sd]?|buyout|takeover|ipo|deal to buy)\b/i],
  ['crypto', 'Crypto', 1, /\b(bitcoin|crypto|ether(eum)?|stablecoin)\b/i],
  ['analyst', 'Analyst call', 1, /\b(upgrades?|downgrades?|upgraded|downgraded|price target|initiates?|overweight|underweight|outperform|underperform|strategists?)\b/i],
];
const MARKET = /\b(stocks?|wall street|s&p|nasdaq|dow|markets?|futures|equities|investors|traders|selloff|sell-off|rally)\b/i;
// Lifestyle and personal finance stories that the general feeds mix in.
const NOISE = /\b(mortgage rates today|best (credit cards?|savings|cd rates)|horoscope|recipe|deals? of the day|black friday deals|cyber monday deals|coupon|gift guide|celebrity|nfl|nba|mlb)\b/i;

export function themesOf(title) {
  return THEMES.filter(([, , , re]) => re.test(title)).map(([id]) => id);
}

// Tickers named in a headline: "(NVDA)", "NYSE: XOM", "$TSLA".
export function tickersIn(text) {
  const out = new Set();
  const s = String(text || '');
  for (const m of s.matchAll(/\((?:(?:NYSE|NASDAQ|Nasdaq|NYSEARCA|AMEX)\s*:\s*)?([A-Z]{1,5}(?:\.[A-Z])?)\)/g)) out.add(m[1]);
  for (const m of s.matchAll(/\b(?:NYSE|NASDAQ|Nasdaq)\s*:\s*([A-Z]{1,5})\b/g)) out.add(m[1]);
  for (const m of s.matchAll(/\$([A-Z]{1,5})\b/g)) out.add(m[1]);
  for (const x of ['CEO', 'CFO', 'AI', 'US', 'USA', 'UK', 'EU', 'IPO', 'GDP', 'CPI', 'PCE', 'PPI', 'ETF', 'FOMC', 'SEC', 'FDA', 'EPS', 'Q1', 'Q2', 'Q3', 'Q4']) out.delete(x);
  return [...out].slice(0, 4);
}

// "Title - Publisher" as Google News sends it.
function splitPublisher(title, source) {
  const m = String(title).match(/^(.*\S)\s+-\s+([^-]{2,60})$/);
  return { title: m ? m[1] : title, publisher: source || (m ? m[2] : '') };
}

export const normTitle = (t) => String(t || '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
const STOP = new Set('the a an of to in on for and or as at by with from is are be its it this that after amid over says say new stock stocks market markets wall street us'.split(' '));
const words = (t) => new Set(normTitle(t).split(' ').filter((w) => w.length > 2 && !STOP.has(w)));
function overlap(a, b) {
  if (!a.size || !b.size) return 0;
  let n = 0;
  for (const w of a) if (b.has(w)) n++;
  return n / Math.min(a.size, b.size);
}

// Rank: theme weight, plus a bonus for a whole market story, plus coverage,
// minus age (a story loses about a point every 8 hours).
export function rankScore(item, now = Date.now()) {
  const tw = THEMES.filter(([id]) => item.themes.includes(id)).reduce((s, [, , w]) => Math.max(s, w), 0);
  const ageH = item.time ? Math.max(0, (now - Date.parse(item.time)) / 36e5) : 24;
  return +(tw + (MARKET.test(item.title) ? 1 : 0) + Math.min(3, (item.sources || 1) - 1) * 0.8 - ageH / 8).toFixed(2);
}

// Merge headlines from every feed: drop noise and old stories, fold copies of
// the same story (same or near same title) into one with a source count.
export function mergeHeadlines(lists, { now = Date.now(), maxAgeH = 48, kind = 'news' } = {}) {
  const out = [];
  for (const list of lists)
    for (const raw of list) {
      if (!raw.title || NOISE.test(raw.title)) continue;
      const t = raw.time ? Date.parse(raw.time) : NaN;
      if (isFinite(t) && now - t > maxAgeH * 36e5) continue;
      const w = words(raw.title);
      const dup = out.find((o) => normTitle(o.title) === normTitle(raw.title) || overlap(o._w, w) >= 0.75);
      if (dup) {
        if (!dup.outlets.includes(raw.publisher)) dup.outlets.push(raw.publisher);
        dup.sources = dup.outlets.length;
        if (raw.time && (!dup.time || raw.time > dup.time)) dup.time = raw.time;
        continue;
      }
      out.push({ ...raw, kind, _w: w, outlets: [raw.publisher], sources: 1 });
    }
  for (const o of out) {
    delete o._w;
    o.themes = themesOf(o.title);
    if (kind === 'analyst' && !o.themes.includes('analyst')) o.themes.push('analyst');
    o.tickers = tickersIn(o.title);
    o.tone = lexiconTone(o.title);
    o.score = rankScore(o, now);
  }
  return out.sort((a, b) => b.score - a.score || (b.time || '').localeCompare(a.time || ''));
}

async function readFeed(f) {
  const xml = await getText(f.url, { headers: H }, 8000);
  return parseRss(xml)
    .slice(0, 40)
    .map((i) => {
      const s = f.pub ? { title: i.title, publisher: f.pub } : splitPublisher(i.title, i.source);
      return { title: s.title, publisher: s.publisher || f.label, link: i.link, time: i.time, via: f.label };
    });
}

// ---------- social ----------
async function stocktwitsStream() {
  const d = await getJSON('https://api.stocktwits.com/api/2/streams/trending.json', { headers: { ...H, Accept: 'application/json' } }, 8000);
  return (d.messages || []).map((m) => ({
    kind: 'social',
    platform: 'StockTwits',
    title: String(m.body || '').replace(/\s+/g, ' ').trim().slice(0, 240),
    user: m.user && m.user.username,
    followers: (m.user && m.user.followers) || 0,
    likes: (m.likes && m.likes.total) || 0,
    sentiment: m.entities && m.entities.sentiment && m.entities.sentiment.basic,
    tickers: (m.symbols || []).map((s) => String(s.symbol || '').toUpperCase()).filter((s) => s && !/\.X$/.test(s)).slice(0, 4),
    time: m.created_at || null,
    link: m.user && m.id ? `https://stocktwits.com/${m.user.username}/message/${m.id}` : 'https://stocktwits.com/',
  }));
}

async function redditTop(sub) {
  const d = await getJSON(`https://old.reddit.com/r/${sub}/top.json?t=day&limit=25`, { headers: { 'User-Agent': 'web:mokosveri-research:v1 (market news)', Accept: 'application/json' } }, 7000);
  return ((d.data && d.data.children) || [])
    .map((c) => c.data || {})
    .filter((p) => !p.stickied && !p.over_18 && p.title)
    .map((p) => ({
      kind: 'social',
      platform: `Reddit r/${sub}`,
      title: String(p.title).slice(0, 240),
      likes: p.score || 0,
      comments: p.num_comments || 0,
      flair: p.link_flair_text || null,
      tickers: tickersIn(p.title),
      time: p.created_utc ? new Date(p.created_utc * 1000).toISOString() : null,
      link: `https://www.reddit.com${p.permalink}`,
    }));
}

// Social posts worth showing: people with reach or posts with traction,
// leaving out pure ticker spam, newest and most liked first.
export function pickSocial(posts, now = Date.now()) {
  const seen = new Set();
  return posts
    .filter((p) => p.title && p.title.replace(/\$[A-Z.]+/g, '').trim().length >= 25)
    .filter((p) => !p.time || now - Date.parse(p.time) < 36 * 36e5)
    .filter((p) => {
      const k = normTitle(p.title).slice(0, 60);
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .map((p) => {
      const ageH = p.time ? Math.max(0, (now - Date.parse(p.time)) / 36e5) : 12;
      const reach = Math.log10(1 + (p.likes || 0) * 10 + (p.comments || 0) * 3 + (p.followers || 0) / 100);
      return { ...p, themes: themesOf(p.title), tone: p.sentiment === 'Bullish' ? 1 : p.sentiment === 'Bearish' ? -1 : lexiconTone(p.title), score: +(reach + (themesOf(p.title).length ? 0.5 : 0) - ageH / 12).toFixed(2) };
    })
    .sort((a, b) => b.score - a.score);
}

// Tickers whose Reddit mentions jumped the most in a day (ApeWisdom).
export function mentionSpikes(ape, n = 8) {
  return (ape || [])
    .filter((r) => r.mentions >= 15 && r.mentions24hAgo >= 0)
    .map((r) => ({ ticker: r.ticker, name: r.name, mentions: r.mentions, before: r.mentions24hAgo, change: r.mentions24hAgo ? Math.round(((r.mentions - r.mentions24hAgo) / r.mentions24hAgo) * 100) : null }))
    .sort((a, b) => b.mentions - b.before - (a.mentions - a.before))
    .slice(0, n);
}

// Tally of themes across the top stories, for the "what is driving" chips.
export function themeTally(items) {
  const n = new Map();
  for (const it of items) for (const t of it.themes || []) if (t !== 'analyst') n.set(t, (n.get(t) || 0) + 1);
  return THEMES.filter(([id]) => n.has(id))
    .map(([id, label, w]) => ({ id, label, count: n.get(id), weight: w }))
    .sort((a, b) => b.count * b.weight - a.count * a.weight)
    .slice(0, 6);
}

// A short AI written brief of the top headlines. Optional: null when Workers
// AI is not bound, slow or unhelpful.
async function aiBrief(env, items) {
  if (!env.AI || items.length < 3) return null;
  const list = items.slice(0, 15).map((n, i) => `${i + 1}. ${n.title} (${n.publisher})`).join('\n');
  const r = await env.AI.run(env.AI_MODEL || '@cf/meta/llama-3.1-8b-instruct', {
    messages: [
      { role: 'system', content: 'You write a two or three sentence brief for stock investors on what is driving the US stock market, using ONLY the headlines given. Do not add facts, numbers or forecasts that are not in the headlines. Plain sentences, no lists, no headings, no dashes.' },
      { role: 'user', content: list },
    ],
    max_tokens: 180,
    temperature: 0.2,
  });
  const text = String((r && (r.response || r.result)) || '')
    .replace(/\s*[\u2014\u2013]\s*/g, ', ')
    .replace(/^(here is|here's)[^:]*:\s*/i, '')
    .replace(/\s+/g, ' ')
    .trim();
  return text.length >= 40 ? text.slice(0, 600) : null;
}

export async function buildMarketNews(env, opts = {}) {
  const now = opts.now || Date.now();
  const feeds = {};
  const results = await Promise.all(FEEDS.map((f) => settle(readFeed(f))));
  FEEDS.forEach((f, i) => (feeds[f.id] = results[i].ok ? { ok: true, label: f.label, count: results[i].value.length } : { ok: false, label: f.label, note: results[i].error }));
  const of = (kind) => FEEDS.map((f, i) => (f.kind === kind && results[i].ok ? results[i].value : [])).filter((l) => l.length);

  const news = mergeHeadlines(of('news'), { now, maxAgeH: 36, kind: 'news' })
    .filter((n) => n.themes.length || MARKET.test(n.title))
    .slice(0, 30);
  const analyst = mergeHeadlines(of('analyst'), { now, maxAgeH: 96, kind: 'analyst' }).slice(0, 20);

  const [st, wsb, stocks, ape, trend] = await Promise.all([settle(stocktwitsStream()), settle(redditTop('wallstreetbets')), settle(redditTop('stocks')), settle(apeWisdom(env)), settle(stocktwitsTrending(env))]);
  feeds.stocktwits = st.ok ? { ok: true, label: 'StockTwits', count: st.value.length } : { ok: false, label: 'StockTwits', note: st.error };
  feeds.wsb = wsb.ok ? { ok: true, label: 'r/wallstreetbets', count: wsb.value.length } : { ok: false, label: 'r/wallstreetbets', note: wsb.error };
  feeds.rstocks = stocks.ok ? { ok: true, label: 'r/stocks', count: stocks.value.length } : { ok: false, label: 'r/stocks', note: stocks.error };
  feeds.apewisdom = ape.ok ? { ok: true, label: 'ApeWisdom' } : { ok: false, label: 'ApeWisdom', note: ape.error };
  const social = pickSocial([...(st.ok ? st.value : []), ...(wsb.ok ? wsb.value : []), ...(stocks.ok ? stocks.value : [])], now).slice(0, 20);

  let brief = null;
  try {
    brief = await withBudget(aiBrief(env, news), opts.briefMs || 6000, null);
  } catch {}

  return {
    updated: new Date(now).toISOString(),
    brief,
    themes: themeTally([...news.slice(0, 20), ...analyst.slice(0, 8)]),
    news,
    analyst,
    social,
    spikes: ape.ok ? mentionSpikes(ape.value) : [],
    trending: trend.ok ? trend.value.slice(0, 10).map((t) => ({ ticker: t.ticker, name: t.name })) : [],
    feeds,
  };
}
