// Market regime board on the options page: SPY, QQQ and SPX read together off
// the option chain, mapped to ES and NQ.
//
// 1. Regime: net dealer gamma exposure (GEX). Positive means dealers are likely
//    long gamma and hedge against moves (absorbing: dips bought, rallies sold).
//    Negative means they hedge with moves (extending: moves run, pullbacks fail).
//    The flip (zero gamma level) is where the net crosses zero.
// 2. Expected move for the day from at the money implied volatility, compared
//    with a normal day for that name (20 day realized volatility).
// 3. Biggest size: strikes with the most exposure, call wall, put wall, and the
//    edge of each cluster (where the size stops).
// 4. Index agreement: two of three agreeing on the regime, or stand aside.
// 5. Building or draining: exposure at each key strike is snapshotted through
//    the session in this browser (localStorage) and compared over time.
// 6. ES and NQ: levels converted with the live futures to index ratio.
//
// Everything is computed in the browser from the same cached option chain
// endpoint the calculator uses, so the Worker does no extra CPU work.
// Assumption, as in every public GEX model: customers sell calls and buy puts,
// so dealers are long calls and short puts. Real dealer positioning is unknown.

import { quiet } from './idle.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const ok = (v) => typeof v === 'number' && isFinite(v);
const DAY = 864e5;
const YEAR_MS = 365 * DAY;
const RATE = 0.04;
const MIN_T = 2 * 3600e3 / YEAR_MS; // floor for contracts in their last hours
const REFRESH_MS = 5 * 60e3;
const SNAP_MS = 5 * 60e3;
const RECENT_MS = 45 * 60e3; // building/draining compares against about 45 minutes ago
const TREND_MIN_MS = 15 * 60e3;

export const INDICES = [
  { id: 'SPY', chain: 'SPY', hist: 'SPY', fut: 'ES', name: 'S&P 500 ETF' },
  { id: 'QQQ', chain: 'QQQ', hist: 'QQQ', fut: 'NQ', name: 'Nasdaq 100 ETF' },
  { id: 'SPX', chain: '^SPX', hist: 'SPX', fut: 'ES', name: 'S&P 500 index' },
];
const FUTS = { ES: 'ES=F', NQ: 'NQ=F' };
export const MAX_CUSTOM = 3;

// Tickers the reader adds to the board. They get their own card, levels and
// plain English read, but never count toward the SPY, QQQ, SPX agreement.
export function cleanCustom(t) {
  const s = String(t || '').trim().toUpperCase().replace(/^\$/, '');
  if (!/^\^?[A-Z][A-Z0-9.\-]{0,9}$/.test(s)) return null;
  if (INDICES.some((x) => x.id === s || x.chain === s)) return null;
  return s;
}
const customIx = (t) => ({ id: t, chain: t, hist: t, fut: null, name: '', custom: true });
const allIx = () => [...INDICES, ...R.custom.map(customIx)];

// ---------- math ----------
const npdf = (x) => Math.exp(-(x * x) / 2) / Math.sqrt(2 * Math.PI);

export function gammaBS(S, K, T, iv, r = RATE) {
  if (!(S > 0 && K > 0 && T > 0 && iv > 0)) return 0;
  const sq = iv * Math.sqrt(T);
  const d1 = (Math.log(S / K) + (r + (iv * iv) / 2) * T) / sq;
  return npdf(d1) / (S * sq);
}

// Options expire at the 4 PM New York close, about 21:00 UTC.
export const expClose = (epochSec) => {
  const d = new Date(epochSec * 1000);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 21, 0, 0);
};

const validIv = (v) => ok(v) && v >= 0.02 && v <= 3;
const median = (a) => {
  if (!a.length) return null;
  const s = [...a].sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

// Flatten chains (one per expiration) into contracts with time and volatility.
// A contract with a broken IV (Yahoo shows 0 or junk on thin quotes) borrows
// the median IV of its expiration.
export function contractsFrom(chains, now = Date.now()) {
  const out = [];
  for (const ch of chains) {
    if (!ch || !ch.expiration) continue;
    const close = expClose(ch.expiration);
    if (close <= now) continue;
    const T = Math.max(MIN_T, (close - now) / YEAR_MS);
    const all = [...(ch.calls || []), ...(ch.puts || [])];
    const med = median(all.map((c) => c.iv).filter(validIv)) || 0.2;
    for (const [list, sign] of [
      [ch.calls || [], 1],
      [ch.puts || [], -1],
    ]) {
      for (const c of list) {
        if (!ok(c.strike) || !(c.oi > 0)) continue;
        out.push({ k: c.strike, T, iv: validIv(c.iv) ? c.iv : med, oi: c.oi, vol: c.vol || 0, sign, exp: ch.expiration });
      }
    }
  }
  return out;
}

// Dollar gamma per 1% move, in dollars: gamma x OI x 100 x S^2 x 1%.
const gex = (c, s) => c.sign * gammaBS(s, c.k, c.T, c.iv) * c.oi * 100 * s * s * 0.01;

export function netAt(contracts, s) {
  let t = 0;
  for (const c of contracts) t += gex(c, s);
  return t;
}

// Per strike exposure at spot, summed over all expirations.
export function strikeTable(contracts, spot) {
  const m = new Map();
  for (const c of contracts) {
    let r = m.get(c.k);
    if (!r) m.set(c.k, (r = { k: c.k, call: 0, put: 0, net: 0, callOI: 0, putOI: 0, vol: 0 }));
    const g = gex(c, spot);
    if (c.sign > 0) {
      r.call += g;
      r.callOI += c.oi;
    } else {
      r.put += g;
      r.putOI += c.oi;
    }
    r.net += g;
    r.vol += c.vol;
  }
  return [...m.values()].sort((a, b) => a.k - b.k);
}

// Zero gamma level: reprice net exposure across hypothetical spots and find
// the crossing nearest to spot. null when the net does not change sign within
// the window (the whole area is one regime).
export function findFlip(contracts, spot, span = 0.07, steps = 112) {
  let prevS = null;
  let prevV = null;
  const hits = [];
  for (let i = 0; i <= steps; i++) {
    const s = spot * (1 - span + (2 * span * i) / steps);
    const v = netAt(contracts, s);
    if (prevV != null && (prevV < 0) !== (v < 0)) hits.push(prevS + ((s - prevS) * Math.abs(prevV)) / (Math.abs(prevV) + Math.abs(v)));
    prevS = s;
    prevV = v;
  }
  if (!hits.length) return null;
  return hits.reduce((b, h) => (Math.abs(h - spot) < Math.abs(b - spot) ? h : b), hits[0]);
}

// Absorbing, extending, or at the flip (too close to call).
export function regimeOf(net, spot, flip, nearPct = 0.25) {
  if (!ok(net)) return 'unknown';
  if (flip != null && Math.abs((spot - flip) / spot) * 100 < nearPct) return 'flip';
  return net >= 0 ? 'absorbing' : 'extending';
}

// The strikes that matter: call wall, put wall, and the largest nodes, each
// with the cluster around it (neighbouring strikes still carrying at least
// `keep` of the node's size, same sign) and the cluster edge facing spot.
export function sizeLevels(rows, spot, { band = 0.05, top = 5, keep = 0.4 } = {}) {
  const near = rows.filter((r) => Math.abs(r.k / spot - 1) <= band);
  if (!near.length) return { callWall: null, putWall: null, nodes: [] };
  const callWall = near.reduce((b, r) => (r.call > b.call ? r : b), near[0]);
  const putWall = near.reduce((b, r) => (r.put < b.put ? r : b), near[0]);
  const byNet = [...near].sort((a, b) => Math.abs(b.net) - Math.abs(a.net));
  const nodes = [];
  const used = new Set();
  for (const n of byNet) {
    if (nodes.length >= top) break;
    if (used.has(n.k) || !n.net) continue;
    const i = near.indexOf(n);
    let lo = i;
    let hi = i;
    const same = (r) => r && !used.has(r.k) && Math.sign(r.net) === Math.sign(n.net) && Math.abs(r.net) >= keep * Math.abs(n.net);
    while (same(near[lo - 1])) lo--;
    while (same(near[hi + 1])) hi++;
    for (let j = lo; j <= hi; j++) used.add(near[j].k);
    const from = near[lo].k;
    const to = near[hi].k;
    const inside = spot >= from && spot <= to;
    const edge = inside ? null : n.k > spot ? from : to;
    nodes.push({ k: n.k, net: n.net, call: n.call, put: n.put, vol: n.vol, oi: n.callOI + n.putOI, from, to, edge, inside, side: inside ? 'at' : n.k > spot ? 'above' : 'below' });
  }
  return { callWall: callWall.call > 0 ? callWall.k : null, putWall: putWall.put < 0 ? putWall.k : null, nodes };
}

// ATM implied volatility of the first expiration at least ~18 hours out (same
// day contracts have unreliable IV), and the nearest ATM straddle.
export function expectedMove(chains, spot, now = Date.now()) {
  const live = chains.filter((c) => c && c.expiration && expClose(c.expiration) > now).sort((a, b) => a.expiration - b.expiration);
  const atm = (ch) => {
    const ks = (ch.calls || []).map((c) => c.strike).filter((k) => (ch.puts || []).some((p) => p.strike === k));
    if (!ks.length) return null;
    const k = ks.reduce((b, x) => (Math.abs(x - spot) < Math.abs(b - spot) ? x : b), ks[0]);
    return { k, c: ch.calls.find((x) => x.strike === k), p: ch.puts.find((x) => x.strike === k) };
  };
  const mid = (o) => (o && o.bid > 0 && o.ask > 0 ? (o.bid + o.ask) / 2 : o && o.last > 0 ? o.last : null);
  let iv = null;
  let ivExp = null;
  for (const ch of live) {
    if (expClose(ch.expiration) - now < 18 * 3600e3) continue;
    const a = atm(ch);
    if (!a) continue;
    const ivs = [a.c && a.c.iv, a.p && a.p.iv].filter(validIv);
    if (ivs.length) {
      iv = ivs.reduce((x, y) => x + y, 0) / ivs.length;
      ivExp = ch.expiration;
      break;
    }
  }
  let straddle = null;
  if (live[0]) {
    const a = atm(live[0]);
    const cm = a && mid(a.c);
    const pm = a && mid(a.p);
    if (cm != null && pm != null) straddle = { exp: live[0].expiration, k: a.k, price: cm + pm };
  }
  const move = iv != null ? spot * iv * Math.sqrt(1 / 252) : null;
  return { iv, ivExp, move, straddle };
}

// A normal day for the name: 20 day realized volatility as a one day move in
// dollars, plus the average high to low range. Daily bars, oldest first.
export function normalDay(bars, n = 20) {
  const b = (bars || []).filter((x) => ok(x.c) && x.c > 0);
  if (b.length < n + 1) return null;
  const tail = b.slice(-(n + 1));
  const rets = [];
  for (let i = 1; i < tail.length; i++) rets.push(Math.log(tail[i].c / tail[i - 1].c));
  const mean = rets.reduce((x, y) => x + y, 0) / rets.length;
  const sd = Math.sqrt(rets.reduce((x, y) => x + (y - mean) ** 2, 0) / (rets.length - 1));
  const last = tail[tail.length - 1].c;
  const ranges = tail.slice(1).map((x) => (ok(x.h) && ok(x.l) ? (x.h - x.l) / x.c : null)).filter(ok);
  return { sd, move: last * sd, rangePct: ranges.length ? (ranges.reduce((x, y) => x + y, 0) / ranges.length) * 100 : null };
}

export function moveRead(ratio) {
  if (!ok(ratio)) return '';
  if (ratio >= 1.25) return 'Priced for a bigger day than normal';
  if (ratio <= 0.8) return 'Priced for a quieter day than normal';
  return 'Priced close to a normal day';
}

// Two of three agreeing on the regime. Anything less is stand aside. With only
// two indices loaded both must agree.
export function agreement(regimes) {
  const live = regimes.filter((r) => r === 'absorbing' || r === 'extending' || r === 'flip');
  if (live.length < 2) return { state: 'unknown', count: 0, of: live.length };
  const a = live.filter((r) => r === 'absorbing').length;
  const e = live.filter((r) => r === 'extending').length;
  const f = live.length - a - e;
  if (a >= 2) return { state: 'absorbing', count: a, of: live.length };
  if (e >= 2) return { state: 'extending', count: e, of: live.length };
  if (f >= 2) return { state: 'flip', count: f, of: live.length };
  return { state: 'disagree', count: Math.max(a, e), of: live.length };
}

// Ratio of a futures price to its index or ETF at the same moment: the latest
// 5 minute bar both series have, else the latest prices.
export function pairRatio(futBars, idxBars, futLast = null, idxLast = null) {
  const f = (futBars || []).filter((b) => ok(b.c));
  const x = (idxBars || []).filter((b) => ok(b.c));
  const byT = new Map(f.map((b) => [b.t, b]));
  for (let i = x.length - 1; i >= Math.max(0, x.length - 400); i--) {
    const m = byT.get(x[i].t);
    if (m) return { ratio: m.c / x[i].c, at: x[i].t, matched: true };
  }
  const fl = futLast ?? (f.length ? f[f.length - 1].c : null);
  const xl = idxLast ?? (x.length ? x[x.length - 1].c : null);
  return fl && xl ? { ratio: fl / xl, at: null, matched: false } : null;
}

// Building, draining or steady: exposure at a strike now against about 45
// minutes ago (or the session's first snapshot when tracking is newer).
export function trendAt(snaps, id, k, now = Date.now()) {
  const pts = (snaps || []).map((s) => ({ t: s.t, v: s.d && s.d[id] && s.d[id].n ? s.d[id].n[k] : undefined })).filter((p) => ok(p.v));
  if (pts.length < 2) return { state: 'tracking' };
  const last = pts[pts.length - 1];
  const first = pts[0];
  if (last.t - first.t < TREND_MIN_MS) return { state: 'tracking', since: first.t };
  let base = first;
  for (const p of pts) if (p.t <= last.t - RECENT_MS) base = p;
  const pct = (a, b) => (Math.abs(b) > 0 ? ((Math.abs(a) - Math.abs(b)) / Math.abs(b)) * 100 : null);
  const recent = pct(last.v, base.v);
  const session = pct(last.v, first.v);
  let state = 'steady';
  if (Math.sign(last.v) !== Math.sign(base.v) && base.v !== 0) state = 'flipped';
  else if (recent >= 8) state = 'building';
  else if (recent <= -8) state = 'draining';
  return { state, recent, session, base: base.t, since: first.t };
}

// ---------- time ----------
const nyParts = (ms) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short', hour12: false }).formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, mins: (+p.hour % 24) * 60 + +p.minute, wd: p.weekday };
};
export function marketOpen(ms = Date.now()) {
  const p = nyParts(ms);
  return !['Sat', 'Sun'].includes(p.wd) && p.mins >= 570 && p.mins < 960;
}
const clock = (ms) => new Date(ms).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });

// ---------- snapshots (this browser only) ----------
const SNAP_KEY = (date) => `rg:snaps:${date}`;
function loadSnaps(now = Date.now()) {
  try {
    return JSON.parse(localStorage.getItem(SNAP_KEY(nyParts(now).date)) || '[]');
  } catch {
    return [];
  }
}
function saveSnap(boards, now = Date.now()) {
  if (!marketOpen(now)) return loadSnaps(now);
  const snaps = loadSnaps(now);
  const last = snaps[snaps.length - 1];
  if (last && now - last.t < SNAP_MS - 20e3) return snaps;
  const d = {};
  for (const b of boards) {
    if (!b.rows) continue;
    const n = {};
    for (const r of b.rows) if (Math.abs(r.k / b.spot - 1) <= 0.04) n[r.k] = Math.round(r.net);
    d[b.id] = { s: b.spot, n };
  }
  snaps.push({ t: now, d });
  try {
    const date = nyParts(now).date;
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const key = localStorage.key(i);
      if (key && key.startsWith('rg:snaps:') && key !== SNAP_KEY(date)) localStorage.removeItem(key);
    }
    localStorage.setItem(SNAP_KEY(date), JSON.stringify(snaps.slice(-120)));
  } catch {}
  return snaps;
}

// ---------- state ----------
const R = {
  loading: false,
  error: '',
  boards: [], // per index
  agree: null,
  ratios: {}, // { SPY: {ratio, fut}, ... }
  futs: {}, // { ES: price, NQ: price }
  at: 0,
  tab: 'SPX',
  open: true,
  snaps: [],
  daily: {}, // cached daily bars per index (loaded once)
  custom: [], // tickers the reader added
  addError: '',
};
let api = null;
let timer = null;
let bound = false;

try {
  const o = localStorage.getItem('rg:open');
  if (o === '0') R.open = false;
  const c = JSON.parse(localStorage.getItem('rg:custom') || '[]');
  if (Array.isArray(c)) R.custom = c.map(cleanCustom).filter(Boolean).slice(0, MAX_CUSTOM);
  const t = localStorage.getItem('rg:tab');
  if (t && allIx().some((x) => x.id === t)) R.tab = t;
} catch {}

async function loadChains(sym, now) {
  const base = await api(`/api/options/${encodeURIComponent(sym)}`);
  if (!base.chain) throw new Error(base.chainError || 'Option chain unavailable');
  const exps = (base.expirations || []).filter((e) => expClose(e) > now && expClose(e) - now < 45 * DAY);
  const pick = exps.slice(0, 4);
  // Plus the next standard monthly (third Friday), which carries the most open interest.
  const monthly = exps.find((e) => {
    const d = new Date(e * 1000);
    return d.getUTCDay() === 5 && d.getUTCDate() >= 15 && d.getUTCDate() <= 21;
  });
  if (monthly && !pick.includes(monthly)) pick.push(monthly);
  const chains = await Promise.all(
    pick.map((e) => (e === base.expiration ? base : api(`/api/options/${encodeURIComponent(sym)}?date=${e}`).catch(() => null)))
  );
  const ok2 = chains.filter((c) => c && c.chain);
  const staleAt = ok2.filter((c) => c.stale && c.at).reduce((m, c) => (m == null || c.at < m ? c.at : m), null);
  return { spot: base.price, chains: ok2, staleAt };
}

async function buildBoard(ix, now) {
  const { spot, chains, staleAt } = await loadChains(ix.chain, now);
  if (!ok(spot) || !chains.length) throw new Error('No usable option chain');
  const contracts = contractsFrom(chains, now);
  if (!contracts.length) throw new Error('No open interest in the chain');
  const rows = strikeTable(contracts, spot);
  const net = rows.reduce((t, r) => t + r.net, 0);
  const flip = findFlip(contracts, spot);
  const em = expectedMove(chains, spot, now);
  const levels = sizeLevels(rows, spot);
  return { id: ix.id, ix, spot, net, flip, regime: regimeOf(net, spot, flip), em, levels, rows, exps: chains.map((c) => c.expiration), staleAt };
}

// Just the answer, for the paper trading simulator: do the three indexes agree
// that dealers absorb or extend moves? Kept 10 minutes, since it takes a dozen
// or so (cached) chain requests.
let lastRead = null;
export function regimeRead(apiFn) {
  if (lastRead && Date.now() - lastRead.at < 10 * 60e3) return lastRead.p;
  if (apiFn) api = api || apiFn;
  const now = Date.now();
  const p = Promise.all(INDICES.map((ix) => buildBoard(ix, now).then((b) => b.regime).catch(() => null))).then((r) => {
    const a = agreement(r.filter(Boolean));
    if (a.state === 'unknown') {
      lastRead = null;
      throw new Error('Index option chains are unavailable');
    }
    return a;
  });
  lastRead = { at: now, p };
  return p;
}

async function loadDaily(ix) {
  if (R.daily[ix.id] && Date.now() - R.daily[ix.id].at < 6 * 3600e3) return R.daily[ix.id].bars;
  const d = await api(`/api/chart/${encodeURIComponent(ix.hist)}?range=3mo`);
  let bars = d.bars || [];
  // Drop today's unfinished bar during the session.
  if (marketOpen() && bars.length && nyParts(bars[bars.length - 1].t * 1000).date === nyParts(Date.now()).date) bars = bars.slice(0, -1);
  R.daily[ix.id] = { at: Date.now(), bars };
  return bars;
}

async function loadRatios() {
  const get = (t) => api(`/api/chart/${encodeURIComponent(t)}?range=1d`).catch(() => null);
  const [es, nq, spx, spy, qqq] = await Promise.all([get(FUTS.ES), get(FUTS.NQ), get('SPX'), get('SPY'), get('QQQ')]);
  const lastC = (d) => (d && d.bars && d.bars.length ? d.bars[d.bars.length - 1].c : null);
  R.futs = { ES: lastC(es), NQ: lastC(nq) };
  const mk = (f, x, fut) => {
    const r = f && x ? pairRatio(f.bars, x.bars) : null;
    return r ? { ...r, fut } : null;
  };
  R.ratios = { SPX: mk(es, spx, 'ES'), SPY: mk(es, spy, 'ES'), QQQ: mk(nq, qqq, 'NQ') };
}

export async function refresh(force = false) {
  if (!api || R.loading) return;
  if (!force && R.at && Date.now() - R.at < REFRESH_MS - 5e3) return;
  R.loading = true;
  R.error = '';
  paint();
  let boards = await loadBoards();
  // Yahoo refuses bursts now and then. Retry the failed boards once before
  // showing an error.
  if (boards.some((b) => b.error)) {
    await new Promise((r) => setTimeout(r, 2500));
    const again = await loadBoards(boards.filter((b) => b.error).map((b) => b.ix));
    boards = boards.map((b) => (b.error ? again.find((x) => x.id === b.id) || b : b));
  }
  const now = Date.now();
  R.boards = boards;
  const live = boards.filter((b) => !b.error);
  if (!live.length) R.error = 'Option chains are unavailable right now. Try again in a few minutes.';
  R.stale = live.some((b) => b.staleAt);
  R.agree = agreement(live.filter((b) => !b.ix.custom).map((b) => b.regime));
  R.snaps = saveSnap(live, now);
  R.at = now;
  R.loading = false;
  paint();
}

async function loadBoards(list = null) {
  const withRatios = !list;
  if (!list) list = allIx();
  const now = Date.now();
  const [boards] = await Promise.all([
    Promise.all(
      list.map(async (ix) => {
        try {
          const b = await buildBoard(ix, now);
          try {
            const nd = normalDay(await loadDaily(ix));
            b.normal = nd;
            b.ratio = nd && b.em.move ? b.em.move / nd.move : null;
          } catch {}
          return b;
        } catch (e) {
          return { id: ix.id, ix, error: e.message || 'Unavailable' };
        }
      })
    ),
    withRatios ? loadRatios().catch(() => {}) : null,
  ]);
  return boards;
}

// ---------- plain English read ----------
// Turns the current numbers into a short explanation plus the setup the
// framework would wait for. Educational, built only from the rules: read the
// regime first, trade toward the biggest size, enter at the edge of a level on
// a pullback or a retest, never on a breakout, stand aside when the indices
// disagree. Returns { tone, headline, points[], plays[] }.
export function plainRead(agree, boards, ratios = {}, snaps = []) {
  const all = (boards || []).filter((b) => b && !b.error);
  const live = all.filter((b) => !(b.ix && b.ix.custom));
  const mine = all.filter((b) => b.ix && b.ix.custom);
  const nf = (v) => (ok(v) ? Number(v).toLocaleString('en-US', { maximumFractionDigits: v > 1000 ? 0 : 2 }) : 'n/a');
  const lvl = (b, k) => {
    const r = ratios[b.id];
    return r && ok(k) ? `${b.id} ${nf(k)} (${r.fut} ${nf(k * r.ratio)})` : `${b.id} ${nf(k)}`;
  };

  // The setup for one name in one regime.
  const playFor = (label, b, st, note = '') => {
    if (!b || !b.levels || !b.levels.nodes.length) return null;
    if (st !== 'absorbing' && st !== 'extending') return `${label}: price is sitting on its flip level, so there is no settled regime. Sit it out until it moves clear of ${b.flip != null ? lvl(b, b.flip) : 'the flip'}.`;
    const nodes = b.levels.nodes;
    const big = nodes.reduce((x, n) => (Math.abs(n.net) > Math.abs(x.net) ? n : x), nodes[0]);
    const tr = trendAt(snaps, b.id, big.k);
    const trTxt = tr.state === 'building' ? ' It is building through the session, so it is more likely to hold.' : tr.state === 'draining' ? ' It is draining through the session, so it is losing pull and whatever sits behind it matters more.' : '';
    if (big.inside) return `${label}: price is sitting inside the biggest size (${lvl(b, big.from)} to ${lvl(b, big.to)}). The middle of a level is where this framework does not enter. Wait for price to leave it and come back to its edge.${trTxt}${note}`;
    const up = big.k > b.spot;
    // The nearest level between price and the big size is where a pullback would be met.
    const behind = nodes.filter((n) => !n.inside && (up ? n.k < b.spot : n.k > b.spot)).sort((x, y) => Math.abs(x.k - b.spot) - Math.abs(y.k - b.spot))[0];
    const dir = up ? 'up toward' : 'down toward';
    const dip = up ? 'pullback' : 'bounce';
    const target = `the biggest size at ${lvl(b, big.k)}`;
    if (st === 'absorbing') {
      return `${label}: the pull is ${dir} ${target}. The setup this framework waits for is a ${dip} into ${behind ? `the edge of the level at ${lvl(b, behind.edge)}` : 'a level on the other side of price'} that holds, then trading ${dir.split(' ')[0]} toward the size. Not a breakout, and not in the middle of a level.${trTxt}${note}`;
    }
    const em = b.em && b.em.move;
    const end = em ? (up ? b.spot - em : b.spot + em) : null;
    return `${label}: the pull is ${dir} ${target}. In a trending market a ${dip} entry tends to get run over, so this framework skips them and waits for a true end of range${end != null ? ` (the far edge of today's expected move is around ${lvl(b, end)})` : ''} or a retest of a level after it breaks. Never chase the breakout itself.${trTxt}${note}`;
  };
  // The one basic action the framework leans toward: calls (long), puts
  // (short) or nothing, plus the condition that has to happen first.
  const actionFor = (label, b, st, reasonNone = '') => {
    const none = (when) => ({ label, act: 'none', when, main: !(b && b.ix && b.ix.custom) });
    if (reasonNone) return none(reasonNone);
    if (!b || !b.levels || !b.levels.nodes.length) return none('No clear size near price.');
    if (st !== 'absorbing' && st !== 'extending') return none(`Sitting on its flip level, no settled regime. Wait until it moves clear of ${b.flip != null ? lvl(b, b.flip) : 'the flip'}.`);
    const nodes = b.levels.nodes;
    const big = nodes.reduce((x, n) => (Math.abs(n.net) > Math.abs(x.net) ? n : x), nodes[0]);
    if (big.inside) return none('Price is inside the biggest size. Wait for it to leave and come back to the edge.');
    const up = big.k > b.spot;
    const act = up ? 'calls' : 'puts';
    const behind = nodes.filter((n) => !n.inside && (up ? n.k < b.spot : n.k > b.spot)).sort((x, y) => Math.abs(x.k - b.spot) - Math.abs(y.k - b.spot))[0];
    const tgt = `toward ${lvl(b, big.k)}`;
    let when;
    let ready = false;
    let entry = null;
    if (st === 'absorbing') {
      const at = behind && Math.abs(b.spot - behind.edge) / b.spot < 0.0015;
      ready = !!at;
      entry = behind ? lvl(b, behind.edge) : null;
      when = at
        ? `Price is at the entry edge (${lvl(b, behind.edge)}) now. Only if it holds there, ${tgt}.`
        : `Not yet. Wait for a ${up ? 'pullback' : 'bounce'} into ${behind ? lvl(b, behind.edge) : 'a level'} that holds, aiming ${tgt}. Do not chase.`;
    } else {
      const em = b.em && b.em.move;
      entry = em ? `about ${lvl(b, up ? b.spot - em : b.spot + em)} (end of today's range)` : null;
      when = `Not yet. Trending, so skip ${up ? 'pullbacks' : 'bounces'}: wait for the end of the range or a retest of a level after it breaks, aiming ${tgt}. Never the breakout itself.`;
    }
    return { label, act, when, weak: b.regime !== st, ready, entry, target: lvl(b, big.k), regime: st, main: !(b.ix && b.ix.custom) };
  };
  const regWord = (r) => (r === 'flip' ? 'at the flip' : r === 'absorbing' ? 'calm (absorbing)' : r === 'extending' ? 'trending (extending)' : r);
  // Your own tickers: read on their own regime, whatever the indices say.
  const own = mine.map((b) => playFor(`${b.id} (its own read: ${regWord(b.regime)})`, b, b.regime)).filter(Boolean);
  const ownActs = mine.map((b) => actionFor(b.id, b, b.regime));
  const pick = (ids) => ids.map((id) => live.find((b) => b.id === id)).find(Boolean);
  // The rows that lead: SPY (else SPX) for the S&P 500 and QQQ for the
  // Nasdaq 100, each read on its own levels. ES and NQ only appear in brackets.
  const futs = [pick(['SPY', 'SPX']), pick(['QQQ'])].filter(Boolean).map((b) => [b.id, b]);

  if (!agree || agree.state === 'unknown' || !live.length) return { tone: 'muted', headline: own.length ? 'Not enough index data for a market read yet.' : 'Not enough data for a read yet.', points: [], plays: [], own, actions: ownActs };

  const out = { tone: 'warn', headline: '', points: [], plays: [], own, actions: [] };
  const st = agree.state;
  if (st === 'disagree' || st === 'flip') {
    out.headline = st === 'flip' ? 'No clear environment: sit this one out for now.' : 'The indices disagree: sit this one out for now.';
    out.points.push(
      st === 'flip'
        ? 'Most of the indices are sitting right on their flip level, so the market has not decided between calm and trending. A small move could switch it either way.'
        : 'SPY, QQQ and SPX are not in the same kind of market. When they disagree, this framework does nothing and waits for at least two of them to line up.'
    );
    out.plays.push('Wait. Check back after the next refresh or after a decent move, and act only once two of the three agree.');
    const why = st === 'flip' ? 'No settled regime across the indices. Wait.' : 'The indices disagree. Wait until two of three line up.';
    out.actions = [...futs.map(([id]) => ({ ...actionFor(id, null, st, why), main: true })), ...ownActs];
    return out;
  }
  out.tone = st === 'absorbing' ? 'up' : 'down';
  out.headline =
    st === 'absorbing'
      ? 'Calm, back and forth market: moves tend to get pushed back.'
      : 'Trending market: moves tend to keep going.';
  out.points.push(
    st === 'absorbing'
      ? 'Big option dealers are positioned so that their hedging buys when price drops and sells when it rises. That cushions moves, so price tends to grind and dips often get bought.'
      : 'Big option dealers are positioned so that their hedging sells when price drops and buys when it rises. That adds fuel to moves, so a move can run further than expected and pullbacks often do not hold.'
  );

  // One read per index row: SPY (else SPX) and QQQ.
  for (const [fut, b] of futs) {
    out.actions.push(actionFor(fut, b, st));
    const note = b.regime !== st ? ` Note: ${b.id} on its own reads ${b.regime === 'flip' ? 'at the flip' : b.regime}, so this side has less backing.` : '';
    const p = playFor(fut, b, st, note);
    if (p) out.plays.push(p);
  }

  const ratios2 = live.map((b) => b.ratio).filter(ok);
  if (ratios2.length) {
    const avg = ratios2.reduce((x, y) => x + y, 0) / ratios2.length;
    if (avg >= 1.25) out.points.push(`Options are pricing a bigger day than normal (about ${avg.toFixed(1)}x a usual day). Expect wider swings, so levels can get overshot before they hold.`);
    else if (avg <= 0.8) out.points.push(`Options are pricing a quieter day than normal (about ${avg.toFixed(1)}x a usual day). Expect smaller moves, so targets sit closer.`);
    else out.points.push('Options are pricing roughly a normal sized day.');
  }
  out.actions.push(...ownActs);
  return out;
}

// ---------- traffic light ----------
// One color per action so the answer reads at a glance. Green is calls,
// red is puts, yellow is sit out. A solid light means price is at the entry
// level now; an outlined light means the side is known but the entry is not
// there yet, so the answer for right now is still "wait".
export function verdictFor(a) {
  if (!a || a.act === 'none') return { color: 'yellow', solid: true, title: 'Sit out', sub: a ? a.when : '' };
  const side = a.act === 'calls' ? 'Calls' : 'Puts';
  const color = a.act === 'calls' ? 'green' : 'red';
  if (a.weak) return { color: 'yellow', solid: true, title: 'Sit out', sub: `It leans ${side.toLowerCase()}, but this index on its own does not agree with the other two. ${a.when}` };
  if (a.ready) return { color, solid: true, title: `${side} now`, sub: a.when };
  return { color, solid: false, title: `${side}, but wait`, sub: a.when };
}

// The headline light for the index rows (SPY and QQQ together). Your own
// tickers never drive it.
export function overallVerdict(actions, regime = null) {
  const fut = (actions || []).filter((a) => a.main);
  const vs = fut.map((a) => ({ a, v: verdictFor(a) }));
  const big = regime === 'extending' ? ' Trending days have swung about twice as much as calm days in the backtest, so expect bigger moves both ways.' : '';
  if (!vs.length) return { color: 'yellow', solid: true, title: 'Sit out', sub: 'Not enough data for a read yet.' };
  const colors = new Set(vs.filter((x) => x.v.color !== 'yellow').map((x) => x.v.color));
  if (!colors.size) return { color: 'yellow', solid: true, title: 'Sit out', sub: `Nothing lines up right now. ${vs[0].v.sub}`.trim() };
  if (colors.size > 1) return { color: 'yellow', solid: true, title: 'Sit out', sub: `Mixed: ${vs.map((x) => `${x.a.label} leans ${x.a.act}`).join(', ')}. When the two disagree there is no clear trade.` };
  const color = [...colors][0];
  const side = color === 'green' ? 'Calls' : 'Puts';
  const now = vs.filter((x) => x.v.color === color && x.v.solid).map((x) => x.a.label);
  const later = vs.filter((x) => x.v.color === color && !x.v.solid).map((x) => x.a.label);
  if (now.length) return { color, solid: true, title: `${side} now on ${now.join(' and ')}`, sub: `Price is at the entry level. Only if it holds there.${big}` };
  const waits = vs.filter((x) => x.v.color === color && !x.v.solid && x.a.entry).map((x) => `${x.a.entry.startsWith(`${x.a.label} `) ? '' : `${x.a.label}: `}${x.a.entry}`);
  return { color, solid: false, title: `${side}, but wait (${later.join(' and ')})`, sub: `The side is ${side.toLowerCase()}, but price is not at the entry yet, so for right now the answer is wait.${waits.length ? ` Entry to wait for: ${waits.join('; ')}.` : ''}${big}` };
}

// ---------- view ----------
const fmt = (v, d = 2) => (ok(v) ? Number(v).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }) : 'n/a');
const strikeFmt = (k) => String(+Number(k).toFixed(2));
const bn = (v) => {
  if (!ok(v)) return 'n/a';
  const a = Math.abs(v);
  const s = v < 0 ? '-' : '+';
  if (a >= 1e9) return `${s}$${(a / 1e9).toFixed(2)}B`;
  if (a >= 1e6) return `${s}$${(a / 1e6).toFixed(0)}M`;
  if (a >= 1e3) return `${s}$${(a / 1e3).toFixed(0)}K`;
  return `${s}$${Math.round(a)}`;
};
const pct = (v, d = 2) => (ok(v) ? `${v > 0 ? '+' : ''}${v.toFixed(d)}%` : 'n/a');

const REG = {
  absorbing: { label: 'Absorbing', cls: 'up', line: 'Net gamma positive. Dealer hedging leans against moves: dips tend to get bought, rallies sold, price grinds.' },
  extending: { label: 'Extending', cls: 'down', line: 'Net gamma negative. Dealer hedging leans with moves: moves tend to run further both ways and pullbacks hold less often.' },
  flip: { label: 'At the flip', cls: 'warn', line: 'Price is sitting on the zero gamma level, so the regime can switch on a small move.' },
  unknown: { label: 'Unknown', cls: 'muted', line: '' },
};

// A level in futures points: the ratio is approximate.
function futLevel(id, k) {
  const r = R.ratios[id];
  return r && ok(k) ? `${r.fut} ${fmt(k * r.ratio, 2)}` : '';
}

function agreeHtml() {
  const a = R.agree;
  if (!a || a.state === 'unknown') return '';
  const live = R.boards.filter((b) => !b.error && !b.ix.custom);
  const names = live.map((b) => `${b.id} ${REG[b.regime].label.toLowerCase()}`).join(', ');
  if (a.state === 'flip') {
    return `<div class="rg-agree warn"><b>${a.count === a.of ? `All ${a.of}` : `${a.count} of ${a.of}`} at the flip: no settled regime, stand aside.</b> ${esc(names)}.</div>`;
  }
  if (a.state === 'disagree') {
    return `<div class="rg-agree warn"><b>Indices disagree: stand aside.</b> ${esc(names)}. When the three do not line up the board gives no clear environment.</div>`;
  }
  const r = REG[a.state];
  const word = a.count === a.of ? `All ${a.of} agree` : `${a.count} of ${a.of} agree`;
  const missing = INDICES.length - live.length;
  return `<div class="rg-agree ${r.cls}"><b>${word}: ${r.label.toLowerCase()}.</b> ${esc(names)}.${missing ? ` <span class="muted">${missing} index unavailable, reading the rest.</span>` : ''}</div>`;
}

function addHtml() {
  const full = R.custom.length >= MAX_CUSTOM;
  return `<form class="rg-add" id="rgAddForm" autocomplete="off">
    <label for="rgAddInput">Add your own ticker</label>
    <div class="ox-join"><input id="rgAddInput" type="text" placeholder="${full ? `Up to ${MAX_CUSTOM}, remove one first` : 'e.g. NVDA, TSLA, IWM'}" spellcheck="false"${full ? ' disabled' : ''} /><button type="submit"${full ? ' disabled' : ''}>Add</button></div>
    <span class="muted">Gets its own card, levels and read. Saved in this browser. Not part of the index agreement.</span>
    ${R.addError ? `<span class="down">${esc(R.addError)}</span>` : ''}
  </form>`;
}

function saveCustom() {
  try {
    localStorage.setItem('rg:custom', JSON.stringify(R.custom));
  } catch {}
}

export function addCustom(raw) {
  const t = cleanCustom(raw);
  R.addError = '';
  if (!t) R.addError = INDICES.some((x) => x.id === String(raw || '').trim().toUpperCase()) ? 'That one is already on the board.' : 'That does not look like a ticker symbol.';
  else if (R.custom.includes(t)) R.addError = `${t} is already on the board.`;
  else if (R.custom.length >= MAX_CUSTOM) R.addError = `Up to ${MAX_CUSTOM} of your own tickers. Remove one first.`;
  if (R.addError) return false;
  R.custom.push(t);
  saveCustom();
  R.tab = t;
  return true;
}

export function removeCustom(t) {
  R.custom = R.custom.filter((x) => x !== t);
  R.boards = R.boards.filter((b) => b.id !== t);
  if (R.tab === t) R.tab = 'SPX';
  saveCustom();
}

// ---------- backtest and track record ----------
// The proxy backtest is fixed text (scripts/regime_backtest.py reproduces it).
// The track record comes from the server's daily log (/api/regime/track).
const PROXY_HTML = `
  <h5>1. Proxy backtest, S&amp;P 500, May 2011 to Dec 2026 (3,935 days)</h5>
  <p class="muted">There is no free history of the option chains this board reads, so its exact rules cannot be replayed. The closest free history is SqueezeMetrics' daily S&amp;P 500 dealer gamma estimate, the same idea computed by them. It tests the regime part only, on daily closes. Each day's gamma is used to judge the next day, so nothing looks ahead.</p>
  <table class="rg-bt"><thead><tr><th>What the board assumes</th><th>What happened next day</th><th>Verdict</th></tr></thead><tbody>
    <tr><td>Trending (negative gamma) days move more</td><td>Average move 1.55% vs 0.64% on calm days; daily range 2.28% vs 0.99%</td><td class="rg-ok">Held up, strongly</td></tr>
    <tr><td>In a trending market moves keep going</td><td>The opposite: after a trending day the next day reversed more often than usual (correlation -0.23, calm days -0.05)</td><td class="rg-no">Not supported</td></tr>
    <tr><td>Buy dips only in a calm market</td><td>After a 0.5%+ drop: calm +0.12% next day (57% up, worst -5.9%); trending +0.22% (53% up, worst -9.5%). About the same per unit of risk, but trending swings were twice as big. Since 2021 trending dips lost a little (-0.04%).</td><td class="rg-mid">Mixed: it is about risk, not direction</td></tr>
    <tr><td>Sell rallies in a calm market</td><td>After a 0.5%+ rise, shorting the next day averaged about zero (48% right)</td><td class="rg-no">No edge</td></tr>
  </tbody></table>
  <p><b>Plain reading:</b> the board is good at telling you how big the day is likely to be. It has not shown it can tell you which way. Treat red or green as the side the framework would take, not as a proven edge, and use the regime mainly to size down on trending days.</p>
  <p class="muted">Not tested, because the history does not exist for free: the levels (biggest size, walls, edges), building or draining, the 2 of 3 index vote (only S&amp;P 500 history), intraday entries and the 15 minute data delay. That is what the daily log below is for.</p>`;

let track = null;
async function loadTrack() {
  if (track && (track.loading || Date.now() - track.at < 30 * 60e3)) return;
  track = { loading: true, at: Date.now() };
  try {
    track = { at: Date.now(), d: await api('/api/regime/track') };
  } catch (e) {
    track = { at: Date.now(), error: e.message || 'Could not load the track record.' };
  }
  paint();
}

function trackLogHtml() {
  if (!track || track.loading) return '<p class="muted">Loading the track record…</p>';
  if (track.error) return `<p class="muted">${esc(track.error)}</p>`;
  const d = track.d;
  if (!d.logged) return '<p class="muted">Nothing logged yet. The server reads the board every weekday at about 10:45 AM New York time and scores it against the close, starting the next market day.</p>';
  const rate = (r, n) => (n ? `${Math.round((100 * r) / n)}%` : 'n/a');
  const line = (l) => {
    const L = d.leans[l];
    const U = d.upShare[l];
    if (!L || !L.n) return `<li><b>${l}:</b> no calls or puts yet.</li>`;
    return `<li><b>${l}:</b> ${L.n} leans (${L.calls} calls, ${L.puts} puts), right by the close ${rate(L.right, L.n)}. Baseline: the index closed up from the same moment on ${rate(U.up, U.n)} of days, which is what always saying calls would score.</li>`;
  };
  const mv = (x) => (x && x.n ? `${x.avgMove.toFixed(2)}% (${x.n} days)` : 'n/a');
  const rows = (d.recent || [])
    .map((r) => `<tr><td class="mono">${esc(r.day)}</td><td><span class="rg-light ${esc(r.color || 'yellow')}${r.solid ? '' : ' wait'}">${esc(r.title || 'n/a')}</span></td><td>${esc(r.regime || 'n/a')}</td><td class="mono">${esc(r.a || '-')} / ${esc(r.b || '-')}</td><td class="mono ${r.spy > 0 ? 'up' : r.spy < 0 ? 'down' : ''}">${r.spy == null ? 'n/a' : `${r.spy > 0 ? '+' : ''}${r.spy.toFixed(2)}%`}</td><td class="mono ${r.qqq > 0 ? 'up' : r.qqq < 0 ? 'down' : ''}">${r.qqq == null ? 'n/a' : `${r.qqq > 0 ? '+' : ''}${r.qqq.toFixed(2)}%`}</td></tr>`)
    .join('');
  const few = d.days < 60 ? `<p class="rg-few">Only ${d.days} scored day${d.days === 1 ? '' : 's'} so far. Anything under about 60 days is mostly luck either way, so do not read much into these numbers yet.</p>` : '';
  return `<p class="muted">Logged since ${esc(d.since)}: ${d.logged} days, ${d.days} scored${d.pending ? `, ${d.pending} waiting for the close` : ''}. Each call is the board read at about 10:45 AM New York time, scored against that day's close. A lean counts as right if the index closed on its side of the price at the time of the call (a simpler test than the real entry rules).</p>
    ${few}
    <ul class="rg-bt-list">${(Object.keys(d.upShare || {}).length ? Object.keys(d.upShare) : ['SPY', 'QQQ']).map(line).join('')}
      <li><b>Solid lights (at the entry):</b> ${d.ready.n ? `${d.ready.n} calls, right ${rate(d.ready.right, d.ready.n)}` : 'none yet'}.</li>
      <li><b>Move from the call to the close:</b> calm days ${mv(d.regime.absorbing)}, trending days ${mv(d.regime.extending)}. Sit out days ${mv(d.sitOut)}, other days ${mv(d.inPlay)}.</li></ul>
    ${rows ? `<div class="tbl-wrap"><table class="rg-tbl rg-hist"><thead><tr><th>Day</th><th>Light</th><th>Regime</th><th>SPY / QQQ</th><th>SPY to close</th><th>QQQ to close</th></tr></thead><tbody>${rows}</tbody></table></div>` : ''}`;
}

function trackHtml() {
  return `<details class="rg-how rg-track"${R.trackOpen ? ' open' : ''}><summary data-rg="track">Has this worked? Backtest and live track record</summary>
    ${PROXY_HTML}
    <h5>2. Live track record of this board</h5>
    ${R.trackOpen ? trackLogHtml() : ''}
  </details>`;
}

function bannerHtml() {
  if (!R.agree || !R.boards.some((b) => !b.error)) return '';
  const p = plainRead(R.agree, R.boards, R.ratios, R.snaps);
  const v = overallVerdict(p.actions, R.agree.state);
  const icon = v.color === 'green' ? '\u25B2' : v.color === 'red' ? '\u25BC' : '\u25A0';
  return `<div class="rg-banner ${v.color}${v.solid ? '' : ' wait'}" role="status"><span class="rg-banner-i" aria-hidden="true">${icon}</span><div><div class="rg-banner-t">${esc(v.title)}</div><div class="rg-banner-s">${esc(v.sub)}</div></div></div>`;
}

function plainHtml() {
  const p = plainRead(R.agree, R.boards, R.ratios, R.snaps);
  if (!p.headline) return '';
  const acts = (p.actions || [])
    .map((a) => {
      const v = verdictFor(a);
      return `<div class="rg-act"><span class="rg-act-l mono">${esc(a.label)}</span><span class="rg-light ${v.color}${v.solid ? '' : ' wait'}">${esc(v.title)}</span><span class="rg-act-when">${esc(v.sub)}</span></div>`;
    })
    .join('');
  return `<div class="rg-plain tone-${p.tone}">
    <div class="rg-plain-top"><h4>In plain English</h4><button type="button" class="rg-explain" data-rg="explain">What is all this? Explain it simply</button></div>
    ${acts ? `<div class="rg-acts"><div class="rg-acts-h">Each market</div>${acts}<p class="muted rg-acts-note">Green is calls (long), red is puts (short), yellow is sit out. A solid color means price is at the entry level now; an outlined color means the side is known but price is not there yet, so wait. The framework never enters in the middle of a level or on a breakout. A rules based read of delayed data, not a recommendation.</p></div>` : ''}
    <p class="rg-plain-h"><b>${esc(p.headline)}</b></p>
    ${p.points.map((x) => `<p>${esc(x)}</p>`).join('')}
    ${p.plays.length ? `<h5>What a good setup would look like</h5><ul>${p.plays.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
    ${p.own && p.own.length ? `<h5>Your tickers</h5><ul>${p.own.map((x) => `<li>${esc(x)}</li>`).join('')}</ul><p class="muted rg-own-note">Your tickers are read on their own option chain and do not count toward the index agreement. A single stock can sit in a different regime from the market.</p>` : ''}
    <details class="rg-gloss"><summary>Quick glossary</summary><dl>
      <dt>Regime</dt><dd>What kind of market it is right now: calm and back and forth (absorbing) or trending (extending). Read this first, it changes everything else.</dd>
      <dt>Gamma flip</dt><dd>The price where the market switches between calm and trending. Above it usually calm, below it usually trending.</dd>
      <dt>Call wall and put wall</dt><dd>The strikes with the most call or put exposure. They often act as a ceiling (call wall) or floor (put wall).</dd>
      <dt>Biggest size</dt><dd>Prices where the most option exposure sits. Price tends to get pulled toward them. Trade toward them, not away.</dd>
      <dt>Edge of a level</dt><dd>Where that size stops on the side facing price. The framework enters there on a pullback or a retest, never in the middle and never on a breakout.</dd>
      <dt>Building or draining</dt><dd>Whether the exposure on a level is growing or shrinking during the day. Building levels tend to hold; draining ones tend to give way.</dd>
      <dt>Expected move</dt><dd>How far options think the index will move today. Compared with a normal day, it tells you whether to expect a big or small day.</dd>
      <dt>2 of 3 agree</dt><dd>SPY, QQQ and SPX read together. Two in the same regime is a green light to use the read; disagreement means do nothing.</dd>
    </dl></details>
    <p class="rg-plain-note muted">Educational only, built from the numbers above. Not advice or a trade call; delayed data and assumptions about dealer positions can be wrong.</p>
  </div>`;
}

function cardHtml(b) {
  if (b.error) {
    return `<div class="rg-ix"><div class="rg-ix-h"><b>${esc(b.id)}</b><span class="muted">${esc(b.ix.name)}</span>${b.ix.custom ? `<button class="rg-x" data-rg-del="${esc(b.id)}" title="Remove ${esc(b.id)}" aria-label="Remove ${esc(b.id)}">&times;</button>` : ''}</div><p class="muted">Unavailable: ${esc(b.error)}${b.ix.custom ? '. Check the symbol has listed options.' : ''}</p></div>`;
  }
  const r = REG[b.regime];
  const flipTxt = b.flip != null
    ? `${strikeFmt(b.flip.toFixed(b.spot > 1000 ? 0 : 2))} <span class="muted">(spot ${b.spot >= b.flip ? 'above' : 'below'} by ${fmt(Math.abs((b.spot / b.flip - 1) * 100), 2)}%)</span>`
    : `<span class="muted">none within 7%, the whole area is ${b.net >= 0 ? 'positive' : 'negative'}</span>`;
  const em = b.em.move;
  const lv = b.levels;
  const fl = (k) => {
    const f = futLevel(b.id, k);
    return f ? `<small class="rg-fut">${f}</small>` : '';
  };
  return `<div class="rg-ix">
    <div class="rg-ix-h"><b>${esc(b.id)}</b><span class="muted">${fmt(b.spot)}</span><span class="rg-badge ${r.cls}">${r.label}</span>${b.ix.custom ? `<button class="rg-x" data-rg-del="${esc(b.id)}" title="Remove ${esc(b.id)}" aria-label="Remove ${esc(b.id)}">&times;</button>` : ''}</div>
    <p class="rg-line">${r.line}</p>
    <dl class="rg-dl">
      <dt>Net gamma</dt><dd class="mono ${b.net >= 0 ? 'up' : 'down'}">${bn(b.net)} <span class="muted">per 1% move</span></dd>
      <dt>Gamma flip</dt><dd class="mono">${flipTxt}${b.flip != null ? fl(b.flip) : ''}</dd>
      <dt>Expected move</dt><dd class="mono">${em ? `&plusmn;${fmt(em)} (${fmt((em / b.spot) * 100, 2)}%)` : 'n/a'}${em ? `<small class="muted">${fmt(b.spot - em)} to ${fmt(b.spot + em)}${R.ratios[b.id] ? `, ${futLevel(b.id, b.spot - em)} to ${fmt((b.spot + em) * R.ratios[b.id].ratio)}` : ''}</small>` : ''}</dd>
      <dt>Vs a normal day</dt><dd class="mono">${ok(b.ratio) ? `<b>${fmt(b.ratio, 2)}x</b> <span class="muted rg-sans">${moveRead(b.ratio)}</span>` : 'n/a'}${b.normal ? `<small class="muted">20 day realized &plusmn;${fmt(b.normal.move)}, avg range ${fmt(b.normal.rangePct, 2)}%</small>` : ''}</dd>
      <dt>Call wall</dt><dd class="mono">${lv.callWall != null ? strikeFmt(lv.callWall) : 'n/a'}${fl(lv.callWall)}</dd>
      <dt>Put wall</dt><dd class="mono">${lv.putWall != null ? strikeFmt(lv.putWall) : 'n/a'}${fl(lv.putWall)}</dd>
    </dl>
  </div>`;
}

const TREND = {
  building: { label: 'Building', cls: 'up' },
  draining: { label: 'Draining', cls: 'down' },
  steady: { label: 'Steady', cls: 'muted' },
  flipped: { label: 'Flipped sign', cls: 'warn' },
  tracking: { label: 'Tracking', cls: 'muted' },
};

function levelsHtml() {
  const b = R.boards.find((x) => x.id === R.tab && !x.error) || R.boards.find((x) => !x.error);
  if (!b) return '';
  const tabs = allIx().map((ix) => {
    const bb = R.boards.find((x) => x.id === ix.id);
    const dis = !bb || bb.error;
    return `<button class="rg-tab${ix.id === b.id ? ' on' : ''}" data-rg-tab="${ix.id}"${dis ? ' disabled' : ''}>${ix.id}</button>`;
  }).join('');
  const nodes = [...b.levels.nodes].sort((x, y) => y.k - x.k);
  const max = Math.max(...nodes.map((n) => Math.abs(n.net)), 1);
  const open = marketOpen();
  const rows = nodes
    .map((n) => {
      const tags = [];
      if (n.k === b.levels.callWall) tags.push('call wall');
      if (n.k === b.levels.putWall) tags.push('put wall');
      const tr = trendAt(R.snaps, b.id, n.k);
      const t = TREND[tr.state];
      const trTxt = tr.state === 'tracking' ? (open ? 'Tracking' : 'Market closed') : `${t.label} ${ok(tr.recent) ? `<small>${pct(tr.recent, 0)} since ${clock(tr.base)}</small>` : ''}`;
      const edge = n.inside ? '<span class="warn">price inside</span>' : `${strikeFmt(n.edge)}${futLevel(b.id, n.edge) ? `<small class="rg-fut">${futLevel(b.id, n.edge)}</small>` : ''}`;
      const volOi = n.oi > 0 ? (n.vol / n.oi) : null;
      return `<tr class="${n.side === 'at' ? 'rg-here' : ''}">
        <td class="mono"><b>${strikeFmt(n.k)}</b>${tags.length ? `<small class="muted">${tags.join(', ')}</small>` : ''}</td>
        <td class="mono">${futLevel(b.id, n.k) || '<span class="muted">n/a</span>'}</td>
        <td class="mono ${n.net >= 0 ? 'up' : 'down'}"><div class="rg-bar"><i class="${n.net >= 0 ? 'p' : 'n'}" style="width:${Math.max(4, (Math.abs(n.net) / max) * 100).toFixed(0)}%"></i></div>${bn(n.net)}</td>
        <td class="mono">${n.from === n.to ? strikeFmt(n.from) : `${strikeFmt(n.from)} to ${strikeFmt(n.to)}`}</td>
        <td class="mono">${edge}</td>
        <td class="${tr.state === 'tracking' ? 'muted' : t.cls}">${trTxt}</td>
        <td class="mono rg-hide-sm">${ok(volOi) ? fmt(volOi, 2) : 'n/a'}</td>
      </tr>`;
    });
  const above = nodes.filter((n) => n.k > b.spot).length;
  const priceRow = `<tr class="rg-price"><td class="mono" colspan="7">Price ${fmt(b.spot)}${futLevel(b.id, b.spot) ? ` <span class="muted">(${futLevel(b.id, b.spot)})</span>` : ''}</td></tr>`;
  const body = [...rows];
  if (body.length && !nodes.some((n) => n.inside)) body.splice(above, 0, priceRow);
  const snapsFor = R.snaps.filter((s) => s.d && s.d[b.id]);
  const trackNote = open
    ? snapsFor.length
      ? `Exposure snapshots in this browser since ${clock(snapsFor[0].t)} (${snapsFor.length} so far, one every 5 minutes while the page is open).`
      : 'Exposure snapshots start now, one every 5 minutes while the page is open.'
    : 'Market closed. Building and draining is tracked during the 9:30 AM to 4 PM New York session while this page is open.';
  return `<div class="rg-levels">
    <div class="rg-levels-h"><b>Biggest size</b><div class="rg-tabs">${tabs}</div></div>
    <div class="tbl-wrap"><table class="rg-tbl">
      <thead><tr><th>Strike</th><th>${b.ix.fut ? `${b.ix.fut} approx` : 'Futures'}</th><th>Net gamma</th><th>Cluster</th><th>Edge toward price</th><th>Through the session</th><th class="rg-hide-sm">Vol / OI</th></tr></thead>
      <tbody>${body.join('') || '<tr><td colspan="7" class="muted">No size within 5% of price.</td></tr>'}</tbody>
    </table></div>
    <p class="rg-foot muted">Spot ${fmt(b.spot)}. Largest exposure nodes within 5% of price, highest strike first. The cluster is the run of neighbouring strikes still carrying at least 40% of the node's size; the edge is where that size stops on the side facing price. ${trackNote} Building or draining compares exposure now with about 45 minutes ago (8% or more either way). Vol / OI is today's volume against overnight open interest at that strike.</p>
  </div>`;
}

function bodyHtml() {
  if (R.loading && !R.boards.length) return `<div class="loading"><div class="spinner"></div>Reading ${esc(['SPY', 'QQQ', 'SPX', ...R.custom].join(', '))} option chains…</div>`;
  if (R.error && !R.boards.some((b) => !b.error)) return `<p class="down">${esc(R.error)}</p><button class="ox-btn" data-rg="refresh">Try again</button>`;
  const r = R.ratios;
  const ratioTxt = ['SPX', 'SPY', 'QQQ']
    .map((id) => (r[id] ? `${r[id].fut}/${id} ${fmt(r[id].ratio, id === 'SPX' ? 4 : 3)}${r[id].matched ? '' : ' (last prices)'}` : null))
    .filter(Boolean)
    .join(', ');
  return `${bannerHtml()}
    ${agreeHtml()}
    <div class="rg-grid">${R.boards.map(cardHtml).join('')}</div>
    ${addHtml()}
    ${plainHtml()}
    ${levelsHtml()}
    ${trackHtml()}
    <div class="rg-meta muted">
      <span>Updated ${R.at ? clock(R.at) : 'n/a'}${R.loading ? ', refreshing…' : ''}.${R.stale ? ' Yahoo did not answer, so some chains are the last saved copy.' : ''} Refreshes every 5 minutes while you are on this page.</span>
      <button class="ox-btn" data-rg="refresh"${R.loading ? ' disabled' : ''}>Refresh</button>
    </div>
    <details class="rg-how"><summary>How this is read and what it cannot see</summary>
      <ul>
        <li><b>Regime first.</b> Absorbing (net gamma positive): moves tend to get faded and price grinds. Extending (net gamma negative): moves tend to keep going and pullbacks hold less often. At the flip: price is within 0.25% of the zero gamma level, so neither read is settled.</li>
        <li><b>Expected move</b> is one standard deviation for one trading day from at the money implied volatility of the nearest expiration at least a day out. The ratio compares it with 20 day realized volatility, so above 1x means the day is priced to move more than a normal day for that name.</li>
        <li><b>Index agreement.</b> Two of three (SPY, QQQ, SPX) on the same regime counts as agreement; anything else is shown as stand aside.</li>
        <li><b>Through the session.</b> Open interest is set overnight, but the exposure sitting on a strike changes all day as price, time and volatility move. A level whose exposure keeps rising is marked building, one that keeps falling is draining. Tracking runs in this browser only, so it starts when you open the page.</li>
        <li><b>ES and NQ</b> levels multiply the strike by the futures to index ratio at the latest 5 minute bar both trade (${esc(ratioTxt || 'not available right now')}). Treat them as approximate: the basis moves and the quotes are delayed.</li>
        <li><b>Limits.</b> Free option data is delayed about 15 minutes and open interest updates once a day. Nobody outside the dealers knows their real positions: this uses the standard assumption that dealers are long calls and short puts. Expirations used: the next four plus the next monthly, within 45 days. Descriptive only, not a trade call or advice.</li>
      </ul>
    </details>`;
}

// The no jargon explainer, opened from a small button as a modal.
const EXPLAIN = `
  <h3>The whole idea, no jargon</h3>
  <h4>Who moves the price</h4>
  <p>When people buy and sell options (bets on a stock going up or down), there is a big middleman on the other side of each bet. Think of a bookie. The bookie does not want to take sides, so all day long they buy or sell the actual stock to stay balanced. Those balancing trades are huge, and they push the price around.</p>
  <h4>The two moods</h4>
  <p>Depending on what bets are out there, the bookie's balancing works one of two ways:</p>
  <ul>
    <li><b>Calm (absorbing):</b> they buy when price drops and sell when it rises. That acts like a shock absorber, so price bounces back and forth in a range. In this mood, buying a dip usually works.</li>
    <li><b>Trending (extending):</b> they sell when price drops and buy when it rises. That adds fuel, so moves keep going. Buying a dip here usually gets you run over, because the drop keeps dropping.</li>
  </ul>
  <p>The <b>flip</b> is the price where the mood switches. Above it is usually calm, below it is usually trending.</p>
  <h4>How big a day</h4>
  <p>The <b>expected move</b> is how far the option market thinks price will travel today. The board compares it with an ordinary day, so 1.4x means people are bracing for a bigger day than usual.</p>
  <h4>The magnets</h4>
  <p>Some prices have a lot of bets piled on them (the <b>biggest size</b>). Price tends to get pulled toward those prices and to stall when it reaches them. The <b>call wall</b> often acts like a ceiling and the <b>put wall</b> like a floor. The <b>edge</b> is where that pile of bets starts. The method says to get in at the edge, not in the middle of the pile.</p>
  <h4>Getting stronger or weaker</h4>
  <p>During the day the board watches whether the pile at each magnet is growing (more likely to hold) or shrinking (likely to give way).</p>
  <h4>Three markets voting</h4>
  <p>It checks SPY, QQQ and SPX, three versions of the stock market. If at least two are in the same mood, it trusts the read. If they disagree, the answer is to do nothing.</p>
  <h4>SPY and QQQ first, ES and NQ in brackets</h4>
  <p>The answer is given for SPY (the S&amp;P 500) and QQQ (the Nasdaq 100, mostly big tech), with prices from their own option chains, so they match the options you trade. ES and NQ are the futures versions of the same two markets, shown in brackets for futures traders. Same direction, different price numbers.</p>
  <h4>What the colors mean</h4>
  <ul>
    <li><b>Green:</b> calls (long). The magnet is above price, so the side is up.</li>
    <li><b>Red:</b> puts (short). The magnet is below price, so the side is down.</li>
    <li><b>Yellow:</b> sit out. The markets disagree or nothing is clear.</li>
  </ul>
  <p>A <b>solid</b> green or red means price is at the entry level right now. An <b>outlined</b> one means the side is known but price is not there yet, so for now the answer is wait. The method never jumps in on a breakout.</p>
  <h4>Has it worked?</h4>
  <p>The backtest (open "Has this worked?" on the board) found the mood is good at predicting how big the day will be, but not which way it goes. So use green and red as the side the method would take, not as a sure thing.</p>
  <h4>The honest catch</h4>
  <p>Nobody can see the bookie's real book. The board assumes the usual setup, and the free data is about 15 minutes late. Treat it as a weather forecast, not a guarantee, and not advice.</p>`;

function explainDialog() {
  return `<dialog class="rg-dlg" id="rgExplain" aria-labelledby="rgExplainT"><div class="rg-dlg-in"><button type="button" class="rg-dlg-x" data-rg="explain-close" aria-label="Close">&times;</button>${EXPLAIN.replace('<h3>', '<h3 id="rgExplainT">')}<div class="rg-dlg-f"><button type="button" class="ox-btn" data-rg="explain-close">Got it</button></div></div></dialog>`;
}

export function regimeHtml() {
  return `<section class="card rg" id="rgBoard"><details${R.open ? ' open' : ''}><summary class="rg-sum" data-rg="toggle"><span><h3 class="rg-title">Market regime board</h3> <span class="muted">SPY, QQQ and SPX off the option chain, with ES and NQ in brackets, plus your own tickers</span></span></summary><div class="rg-body" id="rgBody">${bodyHtml()}</div></details>${explainDialog()}</section>`;
}

function paint() {
  const el = typeof document !== 'undefined' && document.getElementById('rgBody');
  if (el) el.innerHTML = bodyHtml();
}

// Start (or keep) the board on the options page. apiFn is the app's fetch helper.
export function startRegime(apiFn) {
  api = apiFn;
  if (!bound && typeof document !== 'undefined') {
    document.addEventListener('click', (e) => {
      const t = e.target.closest && e.target.closest('[data-rg],[data-rg-tab],[data-rg-del]');
      if (!t || !document.getElementById('rgBoard')) return;
      if (t.dataset.rgDel) {
        removeCustom(t.dataset.rgDel);
        paint();
      } else if (t.dataset.rgTab) {
        R.tab = t.dataset.rgTab;
        try {
          localStorage.setItem('rg:tab', R.tab);
        } catch {}
        paint();
      } else if (t.dataset.rg === 'explain') {
        const d = document.getElementById('rgExplain');
        if (d && d.showModal && !d.open) d.showModal();
      } else if (t.dataset.rg === 'explain-close') {
        const d = document.getElementById('rgExplain');
        if (d && d.open) d.close();
      } else if (t.dataset.rg === 'track') {
        // The click lands before the details element toggles itself.
        R.trackOpen = !t.parentElement.open;
        if (R.trackOpen) loadTrack();
      } else if (t.dataset.rg === 'refresh') refresh(true);
      else if (t.dataset.rg === 'toggle') {
        // The click lands before the details element toggles itself.
        R.open = !t.parentElement.open;
        try {
          localStorage.setItem('rg:open', R.open ? '1' : '0');
        } catch {}
        if (R.open && !R.at) refresh();
      }
    });
    document.addEventListener('click', (e) => {
      if (e.target && e.target.id === 'rgExplain') e.target.close();
    });
    document.addEventListener('submit', (e) => {
      if (!e.target || e.target.id !== 'rgAddForm') return;
      e.preventDefault();
      const input = document.getElementById('rgAddInput');
      if (addCustom(input && input.value)) refresh(true);
      else paint();
      const again = document.getElementById('rgAddInput');
      if (again) again.focus();
    });
    window.addEventListener('mk-active', () => document.getElementById('rgBoard') && R.open && refresh());
    bound = true;
  }
  if (!timer) {
    timer = setInterval(() => {
      if (!document.getElementById('rgBoard')) {
        clearInterval(timer);
        timer = null;
        return;
      }
      if (R.open && !quiet()) refresh();
    }, 60e3);
  }
  if (R.open) refresh();
}
