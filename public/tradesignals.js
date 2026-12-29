// The shared place where the site's analyses plug in to the paper trading
// simulator. Built something new on the site? Add it here, and every trade
// check uses it from then on:
//
//   1. FEEDS: where its data comes from (an /api route, answered from cache).
//   2. READERS: a small function that turns that data into readings:
//        { at: ['short', 'mid', 'long'], dir: -1 to 1, text }
//      dir is about the STOCK: 1 points up, -1 points down. tradecheck.js works
//      out what that means for a call, a put or a sale. Leave dir out for
//      something worth showing that should not move a light. Return [] when it
//      has nothing to say about this stock.
//   3. If a route has no bearing on a single trade, name it in NOT_USED with the
//      reason instead. test/tradecheck.mjs fails until a new route is in one
//      of the two, so nothing gets forgotten.
//
// Readings are grouped in families, and each family counts once however many
// analyses speak for it. Several parts of the site read the same insider filing
// or the same uptrend, and hearing it four times is not four reasons.
import { regimeRead } from './regime.js';
import { yoloVerdict, farOf } from './yololight.js';
import { ok, money } from './simcommon.js';
import { LEVEL } from './vixsignal.js';

export const TIMES = [
  { id: 'short', label: 'Short term', span: 'about a month', target: 30, maxDays: 45, ol: 'weeks' },
  { id: 'mid', label: 'Medium term', span: 'about 4 months', target: 120, maxDays: 200, ol: 'near' },
  { id: 'long', label: 'Long term', span: 'about a year', target: 365, maxDays: Infinity, ol: 'long' },
];
const ALL = ['short', 'mid', 'long'];

// How much each family counts in each time frame. These are judgment calls, not
// fitted to past results: the simulator's own light record is there to test them.
export const FAMILIES = {
  trend: { label: 'Price trend', short: 0.3, mid: 0.25, long: 0.1 },
  money: { label: 'Insiders and big money', short: 0.1, mid: 0.2, long: 0.2, stock: true },
  value: { label: 'Company and analysts', short: 0.05, mid: 0.2, long: 0.4, stock: true },
  options: { label: 'Options traders', short: 0.2, mid: 0.15, long: 0.05 },
  mood: { label: 'News and mood', short: 0.25, mid: 0.1, long: 0.05 },
  views: { label: 'Forecasts', short: 0.05, mid: 0.05, long: 0.1, stock: true },
  lists: { label: 'Site pick lists', short: 0.05, mid: 0.05, long: 0.1, stock: true },
};

const e = encodeURIComponent;
export const FEEDS = {
  analysis: { label: 'Stock score', url: (t) => `/api/analyze/${e(t)}` },
  desk: { label: 'Pro desk', url: (t) => `/api/desk/${e(t)}`, after: 'analysis' },
  longopts: { label: 'Long-term options check', url: (t) => `/api/longopts/${e(t)}` },
  farflow: { label: 'Options bets months out', url: (t) => `/api/farflow/${e(t)}` },
  likely: { label: 'Likely price range', url: (t) => `/api/outlook/${e(t)}/likely` },
  analysts: { label: 'Analyst forecasts', url: (t) => `/api/outlook/${e(t)}/analysts` },
  people: { label: 'Well-known investors', url: (t) => `/api/outlook/${e(t)}/people` },
  crowd: { label: 'Crowd forecasts', url: (t) => `/api/outlook/${e(t)}/crowd` },
  bets: { label: 'Prediction markets', url: (t) => `/api/outlook/${e(t)}/bets` },
  sentiment: { label: 'Market sentiment', url: () => '/api/sentiment' },
  breakout: { label: 'Breakout watch', url: () => '/api/breakout' },
  radar: { label: 'Under the radar', url: () => '/api/radar' },
  winners: { label: 'Lasting winners', url: () => '/api/winners?list=breakout' },
  strategies: { label: 'AI strategies', url: () => '/api/aipicks' },
  // The newest edition, once it is published. A draft is never read.
  yearahead: { label: 'Year-ahead outlook', load: async (t, api) => {
    const ed = (await api('/year-ahead/index.json')).editions[0];
    return ed.status === 'published' ? api(`/year-ahead/${ed.year}.json`) : {};
  } },
  regime: { label: 'Market regime', load: (t, api) => regimeRead(api) },
};

const clamp = (v, m = 1) => Math.max(-m, Math.min(m, v));
const pts = (v) => `${v > 0 ? '+' : ''}${Math.round(v)}`;
const list = (a) => (a.length > 1 ? `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}` : a[0]);
const part = (d, key) => ((d.components || []).find((c) => c.key === key && ok(c.score) && c.confidence > 0) || null);
// The strongest line behind a score, in the site's own words.
const lead = (signals, dir) => {
  const s = (signals || []).filter((x) => x.impact && Math.sign(x.impact) === Math.sign(dir));
  return s.length ? s[0].text : null;
};
const component = (key, at, gain = 1.4) => (d) => {
  const c = part(d, key);
  if (!c || !c.score) return [];
  return [{ at, dir: clamp(c.score * gain), text: lead(c.signals, c.score) || `${c.label}: ${c.score > 0 ? 'leans up' : 'leans down'}` }];
};
const pillar = (id, at) => (d) => {
  const p = ((d.signal || {}).pillars || []).find((x) => x.id === id && x.hasData);
  if (!p) return [];
  const dir = clamp((p.points - p.neutral) / p.neutral);
  const top = (p.items || []).filter((x) => x.pts && Math.sign(x.pts) === Math.sign(dir)).sort((a, b) => Math.abs(b.pts) - Math.abs(a.pts))[0];
  return [{ at, dir, text: top ? top.text : `${p.label} looks neutral` }];
};
const GRADE = { A: 0.5, B: 0.4, C: 0.25 };
const pick = (d, t) => (d.picks || []).find((p) => p.ticker === t);

export const READERS = [
  { id: 'chart', label: 'Chart signals', feed: 'analysis', family: 'trend', read: component('technical', ['short', 'mid']) },
  { id: 'desk-tech', label: 'Pro desk: technicals', feed: 'desk', family: 'trend', read: pillar('technicals', ALL) },
  {
    id: 'trend', label: 'Trend and strength', feed: 'longopts', family: 'trend',
    read: (d) => (d.checks || []).filter((c) => (c.id === 'trend' || c.id === 'strength') && c.value !== 'n/a').map((c) => ({ at: ['mid', 'long'], dir: clamp(c.score / (c.id === 'trend' ? 2 : 1)), text: `${c.label}: ${c.value.toLowerCase()}` })),
  },
  {
    // Shown, never counted: on nine years of 140 large stocks a finished
    // pattern did no better than any other day (README, Chart read).
    id: 'pattern', label: 'Chart read', feed: 'analysis', family: 'trend',
    read: (d) => {
      const c = d.chartRead;
      if (!c) return [];
      const lv = [c.support && `support near ${money(c.support.price)}`, c.resistance && `resistance near ${money(c.resistance.price)}`, c.stop && !c.stop.hit && `protective stop ${money(c.stop.price)}`].filter(Boolean);
      return lv.length ? [{ at: ['short', 'mid'], text: `Chart levels: ${list(lv)}` }] : [];
    },
  },
  { id: 'insiders', label: 'Insider buying and selling', feed: 'analysis', family: 'money', read: component('insider', ['mid', 'long']) },
  { id: 'congress', label: 'Congress trades', feed: 'analysis', family: 'money', read: component('congress', ['mid', 'long']) },
  { id: 'desk-smart', label: 'Pro desk: smart money', feed: 'desk', family: 'money', read: pillar('smart', ALL) },
  { id: 'desk-fund', label: 'Pro desk: fundamentals', feed: 'desk', family: 'value', read: pillar('fundamentals', ['mid', 'long']) },
  {
    id: 'analysts', label: 'Analyst forecasts', feed: 'analysts', family: 'value',
    read: (d) => {
      const out = [];
      for (const [h, k] of [['short', 'weeks'], ['mid', 'near']]) if (d[k] && ok(d[k].lean) && d[k].lean) out.push({ at: [h], dir: d[k].lean * 0.5, text: `Analysts' profit estimates for the next report are ${d[k].word}` });
      const l = d.long;
      if (l && ok(l.upside)) out.push({ at: ['long'], dir: clamp(l.upside / 25), text: `The average of ${l.count} analyst targets is ${Math.abs(l.upside).toFixed(0)}% ${l.upside >= 0 ? 'above' : 'below'} the price` });
      return out;
    },
  },
  { id: 'short-interest', label: 'Short interest', feed: 'analysis', family: 'options', read: component('positioning', ['short']) },
  {
    id: 'flow', label: 'Skew and options flow', feed: 'longopts', family: 'options',
    read: (d) => (d.checks || []).filter((c) => (c.id === 'skew' || c.id === 'flow') && c.value !== 'n/a').map((c) => ({ at: ALL, dir: clamp(c.score * 0.6), text: `${c.label}: ${c.value.toLowerCase()}` })),
  },
  {
    id: 'far', label: 'Big bets months out', feed: 'farflow', family: 'options',
    read: (d) => {
      const f = farOf(d);
      return ((f && f.reasons) || []).filter((x) => x.kind !== 'heads').map((x) => ({ at: ['mid', 'long'], dir: (x.kind === 'good' ? 1 : -1) * (x.w >= 3 ? 0.7 : 0.35), text: x.text }));
    },
  },
  { id: 'news', label: 'Latest news', feed: 'analysis', family: 'mood', read: component('news', ['short']) },
  { id: 'social', label: 'Social buzz', feed: 'analysis', family: 'mood', read: component('social', ['short'], 1) },
  { id: 'desk-mood', label: 'Pro desk: sentiment', feed: 'desk', family: 'mood', read: pillar('sentiment', ['short', 'mid']) },
  {
    id: 'market', label: 'Market sentiment', feed: 'sentiment', family: 'mood',
    read: (d) => (d.rating && ok(d.rating.score) ? [{ at: ALL, dir: clamp(d.rating.score / 100), text: `The overall market reads ${String(d.rating.label || '').toLowerCase()} (${pts(d.rating.score)} on a scale of -100 to 100)` }] : []),
  },
  {
    // The home page's VIX buy signal. Shown, never counted: the market
    // sentiment score above already counts the VIX, as a bearish reading.
    id: 'vix', label: 'VIX buy signal', feed: 'sentiment', family: 'mood',
    read: (d) => {
      const v = (d.vixSeries || []).at(-1);
      return ok(v) && Math.round(v * 100) / 100 >= LEVEL ? [{ at: ALL, text: `The VIX is ${v.toFixed(2)}. At ${LEVEL} or higher the home page shows a buy signal for the broad market, though prices can keep falling first` }] : [];
    },
  },
  {
    id: 'people', label: 'Well-known investors', feed: 'people', family: 'views',
    read: (d) => TIMES.map((h) => [h, d.votes && d.votes[h.ol]]).filter(([, v]) => v && v.lean).map(([h, v]) => ({ at: [h.id], dir: v.lean * 0.6, text: `${v.lean > 0 ? v.up.length : v.down.length} well-known investor${(v.lean > 0 ? v.up.length : v.down.length) === 1 ? ' expects' : 's expect'} it to go ${v.lean > 0 ? 'up' : 'down'} by then` })),
  },
  {
    id: 'funds', label: 'Famous funds', feed: 'people', family: 'money',
    read: (d) => {
      const long = (d.holds || []).filter((x) => x.kind === 'long');
      const up = long.filter((x) => x.change === 'new' || x.change === 'added');
      const down = long.filter((x) => x.change === 'sold' || x.change === 'trimmed');
      if (!up.length && !down.length) return [];
      const n = up.length + down.length;
      return [{ at: ['mid', 'long'], dir: ((up.length - down.length) / n) * Math.min(0.5, 0.2 * n), text: `Famous funds in their last filings: ${up.length} added, ${down.length} trimmed or sold` }];
    },
  },
  {
    id: 'crowd', label: 'Crowd forecasts', feed: 'crowd', family: 'views',
    read: (d) => TIMES.map((h) => [h, d[h.ol]]).filter(([, v]) => v && v.lean && v.up + v.down >= 4).map(([h, v]) => ({ at: [h.id], dir: v.lean * 0.3, text: `StockTwits posts that look that far ahead: ${v.up} up, ${v.down} down` })),
  },
  {
    id: 'bets', label: 'Prediction markets', feed: 'bets', family: 'views',
    read: (d) => TIMES.map((h) => [h, (d.bets || []).find((b) => b.h === h.ol && b.side)]).filter(([, b]) => b).map(([h, b]) => ({ at: [h.id], dir: b.side * 0.4, text: `${b.src} bettors lean ${b.side > 0 ? 'up' : 'down'}: ${b.title}` })),
  },
  {
    id: 'breakout', label: 'Breakout watch', feed: 'breakout', family: 'lists',
    read: (d, { ticker }) => {
      const p = pick(d, ticker);
      const g = p && p.reliability && p.reliability.grade;
      return p ? [{ at: ['short', 'mid'], dir: GRADE[g] || 0.25, text: `On Breakout watch${g ? `, reliability grade ${g}` : ''}` }] : [];
    },
  },
  {
    id: 'radar', label: 'Under the radar', feed: 'radar', family: 'lists',
    read: (d, { ticker }) => {
      const p = pick(d, ticker);
      const g = p && p.reliability && p.reliability.grade;
      return p ? [{ at: ['short', 'mid'], dir: GRADE[g] || 0.25, text: `On Under the radar${g ? `, reliability grade ${g}` : ''}` }] : [];
    },
  },
  {
    id: 'winners', label: 'Lasting winners', feed: 'winners', family: 'lists',
    read: (d, { ticker }) => {
      const w = (d.winners || []).find((x) => x.ticker === ticker);
      return w ? [{ at: ['mid', 'long'], dir: { Core: 0.4, Steady: 0.3 }[w.tier] || 0.2, text: `A lasting winner: on the breakout list ${w.h20} of the last 20 days` }] : [];
    },
  },
  {
    id: 'strategies', label: 'AI strategies', feed: 'strategies', family: 'lists',
    read: (d, { ticker }) => {
      const by = (d.strategies || []).filter((s) => (s.holdings || []).some((h) => h.ticker === ticker)).map((s) => s.model);
      const who = [...new Set(by)];
      return who.length ? [{ at: ['mid', 'long'], dir: Math.min(0.5, 0.15 * who.length), text: `Held by the ${list(who)} strateg${who.length === 1 ? 'y' : 'ies'}` }] : [];
    },
  },
  {
    // A once a year list written by hand, so it is shown and never counted.
    id: 'yearahead', label: 'Year-ahead outlook', feed: 'yearahead', family: 'views',
    read: (d, { ticker }) => (d.ideas || []).filter((x) => x.instruments.some((i) => i.ticker === ticker)).map((x) => ({ at: ['mid', 'long'], text: `On the ${d.year} year-ahead shortlist: ${x.title}. ${x.wrongIf.text}` })),
  },
  {
    // Says how big the swings may be, not which way.
    id: 'regime', label: 'Market regime', feed: 'regime', family: 'trend',
    read: (d) => (d.state === 'extending' ? [{ at: ['short'], text: 'Dealer positioning in the big indexes tends to stretch moves right now: expect bigger swings' }] : d.state === 'absorbing' ? [{ at: ['short'], text: 'Dealer positioning in the big indexes tends to calm moves right now: expect smaller swings' }] : []),
  },
  {
    // The Pro desk score again, so it is shown but not counted twice.
    id: 'yolo', label: 'YOLO or not', feed: 'desk', family: 'trend',
    read: (d, { data }) => {
      const v = yoloVerdict(d, data.sentiment, data.breakout, data.farflow);
      return v ? [{ at: ['short'], text: `YOLO light for the stock: ${v.light}` }] : [];
    },
  },
  {
    id: 'history', label: 'Ten years of history', feed: 'likely', family: 'trend',
    read: (d) => TIMES.map((h) => [h, d.odds && d.odds[h.ol] && d.odds[h.ol].history]).filter(([, x]) => x && ok(x.up)).map(([h, x]) => ({ at: [h.id], text: `Over the last ten years it was higher ${Math.round(x.up * 100)}% of the time after ${h.span.replace('about ', '')}` })),
  },
];

// API routes that do not feed a trade check, and why. Keyed by the first part of
// the path after /api/.
export const NOT_USED = {
  admin: 'runs jobs', auth: 'logins', pins: 'the pinned strip', watchlist: 'your lists', watchlists: 'your lists', status: 'site health', search: 'ticker search', sim: 'the simulator itself',
  options: 'the chain: the ticket and the price odds use it directly', chart: 'raw prices, already read by the stock score', quotes: 'raw prices', snapshot: 'raw prices', profile: 'company description',
  topstrikes: 'the busiest strikes, already in the options flow reading', unusual: 'the scan feeds the Pro desk smart money score', bigalert: 'built from the same scan as unusual',
  trades: 'insider and Congress lists, already in the stock score', insiders: 'already in the stock score', congress: 'already in the stock score', buzz: 'already in the stock score',
  paper: 'follows Breakout watch, which is used', yolo: 'the Pro desk score, which is used', homedefault: 'the home page list', marketnews: 'market wide headlines; the stock score reads the stock\'s own news',
  events: 'the dates that matter come with the likely range', earnings: 'the earnings date comes with the likely range', dividends: 'the yield comes with the stock score', cryptolong: 'coins, which the simulator does not trade',
  lens: 'AI answers with a daily limit, run by hand on the stock page',
  regime: 'the track record of the regime board; the board itself is read live from the chains',
};

// Loads every feed. onStep(done, total) reports progress. A feed that fails is
// left out and named, never guessed.
export async function gather(ticker, api, onStep = () => {}) {
  const data = {};
  const failed = [];
  const running = new Map();
  const ids = Object.keys(FEEDS);
  let done = 0;
  const run = (id) => {
    if (running.has(id)) return running.get(id);
    const f = FEEDS[id];
    const p = (async () => {
      if (f.after) await run(f.after);
      try {
        const d = f.load ? await f.load(ticker, api) : await api(f.url(ticker));
        if (d && !d.error) data[id] = d;
        else failed.push(id);
      } catch {
        failed.push(id);
      }
      onStep(++done, ids.length);
    })();
    running.set(id, p);
    return p;
  };
  await Promise.all(ids.map(run));
  return { data, failed };
}

// Every reading for one stock: { id, label, family, at, dir, text }.
export function readAll(ticker, data) {
  const out = [];
  for (const r of READERS) {
    const d = data[r.feed];
    if (!d) continue;
    try {
      for (const x of r.read(d, { ticker, data }) || []) if (x && x.text) out.push({ id: r.id, label: r.label, family: r.family, at: x.at || ALL, dir: ok(x.dir) ? clamp(x.dir) : null, text: x.text });
    } catch {} // one odd answer never stops a check
  }
  return out;
}

// Where the evidence points for one time frame: lean from -1 to 1, how much of
// the picture had data, and what each family said.
export function evidence(readings, time, isFund = false) {
  const parts = [];
  let sum = 0;
  let have = 0;
  let total = 0;
  for (const [id, f] of Object.entries(FAMILIES)) {
    if (isFund && f.stock) continue;
    total += f[time];
    const mine = readings.filter((r) => r.family === id && r.dir != null && r.at.includes(time));
    if (!mine.length) continue;
    const dir = mine.reduce((s, r) => s + r.dir, 0) / mine.length;
    have += f[time];
    sum += dir * f[time];
    const top = mine.filter((r) => Math.sign(r.dir) === Math.sign(dir) && r.dir).sort((a, b) => Math.abs(b.dir) - Math.abs(a.dir))[0];
    parts.push({ id, label: f.label, dir, weight: f[time], text: top ? top.text : null });
  }
  return { lean: have ? sum / have : 0, coverage: total ? have / total : 0, parts: parts.sort((a, b) => Math.abs(b.dir * b.weight) - Math.abs(a.dir * a.weight)) };
}
