// Price history for the interactive chart on the ticker page. Each range pulls
// a longer window than it shows, so moving averages, RSI and MACD are already
// warmed up at the left edge of the chart. Intraday ranges include pre-market
// and after hours bars, tagged by session so the chart can shade them.
import { getJSON, cached, BROWSER_UA, yahooSymbol } from '../util.js';
import { repairDaily } from './gaps.js';
import { checkDates, barDate } from '../../public/chartrange.js';

const H = { 'User-Agent': BROWSER_UA, Accept: 'application/json' };

// fetch: Yahoo range to download, or days: how far back to download when Yahoo
// has no range of that length. show: how much of it the chart displays.
export const RANGES = {
  '1d': { fetch: '5d', interval: '5m', prePost: true, show: { days: 1 }, ttl: 60, ma: [20, 50] },
  '5d': { fetch: '1mo', interval: '15m', prePost: true, show: { days: 5 }, ttl: 120, ma: [20, 50] },
  '1mo': { fetch: '6mo', interval: '1h', prePost: false, show: { months: 1 }, ttl: 600, ma: [20, 50] },
  '3mo': { fetch: '2y', interval: '1d', prePost: false, show: { months: 3 }, ttl: 900, ma: [50, 200] },
  '6mo': { fetch: '2y', interval: '1d', prePost: false, show: { months: 6 }, ttl: 900, ma: [50, 200] },
  ytd: { fetch: '2y', interval: '1d', prePost: false, show: { ytd: true }, ttl: 900, ma: [50, 200] },
  '1y': { fetch: '2y', interval: '1d', prePost: false, show: { months: 12 }, ttl: 900, ma: [50, 200] },
  '5y': { fetch: '10y', interval: '1wk', prePost: false, show: { months: 60 }, ttl: 3600, ma: [10, 40] },
  '10y': { fetch: '10y+', days: 4080, interval: '1wk', prePost: false, show: { months: 120 }, ttl: 3600, ma: [10, 40] },
  max: { fetch: 'max', interval: '1mo', prePost: false, show: { all: true }, ttl: 3600 * 6, ma: [10, 40] },
};

// Bars of warm up kept before the first shown bar (enough for a 200 bar average).
const WARMUP = 220;

const DAY = 86400;
const secs = (iso) => Date.parse(`${iso}T00:00:00Z`) / 1000;
const isoOf = (d) => d.toISOString().slice(0, 10);

// UTC offset of a time zone at a moment, in seconds.
function zoneOffset(zone, t) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' }).formatToParts(new Date(t * 1000)).map((x) => [x.type, +x.value]));
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) / 1000 - Math.floor(t / 60) * 60;
}
const NY = 'America/New_York';

// Bar size for custom dates, with extra days before the start to warm up the
// averages. Yahoo keeps hourly bars for two years only. Hourly charts carry one
// UTC offset, so dates that cross a clock change get daily bars.
export function customPlan(from, to, now = Date.now()) {
  const today = isoOf(new Date((now / 1000 + zoneOffset(NY, now / 1000)) * 1000));
  const iso = (s) => (/^\d{4}-\d\d-\d\d$/.test(s) && isFinite(secs(s)) && isoOf(new Date(secs(s) * 1000)) === s ? s : null);
  if ((from && !iso(from)) || (to && !iso(to))) return { error: 'That does not look like a date.' };
  const r = checkDates(from, to, today);
  if (r.error) return r;
  const a = secs(r.from);
  const b = secs(r.to);
  const span = (b - a) / DAY + 1;
  const noon = 17 * 3600;
  let size;
  if (span <= 31 && a >= secs(today) - 680 * DAY && zoneOffset(NY, a + noon) === zoneOffset(NY, b + noon)) size = { interval: '1h', warm: 45, ma: [20, 50] };
  else if (span <= 1097) size = { interval: '1d', warm: 330, ma: [50, 200] };
  else if (span <= 9135) size = { interval: '1wk', warm: 420, ma: [10, 40] };
  else size = { interval: '1mo', warm: 1300, ma: [10, 40] };
  // Finished dates hardly change. Recent ones follow the live charts.
  const ago = (secs(today) - b) / DAY;
  const ttl = ago > 7 ? 86400 : ago > 0 || size.interval.length > 2 ? 3600 : 900;
  return { ...r, cfg: { fetch: `${r.from}_${r.to}`, period: [a - size.warm * DAY, b + DAY], interval: size.interval, prePost: false, ttl, ma: size.ma } };
}

async function download(ticker, cfg) {
  const sym = encodeURIComponent(yahooSymbol(ticker));
  const now = Math.floor(Date.now() / 1000);
  const [p1, p2] = cfg.period || [now - cfg.days * DAY, now];
  const span = cfg.period || cfg.days ? `period1=${p1}&period2=${p2}` : `range=${cfg.fetch}`;
  const qs = `${span}&interval=${cfg.interval}&includePrePost=${cfg.prePost}`;
  let d;
  try {
    d = await getJSON(`https://query1.finance.yahoo.com/v8/finance/chart/${sym}?${qs}`, { headers: H });
  } catch {
    d = await getJSON(`https://query2.finance.yahoo.com/v8/finance/chart/${sym}?${qs}`, { headers: H });
  }
  const r = d.chart && d.chart.result && d.chart.result[0];
  if (!r || !r.timestamp) throw new Error('No price data');
  return r;
}

// Regular session windows as [start, end] pairs in UTC seconds, from Yahoo's
// per day trading periods when present, else from the current period's time of day.
function regularWindows(meta) {
  const tp = meta.tradingPeriods;
  const reg = tp && !Array.isArray(tp) ? tp.regular : Array.isArray(tp) ? tp : null;
  const out = [];
  if (Array.isArray(reg)) for (const day of reg) for (const p of Array.isArray(day) ? day : [day]) if (p && p.start && p.end) out.push([p.start, p.end]);
  return out;
}

// Tags each bar 'pre', 'post' or null (regular session).
export function tagSessions(ts, meta) {
  const off = meta.gmtoffset || 0;
  const dayOf = (t) => Math.floor((t + off) / 86400);
  const byDay = new Map();
  for (const [s, e] of regularWindows(meta)) byDay.set(dayOf(s), [s, e]);
  const cur = meta.currentTradingPeriod && meta.currentTradingPeriod.regular;
  const tod = (t) => (((t + off) % 86400) + 86400) % 86400;
  return ts.map((t) => {
    const w = byDay.get(dayOf(t));
    if (w) return t < w[0] ? 'pre' : t >= w[1] ? 'post' : null;
    if (!cur) return null;
    return tod(t) < tod(cur.start) ? 'pre' : tod(t) >= tod(cur.end) ? 'post' : null;
  });
}

// Index of the first bar the chart shows for this range.
export function firstShown(bars, show, off) {
  if (!bars.length || show.all) return 0;
  const last = bars[bars.length - 1].t;
  const day = (t) => Math.floor((t + off) / 86400);
  if (show.days) {
    const days = [...new Set(bars.map((b) => day(b.t)))];
    const keep = new Set(days.slice(-show.days));
    const i = bars.findIndex((b) => keep.has(day(b.t)));
    return Math.max(0, i);
  }
  const d = new Date((last + off) * 1000);
  let cut;
  if (show.ytd) cut = Date.UTC(d.getUTCFullYear(), 0, 1) / 1000 - off;
  else {
    d.setUTCMonth(d.getUTCMonth() - show.months);
    cut = d.getTime() / 1000 - off;
  }
  const i = bars.findIndex((b) => b.t >= cut);
  return i < 0 ? 0 : i;
}

// The first date with prices, when that is later than the chart was asked to
// start. A few days late is only a weekend, a holiday or a part week.
const LATE = { '1mo': 35, '1wk': 10 };
function historyStart(bars, cut, off, cfg) {
  if (!bars.length || !cut || bars[0].t <= cut + (LATE[cfg.interval] || 7) * DAY) return null;
  return isoOf(barDate(bars[0].t, off, false));
}

// custom: a plan from customPlan, when the range is 'custom'.
export function shapeHistory(r, range, custom = null) {
  const cfg = custom ? custom.cfg : RANGES[range];
  const meta = r.meta || {};
  const q = (r.indicators && r.indicators.quote && r.indicators.quote[0]) || {};
  const sess = cfg.prePost ? tagSessions(r.timestamp, meta) : [];
  let bars = [];
  for (let i = 0; i < r.timestamp.length; i++) {
    const c = q.close && q.close[i];
    if (c == null || !isFinite(c)) continue;
    const b = { t: r.timestamp[i], o: q.open[i] ?? c, h: q.high[i] ?? c, l: q.low[i] ?? c, c, v: (q.volume && q.volume[i]) || 0 };
    if (sess[i]) b.s = sess[i];
    bars.push(b);
  }
  const intraday = /m$|h$/.test(cfg.interval);
  let off = meta.gmtoffset || 0;
  let start;
  let since = null;
  if (custom) {
    // Yahoo's offset is today's. Old hourly bars need the one from back then.
    if (intraday && meta.exchangeTimezoneName) off = zoneOffset(meta.exchangeTimezoneName, secs(custom.to) + 17 * 3600);
    const day = (b) => isoOf(barDate(b.t, off, intraday));
    // Yahoo adds a live bar at the end whatever the dates, so cut that off too.
    bars = bars.filter((b) => day(b) <= custom.to);
    start = bars.findIndex((b) => day(b) >= custom.from);
    if (start < 0) throw new Error('The market was closed on those dates. Pick a longer range.');
    if (bars.length - start < 2) throw new Error('There is only one price in those dates. Pick a longer range.');
    since = historyStart(bars, secs(custom.from), off, cfg);
  } else {
    start = firstShown(bars, cfg.show, off);
    if (cfg.show.months && bars.length) {
      const d = new Date((bars[bars.length - 1].t + off) * 1000);
      since = historyStart(bars, d.setUTCMonth(d.getUTCMonth() - cfg.show.months) / 1000 - off, off, cfg);
    }
  }
  const drop = Math.max(0, start - WARMUP);
  bars = bars.slice(drop);
  start -= drop;
  // Baseline for the one day view: the last regular session close before today.
  let prevClose = null;
  if (range === '1d') {
    for (let i = start - 1; i >= 0; i--) if (!bars[i].s) { prevClose = bars[i].c; break; }
    if (prevClose == null) prevClose = meta.previousClose ?? meta.chartPreviousClose ?? null;
  }
  return {
    range,
    interval: cfg.interval,
    intraday,
    extended: cfg.prePost,
    ma: cfg.ma,
    gmtoffset: off,
    timezone: meta.exchangeTimezoneName || meta.timezone || null,
    currency: meta.currency || null,
    prevClose,
    since,
    ...(custom && {
      from: custom.from,
      to: custom.to,
      // Ends before the latest trading day, so today's levels do not belong on it.
      past: !!meta.regularMarketTime && custom.to < isoOf(barDate(meta.regularMarketTime, meta.gmtoffset || 0, true)),
    }),
    start,
    bars,
  };
}

// Yahoo answers with an error when every date asked for is before the first
// trade. One small extra request tells the reader when prices begin.
async function whenPricesBegin(ticker, custom, err) {
  const r = await download(ticker, { fetch: '1d', interval: '1d', prePost: false }).catch(() => null);
  const t = r && r.meta && r.meta.firstTradeDate;
  const first = t != null ? isoOf(barDate(t, r.meta.gmtoffset || 0, false)) : null;
  if (!first || first <= custom.to) return err;
  const on = new Date(secs(first) * 1000).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' });
  return new Error(`Prices for ${ticker} begin on ${on}. Pick an end date after that.`);
}

export async function priceHistory(env, ticker, range, custom = null) {
  const cfg = custom ? custom.cfg : RANGES[range];
  if (!cfg) throw new Error('Unknown range');
  // Ranges that share a download (3M, 6M, YTD, 1Y) share the cache entry too.
  const raw = await cached(env, `hist:v1:${ticker}:${cfg.fetch}:${cfg.interval}:${cfg.prePost ? 1 : 0}`, cfg.ttl, async () => {
    const r = await download(ticker, cfg).catch(async (e) => {
      throw custom ? await whenPricesBegin(ticker, custom, e) : e;
    });
    const { q } = repairDaily(r, cfg.interval);
    // Keep only what shapeHistory reads, so cache rows stay small.
    return {
      meta: {
        gmtoffset: r.meta.gmtoffset,
        exchangeTimezoneName: r.meta.exchangeTimezoneName,
        currency: r.meta.currency,
        regularMarketTime: r.meta.regularMarketTime,
        previousClose: r.meta.previousClose,
        chartPreviousClose: r.meta.chartPreviousClose,
        currentTradingPeriod: r.meta.currentTradingPeriod,
        tradingPeriods: r.meta.tradingPeriods,
      },
      timestamp: r.timestamp,
      indicators: { quote: [{ open: q.open, high: q.high, low: q.low, close: q.close, volume: q.volume }] },
    };
  });
  return shapeHistory(raw, range, custom);
}
