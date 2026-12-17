// Long-term options signal (Options Research page, "Long-term options check").
// One ticker, a few weeks to a year+ out. Reads the stock's trend and strength
// against the S&P 500, how expensive its options are (implied volatility vs how
// much the stock really moves, and vs our own daily IV records), the IV term
// structure and skew, put/call volume and open interest, the next earnings
// date and real insider buying (Form 4 code P only), then says lean calls,
// lean puts or no trade, in plain words, with a sample contract near 0.65 delta.
import { cached, settle, daysAgo, SESSION_LABEL } from './util.js';
import { optionChain } from './sources/options.js';
import { chart } from './sources/yahoo.js';
import { quoteStats } from './sources/quotestats.js';
import { sma, rsi } from './analysis/technicals.js';

const DAY = 864e5;
const RATE = 0.04;
// Days out we look at: near term (term structure), the main window, and LEAPS.
const TARGETS = [30, 60, 120, 180, 365, 540];
const MAIN_DAYS = 150;
const LEAPS_DAYS = 400;
const TARGET_DELTA = 0.65;
const INSIDER_DAYS = 90;

const ok = (v) => typeof v === 'number' && isFinite(v);
const r1 = (v, d = 1) => (ok(v) ? Math.round(v * 10 ** d) / 10 ** d : null);

// ---------- option math ----------
function ncdf(x) {
  const t = 1 / (1 + (0.3275911 * Math.abs(x)) / Math.SQRT2);
  const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-(x * x) / 2);
  return x >= 0 ? (1 + y) / 2 : (1 - y) / 2;
}

function d1Of(S, K, T, r, q, v) {
  return (Math.log(S / K) + (r - q + (v * v) / 2) * T) / (v * Math.sqrt(T));
}

export function bsPrice(type, S, K, T, r, q, v) {
  if (T <= 0 || v <= 0) return Math.max(0, type === 'C' ? S - K : K - S);
  const d1 = d1Of(S, K, T, r, q, v);
  const d2 = d1 - v * Math.sqrt(T);
  if (type === 'C') return S * Math.exp(-q * T) * ncdf(d1) - K * Math.exp(-r * T) * ncdf(d2);
  return K * Math.exp(-r * T) * ncdf(-d2) - S * Math.exp(-q * T) * ncdf(-d1);
}

export function delta(type, S, K, T, r, q, v) {
  const n = ncdf(d1Of(S, K, T, r, q, v));
  return type === 'C' ? Math.exp(-q * T) * n : Math.exp(-q * T) * (n - 1);
}

export function solveIv(type, price, S, K, T, r, q) {
  if (!(price > 0) || !(T > 0)) return null;
  let lo = 0.01;
  let hi = 5;
  if (price <= bsPrice(type, S, K, T, r, q, lo) || price >= bsPrice(type, S, K, T, r, q, hi)) return null;
  for (let i = 0; i < 70; i++) {
    const mid = (lo + hi) / 2;
    if (bsPrice(type, S, K, T, r, q, mid) > price) hi = mid;
    else lo = mid;
  }
  return (lo + hi) / 2;
}

export const midOf = (c) => (c.bid > 0 && c.ask > 0 && c.ask >= c.bid ? (c.bid + c.ask) / 2 : c.last > 0 ? c.last : null);

// Implied vol from the contract's own mid price (Yahoo's IV field is often
// stale or garbage outside market hours); Yahoo's number only as a fallback.
function ivFor(type, c, S, T, q) {
  const m = midOf(c);
  const v = m != null ? solveIv(type, m, S, c.strike, T, RATE, q) : null;
  if (v != null) return v;
  return ok(c.iv) && c.iv > 0.02 && c.iv < 4 ? c.iv : null;
}

// Days to an expiration (Yahoo dates are midnight UTC; the close is 4 PM New York).
export const daysTo = (exp, now) => (exp * 1000 + 21 * 3600e3 - now) / DAY;

export function pickExpirations(exps, now, targets = TARGETS) {
  const usable = (exps || []).filter((e) => daysTo(e, now) >= 14);
  const out = [];
  for (const t of targets) {
    let best = null;
    for (const e of usable) if (best == null || Math.abs(daysTo(e, now) - t) < Math.abs(daysTo(best, now) - t)) best = e;
    if (best != null && !out.includes(best)) out.push(best);
  }
  return out.sort((a, b) => a - b);
}

// One expiration: ATM IV, 25 delta put/call IV, totals, and each contract's
// IV and delta, so the sample contract can be picked without recomputing.
export function readExpiry(ch, S, now, q = 0) {
  const days = daysTo(ch.expiration, now);
  const T = days / 365;
  const rows = [];
  for (const [type, list] of [['C', ch.calls || []], ['P', ch.puts || []]]) {
    for (const c of list) {
      if (!(c.strike > 0)) continue;
      const iv = ivFor(type, c, S, T, q);
      rows.push({ ...c, type, iv, mid: midOf(c), delta: iv ? delta(type, S, c.strike, T, RATE, q, iv) : null });
    }
  }
  const near = (type) => rows.filter((x) => x.type === type && x.iv).sort((a, b) => Math.abs(a.strike - S) - Math.abs(b.strike - S))[0];
  const atmC = near('C');
  const atmP = near('P');
  const atmIvs = [atmC, atmP].filter(Boolean).map((x) => x.iv);
  const atmIv = atmIvs.length ? atmIvs.reduce((a, b) => a + b, 0) / atmIvs.length : null;
  const byDelta = (type, d) =>
    rows.filter((x) => x.type === type && x.delta != null && x.iv && (x.oi > 0 || x.vol > 0)).sort((a, b) => Math.abs(a.delta - d) - Math.abs(b.delta - d))[0] || null;
  const p25 = byDelta('P', -0.25);
  const c25 = byDelta('C', 0.25);
  const sum = (type, f) => rows.filter((x) => x.type === type).reduce((t, x) => t + (ok(x[f]) ? x[f] : 0), 0);
  return {
    exp: ch.expiration,
    days,
    atmIv,
    put25: p25 && Math.abs(p25.delta + 0.25) < 0.12 ? p25.iv : null,
    call25: c25 && Math.abs(c25.delta - 0.25) < 0.12 ? c25.iv : null,
    callVol: sum('C', 'vol'),
    putVol: sum('P', 'vol'),
    callOi: sum('C', 'oi'),
    putOi: sum('P', 'oi'),
    rows,
  };
}

// ---------- price math ----------
export function realizedVol(closes, n) {
  if (closes.length < n + 1) return null;
  const rets = [];
  for (let i = closes.length - n; i < closes.length; i++) rets.push(Math.log(closes[i] / closes[i - 1]));
  const m = rets.reduce((a, b) => a + b, 0) / rets.length;
  const v = rets.reduce((a, b) => a + (b - m) ** 2, 0) / (rets.length - 1);
  return Math.sqrt(v * 252);
}

// Where today's IV sits among the stock's 30 day realized vol readings over
// the last year (0 = cheaper than every reading, 100 = dearer than all).
export function ivVsHistory(closes, iv, window = 30, lookback = 252) {
  if (!ok(iv) || closes.length < window + 60) return null;
  const vals = [];
  const start = Math.max(window + 1, closes.length - lookback);
  for (let end = start; end <= closes.length; end += 1) {
    const v = realizedVol(closes.slice(0, end), window);
    if (ok(v)) vals.push(v);
  }
  if (vals.length < 40) return null;
  return (vals.filter((v) => v < iv).length / vals.length) * 100;
}

const ret = (closes, n) => (closes.length > n ? (closes[closes.length - 1] / closes[closes.length - 1 - n] - 1) * 100 : null);

// ---------- the checks ----------
function trendCheck(closes) {
  const px = closes[closes.length - 1];
  const s50 = sma(closes, 50);
  const s200 = sma(closes, 200);
  if (!ok(s50) || !ok(s200)) return { id: 'trend', label: 'Trend', score: 0, tone: 'neutral', value: 'Not enough history', plain: 'The stock has less than a year of prices, so its long-term direction cannot be judged yet.' };
  const s200then = sma(closes.slice(0, -20), 200);
  const rising = ok(s200then) ? s200 > s200then : null;
  const vs200 = (px / s200 - 1) * 100;
  let score = 0;
  let value;
  let plain;
  if (px > s50 && s50 > s200 && rising !== false) {
    score = 2;
    value = 'Strong uptrend';
    plain = `The price is above both its 50 day and 200 day averages, and the short one is above the long one. That is the classic healthy uptrend that long-term call buyers look for.`;
  } else if (px > s200 && (px > s50 || s50 > s200)) {
    score = 1;
    value = 'Uptrend, a bit choppy';
    plain = `The price is above its 200 day average, so the big picture is up, but the shorter trend is wobbling.`;
  } else if (px < s50 && s50 < s200 && rising !== true) {
    score = -2;
    value = 'Strong downtrend';
    plain = `The price is below both its 50 day and 200 day averages, and the short one is below the long one. That is a clear downtrend, the setup put buyers look for.`;
  } else if (px < s200 && (px < s50 || s50 < s200)) {
    score = -1;
    value = 'Downtrend, a bit choppy';
    plain = `The price is below its 200 day average, so the big picture is down, but the shorter trend is mixed.`;
  } else {
    value = 'No clear trend';
    plain = 'The price is tangled up around its averages. Experienced traders usually sit out until a direction shows.';
  }
  return {
    id: 'trend',
    label: 'Trend',
    score,
    tone: score > 0 ? 'bull' : score < 0 ? 'bear' : 'neutral',
    value,
    detail: `50 day avg $${r1(s50, 2)}, 200 day avg $${r1(s200, 2)} (${rising ? 'rising' : 'falling'}). Price is ${r1(Math.abs(vs200))}% ${vs200 >= 0 ? 'above' : 'below'} the 200 day.`,
    plain,
    vs200,
  };
}

function strengthCheck(closes, spy) {
  const a3 = ret(closes, 63);
  const a6 = ret(closes, 126);
  if (!spy || !ok(a3) || !ok(a6)) return { id: 'strength', label: 'Strength vs the market', score: 0, tone: 'neutral', value: 'n/a', plain: 'Could not compare this stock with the S&P 500.' };
  const s3 = ret(spy, 63);
  const s6 = ret(spy, 126);
  const d3 = a3 - s3;
  const d6 = a6 - s6;
  let score = 0;
  let value = 'In line with the market';
  let plain = 'Over the last 3 and 6 months it has moved about like the S&P 500. No extra push either way.';
  if (d3 > 3 && d6 > 3) {
    score = 1;
    value = 'Beating the market';
    plain = 'It has done better than the S&P 500 over both 3 and 6 months. Big money tends to keep buying leaders, which helps calls.';
  } else if (d3 < -3 && d6 < -3) {
    score = -1;
    value = 'Lagging the market';
    plain = 'It has done worse than the S&P 500 over both 3 and 6 months. Laggards tend to keep lagging, which helps puts.';
  }
  return { id: 'strength', label: 'Strength vs the market', score, tone: score > 0 ? 'bull' : score < 0 ? 'bear' : 'neutral', value, detail: `Last 3 months ${r1(a3)}% vs S&P 500 ${r1(s3)}%. Last 6 months ${r1(a6)}% vs S&P 500 ${r1(s6)}%.`, plain };
}

// How pricey options are. Not a direction, a cost gate. Options normally cost
// a bit more than the moves a stock makes (sellers want paying for the risk),
// so against realized vol alone only big gaps count. Our own IV rank, once we
// have 30 days of readings, is the classic trader's measure and leads.
export function ivLevel({ iv, hv30, pct, rank }) {
  const ratio = ok(iv) && ok(hv30) && hv30 > 0 ? iv / hv30 : null;
  const R = ok(ratio) ? ratio : 1.15;
  let level = 'fair';
  if (rank && ok(rank.value)) {
    if (rank.value >= 80 || R >= 1.6) level = 'pricey';
    else if (rank.value <= 30 && R < 1.3) level = 'cheap';
  } else if (R >= 1.5 || (ok(pct) && pct >= 90 && R >= 1.25)) level = 'pricey';
  else if ((R <= 0.95 && (!ok(pct) || pct <= 60)) || (ok(pct) && pct <= 35 && R < 1.2)) level = 'cheap';
  return { level, ratio };
}

function ivCheck(v) {
  const { level, ratio } = ivLevel(v);
  const ivp = r1(v.iv * 100, 0);
  const hvp = r1(v.hv30 * 100, 0);
  const words = {
    cheap: { value: 'Cheap', tone: 'bull', plain: `Options are priced for smaller moves than this stock usually makes. That is the best time to buy options: you pay less for the same bet.` },
    fair: { value: 'Normal', tone: 'neutral', plain: `Options cost about what they usually do for this stock. Nothing special either way.` },
    pricey: { value: 'Expensive', tone: 'caution', plain: `Options are priced for bigger moves than usual. Buyers overpay here, and the price can drop even if you guess the direction right. Experts wait, or buy one option and sell a further one against it (a spread) to cut the cost.` },
  }[level];
  const bits = [`Implied volatility ${ivp}% a year${v.days ? ` (${v.days} days out)` : ''} vs about ${hvp}% the stock usually moves${ok(ratio) ? ` (${r1(ratio, 2)}x)` : ''}.`];
  if (v.rank) bits.push(`IV rank ${r1(v.rank.value, 0)} of 100 from our last ${v.rank.days} daily readings.`);
  else if (ok(v.pct)) bits.push(`Higher than ${r1(v.pct, 0)}% of the stock's realized volatility readings over the past year.`);
  return { id: 'iv', label: 'Option prices (implied volatility)', score: 0, tone: words.tone, value: words.value, detail: bits.join(' '), plain: words.plain, level };
}

function termCheck(near, far, earnSoon) {
  if (!near || !far || !ok(near.atmIv) || !ok(far.atmIv) || far.days - near.days < 45)
    return { id: 'term', label: 'Near vs far option prices', score: 0, tone: 'neutral', value: 'n/a', plain: 'Not enough expirations to compare near and far prices.' };
  const ratio = near.atmIv / far.atmIv;
  let value = 'Normal';
  let tone = 'neutral';
  let plain = 'Far-out options are priced a little higher than near ones, which is normal and calm.';
  if (ratio > 1.1) {
    value = 'Near term is jumpy';
    tone = 'caution';
    plain = earnSoon
      ? 'Near-term options cost more than far ones because earnings are coming. That extra cost usually disappears right after the report.'
      : 'Near-term options cost more than far ones. Traders expect a bumpy few weeks, often a sign of worry. Longer expirations are the better value right now.';
  } else if (ratio < 0.85) {
    value = 'Very calm near term';
    plain = 'Near-term options are much cheaper than far ones. The market expects little drama soon.';
  }
  return { id: 'term', label: 'Near vs far option prices', score: 0, tone, value, detail: `${Math.round(near.days)} day IV ${r1(near.atmIv * 100, 0)}% vs ${Math.round(far.days)} day IV ${r1(far.atmIv * 100, 0)}%.`, plain };
}

// Index funds always have pricey protection and heavy put trading (hedgers),
// so for funds these two are shown but not scored.
function forFund(c) {
  if (!c.score) return c;
  return { ...c, score: 0, tone: 'neutral', plain: `${c.plain} For funds this reading is bent by big investors hedging their portfolios, so it is shown but not counted.` };
}

function skewCheck(e) {
  if (!e || !ok(e.put25) || !ok(e.call25) || !ok(e.atmIv))
    return { id: 'skew', label: 'Protection vs upside demand', score: 0, tone: 'neutral', value: 'n/a', plain: 'Not enough trading in out-of-the-money options to read this.' };
  const pts = (e.put25 - e.call25) * 100;
  const rel = (e.put25 - e.call25) / e.atmIv;
  let score = 0;
  let value = 'Normal';
  let plain = 'Downside protection costs a little more than upside bets, which is normal for stocks.';
  if (rel > 0.3 && pts > 6) {
    score = -1;
    value = 'Heavy demand for protection';
    plain = 'Traders are paying a lot extra for puts that pay off in a drop. Big players are worried about a fall.';
  } else if (pts <= 0) {
    score = 1;
    value = 'Upside bets in demand';
    plain = 'Calls that pay off in a rally cost as much as or more than protection. Traders are eager for upside.';
  }
  return { id: 'skew', label: 'Protection vs upside demand', score, tone: score > 0 ? 'bull' : score < 0 ? 'bear' : 'neutral', value, detail: `${Math.round(e.days)} days out: 25 delta put IV ${r1(e.put25 * 100, 0)}% vs 25 delta call IV ${r1(e.call25 * 100, 0)}% (skew ${r1(pts)} pts).`, plain };
}

function flowCheck(exps) {
  const t = exps.reduce((a, e) => ({ cv: a.cv + e.callVol, pv: a.pv + e.putVol, co: a.co + e.callOi, po: a.po + e.putOi }), { cv: 0, pv: 0, co: 0, po: 0 });
  const volPc = t.cv > 0 ? t.pv / t.cv : null;
  const oiPc = t.co > 0 ? t.po / t.co : null;
  const useVol = t.cv + t.pv >= 500 && ok(volPc);
  const pc = useVol ? volPc : oiPc;
  if (!ok(pc)) return { id: 'flow', label: 'Puts vs calls traded', score: 0, tone: 'neutral', value: 'n/a', plain: 'Too little option trading to read.' };
  const [lo, hi] = useVol ? [0.6, 1.3] : [0.6, 1.5];
  let score = 0;
  let value = 'Balanced';
  let plain = 'Traders are buying a normal mix of calls and puts.';
  if (pc < lo) {
    score = 1;
    value = 'Mostly calls';
    plain = 'Far more calls than puts are changing hands. Traders are mostly betting on a rise.';
  } else if (pc > hi) {
    score = -1;
    value = 'Mostly puts';
    plain = 'More puts than calls are changing hands. Traders are betting on a drop or buying protection.';
  }
  return {
    id: 'flow',
    label: 'Puts vs calls traded',
    score,
    tone: score > 0 ? 'bull' : score < 0 ? 'bear' : 'neutral',
    value,
    detail: `Put/call ratio by volume ${ok(volPc) ? r1(volPc, 2) : 'n/a'} (${Math.round(t.pv + t.cv).toLocaleString('en-US')} contracts), by open interest ${ok(oiPc) ? r1(oiPc, 2) : 'n/a'}, across the expirations checked.`,
    plain,
  };
}

export function insiderCheck(rows) {
  if (rows == null) return { id: 'insider', label: 'Insider buying', score: 0, tone: 'neutral', value: 'n/a', plain: 'Funds and indexes have no company insiders.' };
  const real = rows.filter((x) => x.code === 'P' && x.price > 0 && x.value > 0);
  if (!real.length)
    return { id: 'insider', label: 'Insider buying', score: 0, tone: 'neutral', value: 'None in 90 days', plain: 'No executive or director bought shares with their own money in the last 90 days. That is common and not a bad sign by itself.' };
  const open = real.filter((x) => !x.plan_10b5);
  const plan = real.filter((x) => x.plan_10b5);
  const buyers = new Set(open.map((x) => x.owner_cik || x.owner)).size;
  const value = open.reduce((t, x) => t + x.value, 0);
  const score = open.length && (buyers >= 2 || value >= 100e3) ? 1 : 0;
  const money = (v) => (v >= 1e6 ? `$${r1(v / 1e6)}M` : `$${Math.round(v / 1e3)}K`);
  const names = open
    .slice(0, 3)
    .map((x) => `${x.owner}${x.title ? ` (${x.title})` : ''} ${money(x.value)} on ${x.tx_date}`)
    .join('; ');
  return {
    id: 'insider',
    label: 'Insider buying',
    score,
    tone: score ? 'bull' : 'neutral',
    value: open.length ? `${buyers} buyer${buyers === 1 ? '' : 's'}, ${money(value)}` : 'Plan buys only',
    detail: [names, plan.length ? `${plan.length} more under a preset 10b5-1 trading plan (flagged, not counted: those are scheduled in advance).` : ''].filter(Boolean).join(' '),
    plain: score
      ? 'People running the company bought shares on the open market with their own cash. Insiders sell for many reasons, but they buy for one: they think the price will rise.'
      : open.length
        ? 'There was a small insider purchase. Nice to see, but too small to lean on.'
        : 'The only insider buys were on preset 10b5-1 plans, which are scheduled months ahead, so they say little about today.',
    rows: real.slice(0, 8).map((x) => ({ owner: x.owner, title: x.title, date: x.tx_date, value: x.value, plan: !!x.plan_10b5 })),
  };
}

function earningsCheck(earn, mainDays, now) {
  if (!earn) return { id: 'earnings', label: 'Earnings date', score: 0, tone: 'neutral', value: 'Not announced', plain: 'No upcoming earnings date is known. Check before you buy, since a report can move the stock a lot overnight.' };
  const days = Math.max(0, Math.round((earn.at - now) / DAY));
  const date = new Date(earn.at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'America/New_York' });
  const soon = days <= 14;
  return {
    id: 'earnings',
    label: 'Earnings date',
    score: 0,
    tone: soon ? 'caution' : 'neutral',
    value: `${date}${earn.session ? ` ${SESSION_LABEL[earn.session].toLowerCase()}` : ''}${earn.estimate ? ' (estimated)' : ''}, in ${days} day${days === 1 ? '' : 's'}`,
    plain: soon
      ? 'Earnings are very close. Option prices are pumped up before reports and usually drop right after, even if the stock moves your way. Waiting until after the report is the safer move.'
      : days <= mainDays
        ? 'Earnings fall before the suggested expiration. That is normal for a long-term trade, just expect a jump (up or down) that day.'
        : 'The next report lands after the suggested expiration.',
    soon,
    days,
  };
}

// ---------- the sample contract ----------
export function sampleContract(e, type, S, now) {
  if (!e) return null;
  const want = type === 'C' ? TARGET_DELTA : -TARGET_DELTA;
  const cands = e.rows.filter((x) => x.type === type && x.delta != null && x.mid > 0 && (x.oi > 0 || x.bid > 0));
  if (!cands.length) return null;
  const c = cands.sort((a, b) => Math.abs(a.delta - want) - Math.abs(b.delta - want))[0];
  const spreadPct = c.bid > 0 && c.ask > 0 ? ((c.ask - c.bid) / c.mid) * 100 : null;
  const breakeven = type === 'C' ? c.strike + c.mid : c.strike - c.mid;
  return {
    type,
    exp: e.exp,
    days: Math.round(e.days),
    strike: c.strike,
    delta: r1(c.delta, 2),
    mid: r1(c.mid, 2),
    bid: c.bid,
    ask: c.ask,
    cost: Math.round(c.mid * 100),
    iv: r1(c.iv * 100, 1),
    oi: c.oi || 0,
    breakeven: r1(breakeven, 2),
    breakevenPct: r1((breakeven / S - 1) * 100, 1),
    spreadPct: r1(spreadPct, 0),
    thin: (spreadPct != null && spreadPct > 15) || !(c.oi >= 50),
    expectedMovePct: ok(e.atmIv) ? r1(e.atmIv * Math.sqrt(e.days / 365) * 100, 0) : null,
  };
}

// ---------- verdict ----------
export function verdict(checks, { ivLevelName, earnSoon, rsiNow, vs200 }) {
  const get = (id) => checks.find((c) => c.id === id) || { score: 0 };
  const trend = get('trend').score;
  const dir = checks.reduce((t, c) => t + (c.score || 0), 0);
  let side = 'none';
  if (dir >= 3 && trend >= 1) side = 'calls';
  else if (dir <= -3 && trend <= -1) side = 'puts';
  let strength = side === 'none' ? null : Math.abs(dir) >= 5 ? 'strong' : 'moderate';
  const cautions = [];
  let wouldBe = null;
  if (side !== 'none' && ivLevelName === 'pricey') {
    if (strength === 'moderate') {
      wouldBe = side;
      side = 'none';
      strength = null;
      cautions.push(`The signals lean ${wouldBe}, but options are expensive right now. Experienced traders wait for prices to cool, or use a spread to cut the cost.`);
    } else {
      strength = 'moderate';
      cautions.push('Options are expensive right now. Consider a spread (buy this option and sell a further-out strike) to cut the cost, or buy fewer contracts.');
    }
  }
  if (side === 'calls' && ((ok(rsiNow) && rsiNow > 75) || (ok(vs200) && vs200 > 35)))
    cautions.push('The stock has run up hard and fast. Pullbacks are common from here, so buying on a dip is usually a better entry than chasing.');
  if (side === 'puts' && ok(rsiNow) && rsiNow < 25) cautions.push('The stock has already dropped hard and fast. Bounces are common from here, so buying puts on a bounce is usually a better entry.');
  if (earnSoon) cautions.push('Earnings are within two weeks. Option prices usually fall right after the report, so waiting until it is out is often cheaper.');
  if (side === 'calls' && ivLevelName === 'cheap') cautions.unshift('Bonus: options are cheap right now, a good time to be a buyer.');
  if (side === 'puts' && ivLevelName === 'cheap') cautions.unshift('Bonus: options are cheap right now, a good time to be a buyer.');

  const headline =
    side === 'calls'
      ? `Lean calls (${strength})`
      : side === 'puts'
        ? `Lean puts (${strength})`
        : wouldBe
          ? `No trade for now (leaning ${wouldBe}, but options are expensive)`
          : 'No trade for now';
  const plain =
    side === 'calls'
      ? 'Most of what experienced traders check points up. If you want to bet on this stock rising over the next few months, buying a call is the setup this tool favors.'
      : side === 'puts'
        ? 'Most of what experienced traders check points down. If you want to bet on this stock falling over the next few months, buying a put is the setup this tool favors.'
        : wouldBe
          ? 'Direction looks okay, but the price of options would eat into any win. Check back in a week or two.'
          : 'The signals disagree, so there is no clear edge. Doing nothing is a real choice: most losing option trades come from forcing a bet when the picture is mixed.';
  const toDo =
    side === 'calls'
      ? 'Consider a call about 4 to 6 months out, slightly in the money (sample below). Only use money you can afford to lose, since an option can go to zero.'
      : side === 'puts'
        ? 'Consider a put about 4 to 6 months out, slightly in the money (sample below). Only use money you can afford to lose, since an option can go to zero.'
        : 'Hold off. Re-check after the trend picks a side, after earnings, or when options get cheaper.';
  return { side, strength, score: dir, headline, plain, toDo, cautions, wouldBe };
}

// Everything above from raw inputs (pure, tested offline).
export function analyzeLong({ fund = false, ticker, name, price, dividendYield, closes, spyCloses, chains, earn, insiders, ivHist, now = Date.now(), stale = false }) {
  const S = price;
  const q = ok(dividendYield) ? dividendYield : 0;
  const exps = chains.map((ch) => readExpiry(ch, S, now, q)).filter((e) => e.rows.length);
  if (!exps.length) throw new Error('No usable option prices for this ticker.');
  const closest = (t) => exps.filter((e) => ok(e.atmIv)).sort((a, b) => Math.abs(a.days - t) - Math.abs(b.days - t))[0] || null;
  const e45 = closest(45);
  const near = closest(30);
  const far = closest(180);
  const main = exps.filter((e) => e.days >= 75 && e.days <= 270).sort((a, b) => Math.abs(a.days - MAIN_DAYS) - Math.abs(b.days - MAIN_DAYS))[0] || closest(MAIN_DAYS);
  const leapsExp = exps.filter((e) => e.days >= 300).sort((a, b) => Math.abs(a.days - LEAPS_DAYS) - Math.abs(b.days - LEAPS_DAYS))[0] || null;

  // The cost gate reads the expiration the sample trade uses.
  const ivE = main && ok(main.atmIv) ? main : e45;
  const iv = ivE ? ivE.atmIv : null;
  // "How much it usually moves": the middle of its 30 day, 90 day and 1 year
  // realized vol, so one wild month (an earnings gap) does not make options look cheap.
  const hvs = [realizedVol(closes, 30), realizedVol(closes, 90), realizedVol(closes, 250)].filter(ok).sort((a, b) => a - b);
  const hv30 = hvs.length === 3 ? hvs[1] : hvs.length ? hvs[hvs.length - 1] : null;
  const pct = ivVsHistory(closes, iv);
  const rank = ivHist && ivHist.length >= 30 && ok(iv) ? (() => {
    const vals = ivHist.map((x) => x[1]).concat(iv);
    const lo = Math.min(...vals);
    const hi = Math.max(...vals);
    return hi > lo ? { value: ((iv - lo) / (hi - lo)) * 100, days: ivHist.length } : null;
  })() : null;

  const trend = trendCheck(closes);
  const earnC = earningsCheck(earn, main ? main.days : MAIN_DAYS, now);
  const ivC = ok(iv) && ok(hv30) ? ivCheck({ iv, hv30, pct, rank, days: ivE ? Math.round(ivE.days) : null }) : { id: 'iv', label: 'Option prices (implied volatility)', score: 0, tone: 'neutral', value: 'n/a', plain: 'Could not price the options well enough to judge.', level: 'fair' };
  const checks = [trend, strengthCheck(closes, spyCloses), ivC, termCheck(near, far, earnC.soon), fund ? forFund(skewCheck(main)) : skewCheck(main), fund ? forFund(flowCheck(exps)) : flowCheck(exps), insiderCheck(insiders), earnC];
  const rsiNow = rsi(closes.slice(-250), 14);
  const v = verdict(checks, { ivLevelName: ivC.level, earnSoon: !!earnC.soon, rsiNow, vs200: trend.vs200 });
  const samples = {};
  if (v.side === 'calls' || v.side === 'none') samples.call = sampleContract(main, 'C', S, now);
  if (v.side === 'puts' || v.side === 'none') samples.put = sampleContract(main, 'P', S, now);
  const leaps = v.side === 'calls' ? sampleContract(leapsExp, 'C', S, now) : v.side === 'puts' ? sampleContract(leapsExp, 'P', S, now) : null;
  return {
    ticker,
    name,
    price: S,
    at: now,
    stale,
    verdict: v,
    checks: checks.map(({ vs200, level, soon, days, ...c }) => c),
    samples,
    leaps,
    iv: { now: r1(iv * 100, 1), hv30: r1(hv30 * 100, 1), pctVsHv: r1(pct, 0), rank: rank ? { value: r1(rank.value, 0), days: rank.days } : null, level: ivC.level },
    expirations: exps.map((e) => ({ exp: e.exp, days: Math.round(e.days), atmIv: r1(e.atmIv * 100, 1) })),
    rsi: r1(rsiNow, 0),
  };
}

// ---------- data gathering ----------
async function insiderRows(env, ticker) {
  if (!env.DB) return [];
  const r = await env.DB.prepare(
    `SELECT owner, owner_cik, title, code, tx_date, price, value, plan_10b5 FROM insider_tx
     WHERE ticker = ? AND code = 'P' AND price > 0 AND value > 0 AND tx_date >= ? ORDER BY tx_date DESC LIMIT 40`
  )
    .bind(ticker, daysAgo(INSIDER_DAYS))
    .all();
  // One row per filing, owner and day (a filing can list several lots).
  const seen = new Map();
  for (const x of r.results || []) {
    const k = `${x.owner_cik || x.owner}|${x.tx_date}|${x.plan_10b5 ? 1 : 0}`;
    const o = seen.get(k);
    if (o) o.value += x.value;
    else seen.set(k, { ...x });
  }
  return [...seen.values()];
}

// Our own daily ATM IV readings, so IV rank becomes real over time.
const IVH_KEEP = 400 * DAY;
async function readIvHist(env, ticker) {
  try {
    const row = env.DB && (await env.DB.prepare('SELECT v FROM cache WHERE k = ?').bind(`ivh:v2:${ticker}`).first());
    return row ? JSON.parse(row.v) : [];
  } catch {
    return [];
  }
}

export function addIvReading(hist, day, iv, keep = 260) {
  const h = (hist || []).filter((x) => x[0] !== day);
  h.push([day, r1(iv, 4)]);
  return h.sort((a, b) => (a[0] < b[0] ? -1 : 1)).slice(-keep);
}

async function saveIvHist(env, ticker, hist, iv, now) {
  const day = new Date(now).toISOString().slice(0, 10);
  if (!env.DB || !ok(iv) || (hist.length && hist[hist.length - 1][0] === day)) return;
  try {
    await env.DB.prepare('INSERT OR REPLACE INTO cache (k, v, exp) VALUES (?, ?, ?)').bind(`ivh:v2:${ticker}`, JSON.stringify(addIvReading(hist, day, iv)), now + IVH_KEEP).run();
  } catch {}
}

async function gather(env, ticker) {
  const now = Date.now();
  const base = await optionChain(env, ticker);
  if (!base.chain) throw new Error(base.chainError && /No option chain/.test(base.chainError) ? `No listed options found for ${ticker}.` : `Could not load the option chain for ${ticker} right now. Try again in a minute.`);
  const pick = pickExpirations(base.expirations, now);
  if (!pick.length) throw new Error(`${ticker} has no option expirations two weeks or more out.`);
  const [chainsR, barsR, spyR, statsR, insR, histR] = await Promise.all([
    Promise.all(pick.map((e) => (e === base.expiration ? Promise.resolve(base) : settle(optionChain(env, ticker, e)).then((r) => (r.ok && r.value.chain ? r.value : null))))),
    settle(chart(env, ticker, '2y')),
    ticker === 'SPY' ? Promise.resolve(null) : settle(chart(env, 'SPY', '2y')),
    settle(quoteStats(env, [ticker])),
    settle(insiderRows(env, ticker)),
    readIvHist(env, ticker),
  ]);
  if (!barsR.ok) throw new Error(`Could not load price history for ${ticker}.`);
  const closes = barsR.value.bars.map((b) => b.c);
  if (closes.length < 80) throw new Error(`${ticker} does not have enough trading history yet.`);
  const chains = chainsR.filter(Boolean);
  const stats = statsR.ok ? statsR.value.get(ticker) || {} : {};
  const fund = stats.etf === true || barsR.value.meta.instrumentType === 'ETF' || ticker.startsWith('^');
  const earn = !fund && stats.earnings ? { at: stats.earnings, estimate: !!stats.earningsEst, session: stats.earningsWhen || null } : null;
  const out = analyzeLong({
    fund,
    ticker,
    name: base.name || barsR.value.meta.name || '',
    price: base.price,
    dividendYield: base.dividendYield,
    closes,
    spyCloses: ticker === 'SPY' ? closes : spyR && spyR.ok ? spyR.value.bars.map((b) => b.c) : null,
    chains,
    earn,
    insiders: fund ? null : insR.ok ? insR.value : [],
    ivHist: histR,
    now,
    stale: chains.some((c) => c.stale),
  });
  if (!out.stale) await saveIvHist(env, ticker, histR, out.iv.now != null ? out.iv.now / 100 : null, now);
  out.fund = fund;
  return out;
}

export async function longOptions(env, ticker) {
  return cached(env, `lopt:v3:${ticker}`, 300, () => gather(env, ticker));
}
