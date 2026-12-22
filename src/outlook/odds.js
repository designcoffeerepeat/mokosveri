// What is likely to happen to the price, from two sources that both show their
// basis:
//   options  the prices people pay for calls and puts that expire on a date say
//            how likely they think each price is on that date. That gives a
//            likely range and the odds of ending higher or lower.
//   history  how often this stock was higher after 4, 17 and 52 weeks over the
//            last ten years, as a yardstick. It is a base rate, not a signal.
// No momentum or buzz score is used anywhere here.
import { midOf, daysTo } from '../longopts.js';
import { HORIZONS } from './horizons.js';

const RATE = 0.04;
const ok = (v) => typeof v === 'number' && isFinite(v);
const clampTo = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const pdf = (x) => Math.exp(-(x * x) / 2) / Math.sqrt(2 * Math.PI);
export function cdf(x) {
  const t = 1 / (1 + (0.3275911 * Math.abs(x)) / Math.SQRT2);
  const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-(x * x) / 2);
  return x >= 0 ? (1 + y) / 2 : (1 - y) / 2;
}

// ---------- expirations ----------
// The expiration nearest each time frame's target that still falls inside it.
// The regular monthly ones (third Fridays) come first: smaller companies' weekly
// options hardly trade, and their prices say little.
const WINDOWS = { weeks: [12, 50], near: [55, 215], long: [240, 850] };
const OFF_MONTH = 12; // days a weekly may be closer and still lose to a monthly
export function pickExpiries(expirations, now) {
  const all = new Set(expirations || []);
  const monthly = (e) => {
    const d = new Date(e * 1000);
    const [day, n] = [d.getUTCDay(), d.getUTCDate()];
    // When that Friday is a holiday they expire on the Thursday.
    return day === 5 ? n >= 15 && n <= 21 : day === 4 && n >= 14 && n <= 20 && !all.has(e + 86400);
  };
  const out = {};
  for (const h of HORIZONS) {
    const [lo, hi] = WINDOWS[h.id];
    const off = (e) => Math.abs(daysTo(e, now) - h.target) + (monthly(e) ? 0 : OFF_MONTH);
    let best = null;
    for (const e of all) {
      const d = daysTo(e, now);
      if (d >= lo && d <= hi && (best == null || off(e) < off(best))) best = e;
    }
    out[h.id] = best;
  }
  // Small companies often list nothing a year out. The longest one on offer
  // stands in, and the page says how far it was stretched.
  if (!out.long) {
    const last = Math.max(0, ...(expirations || []));
    if (last && daysTo(last, now) >= 100) out.stretch = last;
  }
  return out;
}

// ---------- the option-implied spread of outcomes ----------
// Forward price from pairs of calls and puts at the same strike near the money.
function forwardOf(ch, S, T) {
  const puts = new Map((ch.puts || []).map((p) => [p.strike, p]));
  const list = [];
  for (const c of ch.calls || []) {
    const p = puts.get(c.strike);
    const cm = p && c.bid > 0 && c.ask > 0 ? (c.bid + c.ask) / 2 : null;
    const pm = p && p.bid > 0 && p.ask > 0 ? (p.bid + p.ask) / 2 : null;
    if (cm == null || pm == null) continue;
    list.push({ d: Math.abs(c.strike / S - 1), f: c.strike + Math.exp(RATE * T) * (cm - pm) });
  }
  const near = list.sort((a, b) => a.d - b.d).slice(0, 5).map((x) => x.f).sort((a, b) => a - b);
  const plain = S * Math.exp((RATE - (ch.dividendYield || 0)) * T);
  const f = near.length ? near[near.length >> 1] : plain;
  return clampTo(f, plain * (1 - 0.04 - 0.08 * T), plain * (1 + 0.04 + 0.04 * T));
}

// A smooth curve of implied volatility by strike: a weighted parabola fitted to
// the out-of-the-money contracts, refitted once without the outliers.
function fitSmile(pts) {
  const solve = (rows) => {
    const s = Array.from({ length: 3 }, () => [0, 0, 0, 0]);
    for (const { x, iv, w } of rows) {
      const b = [1, x, x * x];
      for (let i = 0; i < 3; i++) {
        for (let j = 0; j < 3; j++) s[i][j] += w * b[i] * b[j];
        s[i][3] += w * b[i] * iv;
      }
    }
    for (let i = 0; i < 3; i++) {
      s[i][i] += 1e-6;
      for (let k = i + 1; k < 3; k++) {
        const f = s[k][i] / s[i][i];
        for (let j = i; j < 4; j++) s[k][j] -= f * s[i][j];
      }
    }
    const c = [0, 0, 0];
    for (let i = 2; i >= 0; i--) c[i] = (s[i][3] - s[i].slice(i + 1, 3).reduce((t, v, j) => t + v * c[i + 1 + j], 0)) / s[i][i];
    return c;
  };
  let c = solve(pts);
  const err = pts.map((p) => Math.abs(p.iv - (c[0] + c[1] * p.x + c[2] * p.x * p.x)));
  const mad = [...err].sort((a, b) => a - b)[err.length >> 1] || 0;
  const kept = pts.filter((p, i) => err[i] <= Math.max(0.02, 4 * mad));
  if (kept.length >= 6 && kept.length < pts.length) c = solve(kept);
  return c;
}

// Implied volatility from an undiscounted price against the forward. The
// Worker has little processor time, so this halves its bracket only as often as
// quotes in whole cents can justify.
function impliedVol(type, value, F, K, T) {
  const sqT = Math.sqrt(T);
  const lnFK = Math.log(F / K);
  const worth = (v) => {
    const d1 = lnFK / (v * sqT) + (v * sqT) / 2;
    const call = F * cdf(d1) - K * cdf(d1 - v * sqT);
    return type === 'C' ? call : call - F + K;
  };
  let lo = 0.02;
  let hi = 4;
  if (value <= worth(lo) || value >= worth(hi)) return null;
  for (let i = 0; i < 24; i++) {
    const m = (lo + hi) / 2;
    if (worth(m) > value) hi = m;
    else lo = m;
  }
  return (lo + hi) / 2;
}

const PCTS = { lo: 0.16, mid: 0.5, hi: 0.84 };
const EASE = 2;
const PER_SIDE = 22;

// Whether these contracts are priced well enough to say anything. Buyers and
// sellers have to be reasonably close on both calls and puts. While the market
// is closed Yahoo often shows no quotes at all; then contracts that really
// traded count instead.
const both = (list) => list.some((c) => c.type === 'P') && list.some((c) => c.type === 'C');
export function priced(pts) {
  const near = pts.filter((p) => Math.abs(p.x) <= 2);
  const fair = near.filter((p) => p.two && p.gap <= 0.8);
  if (fair.length >= 3 && both(fair)) return true;
  if (near.filter((p) => p.two).length > near.length / 4) return false;
  const traded = near.filter((p) => p.vol >= 5);
  return traded.length >= 4 && both(traded) && traded.reduce((n, p) => n + p.vol, 0) >= 100;
}

// One expiration in, the market's odds out. Null when too few contracts have a
// fair price.
export function impliedOdds(ch, now, { step = 0.1 } = {}) {
  const S = ch && ch.price;
  const days = ch && ch.expiration ? daysTo(ch.expiration, now) : 0;
  if (!(S > 0) || !(days > 3)) return null;
  const T = days / 365;
  const F = forwardOf(ch, S, T);
  const grow = Math.exp(RATE * T);
  // Out-of-the-money contracts with a usable price, nearest the money first.
  const side = (type, list) =>
    list
      .filter((c) => c.strike > 0 && (type === 'P' ? c.strike <= F : c.strike > F))
      .map((c) => {
        const two = c.bid > 0 && c.ask >= c.bid;
        const m = midOf(c);
        if (m == null || m < 0.02 || (!two && !(c.vol > 0 || c.oi > 0))) return null;
        return { type, k: c.strike, m, two, gap: two ? (c.ask - c.bid) / m : 1, vol: c.vol || 0, size: (c.oi || 0) + (c.vol || 0) };
      })
      .filter((c) => c && c.gap <= 1.2)
      .sort((a, b) => Math.abs(a.k - F) - Math.abs(b.k - F));
  const puts = side('P', ch.puts || []);
  const calls = side('C', ch.calls || []);
  const solve = (c) => ({ ...c, iv: c.iv || impliedVol(c.type, c.m * grow, F, c.k, T) });
  const atm = [...puts.slice(0, 2), ...calls.slice(0, 2)].map(solve).filter((c) => c.iv);
  if (atm.length < 2) return null;
  const sd = (atm.reduce((t, p) => t + p.iv, 0) / atm.length) * Math.sqrt(T);
  // Big names list hundreds of strikes. An even spread of them is plenty.
  const thin = (list) => {
    const near = list.filter((c) => Math.abs(Math.log(c.k / F)) <= 2.6 * sd);
    const every = Math.max(1, Math.ceil(near.length / PER_SIDE));
    return near.filter((c, n) => n < 2 || n % every === 0);
  };
  const pts = [...thin(puts), ...thin(calls)]
    .map(solve)
    .filter((p) => p.iv)
    .map((p) => ({ ...p, x: Math.log(p.k / F) / sd }))
    .map((p) => ({ ...p, w: ((0.25 + Math.min(1, p.size / 100)) * Math.exp((-p.x * p.x) / 5)) / (0.05 + p.gap) }));
  if (!priced(pts)) return null;
  const twoSided = pts.filter((p) => p.x < 0).length >= 2 && pts.filter((p) => p.x > 0).length >= 2;
  const curved = twoSided && pts.length >= 6;
  const c = curved ? fitSmile(pts) : [pts.reduce((s, p) => s + p.iv * p.w, 0) / pts.reduce((s, p) => s + p.w, 0), 0, 0];
  if (!c.every(ok) || !(c[0] > 0.02)) return null;
  // The curve is trusted as far as the quotes reach. Past them it levels off
  // gently: a sudden stop would put a step in the odds right at that price.
  const xs = pts.map((p) => p.x);
  const xLo = Math.max(-2.2, Math.min(...xs));
  const xHi = Math.min(2.2, Math.max(...xs));
  const volAt = (x) => {
    const z = clampTo(x, xLo, xHi);
    const past = x - z;
    const ease = past ? (c[1] + 2 * c[2] * z) * Math.sign(past) * EASE * (1 - Math.exp(-Math.abs(past) / EASE)) : 0;
    return clampTo(c[0] + c[1] * z + c[2] * z * z + ease, c[0] * 0.55, c[0] * 2.2);
  };
  // Chance of ending above K: N(d2) less the effect of the curve's slope.
  const above = (K) => {
    const x = Math.log(K / F) / sd;
    const v = volAt(x);
    const s = v * Math.sqrt(T);
    const d2 = (Math.log(F / K) - (s * s) / 2) / s;
    const slope = (volAt(x + 0.01) - volAt(x - 0.01)) / (0.02 * sd * K);
    return cdf(d2) - K * pdf(d2) * Math.sqrt(T) * slope;
  };
  const grid = [];
  for (let i = 0; i <= 100; i++) {
    const K = F * Math.exp((-4 + i * 0.08) * sd);
    grid.push([K, clampTo(above(K), 0, 1)]);
  }
  // Odds can only fall as K rises. Worked outward from today's price, where the
  // quotes are best, so a kink at the edge of the quotes cannot spread inward.
  for (let i = 49; i >= 0; i--) grid[i][1] = Math.max(grid[i][1], grid[i + 1][1]);
  for (let i = 51; i <= 100; i++) grid[i][1] = Math.min(grid[i][1], grid[i - 1][1]);
  const pAbove = (K) => {
    if (K <= grid[0][0]) return grid[0][1];
    for (let i = 1; i < grid.length; i++) {
      if (K <= grid[i][0]) {
        const [a, b] = [grid[i - 1], grid[i]];
        return a[1] + ((K - a[0]) / (b[0] - a[0])) * (b[1] - a[1]);
      }
    }
    return grid[grid.length - 1][1];
  };
  const quantile = (p) => {
    if (1 - grid[0][1] >= p) return grid[0][0];
    for (let i = 1; i < grid.length; i++) {
      if (1 - grid[i][1] >= p) {
        const [a, b] = [grid[i - 1], grid[i]];
        const span = a[1] - b[1];
        return span > 0 ? a[0] + ((p - (1 - a[1])) / span) * (b[0] - a[0]) : b[0];
      }
    }
    return grid[grid.length - 1][0];
  };
  return {
    basis: 'options',
    end: new Date(ch.expiration * 1000).toISOString().slice(0, 10),
    days: Math.round(days),
    iv: c[0],
    contracts: pts.length,
    lo: quantile(PCTS.lo),
    mid: quantile(PCTS.mid),
    hi: quantile(PCTS.hi),
    up: pAbove(S),
    step,
    upBig: pAbove(S * (1 + step)),
    downBig: 1 - pAbove(S * (1 - step)),
  };
}

// The same shape from a single volatility number, for a date with no options.
export function lognormalOdds(S, vol, days, { basis, step = 0.1, end = null } = {}) {
  if (!(S > 0) || !(vol > 0) || !(days > 0)) return null;
  const T = days / 365;
  const s = vol * Math.sqrt(T);
  const m = Math.log(S) + (RATE - (vol * vol) / 2) * T;
  const q = (z) => Math.exp(m + z * s);
  const pAbove = (K) => cdf((m - Math.log(K)) / s);
  return { basis, end, days: Math.round(days), iv: vol, contracts: 0, lo: q(-0.9945), mid: q(0), hi: q(0.9945), up: pAbove(S), step, upBig: pAbove(S * (1 + step)), downBig: 1 - pAbove(S * (1 - step)) };
}

// ---------- history as a yardstick ----------
export const HISTORY_WEEKS = { weeks: 4, near: 17, long: 52 };

// `bars` are weekly, oldest first. For each time frame: how often the stock was
// higher that many weeks later, the middle outcome and the middle two thirds.
export function historyStats(bars) {
  const c = (bars || []).map((b) => b.c).filter((x) => x > 0);
  if (c.length < 60) return null;
  const out = { weeks: null, near: null, long: null, from: new Date(bars[0].t * 1000).toISOString().slice(0, 10), bars: c.length };
  for (const [h, w] of Object.entries(HISTORY_WEEKS)) {
    // At least three separate stretches of that length, or it means nothing.
    if (c.length < w * 3 + 1) continue;
    const r = [];
    for (let i = w; i < c.length; i++) r.push(c[i] / c[i - w] - 1);
    r.sort((a, b) => a - b);
    const at = (p) => r[Math.min(r.length - 1, Math.max(0, Math.round(p * (r.length - 1))))];
    out[h] = { up: r.filter((x) => x > 0).length / r.length, mid: at(0.5), lo: at(0.16), hi: at(0.84), n: Math.floor(c.length / w) };
  }
  // Yearly swing size from weekly moves, for dates no option covers.
  const lr = c.slice(-105).map((x, i, a) => (i ? Math.log(x / a[i - 1]) : null)).slice(1);
  const mean = lr.reduce((a, b) => a + b, 0) / lr.length;
  out.vol = Math.sqrt((lr.reduce((a, b) => a + (b - mean) ** 2, 0) / (lr.length - 1)) * 52);
  return out;
}

export const STEP = { weeks: 0.1, near: 0.1, long: 0.25 };
const dayIn = (now, days) => new Date(now + days * 864e5).toISOString().slice(0, 10);

// Odds for all three time frames from whatever chains could be loaded.
// `chains` maps an expiration to its chain; `hist` comes from historyStats.
export function likely({ price, chains, picks, hist, now }) {
  const out = {};
  for (const h of HORIZONS) {
    const ch = picks[h.id] ? chains.get(picks[h.id]) : null;
    let o = ch ? impliedOdds(ch, now, { step: STEP[h.id] }) : null;
    if (!o && h.id === 'long') {
      // Nothing usable a year out: the longest one with fair prices stands in.
      const far = picks.stretch && picks.stretch !== picks.near && chains.get(picks.stretch);
      const from = (far && impliedOdds(far, now, { step: STEP.long })) || (out.near && out.near.basis === 'options' && out.near.days >= 75 ? out.near : null);
      if (from) o = { ...lognormalOdds(price, from.iv, h.target, { basis: 'stretched', step: STEP.long, end: dayIn(now, h.target) }), from: from.end, contracts: from.contracts };
    }
    if (!o && hist && hist.vol) o = lognormalOdds(price, hist.vol, h.target, { basis: 'swings', step: STEP[h.id], end: dayIn(now, h.target) });
    out[h.id] = o ? { ...o, history: hist ? hist[h.id] : null } : hist && hist[h.id] ? { basis: null, history: hist[h.id] } : null;
  }
  return out;
}
