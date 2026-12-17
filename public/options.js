// Moko Research Options Research page. Route: #/options or #/options?t=TICKER
// Black-Scholes for values before expiration, intrinsic value at expiration.
// The market regime board (SPY, QQQ, SPX dealer exposure) lives in regime.js.
import { regimeHtml, startRegime } from './regime.js';
// The long-term options check (one ticker, weeks to months out) lives in longopts.js.
import { longoptsHtml, startLongOpts } from './longopts.js';
// The top strikes lookup (most open interest and volume) lives in topstrikes.js.
import { topstrikesHtml, startTopStrikes } from './topstrikes.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const DAY = 864e5;
const fmt = (v, d = 2) => (v == null || !isFinite(v) ? 'n/a' : Number(v).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }));
const money = (v, d = 0) => (v == null || !isFinite(v) ? 'n/a' : `${v < 0 ? '-' : ''}$${fmt(Math.abs(v), d)}`);
const signedMoney = (v, d = 0) => (v == null || !isFinite(v) ? 'n/a' : `${v > 0 ? '+' : v < 0 ? '-' : ''}$${fmt(Math.abs(v), d)}`);
const compact = (v) => {
  if (Math.abs(v) < 0.5) v = 0;
  const a = Math.abs(v);
  const s = v > 0 ? '+' : v < 0 ? '-' : '';
  if (a >= 1e6) return `${s}${(a / 1e6).toFixed(1)}M`;
  if (a >= 1e4) return `${s}${(a / 1e3).toFixed(0)}K`;
  if (a >= 1e3) return `${s}${(a / 1e3).toFixed(1)}K`;
  return `${s}${Math.round(a)}`;
};
const dateLabel = (ms, opts = { month: 'short', day: 'numeric' }) => new Date(ms).toLocaleDateString('en-US', { timeZone: 'UTC', ...opts });

// ---------- math ----------
function ncdf(x) {
  // Abramowitz and Stegun 7.1.26
  const t = 1 / (1 + 0.3275911 * Math.abs(x) / Math.SQRT2);
  const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-(x * x) / 2);
  return x >= 0 ? (1 + y) / 2 : (1 - y) / 2;
}

export function bs(type, S, K, T, r, q, sigma) {
  if (T <= 0 || sigma <= 0) return Math.max(0, type === 'C' ? S - K : K - S);
  if (S <= 0) return type === 'C' ? 0 : K * Math.exp(-r * T);
  const sq = sigma * Math.sqrt(T);
  const d1 = (Math.log(S / K) + (r - q + (sigma * sigma) / 2) * T) / sq;
  const d2 = d1 - sq;
  if (type === 'C') return S * Math.exp(-q * T) * ncdf(d1) - K * Math.exp(-r * T) * ncdf(d2);
  return K * Math.exp(-r * T) * ncdf(-d2) - S * Math.exp(-q * T) * ncdf(-d1);
}

export function impliedVol(type, price, S, K, T, r, q) {
  if (!(price > 0) || T <= 0) return null;
  let lo = 0.005;
  let hi = 5;
  if (price <= bs(type, S, K, T, r, q, lo) || price >= bs(type, S, K, T, r, q, hi)) return null;
  for (let i = 0; i < 80; i++) {
    const mid = (lo + hi) / 2;
    if (bs(type, S, K, T, r, q, mid) > price) hi = mid;
    else lo = mid;
  }
  return (lo + hi) / 2;
}

// ---------- strategies ----------
// k: strike offset in chain steps from at the money (positive = higher strike)
const STRATS = {
  long_call: { name: 'Long call', legs: [{ side: 1, type: 'C', k: 0 }] },
  long_put: { name: 'Long put', legs: [{ side: 1, type: 'P', k: 0 }] },
  short_put: { name: 'Short (cash secured) put', legs: [{ side: -1, type: 'P', k: -1 }] },
  short_call: { name: 'Short (naked) call', legs: [{ side: -1, type: 'C', k: 1 }] },
  covered_call: { name: 'Covered call', legs: [{ stock: true, side: 1 }, { side: -1, type: 'C', k: 2 }] },
  protective_put: { name: 'Protective put', legs: [{ stock: true, side: 1 }, { side: 1, type: 'P', k: -2 }] },
  bull_call: { name: 'Bull call spread', legs: [{ side: 1, type: 'C', k: 0 }, { side: -1, type: 'C', k: 3 }] },
  bear_put: { name: 'Bear put spread', legs: [{ side: 1, type: 'P', k: 0 }, { side: -1, type: 'P', k: -3 }] },
  bull_put: { name: 'Bull put credit spread', legs: [{ side: -1, type: 'P', k: -1 }, { side: 1, type: 'P', k: -4 }] },
  bear_call: { name: 'Bear call credit spread', legs: [{ side: -1, type: 'C', k: 1 }, { side: 1, type: 'C', k: 4 }] },
  straddle: { name: 'Long straddle', legs: [{ side: 1, type: 'C', k: 0 }, { side: 1, type: 'P', k: 0 }] },
  strangle: { name: 'Long strangle', legs: [{ side: 1, type: 'C', k: 2 }, { side: 1, type: 'P', k: -2 }] },
  iron_condor: { name: 'Iron condor', legs: [{ side: 1, type: 'P', k: -5 }, { side: -1, type: 'P', k: -2 }, { side: -1, type: 'C', k: 2 }, { side: 1, type: 'C', k: 5 }] },
  butterfly: { name: 'Call butterfly', legs: [{ side: 1, type: 'C', k: -2 }, { side: -1, type: 'C', k: 0, n: 2 }, { side: 1, type: 'C', k: 2 }] },
  custom: { name: 'Custom (build your own)', legs: [] },
};

// ---------- state ----------
const S = {
  ticker: '',
  price: null,
  name: '',
  chain: null, // { expirations, expiration, calls, puts }
  chainNote: '',
  expiry: null, // ms at 21:00 UTC on expiration date
  rate: 4.0,
  divYield: 0,
  ivOverride: '',
  defaultIv: 30,
  strat: 'long_call',
  legs: [],
  range: 0, // 0 = auto, else +/- percent
  pxLo: '', // custom low and high stock price for the table and chart ('' = use range)
  pxHi: '',
  view: 'pl', // pl | pct | value
  dateIdx: 0,
  loading: false,
  error: '',
  // Covered call section: shares owned, contracts to sell, strike, premium ('' = from the chain), cost basis
  cc: { shares: 1000, contracts: 1, strike: null, premium: '', basis: '' },
};

let root = null;
let api = null;

const expClose = (epochSec) => {
  const d = new Date(epochSec * 1000);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 21, 0, 0);
};
const yearsTo = (from, to) => Math.max(0, (to - from) / (365 * DAY));

function nextFridayAfter(days) {
  const d = new Date(Date.now() + days * DAY);
  while (d.getUTCDay() !== 5) d.setTime(d.getTime() + DAY);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 21);
}

function strikeList() {
  const set = new Set();
  if (S.chain) for (const c of [...S.chain.calls, ...S.chain.puts]) set.add(c.strike);
  if (set.size >= 6) return [...set].sort((a, b) => a - b);
  // Synthetic strikes when there is no chain
  const p = S.price || 100;
  const step = p < 5 ? 0.5 : p < 25 ? 1 : p < 100 ? 2.5 : p < 250 ? 5 : p < 1000 ? 10 : 25;
  const out = [];
  const base = Math.round(p / step) * step;
  for (let i = -30; i <= 30; i++) {
    const k = +(base + i * step).toFixed(2);
    if (k > 0) out.push(k);
  }
  for (const l of S.legs) if (l.strike && !out.includes(l.strike)) out.push(l.strike);
  return out.sort((a, b) => a - b);
}

function quoteFor(type, strike) {
  if (!S.chain) return null;
  return (type === 'C' ? S.chain.calls : S.chain.puts).find((c) => c.strike === strike) || null;
}

function marketPremium(type, strike) {
  const q = quoteFor(type, strike);
  if (q) {
    if (q.bid > 0 && q.ask > 0) return +((q.bid + q.ask) / 2).toFixed(2);
    if (q.last > 0) return q.last;
  }
  if (!S.price || !S.expiry) return null;
  const T = yearsTo(Date.now(), S.expiry);
  return +bs(type, S.price, strike, T, S.rate / 100, S.divYield, (q && q.iv) || S.defaultIv / 100).toFixed(2);
}

function buildLegs() {
  const strikes = strikeList();
  const p = S.price || 100;
  let atm = 0;
  strikes.forEach((k, i) => {
    if (Math.abs(k - p) < Math.abs(strikes[atm] - p)) atm = i;
  });
  const prevQty = S.legs.find((l) => !l.stock)?.qty || 1;
  S.legs = STRATS[S.strat].legs.map((t) => {
    if (t.stock) return { stock: true, side: t.side, qty: prevQty, premium: S.price };
    const k = strikes[Math.max(0, Math.min(strikes.length - 1, atm + t.k))];
    return { side: t.side, type: t.type, strike: k, qty: prevQty * (t.n || 1), premium: marketPremium(t.type, k), edited: false };
  });
}

function refreshPremiums() {
  for (const l of S.legs) {
    if (l.stock) l.premium = S.price;
    else if (!l.edited) l.premium = marketPremium(l.type, l.strike);
  }
}

// Per leg volatility used for projections
function legIv(l) {
  if (S.ivOverride !== '' && +S.ivOverride > 0) return +S.ivOverride / 100;
  const T = yearsTo(Date.now(), S.expiry);
  const iv = impliedVol(l.type, l.premium, S.price, l.strike, T, S.rate / 100, S.divYield);
  if (iv) return iv;
  const q = quoteFor(l.type, l.strike);
  return (q && q.iv) || S.defaultIv / 100;
}

// ---------- position math ----------
function positionModel() {
  const r = S.rate / 100;
  const q = S.divYield;
  const legs = S.legs
    .filter((l) => l.stock || (l.strike > 0 && l.premium != null && isFinite(l.premium)))
    .map((l) => ({ ...l, iv: l.stock ? 0 : legIv(l), mult: l.stock ? l.qty * 100 : l.qty * 100 }));
  const cost = legs.reduce((a, l) => a + l.side * l.mult * (l.premium || 0), 0); // positive = debit
  const valueAt = (px, t) => {
    const T = yearsTo(t, S.expiry);
    let v = 0;
    for (const l of legs) v += l.side * l.mult * (l.stock ? px : bs(l.type, px, l.strike, T, r, q, l.iv));
    return v;
  };
  const plAt = (px, t) => valueAt(px, t) - cost;
  return { legs, cost, valueAt, plAt };
}

function analyzeExpiry(m) {
  const strikes = m.legs.filter((l) => !l.stock).map((l) => l.strike);
  const hiK = Math.max(S.price, ...strikes);
  const pts = [0];
  const top = hiK * 3;
  for (let i = 1; i <= 1200; i++) pts.push((top * i) / 1200);
  for (const k of strikes) pts.push(k);
  pts.sort((a, b) => a - b);
  const pl = pts.map((x) => m.plAt(x, S.expiry));
  // slope beyond the highest strike: long calls and stock add, short ones subtract
  const slope = m.legs.reduce((a, l) => a + (l.stock || l.type === 'C' ? l.side * l.mult : 0), 0);
  let maxP = Math.max(...pl);
  let maxL = Math.min(...pl);
  const unlimitedProfit = slope > 0;
  const unlimitedLoss = slope < 0;
  const be = [];
  for (let i = 1; i < pts.length; i++) {
    const a = pl[i - 1];
    const b = pl[i];
    if ((a < 0 && b >= 0) || (a > 0 && b <= 0) || (a === 0 && i === 1)) {
      const x = b === a ? pts[i] : pts[i - 1] + ((0 - a) / (b - a)) * (pts[i] - pts[i - 1]);
      if (!be.some((y) => Math.abs(y - x) < 0.005 * S.price)) be.push(x);
    }
  }
  // Probability of profit at expiration (lognormal, average leg IV)
  const ivs = m.legs.filter((l) => !l.stock).map((l) => l.iv);
  const sigma = ivs.length ? ivs.reduce((a, b) => a + b, 0) / ivs.length : S.defaultIv / 100;
  const T = yearsTo(Date.now(), S.expiry);
  let pop = null;
  if (T > 0 && sigma > 0) {
    const mu = Math.log(S.price) + (S.rate / 100 - S.divYield - (sigma * sigma) / 2) * T;
    const sd = sigma * Math.sqrt(T);
    const cdf = (x) => (x <= 0 ? 0 : ncdf((Math.log(x) - mu) / sd));
    pop = 0;
    for (let i = 1; i < pts.length; i++) if ((pl[i] + pl[i - 1]) / 2 > 0) pop += cdf(pts[i]) - cdf(pts[i - 1]);
    if (pl[pl.length - 1] > 0) pop += 1 - cdf(pts[pts.length - 1]);
  }
  return { maxP, maxL, unlimitedProfit, unlimitedLoss, be, pop, sigma };
}

function greeks(m) {
  const now = Date.now();
  const h = S.price * 0.001;
  const delta = (m.valueAt(S.price + h, now) - m.valueAt(S.price - h, now)) / (2 * h);
  const gamma = (m.valueAt(S.price + h, now) - 2 * m.valueAt(S.price, now) + m.valueAt(S.price - h, now)) / (h * h);
  const tNext = Math.min(now + DAY, S.expiry);
  const theta = m.valueAt(S.price, tNext) - m.valueAt(S.price, now);
  return { delta, gamma, theta };
}

function tableDates() {
  const now = Date.now();
  const days = Math.max(0, Math.ceil((S.expiry - now) / DAY));
  const today = new Date(now);
  const day0 = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate(), 21);
  const out = [{ t: now, label: 'Now' }];
  if (days <= 0) return out;
  const cols = Math.min(days, 9);
  for (let i = 1; i <= cols; i++) {
    const d = Math.round((days * i) / cols);
    const t = i === cols ? S.expiry : Math.min(day0 + d * DAY, S.expiry);
    if (t <= out[out.length - 1].t) continue;
    out.push({ t, label: i === cols ? 'Exp' : null });
  }
  return out;
}

// Stock price bounds: typed low and high prices win, else the range slider,
// else about two standard deviations.
export function priceBounds(price, sigma, T, range = 0, pxLo = '', pxHi = '') {
  const auto = Math.min(0.6, Math.max(0.06, 2 * sigma * Math.sqrt(Math.max(T, 1 / 365))));
  const pct = range > 0 ? range / 100 : auto;
  let lo = price * (1 - pct);
  let hi = price * (1 + pct);
  const cLo = pxLo !== '' && +pxLo >= 0 ? +pxLo : null;
  const cHi = pxHi !== '' && +pxHi > 0 ? +pxHi : null;
  if (cLo != null) lo = cLo;
  if (cHi != null) hi = cHi;
  if (hi <= lo) {
    // Only one side typed and it crossed the price: keep a sensible window.
    if (cHi != null && cLo == null) lo = Math.max(0, hi * (1 - pct));
    else if (cLo != null && cHi == null) hi = lo * (1 + pct) || price;
    else [lo, hi] = [hi, lo];
  }
  if (hi <= lo) hi = lo + Math.max(0.01, price * 0.01);
  return { lo, hi, pct, custom: cLo != null || cHi != null };
}

function priceRows(sigma) {
  const T = yearsTo(Date.now(), S.expiry);
  const { lo, hi, pct, custom } = priceBounds(S.price, sigma, T, S.range, S.pxLo, S.pxHi);
  const raw = (hi - lo) / 22;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) || raw;
  const rows = [];
  for (let x = Math.ceil(hi / step) * step; x >= lo - 1e-9; x -= step) if (x > 0) rows.push(+x.toFixed(4));
  // Insert the current price as its own row
  if (S.price >= lo && S.price <= hi && !rows.some((x) => Math.abs(x - S.price) < step * 0.15)) rows.push(S.price);
  return { rows: rows.sort((a, b) => b - a), step, pct, lo, hi, custom };
}

// ---------- covered calls ----------
// Selling calls against shares you own. Contracts are capped at shares / 100.
// premium is per share; chanceCalled uses a lognormal model with the call's IV.
export function coveredCall({ price, shares, contracts, strike, premium, days, basis = null, iv = null, rate = 0.04, divYield = 0 }) {
  shares = Math.max(0, Math.floor(+shares || 0));
  const maxN = Math.floor(shares / 100);
  const n = Math.max(0, Math.min(maxN, Math.floor(+contracts || 0)));
  const covered = n * 100;
  const prem = Math.max(0, +premium || 0);
  const upfront = prem * covered;
  const proceeds = strike * covered;
  const totalIfCalled = proceeds + upfront;
  const effectiveSale = strike + prem;
  const T = Math.max(days, 0.5) / 365;
  const staticRet = price > 0 ? prem / price : null;
  const calledRet = price > 0 ? (strike + prem - price) / price : null;
  let chanceCalled = null;
  if (iv > 0 && price > 0 && strike > 0) {
    const sd = iv * Math.sqrt(T);
    chanceCalled = ncdf((Math.log(price / strike) + (rate - divYield - (iv * iv) / 2) * T) / sd);
  }
  const b = basis != null && basis !== '' && +basis > 0 ? +basis : null;
  return {
    maxN,
    n,
    covered,
    uncovered: shares - covered,
    premium: prem,
    upfront,
    proceeds,
    totalIfCalled,
    effectiveSale,
    vsPrice: effectiveSale - price, // per share, vs selling today
    marketValueNow: covered * price,
    gainIfCalledVsNow: (strike + prem - price) * covered,
    upsideCapPct: price > 0 ? (strike - price) / price : null,
    breakeven: price - prem,
    cushionPct: price > 0 ? prem / price : null,
    staticRet,
    staticAnn: staticRet != null ? staticRet * (365 / Math.max(days, 1)) : null,
    calledRet,
    calledAnn: calledRet != null ? calledRet * (365 / Math.max(days, 1)) : null,
    chanceCalled,
    gainVsBasis: b != null ? (strike - b) * covered + upfront : null,
    basis: b,
  };
}

// What you can actually sell for right now: the bid. Falls back to mid, last, then a model price.
function ccPremium(strike) {
  const q = quoteFor('C', strike);
  if (q && q.bid > 0) return { v: q.bid, src: 'bid' };
  if (q && q.ask > 0 && q.bid != null) return { v: +((q.bid + q.ask) / 2).toFixed(2), src: 'mid' };
  if (q && q.last > 0) return { v: q.last, src: 'last trade' };
  if (!S.price || !S.expiry) return { v: 0, src: 'none' };
  const T = yearsTo(Date.now(), S.expiry);
  return { v: +bs('C', S.price, strike, T, S.rate / 100, S.divYield, (q && q.iv) || S.defaultIv / 100).toFixed(2), src: 'estimate' };
}

function ccStrikes() {
  const calls = S.chain && S.chain.calls.length >= 3 ? S.chain.calls.map((c) => c.strike) : strikeList();
  return [...new Set(calls)].sort((a, b) => a - b);
}

// Default: the first strike about 5% above the price, a common covered call choice.
function ccDefaultStrike() {
  const ks = ccStrikes();
  return ks.find((k) => k >= S.price * 1.05) || ks.find((k) => k > S.price) || ks[ks.length - 1];
}

function ccSnapStrike() {
  const ks = ccStrikes();
  if (!ks.length) return;
  if (S.cc.strike == null) S.cc.strike = ccDefaultStrike();
  else if (!ks.includes(S.cc.strike)) S.cc.strike = ks.reduce((b, k) => (Math.abs(k - S.cc.strike) < Math.abs(b - S.cc.strike) ? k : b), ks[0]);
}

function ccIv(strike) {
  const q = quoteFor('C', strike);
  return (q && q.iv > 0.01 && q.iv) || S.defaultIv / 100;
}

function ccCalc(strike, premium) {
  const days = Math.max(0, (S.expiry - Date.now()) / DAY);
  return coveredCall({
    price: S.price,
    shares: S.cc.shares,
    contracts: S.cc.contracts,
    strike,
    premium,
    days,
    basis: S.cc.basis,
    iv: ccIv(strike),
    rate: S.rate / 100,
    divYield: S.divYield,
  });
}

const pct = (v, d = 1) => (v == null || !isFinite(v) ? 'n/a' : `${(v * 100).toFixed(d)}%`);
const signedPct = (v, d = 1) => (v == null || !isFinite(v) ? 'n/a' : `${v > 0 ? '+' : ''}${(v * 100).toFixed(d)}%`);

function ccCardHtml() {
  if (!S.price || !S.expiry) return '';
  ccSnapStrike();
  const ks = ccStrikes();
  const auto = ccPremium(S.cc.strike);
  const prem = S.cc.premium !== '' && +S.cc.premium >= 0 ? +S.cc.premium : auto.v;
  const r = ccCalc(S.cc.strike, prem);
  const days = Math.max(0, Math.ceil((S.expiry - Date.now()) / DAY));
  const expTxt = dateLabel(S.expiry, { month: 'short', day: 'numeric', year: 'numeric' });
  const stat = (k, v, cls = '', hint = '') => `<div class="ox-stat"><div class="k">${k}</div><div class="v ${cls}">${v}</div>${hint ? `<div class="h">${hint}</div>` : ''}</div>`;
  const tooFew = r.maxN < 1;
  const contractOpts = Array.from({ length: Math.max(1, r.maxN) }, (_, i) => i + 1)
    .map((i) => `<option value="${i}" ${i === r.n ? 'selected' : ''}>${i} (${(i * 100).toLocaleString('en-US')} sh)</option>`)
    .join('');
  const strikeOpts = ks
    .map((k) => `<option value="${k}" ${k === S.cc.strike ? 'selected' : ''}>${fmt(k, k % 1 ? 2 : 0)}${k <= S.price ? ' (in the money)' : ''}</option>`)
    .join('');

  // Compare nearby strikes at or above the price
  const above = ks.filter((k) => k >= S.price * 0.97);
  const cmp = above.slice(0, 10).map((k) => {
    const p = k === S.cc.strike ? prem : ccPremium(k).v;
    return { k, p, c: ccCalc(k, p) };
  });

  const summary = tooFew
    ? `<div class="ox-msg down">You need at least 100 shares to sell one covered call.</div>`
    : `<p class="ox-cc-say">Sell <b>${r.n}</b> ${S.ticker} ${fmt(S.cc.strike, S.cc.strike % 1 ? 2 : 0)} call${r.n > 1 ? 's' : ''} expiring ${esc(expTxt)} and collect <b class="up">${money(r.upfront)}</b> today. If ${S.ticker} closes above $${fmt(S.cc.strike)} on expiration, ${r.covered.toLocaleString('en-US')} shares are sold at $${fmt(S.cc.strike)} for ${money(r.proceeds)}, so you end up with <b>${money(r.totalIfCalled)}</b> in total, an effective sale price of <b>$${fmt(r.effectiveSale)}</b> a share.${r.uncovered ? ` Your other ${r.uncovered.toLocaleString('en-US')} shares stay yours either way.` : ''}</p>`;

  return `<div class="card ox-card" id="oxCc">
    <div class="card-h"><h3>Covered call income</h3><span class="muted ox-cc-sub">${esc(S.ticker)} at $${fmt(S.price)} · ${days}d to expiration</span></div>
    <form class="ox-grid ox-cc-grid" id="oxCcForm" autocomplete="off">
      <label class="ox-f"><span>Shares you own</span><input id="oxCcShares" type="number" min="0" step="100" inputmode="numeric" value="${S.cc.shares}" /></label>
      <label class="ox-f"><span>Calls to sell</span><select id="oxCcN" ${tooFew ? 'disabled' : ''}>${tooFew ? '<option>0</option>' : contractOpts}</select></label>
      <label class="ox-f"><span>Strike</span><select id="oxCcK">${strikeOpts}</select></label>
      <label class="ox-f"><span>Expiration</span>${expiryControl('oxCcExp')}</label>
      <label class="ox-f"><span>Premium per share</span><input id="oxCcPrem" type="number" min="0" step="0.01" placeholder="${fmt(auto.v)}" value="${esc(S.cc.premium)}" class="${S.cc.premium !== '' ? 'ox-edited' : ''}" /></label>
      <label class="ox-f"><span>Your cost per share</span><input id="oxCcBasis" type="number" min="0" step="0.01" placeholder="optional" value="${esc(S.cc.basis)}" /></label>
    </form>
    <div class="ox-msg muted">${S.cc.premium !== '' ? 'Using your premium.' : auto.src === 'bid' ? `Premium is the current bid, what a market sell order would get. Ask is ${fmt(quoteFor('C', S.cc.strike)?.ask)}.` : auto.src === 'estimate' ? `No live quote for this strike, so the premium is estimated at ${fmt(ccIv(S.cc.strike) * 100, 0)}% volatility. Enter your broker's bid for an exact figure.` : `No bid right now (market may be closed), so this uses the ${auto.src} price.`} Before commissions and fees.</div>
    ${summary}
    ${
      tooFew
        ? ''
        : `<div class="ox-stats ox-cc-stats">
      ${stat('Cash right away', money(r.upfront), 'up', `${fmt(r.premium)} × ${r.covered.toLocaleString('en-US')} shares`)}
      ${stat('If called away', money(r.totalIfCalled), '', `${money(r.proceeds)} for shares + premium`)}
      ${stat('Effective sale price', `$${fmt(r.effectiveSale)}`, '', `${r.vsPrice >= 0 ? '+' : '-'}$${fmt(Math.abs(r.vsPrice))} vs selling today`)}
      ${stat('Upside given up above', `$${fmt(S.cc.strike)}`, '', `Strike is ${signedPct(r.upsideCapPct)} from today`)}
      ${stat('Breakeven', `$${fmt(r.breakeven)}`, '', `Premium covers a ${pct(r.cushionPct)} drop`)}
      ${stat('Chance called away', r.chanceCalled == null ? 'n/a' : `${(r.chanceCalled * 100).toFixed(0)}%`, '', `Lognormal, IV ${fmt(ccIv(S.cc.strike) * 100, 0)}%`)}
      ${stat('Premium yield', pct(r.staticRet, 2), '', `${pct(r.staticAnn)} a year if repeated`)}
      ${stat('Return if called', signedPct(r.calledRet, 2), r.calledRet >= 0 ? 'up' : 'down', `${signedPct(r.calledAnn)} annualized, vs today's price`)}
      ${stat('Gain if called vs today', signedMoney(r.gainIfCalledVsNow), r.gainIfCalledVsNow >= 0 ? 'up' : 'down', `vs ${money(r.marketValueNow)} market value now`)}
      ${stat('Shares not covered', r.uncovered.toLocaleString('en-US'), '', r.uncovered ? 'Keep all their upside' : 'Every share is covered')}
      ${r.basis != null ? stat('Gain vs your cost if called', signedMoney(r.gainVsBasis), r.gainVsBasis >= 0 ? 'up' : 'down', `From $${fmt(r.basis)} a share, may be taxable`) : ''}
    </div>
    <div class="ox-cc-h">Compare strikes for ${esc(expTxt)} <span class="muted">(${r.n} contract${r.n > 1 ? 's' : ''}, tap a row to use it)</span></div>
    <div class="tbl-wrap"><table class="ox-cc-cmp">
      <thead><tr><th class="num">Strike</th><th class="num">Bid</th><th class="num">Cash now</th><th class="num">Total if called</th><th class="num">Sale price</th><th class="num ox-hide-sm">Upside to strike</th><th class="num">Yield / yr</th><th class="num">Chance called</th></tr></thead>
      <tbody>${cmp
        .map(
          ({ k, p, c }) => `<tr data-cck="${k}" class="${k === S.cc.strike ? 'on' : ''}" tabindex="0">
        <td class="num">$${fmt(k, k % 1 ? 2 : 0)}</td>
        <td class="num">${fmt(p)}</td>
        <td class="num up">${money(c.upfront)}</td>
        <td class="num">${money(c.totalIfCalled)}</td>
        <td class="num">$${fmt(c.effectiveSale)}</td>
        <td class="num ox-hide-sm">${signedPct(c.upsideCapPct)}</td>
        <td class="num">${pct(c.staticAnn)}</td>
        <td class="num">${c.chanceCalled == null ? 'n/a' : `${(c.chanceCalled * 100).toFixed(0)}%`}</td>
      </tr>`
        )
        .join('')}</tbody>
    </table></div>`
    }
    <div class="ox-msg muted ox-cc-note">Shares can also be called away early, most often just before an ex-dividend date, and you keep the premium either way. If the stock falls, you still own the shares and only the premium softens the loss.</div>
  </div>`;
}

// ---------- rendering ----------
function stratOptions() {
  return Object.entries(STRATS)
    .map(([k, v]) => `<option value="${k}" ${k === S.strat ? 'selected' : ''}>${esc(v.name)}</option>`)
    .join('');
}

function expiryControl(id = 'oxExp') {
  if (S.chain && S.chain.expirations.length) {
    return `<select id="${id}">${S.chain.expirations
      .map((e) => {
        const ms = expClose(e);
        const dte = Math.max(0, Math.ceil((ms - Date.now()) / DAY));
        return `<option value="${e}" ${ms === S.expiry ? 'selected' : ''}>${dateLabel(ms, { month: 'short', day: 'numeric' })}${new Date(ms).getUTCFullYear() !== new Date().getUTCFullYear() ? ` '${String(new Date(ms).getUTCFullYear()).slice(2)}` : ''} · ${dte}d</option>`;
      })
      .join('')}</select>`;
  }
  const iso = S.expiry ? new Date(S.expiry).toISOString().slice(0, 10) : '';
  return `<input id="${id}Date" type="date" value="${iso}" min="${new Date().toISOString().slice(0, 10)}" />`;
}

function legRow(l, i, strikes) {
  if (l.stock) {
    return `<tr data-i="${i}">
      <td><select data-f="side"><option value="1" ${l.side > 0 ? 'selected' : ''}>Buy</option><option value="-1" ${l.side < 0 ? 'selected' : ''}>Sell</option></select></td>
      <td><span class="ox-tag">Stock</span></td>
      <td class="muted">${l.qty * 100} sh</td>
      <td><input data-f="premium" type="number" step="0.01" min="0" value="${l.premium ?? ''}" aria-label="Entry price per share" /></td>
      <td><input data-f="qty" type="number" min="1" step="1" value="${l.qty}" aria-label="Lots of 100 shares" /></td>
      <td class="muted ox-hide-sm">n/a</td>
      <td class="muted ox-hide-sm">Per share</td>
      <td><button class="ox-x" data-act="rm" aria-label="Remove leg">×</button></td>
    </tr>`;
  }
  const q = quoteFor(l.type, l.strike);
  const iv = legIv(l);
  const quote = q ? `${q.bid != null ? fmt(q.bid) : 'n/a'} / ${q.ask != null ? fmt(q.ask) : 'n/a'}` : '<span class="muted">no quote</span>';
  return `<tr data-i="${i}">
    <td><select data-f="side"><option value="1" ${l.side > 0 ? 'selected' : ''}>Buy</option><option value="-1" ${l.side < 0 ? 'selected' : ''}>Sell</option></select></td>
    <td><select data-f="type"><option value="C" ${l.type === 'C' ? 'selected' : ''}>Call</option><option value="P" ${l.type === 'P' ? 'selected' : ''}>Put</option></select></td>
    <td><select data-f="strike">${strikes.map((k) => `<option value="${k}" ${k === l.strike ? 'selected' : ''}>${fmt(k, k % 1 ? 2 : 0)}</option>`).join('')}</select></td>
    <td><input data-f="premium" type="number" step="0.01" min="0" value="${l.premium ?? ''}" aria-label="Price per share" class="${l.edited ? 'ox-edited' : ''}" /></td>
    <td><input data-f="qty" type="number" min="1" step="1" value="${l.qty}" aria-label="Contracts" /></td>
    <td class="mono ox-hide-sm">${fmt(iv * 100, 1)}%</td>
    <td class="mono ox-hide-sm">${quote}</td>
    <td><button class="ox-x" data-act="rm" aria-label="Remove leg">×</button></td>
  </tr>`;
}

function inputsHtml() {
  return `
  <section class="hero ox-hero"><h1>Options Research</h1>
    <p>Model a trade before you place it. Pick a ticker, a strategy and an expiration, then see estimated profit or loss for every price and date until expiration. Own shares? <a href="#oxCc" data-act="cc-jump">Work out covered call income</a>.</p></section>
  ${regimeHtml()}
  ${longoptsHtml()}
  ${topstrikesHtml()}`;
}

// The trade builder: ticker, strategy and legs. First card of the profit and loss group.
function builderHtml() {
  const strikes = strikeList();
  return `<div class="card ox-card">
    <form class="ox-grid" id="oxForm" autocomplete="off">
      <label class="ox-f ox-tk"><span>Ticker</span>
        <div class="ox-join"><input id="oxTicker" type="text" value="${esc(S.ticker)}" placeholder="e.g. AAPL" spellcheck="false" /><button type="submit">${S.loading ? 'Loading…' : 'Load'}</button></div>
      </label>
      <label class="ox-f"><span>Stock price</span><input id="oxPrice" type="number" step="0.01" min="0" value="${S.price ?? ''}" /></label>
      <label class="ox-f"><span>Strategy</span><select id="oxStrat">${stratOptions()}</select></label>
      <label class="ox-f"><span>Expiration</span>${expiryControl()}</label>
      <label class="ox-f"><span>Interest rate %</span><input id="oxRate" type="number" step="0.1" value="${S.rate}" /></label>
      <label class="ox-f"><span>IV override %</span><input id="oxIv" type="number" step="0.5" min="0" placeholder="auto" value="${esc(S.ivOverride)}" /></label>
    </form>
    ${S.error ? `<div class="ox-msg down">${esc(S.error)}</div>` : ''}
    ${S.chainNote ? `<div class="ox-msg muted">${S.chainNote.startsWith(S.ticker) ? `<span data-ticker="${esc(S.ticker)}">${esc(S.ticker)}</span>${esc(S.chainNote.slice(S.ticker.length))}` : esc(S.chainNote)}</div>` : ''}
    ${
      S.price
        ? `<div class="tbl-wrap"><table class="ox-legs">
      <thead><tr><th>Action</th><th>Type</th><th>Strike</th><th>Price</th><th>Qty</th><th class="ox-hide-sm">IV</th><th class="ox-hide-sm">Bid / ask</th><th></th></tr></thead>
      <tbody>${S.legs.map((l, i) => legRow(l, i, strikes)).join('') || '<tr><td colspan="8" class="muted">No legs yet. Add one below.</td></tr>'}</tbody>
    </table></div>
    <div class="ox-legbar">
      <button class="ox-btn" data-act="add-C">+ Call leg</button>
      <button class="ox-btn" data-act="add-P">+ Put leg</button>
      <button class="ox-btn" data-act="add-S">+ Stock</button>
      <button class="ox-btn ghost" data-act="reprice">Reset prices to market</button>
    </div>`
        : ''
    }
  </div>`;
}

function summaryHtml(m, a, g) {
  const stat = (k, v, cls = '', hint = '') => `<div class="ox-stat"><div class="k">${k}</div><div class="v ${cls}">${v}</div>${hint ? `<div class="h">${hint}</div>` : ''}</div>`;
  const entry = m.cost >= 0 ? `${money(m.cost)} debit` : `${money(-m.cost)} credit`;
  const maxP = a.unlimitedProfit ? 'Unlimited' : signedMoney(a.maxP);
  const maxL = a.unlimitedLoss ? 'Unlimited' : signedMoney(a.maxL);
  const be = a.be.length ? a.be.map((x) => `$${fmt(x)} <small class="muted">(${(((x - S.price) / S.price) * 100).toFixed(1)}%)</small>`).join('<br>') : 'None';
  return `<div class="ox-stats">
    ${stat('Entry cost', entry, '', 'Premium paid or received')}
    ${stat('Max profit', maxP, 'up', 'At expiration')}
    ${stat('Max loss', maxL, 'down', 'At expiration')}
    ${stat(a.be.length > 1 ? 'Breakevens' : 'Breakeven', be, '', 'Stock price at expiration')}
    ${stat('Chance of profit', a.pop == null ? 'n/a' : `${(a.pop * 100).toFixed(0)}%`, '', `Lognormal, IV ${fmt(a.sigma * 100, 0)}%`)}
    ${stat('Delta / Theta', `${fmt(g.delta, 0)} / ${signedMoney(g.theta)}`, '', 'Share equivalent / per day')}
  </div>`;
}

function cellBg(v, maxAbs) {
  if (!maxAbs || !isFinite(v)) return '';
  const p = Math.min(1, Math.abs(v) / maxAbs);
  const pct = Math.round(8 + p * 52);
  return `background:color-mix(in srgb, var(${v >= 0 ? '--up' : '--down'}) ${pct}%, var(--surface))`;
}

function tableHtml(m, a) {
  const dates = tableDates();
  const { rows } = priceRows(a.sigma);
  const basis = m.cost > 0 ? m.cost : a.unlimitedLoss ? null : Math.abs(a.maxL) || null;
  const val = (px, t) => {
    const pl = m.plAt(px, t);
    if (S.view === 'pct') return basis ? (pl / basis) * 100 : null;
    if (S.view === 'value') return m.valueAt(px, t);
    return pl;
  };
  const grid = rows.map((px) => dates.map((d) => val(px, d.t)));
  const plGrid = rows.map((px) => dates.map((d) => m.plAt(px, d.t)));
  const maxAbs = Math.max(1, ...plGrid.flat().map(Math.abs));
  const head = dates
    .map((d, i) => `<th class="num ${i === dates.length - 1 ? 'ox-exp' : ''}">${d.label === 'Now' ? 'Now' : dateLabel(d.t)}<small>${d.label === 'Now' ? 'today' : d.label === 'Exp' ? 'expiry' : dateLabel(d.t, { weekday: 'short' })}</small></th>`)
    .join('');
  const body = rows
    .map((px, ri) => {
      const isCur = Math.abs(px - S.price) < 1e-6;
      const chg = ((px - S.price) / S.price) * 100;
      const cells = grid[ri]
        .map((v, ci) => {
          const txt = v == null ? 'n/a' : S.view === 'pct' ? `${v > 0 ? '+' : ''}${v.toFixed(0)}%` : S.view === 'value' ? compact(v).replace('+', '') : compact(v);
          return `<td class="num" style="${cellBg(plGrid[ri][ci], maxAbs)}">${txt}</td>`;
        })
        .join('');
      return `<tr class="${isCur ? 'ox-cur' : ''}"><th class="num ox-px">$${fmt(px)}<small class="${chg > 0 ? 'up' : chg < 0 ? 'down' : ''}">${isCur ? 'current' : `${chg > 0 ? '+' : ''}${chg.toFixed(1)}%`}</small></th>${cells}</tr>`;
    })
    .join('');
  return `<table class="ox-heat"><thead><tr><th class="ox-px">Stock price</th>${head}</tr></thead><tbody>${body}</tbody></table>`;
}

const rangeText = () =>
  S.pxLo !== '' || S.pxHi !== ''
    ? 'Custom prices (move the slider to go back)'
    : S.range > 0
      ? `±${S.range}%`
      : 'Auto (about 2 standard deviations)';

function tableCard(m, a) {
  return `<div class="card ox-card">
    <div class="card-h ox-tbar"><h4>Profit and loss by price and date</h4>
      <div class="ox-seg" role="group" aria-label="Table values">
        <button data-view="pl" class="${S.view === 'pl' ? 'on' : ''}">P/L $</button>
        <button data-view="pct" class="${S.view === 'pct' ? 'on' : ''}">P/L %</button>
        <button data-view="value" class="${S.view === 'value' ? 'on' : ''}">Value</button>
      </div>
    </div>
    <div class="ox-range"><label>Price range <input id="oxRange" type="range" min="0" max="90" step="1" value="${S.range}" /></label><span class="muted" id="oxRangeTxt">${rangeText()}</span>
      <div class="ox-pxset"><label>Low $<input id="oxLo" type="number" min="0" step="any" inputmode="decimal" placeholder="${fmt(priceRows(a.sigma).lo)}" value="${esc(S.pxLo)}" aria-label="Lowest stock price to show" /></label>
        <label>High $<input id="oxHi" type="number" min="0" step="any" inputmode="decimal" placeholder="${fmt(priceRows(a.sigma).hi)}" value="${esc(S.pxHi)}" aria-label="Highest stock price to show" /></label>
        ${S.pxLo !== '' || S.pxHi !== '' ? '<button type="button" class="ox-pxreset" data-act="pxreset">Reset</button>' : ''}</div></div>
    <div class="tbl-wrap" id="oxHeatInner">${tableHtml(m, a)}</div>
  </div>`;
}

// Chart x range: typed prices are shown exactly, otherwise the table range padded a little.
function chartBounds(a) {
  const b = priceRows(a.sigma);
  if (b.custom) return { lo: b.lo, hi: b.hi };
  return { lo: Math.max(0, S.price - (S.price - b.lo) * 1.25), hi: S.price + (b.hi - S.price) * 1.25 };
}

// Draw at the real pixel width so axis labels stay readable on phones.
function chartSize() {
  const box = root && (root.querySelector('#oxChartInner') || root.querySelector('#oxPl .ox-card'));
  const w = Math.round(Math.max(300, Math.min(1120, box ? box.clientWidth - 2 : ((root && root.clientWidth) || 800) - 50)));
  return { W: w, H: w < 600 ? 260 : 320 };
}

function chartHtml(m, a) {
  const dates = tableDates();
  if (S.dateIdx >= dates.length) S.dateIdx = 0;
  const { lo, hi } = chartBounds(a);
  const N = 160;
  const xs = Array.from({ length: N + 1 }, (_, i) => lo + ((hi - lo) * i) / N);
  const tSel = dates[S.dateIdx].t;
  const yExp = xs.map((x) => m.plAt(x, S.expiry));
  const ySel = xs.map((x) => m.plAt(x, tSel));
  let yMin = Math.min(0, ...yExp, ...ySel);
  let yMax = Math.max(0, ...yExp, ...ySel);
  const pad = (yMax - yMin) * 0.08 || 1;
  yMin -= pad;
  yMax += pad;
  const { W, H } = chartSize();
  const L = 64;
  const R = 14;
  const T = 14;
  const B = 34;
  const px = (x) => L + ((x - lo) / (hi - lo)) * (W - L - R);
  const py = (y) => T + (1 - (y - yMin) / (yMax - yMin)) * (H - T - B);
  const path = (ys) => ys.map((y, i) => `${i ? 'L' : 'M'}${px(xs[i]).toFixed(1)},${py(y).toFixed(1)}`).join('');
  // Profit / loss fill under the expiry curve
  const zero = py(0);
  const area = `${path(yExp)}L${px(hi).toFixed(1)},${zero.toFixed(1)}L${px(lo).toFixed(1)},${zero.toFixed(1)}Z`;
  const ticksY = [];
  const raw = (yMax - yMin) / 5;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 2.5, 5, 10].map((k) => k * mag).find((s) => s >= raw);
  for (let v = Math.ceil(yMin / step) * step; v <= yMax; v += step) ticksY.push(v);
  const ticksX = [];
  const rx = (hi - lo) / 6;
  const mx = Math.pow(10, Math.floor(Math.log10(rx)));
  const sx = [1, 2, 2.5, 5, 10].map((k) => k * mx).find((s) => s >= rx);
  for (let v = Math.ceil(lo / sx) * sx; v <= hi; v += sx) ticksX.push(v);
  const selLabel = S.dateIdx === 0 ? 'today' : dateLabel(tSel);
  return `<div class="card-h"><h4>Profit and loss chart</h4>
      <div class="ox-legend"><span><i class="ox-sw exp"></i>At expiration</span>${S.dateIdx < dates.length - 1 ? `<span><i class="ox-sw sel"></i>On ${esc(selLabel)}</span>` : ''}</div>
    </div>
    <div class="ox-chart" id="oxChart">
      <svg viewBox="0 0 ${W} ${H}" style="height:${H}px" role="img" aria-label="Profit and loss by stock price">
        <defs><clipPath id="oxUp"><rect x="0" y="0" width="${W}" height="${zero}"/></clipPath><clipPath id="oxDn"><rect x="0" y="${zero}" width="${W}" height="${H - zero}"/></clipPath></defs>
        ${ticksY.map((v) => `<line x1="${L}" x2="${W - R}" y1="${py(v)}" y2="${py(v)}" class="ox-grid-l"/><text x="${L - 8}" y="${py(v) + 4}" text-anchor="end" class="ox-ax">${compact(v)}</text>`).join('')}
        ${ticksX.map((v) => `<text x="${px(v)}" y="${H - 12}" text-anchor="middle" class="ox-ax">$${fmt(v, v % 1 ? 2 : 0)}</text>`).join('')}
        <path d="${area}" class="ox-fill-up" clip-path="url(#oxUp)"/>
        <path d="${area}" class="ox-fill-dn" clip-path="url(#oxDn)"/>
        <line x1="${L}" x2="${W - R}" y1="${zero}" y2="${zero}" class="ox-zero"/>
        <line x1="${px(S.price)}" x2="${px(S.price)}" y1="${T}" y2="${H - B}" class="ox-now"/>
        ${a.be.filter((x) => x > lo && x < hi).map((x) => `<circle cx="${px(x)}" cy="${zero}" r="4" class="ox-be"/>`).join('')}
        <path d="${path(yExp)}" class="ox-line-exp"/>
        ${S.dateIdx < dates.length - 1 ? `<path d="${path(ySel)}" class="ox-line-sel"/>` : ''}
        <g id="oxHover" style="display:none"><line y1="${T}" y2="${H - B}" class="ox-hov"/><circle r="4" class="ox-dot-exp"/><circle r="4" class="ox-dot-sel"/></g>
      </svg>
      <div class="ox-tip" id="oxTip" hidden></div>
    </div>`;
}

function dateText() {
  const dates = tableDates();
  const t = dates[Math.min(S.dateIdx, dates.length - 1)].t;
  return S.dateIdx === 0 ? 'Today' : S.dateIdx >= dates.length - 1 ? 'Expiration' : dateLabel(t, { weekday: 'short', month: 'short', day: 'numeric' });
}

function chartCard(m, a) {
  const dates = tableDates();
  return `<div class="card ox-card"><div id="oxChartInner">${chartHtml(m, a)}</div>
    <div class="ox-range"><label>Date <input id="oxDate" type="range" min="0" max="${dates.length - 1}" step="1" value="${S.dateIdx}" /></label><span class="muted" id="oxDateTxt">${dateText()}</span></div>
  </div>`;
}

function bindChartHover(m, a) {
  const box = root.querySelector('#oxChart');
  if (!box) return;
  const svg = box.querySelector('svg');
  const g = box.querySelector('#oxHover');
  const tip = box.querySelector('#oxTip');
  const dates = tableDates();
  const tSel = dates[S.dateIdx].t;
  const { lo, hi } = chartBounds(a);
  // recompute the same scale as chartHtml
  const N = 160;
  const xs = Array.from({ length: N + 1 }, (_, i) => lo + ((hi - lo) * i) / N);
  const ys = [...xs.map((x) => m.plAt(x, S.expiry)), ...xs.map((x) => m.plAt(x, tSel))];
  let yMin = Math.min(0, ...ys);
  let yMax = Math.max(0, ...ys);
  const pad = (yMax - yMin) * 0.08 || 1;
  yMin -= pad;
  yMax += pad;
  const { W, H } = chartSize();
  const L = 64, R = 14, T = 14, B = 34;
  const move = (ev) => {
    const rect = svg.getBoundingClientRect();
    const sx = ((ev.clientX - rect.left) / rect.width) * W;
    if (sx < L || sx > W - R) return leave();
    const price = lo + ((sx - L) / (W - L - R)) * (hi - lo);
    const pe = m.plAt(price, S.expiry);
    const ps = m.plAt(price, tSel);
    const py = (y) => T + (1 - (y - yMin) / (yMax - yMin)) * (H - T - B);
    g.style.display = '';
    g.querySelector('line').setAttribute('x1', sx);
    g.querySelector('line').setAttribute('x2', sx);
    const [c1, c2] = g.querySelectorAll('circle');
    c1.setAttribute('cx', sx);
    c1.setAttribute('cy', py(pe));
    c2.setAttribute('cx', sx);
    c2.setAttribute('cy', py(ps));
    c2.style.display = S.dateIdx < dates.length - 1 ? '' : 'none';
    tip.hidden = false;
    tip.innerHTML = `<b>$${fmt(price)}</b> <span class="muted">(${(((price - S.price) / S.price) * 100).toFixed(1)}%)</span><br>Expiration: <span class="${pe >= 0 ? 'up' : 'down'}">${signedMoney(pe)}</span>${S.dateIdx < dates.length - 1 ? `<br>${S.dateIdx === 0 ? 'Today' : dateLabel(tSel)}: <span class="${ps >= 0 ? 'up' : 'down'}">${signedMoney(ps)}</span>` : ''}`;
    const left = ev.clientX - rect.left;
    tip.style.left = `${Math.min(Math.max(left + 12, 0), rect.width - 180)}px`;
    tip.style.top = `${Math.max(0, ev.clientY - rect.top - 70)}px`;
  };
  const leave = () => {
    g.style.display = 'none';
    tip.hidden = true;
  };
  box.addEventListener('pointermove', move);
  box.addEventListener('pointerleave', leave);
}

let cur = { m: null, a: null };

// Slider moves only redraw the chart and table so the slider keeps its drag.
function redrawOutputs(what) {
  const { m, a } = cur;
  if (!m || !a) return;
  if (what.includes('chart')) {
    const el = root.querySelector('#oxChartInner');
    if (el) el.innerHTML = chartHtml(m, a);
    const dt = root.querySelector('#oxDateTxt');
    if (dt) dt.textContent = dateText();
    bindChartHover(m, a);
  }
  if (what.includes('table')) {
    const el = root.querySelector('#oxHeatInner');
    if (el) el.innerHTML = tableHtml(m, a);
    const rt = root.querySelector('#oxRangeTxt');
    if (rt) rt.textContent = rangeText();
  }
}

function render() {
  if (!root) return;
  const active = document.activeElement;
  const focusId = active && root.contains(active) ? active.id : null;
  let out = inputsHtml();
  let m = null;
  let a = null;
  // Everything about the trade being modeled sits in one group: the builder,
  // the stats row, the chart and the price by date table.
  let pl = builderHtml();
  if (S.price && S.expiry && S.legs.length) {
    m = positionModel();
    if (m.legs.length) {
      a = analyzeExpiry(m);
      pl += summaryHtml(m, a, greeks(m));
      pl += chartCard(m, a);
      pl += tableCard(m, a);
    }
  }
  out += `<section class="ox-pl" id="oxPl" aria-labelledby="oxPlH">
    <div class="ox-pl-h"><h3 id="oxPlH">Profit and loss calculator</h3><span class="muted">Build a trade, then see its profit or loss by stock price and date</span></div>
    ${pl}
  </section>`;
  cur = { m, a };
  out += ccCardHtml();
  out += `<div class="notice"><b>Estimates only, not financial advice.</b> Values before expiration use the Black-Scholes model with each leg's implied volatility, which assumes European exercise and constant volatility. Real option prices also move with changes in volatility, dividends, early assignment and bid/ask spreads. Option quotes may be delayed.</div>`;
  root.innerHTML = out;
  if (focusId) {
    const el = root.querySelector(`#${focusId}`);
    if (el) el.focus();
  }
  if (m && a) bindChartHover(m, a);
}

// ---------- data ----------
async function loadTicker(t, date = null, preset = null) {
  t = String(t || '').trim().toUpperCase().replace(/^\$/, '');
  if (!t) return;
  // Enter fires both change and submit: one load per ticker is enough.
  if (S.loading && S.loadingT === t && !date && !preset) return;
  S.loading = true;
  S.loadingT = t;
  S.error = '';
  render();
  try {
    let d = await api(`/api/options/${encodeURIComponent(t)}${date ? `?date=${date}` : ''}`);
    // Default to an expiration about a month out rather than one expiring this week
    if (!date && d.chain && d.expirations && d.expirations.length) {
      const pick = d.expirations.find((e) => expClose(e) >= Date.now() + 25 * DAY) || d.expirations[d.expirations.length - 1];
      if (pick !== d.expiration) d = await api(`/api/options/${encodeURIComponent(t)}?date=${pick}`);
    }
    const changedTicker = t !== S.ticker;
    if (changedTicker) {
      S.cc.strike = null;
      S.cc.premium = '';
      S.cc.basis = '';
    }
    S.ticker = d.symbol || t;
    S.name = d.name || '';
    S.price = d.price != null ? +(+d.price).toFixed(2) : S.price;
    S.divYield = d.dividendYield || 0;
    if (d.chain) {
      S.chain = d;
      S.expiry = expClose(d.expiration);
      S.chainNote = `${S.ticker}${S.name ? ` (${S.name})` : ''}: $${fmt(S.price)}. ${d.stale ? `Mid prices from the last saved option chain (Yahoo did not answer just now${d.at ? `, saved ${new Date(d.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : ''}), editable.` : 'Mid prices from the live option chain, editable.'}`;
    } else {
      S.chain = null;
      if (!S.expiry || S.expiry < Date.now()) S.expiry = nextFridayAfter(30);
      S.chainNote = `${S.ticker}${S.name ? ` (${S.name})` : ''}: $${fmt(S.price)}. Option chain unavailable right now, so prices are estimated at ${S.defaultIv}% volatility. Enter real premiums from your broker for accurate results.`;
    }
    if (preset) {
      // Exactly the contract that was tapped, priced from this chain.
      S.strat = preset.strat;
      S.dateIdx = 0;
      const qty = S.legs.find((l) => !l.stock)?.qty || 1;
      S.legs = [{ side: preset.side, type: preset.type, strike: preset.strike, qty, premium: marketPremium(preset.type, preset.strike), edited: false }];
    } else if (changedTicker || !date) buildLegs();
    else {
      // New expiration: keep the structure, snap strikes to this chain, refresh prices
      const strikes = strikeList();
      for (const l of S.legs) {
        if (l.stock) continue;
        l.strike = strikes.reduce((b, k) => (Math.abs(k - l.strike) < Math.abs(b - l.strike) ? k : b), strikes[0]);
        l.edited = false;
      }
      refreshPremiums();
    }
    try {
      // Keep a section link (&s=...) from the section menu.
      const sec = new URLSearchParams(location.hash.split('?')[1] || '').get('s');
      const want = `#/options?t=${encodeURIComponent(S.ticker)}${sec ? `&s=${encodeURIComponent(sec)}` : ''}`;
      if (location.hash !== want) history.replaceState(null, '', want);
    } catch {}
    document.title = `${S.ticker} Options Research · Moko Research`;
  } catch (e) {
    S.error = e.message || 'Could not load that ticker.';
  }
  S.loading = false;
  render();
}

// ---------- events ----------
function onSubmit(e) {
  if (e.target.id === 'oxCcForm') return e.preventDefault();
  if (e.target.id !== 'oxForm') return;
  e.preventDefault();
  loadTicker(root.querySelector('#oxTicker').value);
}

function onChange(e) {
  const el = e.target;
  if (el.id === 'oxTicker') {
    // Typed a new ticker and moved on without pressing Load: load it, so the
    // price, chain and note never belong to the previous ticker.
    const t = el.value.trim().toUpperCase().replace(/^\$/, '');
    if (t && t !== S.ticker && !S.loading) loadTicker(t);
    return;
  }
  if (el.id === 'oxStrat') {
    S.strat = el.value;
    buildLegs();
    return render();
  }
  if (el.id === 'oxCcShares') {
    const v = Math.max(0, parseInt(el.value, 10) || 0);
    S.cc.shares = v;
    S.cc.contracts = Math.max(1, Math.min(S.cc.contracts, Math.floor(v / 100)));
    return render();
  }
  if (el.id === 'oxCcN') {
    S.cc.contracts = parseInt(el.value, 10) || 1;
    return render();
  }
  if (el.id === 'oxCcK') {
    S.cc.strike = +el.value;
    S.cc.premium = '';
    return render();
  }
  if (el.id === 'oxCcPrem') {
    const v = el.value.trim();
    S.cc.premium = v !== '' && +v >= 0 ? String(+v) : '';
    return render();
  }
  if (el.id === 'oxCcBasis') {
    const v = el.value.trim();
    S.cc.basis = v !== '' && +v > 0 ? String(+v) : '';
    return render();
  }
  if (el.id === 'oxExp' || el.id === 'oxCcExp') {
    S.cc.premium = '';
    S.dateIdx = 0;
    return loadTicker(S.ticker, el.value);
  }
  if (el.id === 'oxExpDate' || el.id === 'oxCcExpDate') {
    S.cc.premium = '';
    const d = el.value ? Date.parse(`${el.value}T21:00:00Z`) : null;
    if (d && d > Date.now()) {
      S.expiry = d;
      S.dateIdx = 0;
      refreshPremiums();
    }
    return render();
  }
  if (el.id === 'oxPrice') {
    const v = parseFloat(el.value);
    if (v > 0) {
      S.price = v;
      refreshPremiums();
    }
    return render();
  }
  if (el.id === 'oxRate') {
    S.rate = parseFloat(el.value) || 0;
    refreshPremiums();
    return render();
  }
  if (el.id === 'oxIv') {
    S.ivOverride = el.value;
    return render();
  }
  if (el.id === 'oxLo' || el.id === 'oxHi') {
    const v = el.value.trim();
    S[el.id === 'oxLo' ? 'pxLo' : 'pxHi'] = v !== '' && +v >= 0 ? String(+v) : '';
    return render();
  }
  if (el.id === 'oxRange' || el.id === 'oxDate') return;
  const tr = el.closest('tr[data-i]');
  if (tr && el.dataset.f) {
    const l = S.legs[+tr.dataset.i];
    const f = el.dataset.f;
    if (f === 'side') l.side = +el.value;
    if (f === 'type') {
      l.type = el.value;
      l.edited = false;
    }
    if (f === 'strike') {
      l.strike = +el.value;
      l.edited = false;
    }
    if (f === 'qty') l.qty = Math.max(1, parseInt(el.value, 10) || 1);
    if (f === 'premium') {
      const v = parseFloat(el.value);
      l.premium = v >= 0 ? v : null;
      if (!l.stock) l.edited = true;
    }
    if (f !== 'qty' && f !== 'premium' && f !== 'side') refreshPremiums();
    if (f === 'type' || f === 'side') S.strat = 'custom';
    render();
  }
}

function onInput(e) {
  const el = e.target;
  if (el.id === 'oxRange') {
    S.range = +el.value;
    // The slider takes over from typed prices.
    if (S.pxLo !== '' || S.pxHi !== '') {
      S.pxLo = '';
      S.pxHi = '';
      for (const id of ['oxLo', 'oxHi']) {
        const f = root.querySelector(`#${id}`);
        if (f) f.value = '';
      }
      const r = root.querySelector('.ox-pxreset');
      if (r) r.remove();
    }
    redrawOutputs(['chart', 'table']);
  } else if (el.id === 'oxDate') {
    S.dateIdx = +el.value;
    redrawOutputs(['chart']);
  }
}

function pickCcRow(tr) {
  S.cc.strike = +tr.dataset.cck;
  S.cc.premium = '';
  render();
  const el = root.querySelector(`tr[data-cck="${tr.dataset.cck}"]`);
  if (el) el.focus({ preventScroll: true });
}

function onClick(e) {
  const jump = e.target.closest('[data-act="cc-jump"]');
  if (jump) {
    e.preventDefault();
    const c = root.querySelector('#oxCc');
    if (c) c.scrollIntoView({ behavior: 'smooth', block: 'start' });
    return;
  }
  const row = e.target.closest('tr[data-cck]');
  if (row) return pickCcRow(row);
  const b = e.target.closest('button');
  if (!b || !root.contains(b)) return;
  if (b.dataset.view) {
    S.view = b.dataset.view;
    return render();
  }
  const act = b.dataset.act;
  if (!act) return;
  e.preventDefault();
  if (act === 'rm') {
    S.legs.splice(+b.closest('tr').dataset.i, 1);
    S.strat = 'custom';
  } else if (act === 'add-C' || act === 'add-P') {
    const type = act.slice(-1);
    const strikes = strikeList();
    const k = strikes.reduce((a, x) => (Math.abs(x - S.price) < Math.abs(a - S.price) ? x : a), strikes[0]);
    S.legs.push({ side: 1, type, strike: k, qty: 1, premium: marketPremium(type, k), edited: false });
    S.strat = 'custom';
  } else if (act === 'add-S') {
    S.legs.push({ stock: true, side: 1, qty: 1, premium: S.price });
    S.strat = 'custom';
  } else if (act === 'pxreset') {
    S.pxLo = '';
    S.pxHi = '';
  } else if (act === 'reprice') {
    for (const l of S.legs) l.edited = false;
    refreshPremiums();
  }
  render();
}

let bound = false;
export function renderOptions(appEl, apiFn) {
  root = appEl;
  api = apiFn;
  document.title = 'Options Research · Moko Research';
  if (!bound) {
    // Delegated listeners on the app container, ignored when another page is showing
    const guard = (fn) => (e) => {
      if (root && root.querySelector('#oxForm')) fn(e);
    };
    root.addEventListener('submit', guard(onSubmit));
    root.addEventListener('change', guard(onChange));
    root.addEventListener('input', guard(onInput));
    root.addEventListener('click', guard(onClick));
    root.addEventListener(
      'keydown',
      guard((e) => {
        const row = e.target.closest && e.target.closest('tr[data-cck]');
        if (row && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault();
          pickCcRow(row);
        }
      })
    );
    let rt;
    window.addEventListener('resize', () => {
      clearTimeout(rt);
      rt = setTimeout(() => root.querySelector('#oxChartInner') && redrawOutputs(['chart']), 150);
    });
    bound = true;
  }
  const preset = parsePreset(location.hash);
  const m = location.hash.match(/[?&]t=([^&]+)/);
  const t = m ? decodeURIComponent(m[1]).toUpperCase() : S.ticker || 'SPY';
  render();
  startRegime(api);
  startLongOpts(api);
  startTopStrikes(api);
  if (preset) loadTicker(t, preset.exp, preset);
  else if (t !== S.ticker || !S.price) loadTicker(t);
}

// A contract linked from the option chain on a stock page:
// #/options?t=AAPL&exp=1766102400&k=190&type=C&side=1
export function parsePreset(hash) {
  const q = new URLSearchParams(String(hash || '').split('?')[1] || '');
  const exp = q.get('exp');
  const k = parseFloat(q.get('k'));
  const type = (q.get('type') || '').toUpperCase();
  if (!/^\d{9,11}$/.test(exp || '') || !(k > 0) || !['C', 'P'].includes(type)) return null;
  const side = q.get('side') === '-1' ? -1 : 1;
  const strat = side === 1 ? (type === 'C' ? 'long_call' : 'long_put') : type === 'C' ? 'short_call' : 'short_put';
  return { exp, strike: k, type, side, strat };
}
