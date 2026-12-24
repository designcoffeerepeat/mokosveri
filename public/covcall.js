// Covered call calculator, shared by the Options Research page and the option
// chain on every stock page. Two tabs:
//  - Reach a goal: shares owned, a premium goal (dollars, percent of the
//    holding or income per month) and a timeframe. Reads the real chain for
//    every expiration in that window and lists the calls that reach the goal
//    with the contracts you can cover (shares / 100), or a ladder that splits
//    the contracts across expirations.
//  - Classic calculator: price, cost, shares, strike, premium and expiration
//    give static return, return if called, annualized returns, breakeven, max
//    profit and downside protection.
// The widget keeps its own state and DOM, so a page can re-render around it.

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const ok = (v) => v != null && isFinite(v);
const DAY = 864e5;
const RATE = 0.04;
const MONTH_DAYS = 30.4375;
// Most expirations read for one goal search. Weekly chains can list a dozen
// dates in two months; a spread of eight covers the window without hammering
// the chain endpoint.
const MAX_EXPS = 8;

const fmt = (v, d = 2) => (!ok(v) ? 'n/a' : Number(v).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }));
const money = (v, d = 0) => (!ok(v) ? 'n/a' : `${v < 0 ? '-' : ''}$${fmt(Math.abs(v), d)}`);
const signedMoney = (v, d = 0) => (!ok(v) ? 'n/a' : `${v > 0 ? '+' : v < 0 ? '-' : ''}$${fmt(Math.abs(v), d)}`);
const pct = (v, d = 1) => (!ok(v) ? 'n/a' : `${(v * 100).toFixed(d)}%`);
const signedPct = (v, d = 1) => (!ok(v) ? 'n/a' : `${v > 0 ? '+' : ''}${(v * 100).toFixed(d)}%`);
const kTxt = (k) => fmt(k, k % 1 ? 2 : 0);
const shares$ = (n) => Number(n).toLocaleString('en-US');

// Options expire at the 4 PM New York close, about 21:00 UTC.
export const expClose = (epochSec) => {
  const d = new Date(epochSec * 1000);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 21, 0, 0);
};
const expShort = (epochSec, now = Date.now()) => {
  const ms = expClose(epochSec);
  const y = new Date(ms).getUTCFullYear();
  return `${new Date(ms).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' })}${y !== new Date(now).getUTCFullYear() ? ` '${String(y).slice(2)}` : ''}`;
};
export const daysTo = (epochSec, now = Date.now()) => (expClose(epochSec) - now) / DAY;

// ---------- math ----------
function ncdf(x) {
  // Abramowitz and Stegun 7.1.26
  const t = 1 / (1 + 0.3275911 * Math.abs(x) / Math.SQRT2);
  const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-(x * x) / 2);
  return x >= 0 ? (1 + y) / 2 : (1 - y) / 2;
}

export function bsCall(S, K, T, sigma, r = RATE, q = 0) {
  if (T <= 0 || sigma <= 0) return Math.max(0, S - K);
  const sq = sigma * Math.sqrt(T);
  const d1 = (Math.log(S / K) + (r - q + (sigma * sigma) / 2) * T) / sq;
  return S * Math.exp(-q * T) * ncdf(d1) - K * Math.exp(-r * T) * ncdf(d1 - sq);
}

// Implied volatility from a call price by bisection; null when out of range.
export function callIv(price, S, K, T, r = RATE, q = 0) {
  if (!(price > 0) || !(T > 0) || !(S > 0) || !(K > 0)) return null;
  let lo = 0.005;
  let hi = 5;
  if (price <= bsCall(S, K, T, lo, r, q) || price >= bsCall(S, K, T, hi, r, q)) return null;
  for (let i = 0; i < 70; i++) {
    const mid = (lo + hi) / 2;
    if (bsCall(S, K, T, mid, r, q) > price) hi = mid;
    else lo = mid;
  }
  return (lo + hi) / 2;
}

// Delta and the lognormal chance the stock closes above the strike at expiration.
export function callOdds(S, K, T, iv, r = RATE, q = 0) {
  if (!(S > 0) || !(K > 0) || !(iv > 0) || !(T > 0)) return { delta: null, chance: null };
  const sq = iv * Math.sqrt(T);
  const d1 = (Math.log(S / K) + (r - q + (iv * iv) / 2) * T) / sq;
  return { delta: Math.exp(-q * T) * ncdf(d1), chance: ncdf(d1 - sq) };
}

// What a sell order gets right now: the bid. Falls back to mid, then last.
export function sellPrice(c) {
  if (!c) return { v: 0, src: 'none' };
  if (c.bid > 0) return { v: c.bid, src: 'bid' };
  if (c.ask > 0 && c.bid != null) return { v: +((c.bid + c.ask) / 2).toFixed(2), src: 'mid' };
  if (c.last > 0) return { v: c.last, src: 'last trade' };
  return { v: 0, src: 'none' };
}

// A call's volatility. Solved from the bid/ask mid first, because Yahoo's own
// IV goes stale or junk (0.00001, a flat 0.5, a few percent) outside market
// hours and on thin strikes. Yahoo's figure is the fallback when there is no
// two-sided quote; null when neither is usable.
export function ivFor(c, S, T, q = 0) {
  if (!c || !(c.strike > 0)) return null;
  if (c.bid > 0 && c.ask > 0 && c.ask >= c.bid) {
    const v = callIv((c.bid + c.ask) / 2, S, c.strike, T, RATE, q);
    if (v != null && v > 0.03 && v < 4) return v;
  }
  if (c.iv > 0.05 && c.iv < 4) return c.iv;
  return null;
}

// Volatility for every strike of one chain: ivFor where it works, else
// interpolated from the nearest strikes that have one (flat past the ends).
// Cached per chain object and price.
const smileCache = new WeakMap();
export function chainIvs(chain, S, T, q = 0) {
  const hit = smileCache.get(chain);
  if (hit && hit.S === S && Math.abs(hit.T - T) < 1e-4) return hit.map;
  const calls = [...(chain.calls || [])].filter((c) => c.strike > 0).sort((a, b) => a.strike - b.strike);
  const known = calls.map((c) => ({ k: c.strike, v: ivFor(c, S, T, q) })).filter((x) => x.v != null);
  const map = new Map();
  for (const c of calls) {
    let v = known.find((x) => x.k === c.strike)?.v ?? null;
    if (v == null && known.length) {
      const hiI = known.findIndex((x) => x.k > c.strike);
      if (hiI === -1) v = known[known.length - 1].v;
      else if (hiI === 0) v = known[0].v;
      else {
        const a = known[hiI - 1];
        const b = known[hiI];
        v = a.v + ((b.v - a.v) * (c.strike - a.k)) / (b.k - a.k);
      }
    }
    map.set(c.strike, v);
  }
  smileCache.set(chain, { S, T, map });
  return map;
}

// Selling calls against shares you own. Contracts are capped at shares / 100.
// premium is per share. basis (your cost per share) is optional; without it
// returns are measured against today's price.
export function coveredCall({ price, shares, contracts, strike, premium, days, basis = null, iv = null, rate = RATE, divYield = 0 }) {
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
  const yr = 365 / Math.max(days, 1);
  const staticRet = price > 0 ? prem / price : null;
  const calledRet = price > 0 ? (strike + prem - price) / price : null;
  const { delta, chance } = callOdds(price, strike, T, iv, rate, divYield);
  const b = basis != null && basis !== '' && +basis > 0 ? +basis : null;
  const entry = b ?? price;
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
    cushionPct: price > 0 ? prem / price : null, // downside protection
    staticRet,
    staticAnn: staticRet != null ? staticRet * yr : null,
    calledRet,
    calledAnn: calledRet != null ? calledRet * yr : null,
    chanceCalled: chance,
    delta,
    // Max profit: called away at the strike, measured from your cost (or today's price).
    maxProfit: (strike + prem - entry) * covered,
    maxProfitPct: entry > 0 ? (strike + prem - entry) / entry : null,
    maxProfitAnn: entry > 0 ? ((strike + prem - entry) / entry) * yr : null,
    breakevenBasis: b != null ? b - prem : null,
    gainVsBasis: b != null ? (strike - b) * covered + upfront : null,
    basis: b,
  };
}

// Dollars a goal asks for by a given expiration.
// kind: usd (total premium), pct (percent of the holding's value), month (income per month).
export function goalTarget(goal, { price, shares, days }) {
  const a = Math.max(0, +goal.amount || 0);
  if (goal.kind === 'pct') return (a / 100) * shares * price;
  if (goal.kind === 'month') return (a * Math.max(days, 1)) / MONTH_DAYS;
  return a;
}

// Expirations ending inside the window, spread out when there are too many.
// Always includes the last one. When none end in time, the nearest one.
export function windowExps(expirations, untilMs, now = Date.now(), max = MAX_EXPS) {
  const live = (expirations || []).filter((e) => expClose(e) > now + 3600e3).sort((a, b) => a - b);
  const inWin = live.filter((e) => expClose(e) <= untilMs);
  if (!inWin.length) return { exps: live.slice(0, 1), none: true };
  if (inWin.length <= max) return { exps: inWin, none: false };
  const out = new Set();
  for (let i = 0; i < max; i++) out.add(inWin[Math.round((i * (inWin.length - 1)) / (max - 1))]);
  return { exps: [...out].sort((a, b) => a - b), none: false };
}

// Every call in the given chains, with what it takes to reach the goal.
function scoreCalls(chains, { price, shares, goal, otmOnly = true, maxChance = 1, now = Date.now(), divYield = 0, nFixed = null }) {
  const maxN = Math.floor(Math.max(0, shares) / 100);
  const rows = [];
  for (const ch of chains) {
    if (!ch || !ch.calls) continue;
    const days = daysTo(ch.expiration, now);
    if (days <= 0.05) continue;
    const T = days / 365;
    const target = goalTarget(goal, { price, shares, days });
    const ivs = chainIvs(ch, ch.price > 0 ? ch.price : price, T, divYield);
    for (const c of ch.calls) {
      if (!(c.strike > 0)) continue;
      if (otmOnly && c.strike <= price) continue;
      const p = sellPrice(c);
      if (!(p.v > 0)) continue;
      const per = p.v * 100;
      const need = nFixed != null ? nFixed : Math.max(1, Math.ceil(target / per - 1e-9));
      const iv = ivs.get(c.strike) ?? null;
      const { delta, chance } = callOdds(price, c.strike, T, iv, RATE, divYield);
      // With a cap set, a call whose chance can't be worked out is left out.
      if (maxChance < 1 && (chance == null || chance > maxChance)) continue;
      const total = per * need;
      rows.push({
        exp: ch.expiration,
        days,
        strike: c.strike,
        premium: p.v,
        src: p.src,
        ask: c.ask,
        oi: c.oi,
        n: need,
        total,
        target,
        reaches: need <= maxN && total >= target - 0.005,
        maxTotal: per * maxN,
        perMonth: (total / Math.max(days, 1)) * MONTH_DAYS,
        ann: price > 0 ? (p.v / price) * (365 / Math.max(days, 1)) : null,
        upside: price > 0 ? (c.strike - price) / price : null,
        calledRet: price > 0 ? (c.strike + p.v - price) / price : null,
        breakeven: price - p.v,
        delta,
        chance,
        iv,
      });
    }
  }
  return { rows, maxN };
}

const SORTS = {
  // Highest strike that still reaches the goal, so the least chance of losing the shares.
  safe: (a, b) => (a.chance ?? 1) - (b.chance ?? 1) || b.strike - a.strike || a.n - b.n,
  fewest: (a, b) => a.n - b.n || (a.chance ?? 1) - (b.chance ?? 1),
  yield: (a, b) => (b.ann ?? 0) - (a.ann ?? 0),
  soonest: (a, b) => a.days - b.days || (a.chance ?? 1) - (b.chance ?? 1),
};

// The calls that reach the goal, sorted, plus the best one per expiration
// and, when nothing reaches it, the closest the chains can get.
export function findCalls(chains, opts) {
  const { rows, maxN } = scoreCalls(chains, opts);
  const sort = SORTS[opts.sort] || SORTS.safe;
  const hits = rows.filter((r) => r.reaches).sort(sort);
  const perExp = new Map();
  for (const r of hits) if (!perExp.has(r.exp)) perExp.set(r.exp, r);
  const best = [...perExp.values()].sort((a, b) => a.days - b.days);
  let closest = null;
  if (!hits.length && maxN > 0) {
    for (const r of rows) if (!closest || r.maxTotal / r.target > closest.maxTotal / closest.target) closest = r;
  }
  return { maxN, hits, best, closest, scanned: rows.length };
}

// Split the contracts across up to three expirations (nearest, middle, last).
// Each rung carries its share of the goal and gets the highest strike that
// collects it.
export function ladderPlan(chains, opts) {
  const { price, shares, goal, now = Date.now() } = opts;
  const maxN = Math.floor(Math.max(0, shares) / 100);
  const live = chains.filter((c) => c && c.calls && daysTo(c.expiration, now) > 0.05).sort((a, b) => a.expiration - b.expiration);
  const m = Math.min(3, live.length, maxN);
  if (m < 2) return { ok: false, why: maxN < 2 ? 'A ladder needs at least 200 shares (two contracts).' : 'A ladder needs at least two expirations in the timeframe. Pick a longer timeframe.' };
  const pick = m === 2 ? [live[0], live[live.length - 1]] : [live[0], live[Math.floor((live.length - 1) / 2)], live[live.length - 1]];
  const base = Math.floor(maxN / m);
  let extra = maxN - base * m;
  const rungs = [];
  for (const ch of pick) {
    const n = base + (extra-- > 0 ? 1 : 0);
    const days = daysTo(ch.expiration, now);
    // usd and pct goals are one total shared by the rungs; month goals scale with each rung's time.
    const target = (goalTarget(goal, { price, shares, days }) * n) / maxN;
    const { rows } = scoreCalls([ch], { ...opts, goal: { kind: 'usd', amount: target }, nFixed: n });
    const fits = rows.filter((r) => r.total >= target - 0.005).sort(SORTS.safe);
    const r = fits[0] || rows.sort((a, b) => b.total - a.total)[0] || null;
    rungs.push({ exp: ch.expiration, days, n, target, row: r, short: !fits[0] });
  }
  const total = rungs.reduce((s, x) => s + (x.row ? x.row.total : 0), 0);
  const goalTotal = rungs.reduce((s, x) => s + x.target, 0);
  return { ok: true, rungs, total, goalTotal, reaches: rungs.every((x) => !x.short) };
}

// ---------- widget ----------
const TIMEFRAMES = [
  ['7', '1 week'],
  ['14', '2 weeks'],
  ['21', '3 weeks'],
  ['30', '1 month'],
  ['45', '6 weeks'],
  ['60', '2 months'],
  ['90', '3 months'],
  ['180', '6 months'],
  ['365', '1 year'],
  ['date', 'By a date'],
];
const CHANCES = [
  ['1', 'Any'],
  ['0.5', '50%'],
  ['0.35', '35%'],
  ['0.2', '20%'],
  ['0.1', '10%'],
];
const RANKS = [
  ['safe', 'Least chance called'],
  ['fewest', 'Fewest contracts'],
  ['yield', 'Best yield per year'],
  ['soonest', 'Soonest expiration'],
];

function loadSaved(t) {
  try {
    return JSON.parse(localStorage.getItem(`ccx:v1:${t}`) || 'null') || {};
  } catch {
    return {};
  }
}
function save(t, v) {
  try {
    localStorage.setItem(`ccx:v1:${t}`, JSON.stringify(v));
  } catch {}
}

// mountCoveredCall(box, { ticker, api }) returns { setChain(d), fill({ expiration, strike }) }.
// ownTicker adds a ticker box so the calculator loads any stock by itself.
export function mountCoveredCall(box, { ticker = '', api, title = 'Covered call calculator', ownTicker = false } = {}) {
  const st = {
    ticker: '',
    name: '',
    price: null,
    divYield: 0,
    expirations: [],
    hasChain: false,
    chains: new Map(), // expiration -> chain
    pending: new Map(), // expiration -> promise
    failed: new Set(), // expirations that would not load
    tab: 'goal',
    shares: 500,
    basis: '',
    goal: { kind: 'usd', amount: '', within: '30', date: '', otm: true, maxChance: '1', sort: 'safe', view: 'best' },
    ran: false,
    tkBusy: '',
    tkErr: '',
    busy: '',
    err: '',
    cl: { price: '', exp: null, expTouched: false, strike: null, contracts: null, premium: '', dateIso: '' },
  };

  const persist = () => st.ticker && save(st.ticker, { shares: st.shares, basis: st.basis });

  function reset(t) {
    st.ticker = t;
    st.chains = new Map();
    st.pending = new Map();
    st.failed = new Set();
    st.ran = false;
    st.err = '';
    const sv = loadSaved(t);
    st.shares = sv.shares >= 0 ? sv.shares : 500;
    st.basis = sv.basis || '';
    st.goal.amount = '';
    st.cl = { price: '', exp: null, expTouched: false, strike: null, contracts: null, premium: '', dateIso: '' };
  }

  async function getChain(exp) {
    if (st.chains.has(exp)) return st.chains.get(exp);
    if (st.pending.has(exp)) return st.pending.get(exp);
    const t = st.ticker;
    const p = api(`/api/options/${encodeURIComponent(t)}?date=${exp}`)
      .then((d) => {
        if (t !== st.ticker) return null;
        if (d && d.chain) {
          st.chains.set(d.expiration, d);
          if (d.expiration !== exp) st.chains.set(exp, { ...d, expiration: exp });
        }
        return d;
      })
      .finally(() => st.pending.delete(exp));
    st.pending.set(exp, p);
    return p;
  }

  // ---------- goal ----------
  const untilMs = () => {
    const g = st.goal;
    if (g.within === 'date') return g.date ? Date.parse(`${g.date}T21:00:00Z`) : Date.now() + 30 * DAY;
    return Date.now() + (+g.within || 30) * DAY;
  };
  const defaultGoal = () => {
    // About 1% of the covered stock's value, rounded to a friendly number.
    const v = Math.floor(st.shares / 100) * 100 * (st.price || 0) * 0.01;
    const step = v >= 5000 ? 500 : v >= 1000 ? 100 : 25;
    return Math.max(25, Math.round(v / step) * step);
  };
  const goalAmount = () => {
    const g = st.goal;
    if (g.amount !== '') return +g.amount;
    if (g.kind === 'pct') return 1;
    if (g.kind === 'month') return Math.max(25, Math.round(defaultGoal() / 25) * 25);
    return defaultGoal();
  };

  async function runGoal() {
    if (!st.hasChain) return;
    const { exps } = windowExps(st.expirations, untilMs());
    const need = exps.filter((e) => !st.chains.has(e));
    st.ran = true;
    st.err = '';
    if (need.length) {
      let done = exps.length - need.length;
      st.busy = `Reading ${exps.length} expiration${exps.length > 1 ? 's' : ''}…`;
      paint();
      const queue = [...need];
      const failed = [];
      const worker = async () => {
        while (queue.length) {
          const e = queue.shift();
          try {
            await getChain(e);
          } catch {
            failed.push(e);
          }
          done++;
          st.busy = `Reading expirations: ${done} of ${exps.length}…`;
          const b = box.querySelector('.ccx-busy');
          if (b) b.textContent = st.busy;
        }
      };
      await Promise.all([worker(), worker()]);
      if (failed.length) st.err = `${failed.length} expiration${failed.length > 1 ? 's' : ''} could not load, so ${failed.length > 1 ? 'they are' : 'it is'} left out.`;
      st.busy = '';
    }
    paint();
  }

  function goalOpts() {
    return { price: st.price, shares: st.shares, goal: { kind: st.goal.kind, amount: goalAmount() }, otmOnly: st.goal.otm, maxChance: +st.goal.maxChance, sort: st.goal.sort, divYield: st.divYield };
  }

  const useBtn = (r) => `<button type="button" class="ccx-use" data-ccx-use="${r.exp}|${r.strike}|${r.n}" aria-label="Open the ${kTxt(r.strike)} call expiring ${esc(expShort(r.exp))} in the classic calculator">Use</button>`;

  function resultRow(r) {
    return `<tr>
      <td>${esc(expShort(r.exp))}<small class="muted"> ${Math.ceil(r.days)}d</small></td>
      <td class="num">$${kTxt(r.strike)}<small class="muted ccx-hide-sm"> ${signedPct(r.upside, 0)}</small></td>
      <td class="num">${r.n}<small class="muted ccx-hide-sm"> (${shares$(r.n * 100)} sh)</small></td>
      <td class="num ccx-hide-sm">${fmt(r.premium)}${r.src !== 'bid' ? '<small class="muted">*</small>' : ''}</td>
      <td class="num up">${money(r.total)}</td>
      <td class="num ccx-hide-sm">${money(r.perMonth)}</td>
      <td class="num ccx-hide-sm">${pct(r.ann)}</td>
      <td class="num">${r.chance == null ? 'n/a' : pct(r.chance, 0)}<small class="muted ccx-hide-sm"> Δ${r.delta == null ? '' : r.delta.toFixed(2)}</small></td>
      <td class="num ccx-hide-sm">$${fmt(r.breakeven)}</td>
      <td class="num ccx-hide-sm">${signedPct(r.calledRet)}</td>
      <td>${useBtn(r)}</td>
    </tr>`;
  }
  const resultHead = `<thead><tr><th>Expires</th><th class="num">Strike</th><th class="num">Calls</th><th class="num ccx-hide-sm">Bid</th><th class="num">Collect</th><th class="num ccx-hide-sm">Per month</th><th class="num ccx-hide-sm">Yield / yr</th><th class="num"><span class="ccx-hide-sm">Chance called</span><span class="ccx-show-sm">Odds</span></th><th class="num ccx-hide-sm">Breakeven</th><th class="num ccx-hide-sm">If called</th><th></th></tr></thead>`;

  function goalResults() {
    if (st.busy) return `<div class="loading-note ccx-pad"><div class="spinner sm"></div><span class="ccx-busy">${esc(st.busy)}</span></div>`;
    if (!st.ran) return `<p class="muted ccx-pad">Set your goal and timeframe, then press Find calls. It reads the live chain for each expiration in the window.</p>`;
    const o = goalOpts();
    const { exps, none } = windowExps(st.expirations, untilMs());
    const chains = exps.map((e) => st.chains.get(e)).filter(Boolean);
    if (!chains.length) return `<div class="ox-msg down ccx-pad">${esc(st.err || 'Could not read the option chain just now. Try again in a minute.')}</div>`;
    const maxN = Math.floor(st.shares / 100);
    if (maxN < 1) return `<div class="ox-msg down ccx-pad">You need at least 100 shares to sell one covered call.</div>`;
    const target30 = goalTarget(o.goal, { price: st.price, shares: st.shares, days: 30 });
    const notes = [];
    if (none) notes.push(`No expiration ends by ${esc(new Date(untilMs()).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' }))}, so this uses the nearest one, ${esc(expShort(exps[0]))}.`);
    if (st.err) notes.push(esc(st.err));
    const spread = windowExps(st.expirations, untilMs(), Date.now(), 999).exps.length;
    if (spread > exps.length) notes.push(`${spread} expirations end in this window; ${exps.length} spread across it are checked.`);
    const noteHtml = notes.length ? `<div class="ox-msg muted ccx-pad-x">${notes.join(' ')}</div>` : '';

    if (st.goal.view === 'ladder') {
      const L = ladderPlan(chains, o);
      if (!L.ok) return `${noteHtml}<div class="ox-msg muted ccx-pad">${esc(L.why)}</div>`;
      const rows = L.rungs
        .map((g) =>
          g.row
            ? `<tr class="${g.short ? 'ccx-short' : ''}"><td>${esc(expShort(g.exp))}<small class="muted"> ${Math.ceil(g.days)}d</small></td><td class="num">$${kTxt(g.row.strike)}<small class="muted ccx-hide-sm"> ${signedPct(g.row.upside, 0)}</small></td><td class="num">${g.n}</td><td class="num ccx-hide-sm">${fmt(g.row.premium)}</td><td class="num up">${money(g.row.total)}</td><td class="num ccx-hide-sm">${money(g.target)}</td><td class="num">${g.row.chance == null ? 'n/a' : pct(g.row.chance, 0)}</td><td>${useBtn(g.row)}</td></tr>`
            : `<tr><td>${esc(expShort(g.exp))}</td><td colspan="7" class="muted">No bids at this date</td></tr>`
        )
        .join('');
      return `${noteHtml}<p class="ccx-say">${L.reaches ? `Split your ${maxN} calls across ${L.rungs.length} dates and collect about <b class="up">${money(L.total)}</b> in all, against a goal of ${money(L.goalTotal)}. Each date gets the highest strike that pays its share, so income arrives in steps and no single date decides everything.` : `A ladder gets to about <b>${money(L.total)}</b> of the ${money(L.goalTotal)} goal. Rows marked in amber fall short even at the nearest strike shown; allow strikes nearer the price or a longer timeframe.`}</p>
        <div class="tbl-wrap"><table class="ccx-tbl"><thead><tr><th>Expires</th><th class="num">Strike</th><th class="num">Calls</th><th class="num ccx-hide-sm">Bid</th><th class="num">Collect</th><th class="num ccx-hide-sm">Share of goal</th><th class="num"><span class="ccx-hide-sm">Chance called</span><span class="ccx-show-sm">Odds</span></th><th></th></tr></thead><tbody>${rows}</tbody></table></div>`;
    }

    const f = findCalls(chains, o);
    if (!f.hits.length) {
      const c = f.closest;
      return `${noteHtml}<div class="ox-msg down ccx-pad">No call reaches ${goalLabel(o, target30)} in this window with your ${maxN} contract${maxN > 1 ? 's' : ''}.${c ? ` The closest: ${maxN} × the $${kTxt(c.strike)} call expiring ${esc(expShort(c.exp))} brings in about ${money(c.maxTotal)} (${fmt((c.maxTotal / c.target) * 100, 0)}% of the goal).` : ''} Try a longer timeframe, allow strikes nearer the price, raise the chance limit or lower the goal.</div>`;
    }
    const top = f.hits[0];
    const list = st.goal.view === 'all' ? f.hits.slice(0, 40) : f.best;
    const sayKind = st.goal.kind === 'month' ? ` That works out to about ${money(top.perMonth)} a month if you keep selling calls like it.` : '';
    const anyMid = list.some((r) => r.src !== 'bid');
    return `${noteHtml}<p class="ccx-say">Top pick: sell <b>${top.n}</b> ${esc(st.ticker)} $${kTxt(top.strike)} call${top.n > 1 ? 's' : ''} expiring ${esc(expShort(top.exp))} at the ${fmt(top.premium)} bid and collect about <b class="up">${money(top.total)}</b>.${sayKind} Shares get called away above $${kTxt(top.strike)} (${signedPct(top.upside)} from today), about a ${top.chance == null ? 'n/a' : pct(top.chance, 0)} chance by the model. ${useBtn(top)}</p>
      <div class="ccx-h">${st.goal.view === 'all' ? `All ${f.hits.length} calls that reach the goal${f.hits.length > 40 ? ' (first 40)' : ''}` : `Best call for each expiration (${f.best.length})`} <span class="muted">ranked by ${esc(RANKS.find((r) => r[0] === st.goal.sort)[1].toLowerCase())}</span></div>
      <div class="tbl-wrap"><table class="ccx-tbl">${resultHead}<tbody>${list.map(resultRow).join('')}</tbody></table></div>
      ${anyMid ? '<div class="ox-msg muted ccx-pad-x">* No bid right now (market may be closed), so this uses the mid or last price.</div>' : ''}`;
  }

  function goalLabel(o, target30) {
    if (st.goal.kind === 'month') return `${money(o.goal.amount)} a month`;
    if (st.goal.kind === 'pct') return `${fmt(o.goal.amount, 2)}% (${money(target30)})`;
    return money(o.goal.amount);
  }

  function goalHtml() {
    const g = st.goal;
    const amt = goalAmount();
    const holding = Math.floor(st.shares / 100) * 100 * (st.price || 0);
    const amtLabel = g.kind === 'pct' ? 'Yield goal (% of the stock)' : g.kind === 'month' ? 'Income per month ($)' : 'Premium goal ($)';
    const hint = g.kind === 'pct' ? `= ${money((amt / 100) * st.shares * st.price)} on ${money(st.shares * st.price)} of stock` : g.kind === 'month' ? 'Scaled to each expiration' : holding ? `${pct(amt / holding, 2)} of the covered stock` : '';
    const sel = (id, items, cur) => `<select id="${id}">${items.map(([v, l]) => `<option value="${v}"${String(cur) === v ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
    const seg = (items, cur) => `<div class="ox-seg" role="group" aria-label="Results view">${items.map(([v, l]) => `<button type="button" data-ccx-gview="${v}" class="${cur === v ? 'on' : ''}" aria-pressed="${cur === v}">${l}</button>`).join('')}</div>`;
    return `<form class="ccx-grid" id="ccxGoalForm" autocomplete="off">
        <label class="ox-f"><span>Shares you own</span><input id="ccxShares" type="number" min="0" step="100" inputmode="numeric" value="${st.shares}" /><small class="ccx-hint">${Math.floor(st.shares / 100)} contract${Math.floor(st.shares / 100) === 1 ? '' : 's'} max</small></label>
        <label class="ox-f"><span>Goal type</span>${sel('ccxKind', [['usd', 'Dollar amount'], ['pct', 'Percent of holding'], ['month', 'Monthly income']], g.kind)}</label>
        <label class="ox-f"><span>${amtLabel}</span><input id="ccxAmt" type="number" min="0" step="${g.kind === 'pct' ? '0.1' : '25'}" inputmode="decimal" value="${g.amount === '' ? amt : esc(g.amount)}" /><small class="ccx-hint">${esc(hint)}</small></label>
        <label class="ox-f"><span>Timeframe</span>${sel('ccxWithin', TIMEFRAMES, g.within)}${g.within === 'date' ? `<input id="ccxDate" type="date" class="ccx-date" value="${esc(g.date)}" min="${new Date(Date.now() + DAY).toISOString().slice(0, 10)}" aria-label="Expire by this date" />` : '<small class="ccx-hint">Expirations ending within</small>'}</label>
        <label class="ox-f"><span>Strikes</span>${sel('ccxOtm', [['1', 'Above the price only'], ['0', 'Any strike']], g.otm ? '1' : '0')}</label>
        <label class="ox-f"><span>Chance called, at most</span>${sel('ccxMaxCh', CHANCES, g.maxChance)}</label>
        <label class="ox-f"><span>Rank by</span>${sel('ccxSort', RANKS, g.sort)}</label>
        <div class="ox-f ccx-go"><span>&nbsp;</span><button type="submit" class="ccx-btn"${st.busy ? ' disabled' : ''}>${st.ran ? 'Refresh' : 'Find calls'}</button></div>
      </form>
      <div class="ccx-bar">${seg([['best', 'Best per date'], ['all', 'All matches'], ['ladder', 'Ladder']], g.view)}</div>
      <div class="ccx-out">${goalResults()}</div>`;
  }

  // ---------- classic ----------
  const clChain = () => (st.cl.exp != null ? st.chains.get(st.cl.exp) : null);
  const clPrice = () => (st.cl.price !== '' && +st.cl.price > 0 ? +st.cl.price : st.price);
  const clExpMs = () => (st.cl.exp != null ? expClose(st.cl.exp) : st.cl.dateIso ? Date.parse(`${st.cl.dateIso}T21:00:00Z`) : Date.now() + 30 * DAY);
  const clDays = () => Math.max(0, (clExpMs() - Date.now()) / DAY);
  const clStrikes = () => {
    const ch = clChain();
    return ch ? [...new Set(ch.calls.map((c) => c.strike))].sort((a, b) => a - b) : [];
  };
  const quote = (k) => {
    const ch = clChain();
    return ch ? ch.calls.find((c) => c.strike === k) || null : null;
  };
  // Solved against the chain's own price (the quotes belong to it), then
  // applied to whatever stock price is in the form. null = no usable IV.
  const clIvRaw = (k) => {
    const ch = clChain();
    if (!ch) return null;
    return chainIvs(ch, ch.price > 0 ? ch.price : st.price, Math.max(clDays(), 0.5) / 365, st.divYield).get(k) ?? null;
  };
  const clIv = (k) => clIvRaw(k) || 0.3;
  const autoPrem = (k) => {
    const q = quote(k);
    const p = sellPrice(q);
    if (p.v > 0) return p;
    const S = clPrice();
    if (!S || !k) return { v: 0, src: 'none' };
    return { v: +bsCall(S, k, Math.max(clDays(), 0.5) / 365, clIv(k), RATE, st.divYield).toFixed(2), src: 'estimate' };
  };

  function snapClassic() {
    if (st.cl.exp == null && st.expirations.length) {
      // Default to about a month out, the classic covered call window.
      const loaded = [...st.chains.keys()].sort((a, b) => a - b);
      st.cl.exp = loaded.find((e) => daysTo(e) >= 21) ?? loaded[loaded.length - 1] ?? null;
    }
    const ks = clStrikes();
    const S = clPrice();
    if (ks.length) {
      if (st.cl.strike == null) st.cl.strike = ks.find((k) => k >= S * 1.05) ?? ks.find((k) => k > S) ?? ks[ks.length - 1];
      else if (!ks.includes(st.cl.strike)) st.cl.strike = ks.reduce((b, k) => (Math.abs(k - st.cl.strike) < Math.abs(b - st.cl.strike) ? k : b), ks[0]);
    } else if (st.cl.strike == null && S) {
      const step = S < 25 ? 1 : S < 100 ? 2.5 : S < 250 ? 5 : 10;
      st.cl.strike = Math.ceil((S * 1.05) / step) * step;
    }
    const maxN = Math.floor(st.shares / 100);
    if (st.cl.contracts == null || st.cl.contracts > maxN) st.cl.contracts = maxN;
    if (st.cl.contracts < 1 && maxN >= 1) st.cl.contracts = 1;
  }

  function classicCalc(k, prem) {
    return coveredCall({ price: clPrice(), shares: st.shares, contracts: st.cl.contracts, strike: k, premium: prem, days: clDays(), basis: st.basis, iv: clIvRaw(k) ?? (clChain() ? null : 0.3), rate: RATE, divYield: st.divYield });
  }

  function classicHtml() {
    snapClassic();
    const S = clPrice();
    if (!S) return `<p class="muted ccx-pad">Enter a stock price to start.</p>`;
    const ch = clChain();
    const loadingExp = st.cl.exp != null && !ch && !st.failed.has(st.cl.exp);
    if (loadingExp && !st.pending.has(st.cl.exp)) {
      const e = st.cl.exp;
      getChain(e).then(
        (d) => {
          if (!d || !d.chain) st.failed.add(e);
          paint();
        },
        () => {
          st.failed.add(e);
          paint();
        }
      );
    }
    const k = st.cl.strike;
    const auto = autoPrem(k);
    const prem = st.cl.premium !== '' && +st.cl.premium >= 0 ? +st.cl.premium : auto.v;
    const r = classicCalc(k, prem);
    const tooFew = r.maxN < 1;
    const days = Math.ceil(clDays());
    const expTxt = new Date(clExpMs()).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' });
    const ks = clStrikes();
    const expCtl = st.expirations.length
      ? `<select id="ccxClExp">${st.expirations
          .filter((e) => daysTo(e) > 0.05)
          .map((e) => `<option value="${e}"${e === st.cl.exp ? ' selected' : ''}>${esc(expShort(e))} · ${Math.ceil(daysTo(e))}d</option>`)
          .join('')}</select>`
      : `<input id="ccxClDate" type="date" value="${esc(st.cl.dateIso || new Date(clExpMs()).toISOString().slice(0, 10))}" min="${new Date().toISOString().slice(0, 10)}" />`;
    const kCtl = ks.length
      ? `<select id="ccxClK">${ks.map((x) => `<option value="${x}"${x === k ? ' selected' : ''}>${kTxt(x)}${x <= S ? ' (in the money)' : ''}</option>`).join('')}</select>`
      : `<input id="ccxClKIn" type="number" min="0" step="0.5" inputmode="decimal" value="${k ?? ''}" />`;
    const nOpts = Array.from({ length: Math.max(1, r.maxN) }, (_, i) => i + 1)
      .map((i) => `<option value="${i}"${i === r.n ? ' selected' : ''}>${i} (${shares$(i * 100)} sh)</option>`)
      .join('');
    const premNote =
      st.cl.premium !== ''
        ? 'Using your premium.'
        : auto.src === 'bid'
          ? `Premium is the current bid, what a market sell order would get${quote(k) && quote(k).ask > 0 ? `; ask is ${fmt(quote(k).ask)}` : ''}.`
          : auto.src === 'estimate'
            ? `${loadingExp ? 'Loading quotes for this date. Until then the' : 'No live quote here, so the'} premium is estimated at ${fmt(clIv(k) * 100, 0)}% volatility. Enter your broker's bid for an exact figure.`
            : `No bid right now (market may be closed), so this uses the ${auto.src} price.`;
    const stat = (kk, v, cls = '', h = '') => `<div class="ox-stat"><div class="k">${kk}</div><div class="v ${cls}">${v}</div>${h ? `<div class="h">${h}</div>` : ''}</div>`;
    const cmp = ks
      .filter((x) => x >= S * 0.97)
      .slice(0, 10)
      .map((x) => {
        const p = x === k ? prem : autoPrem(x).v;
        return { x, p, c: classicCalc(x, p) };
      });
    const entryWord = r.basis != null ? 'your cost' : "today's price";
    return `<form class="ccx-grid" id="ccxClForm" autocomplete="off">
        <label class="ox-f"><span>Stock price</span><input id="ccxClPx" type="number" min="0" step="0.01" inputmode="decimal" placeholder="${fmt(st.price)}" value="${esc(st.cl.price)}" class="${st.cl.price !== '' ? 'ox-edited' : ''}" /></label>
        <label class="ox-f"><span>Your cost per share</span><input id="ccxBasis" type="number" min="0" step="0.01" inputmode="decimal" placeholder="optional" value="${esc(st.basis)}" /></label>
        <label class="ox-f"><span>Shares you own</span><input id="ccxShares" type="number" min="0" step="100" inputmode="numeric" value="${st.shares}" /></label>
        <label class="ox-f"><span>Calls to sell</span><select id="ccxClN"${tooFew ? ' disabled' : ''}>${tooFew ? '<option>0</option>' : nOpts}</select></label>
        <label class="ox-f"><span>Expiration</span>${expCtl}</label>
        <label class="ox-f"><span>Strike</span>${kCtl}</label>
        <label class="ox-f"><span>Premium per share</span><input id="ccxClPrem" type="number" min="0" step="0.01" inputmode="decimal" placeholder="${fmt(auto.v)}" value="${esc(st.cl.premium)}" class="${st.cl.premium !== '' ? 'ox-edited' : ''}" /></label>
      </form>
      <div class="ox-msg muted">${esc(premNote)} Before commissions and fees.</div>
      ${
        tooFew
          ? `<div class="ox-msg down">You need at least 100 shares to sell one covered call.</div>`
          : `<p class="ccx-say">Sell <b>${r.n}</b> ${esc(st.ticker)} $${kTxt(k)} call${r.n > 1 ? 's' : ''} expiring ${esc(expTxt)} (${days}d) and collect <b class="up">${money(r.upfront)}</b> today. If ${esc(st.ticker)} closes above $${fmt(k)} on expiration, ${shares$(r.covered)} shares are sold for ${money(r.proceeds)}, an effective sale price of <b>$${fmt(r.effectiveSale)}</b> a share.${r.uncovered ? ` Your other ${shares$(r.uncovered)} shares stay yours either way.` : ''}</p>
      <div class="ox-stats ccx-stats">
        ${stat('Premium collected', money(r.upfront), 'up', `${fmt(r.premium)} × ${shares$(r.covered)} shares`)}
        ${stat('Static return', pct(r.staticRet, 2), '', `${pct(r.staticAnn)} a year · if not called`)}
        ${stat('Return if called', signedPct(r.calledRet, 2), r.calledRet >= 0 ? 'up' : 'down', `${signedPct(r.calledAnn)} a year · vs today's price`)}
        ${stat('Max profit', signedMoney(r.maxProfit), r.maxProfit >= 0 ? 'up' : 'down', `${signedPct(r.maxProfitPct)} (${signedPct(r.maxProfitAnn)} a year) from ${entryWord}`)}
        ${stat('Breakeven', `$${fmt(r.breakeven)}`, '', r.basis != null ? `$${fmt(r.breakevenBasis)} on your cost` : 'Stock price at expiration')}
        ${stat('Downside protection', pct(r.cushionPct, 2), '', `Premium covers a drop to $${fmt(r.breakeven)}`)}
        ${stat('Upside capped at', `$${fmt(k)}`, '', `${signedPct(r.upsideCapPct)} from today`)}
        ${stat('Chance called away', r.chanceCalled == null ? 'n/a' : pct(r.chanceCalled, 0), '', r.chanceCalled == null ? 'No usable IV in the quotes' : `Delta ${r.delta.toFixed(2)} · IV ${clIvRaw(k) == null ? '30% assumed' : `${fmt(clIvRaw(k) * 100, 0)}%`}`)}
        ${stat('If called, you get', money(r.totalIfCalled), '', `${money(r.proceeds)} for shares + premium`)}
        ${stat('Shares not covered', shares$(r.uncovered), '', r.uncovered ? 'Keep all their upside' : 'Every share is covered')}
      </div>
      ${
        cmp.length > 1
          ? `<div class="ccx-h">Compare strikes for ${esc(expTxt)} <span class="muted">(${r.n} contract${r.n > 1 ? 's' : ''}, tap a row to use it)</span></div>
      <div class="tbl-wrap"><table class="ccx-tbl ccx-cmp">
        <thead><tr><th class="num">Strike</th><th class="num">Bid</th><th class="num">Collect</th><th class="num ccx-hide-sm">Static / yr</th><th class="num">If called</th><th class="num ccx-hide-sm">Upside to strike</th><th class="num ccx-hide-sm">Breakeven</th><th class="num"><span class="ccx-hide-sm">Chance called</span><span class="ccx-show-sm">Odds</span></th></tr></thead>
        <tbody>${cmp
          .map(
            ({ x, p, c }) => `<tr data-ccx-k="${x}" class="${x === k ? 'on' : ''}" tabindex="0">
          <td class="num">$${kTxt(x)}</td><td class="num">${fmt(p)}</td><td class="num up">${money(c.upfront)}</td><td class="num ccx-hide-sm">${pct(c.staticAnn)}</td><td class="num">${signedPct(c.calledRet)}</td><td class="num ccx-hide-sm">${signedPct(c.upsideCapPct)}</td><td class="num ccx-hide-sm">$${fmt(c.breakeven)}</td><td class="num">${c.chanceCalled == null ? 'n/a' : pct(c.chanceCalled, 0)}</td></tr>`
          )
          .join('')}</tbody>
      </table></div>`
          : ''
      }`
      }`;
  }

  // ---------- paint ----------
  function paint() {
    if (!st.ticker && !ownTicker) {
      box.innerHTML = '';
      return;
    }
    const active = document.activeElement;
    const focusId = active && box.contains(active) ? active.id : null;
    const tkRow = ownTicker
      ? `<form class="ccx-tk" id="ccxTkForm" autocomplete="off">
        <label class="ox-f"><span>Ticker</span><div class="ox-join"><input id="ccxTk" type="text" value="${esc(st.tkBusy || st.ticker)}" placeholder="e.g. AAPL" spellcheck="false" autocapitalize="characters" aria-label="Ticker for the covered call calculator" /><button type="submit"${st.tkBusy ? ' disabled' : ''}>${st.tkBusy ? 'Loading…' : 'Load'}</button></div></label>
        <div class="ccx-tk-info">${st.tkErr ? `<span class="down">${esc(st.tkErr)}</span>` : st.ticker && st.price ? `<b><span data-ticker="${esc(st.ticker)}">${esc(st.ticker)}</span></b> ${esc(st.name)} <span class="mono">$${fmt(st.price)}</span>` : '<span class="muted">Type a stock or ETF you own shares of.</span>'}</div>
      </form>`
      : '';
    if (!st.ticker) {
      box.innerHTML = `<div class="card ox-card ccx"><div class="card-h ccx-head"><h3>${esc(title)}</h3></div>${tkRow}<p class="muted ccx-pad">${st.tkBusy ? 'Loading the option chain…' : 'Load a ticker to find covered calls for an income goal, or run the classic covered call numbers.'}</p></div>`;
      if (focusId) box.querySelector(`#${focusId}`)?.focus();
      return;
    }
    const tabs = [
      ['goal', 'Reach a goal'],
      ['classic', 'Classic calculator'],
    ];
    const body = !st.price
      ? `<p class="muted ccx-pad">No price for ${esc(st.ticker)} yet.</p>`
      : st.tab === 'goal'
        ? st.hasChain
          ? goalHtml()
          : `<p class="muted ccx-pad">No listed option chain for ${esc(st.ticker)} right now, so the goal finder has no live quotes to search. The classic calculator still works with your broker's prices.</p>`
        : classicHtml();
    box.innerHTML = `<div class="card ox-card ccx">
      <div class="card-h ccx-head"><h3>${esc(title)}</h3>${ownTicker ? '' : `<span class="muted ccx-sub">${esc(st.ticker)} at $${fmt(st.price)}</span>`}</div>
      ${tkRow}
      <div class="ccx-tabs" role="tablist">${tabs.map(([v, l]) => `<button type="button" role="tab" data-ccx-tab="${v}" aria-selected="${st.tab === v}" class="${st.tab === v ? 'on' : ''}">${l}</button>`).join('')}</div>
      ${body}
      <div class="ox-msg muted ccx-note">Chance called away uses a lognormal model with each call's implied volatility; delta is shown beside it. Shares can also be called away early, most often just before an ex-dividend date, and you keep the premium either way. If the stock falls you still own the shares and only the premium softens the loss. Estimates, not financial advice.</div>
    </div>`;
    if (focusId) {
      const el = box.querySelector(`#${focusId}`);
      if (el) el.focus();
    }
  }

  // ---------- events ----------
  const num = (v) => (String(v).trim() === '' ? '' : String(+v));
  box.addEventListener('submit', (e) => {
    e.preventDefault();
    if (e.target.id === 'ccxGoalForm') runGoal();
    if (e.target.id === 'ccxTkForm') loadTicker(box.querySelector('#ccxTk').value);
  });

  // Loads a ticker's chain, then the expiration about a month out (the usual
  // covered call window) so the classic tab opens on it.
  async function loadTicker(raw) {
    const t = String(raw || '').trim().toUpperCase().replace(/^\$/, '');
    if (!t || st.tkBusy) return;
    if (t === st.ticker && st.price) return paint();
    st.tkBusy = t;
    st.tkErr = '';
    paint();
    try {
      let d = await api(`/api/options/${encodeURIComponent(t)}`);
      if (d.chain && d.expirations && d.expirations.length) {
        const pick = d.expirations.find((e) => daysTo(e) >= 21) ?? d.expirations[d.expirations.length - 1];
        if (pick !== d.expiration) {
          const first = d;
          try {
            d = await api(`/api/options/${encodeURIComponent(t)}?date=${pick}`);
          } catch {
            d = first;
          }
          st.tkBusy = '';
          ctl.setChain({ ...first, symbol: first.symbol || t });
        }
      }
      st.tkBusy = '';
      ctl.setChain({ ...d, symbol: d.symbol || t });
    } catch (e) {
      st.tkBusy = '';
      st.tkErr = `${t}: ${e.message || 'could not load'}`;
      paint();
    }
  }
  box.addEventListener('change', (e) => {
    const el = e.target;
    const id = el.id;
    const g = st.goal;
    if (id === 'ccxTk') return loadTicker(el.value);
    if (id === 'ccxShares') {
      st.shares = Math.max(0, parseInt(el.value, 10) || 0);
      st.cl.contracts = null;
      persist();
    } else if (id === 'ccxBasis') {
      st.basis = el.value !== '' && +el.value > 0 ? num(el.value) : '';
      persist();
    } else if (id === 'ccxKind') {
      g.kind = el.value;
      g.amount = '';
    } else if (id === 'ccxAmt') g.amount = el.value !== '' && +el.value >= 0 ? num(el.value) : '';
    else if (id === 'ccxWithin' || id === 'ccxDate') {
      if (id === 'ccxWithin') g.within = el.value;
      else g.date = el.value;
      if (g.within === 'date' && !g.date) g.date = new Date(Date.now() + 45 * DAY).toISOString().slice(0, 10);
      if (st.ran) return runGoal();
    } else if (id === 'ccxOtm') g.otm = el.value === '1';
    else if (id === 'ccxMaxCh') g.maxChance = el.value;
    else if (id === 'ccxSort') g.sort = el.value;
    else if (id === 'ccxClPx') st.cl.price = el.value !== '' && +el.value > 0 ? num(el.value) : '';
    else if (id === 'ccxClN') st.cl.contracts = parseInt(el.value, 10) || 1;
    else if (id === 'ccxClExp') {
      st.cl.exp = +el.value;
      st.cl.expTouched = true;
      st.cl.premium = '';
    } else if (id === 'ccxClDate') {
      st.cl.dateIso = el.value;
      st.cl.premium = '';
    } else if (id === 'ccxClK' || id === 'ccxClKIn') {
      st.cl.strike = +el.value || null;
      st.cl.premium = '';
    } else if (id === 'ccxClPrem') st.cl.premium = el.value !== '' && +el.value >= 0 ? num(el.value) : '';
    else return;
    paint();
  });
  const pickRow = (tr) => {
    st.cl.strike = +tr.dataset.ccxK;
    st.cl.premium = '';
    paint();
    const el = box.querySelector(`tr[data-ccx-k="${tr.dataset.ccxK}"]`);
    if (el) el.focus({ preventScroll: true });
  };
  box.addEventListener('click', (e) => {
    const tr = e.target.closest('tr[data-ccx-k]');
    if (tr) return pickRow(tr);
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.ccxTab) {
      st.tab = b.dataset.ccxTab;
      return paint();
    }
    if (b.dataset.ccxGview) {
      st.goal.view = b.dataset.ccxGview;
      return paint();
    }
    if (b.dataset.ccxUse) {
      const [exp, k, n] = b.dataset.ccxUse.split('|').map(Number);
      ctl.fill({ expiration: exp, strike: k, contracts: n });
    }
  });
  box.addEventListener('keydown', (e) => {
    const tr = e.target.closest && e.target.closest('tr[data-ccx-k]');
    if (tr && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      pickRow(tr);
    }
  });

  const ctl = {
    // A chain response from /api/options/TICKER (any expiration). A new
    // ticker resets the widget; the same ticker just adds the chain.
    setChain(d) {
      if (!d) return;
      const t = String(d.symbol || ticker || '').toUpperCase();
      if (t !== st.ticker) reset(t);
      st.name = d.name || '';
      if (d.price != null) st.price = +(+d.price).toFixed(2);
      st.divYield = d.dividendYield || 0;
      st.hasChain = !!(d.chain && d.expirations && d.expirations.length);
      if (st.hasChain) {
        st.expirations = d.expirations;
        st.chains.set(d.expiration, d);
        // The classic tab follows the chain being looked at until you pick a date yourself.
        if (!st.cl.expTouched) {
          if (st.cl.exp !== d.expiration) st.cl.premium = '';
          st.cl.exp = d.expiration;
        }
      } else st.expirations = [];
      paint();
    },
    // Put one contract in the classic calculator and bring it into view.
    fill({ expiration, strike, contracts = null }) {
      st.tab = 'classic';
      if (expiration != null) {
        st.cl.exp = +expiration;
        st.cl.expTouched = true;
      }
      st.cl.strike = +strike;
      st.cl.premium = '';
      if (contracts) st.cl.contracts = contracts;
      paint();
      const card = box.querySelector('.ccx');
      if (card && card.scrollIntoView) card.scrollIntoView({ behavior: 'smooth', block: 'start' });
    },
    load: (t) => loadTicker(t),
    get ticker() {
      return st.ticker;
    },
  };
  if (ticker) reset(String(ticker).toUpperCase());
  paint();
  return ctl;
}
