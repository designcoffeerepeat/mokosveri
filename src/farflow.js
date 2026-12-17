// Months-out options flow for one ticker (YOLO page). Reads a few option
// expirations roughly 2 to 9 months away and reports:
//  - put/call by volume (what traded today) and by open interest (bets still open),
//  - very unusual contracts: today's volume many times the open interest with
//    real money behind it, which usually means new positions being opened.
// Pure shaping in farFlowFrom so tests can run it offline; farFlow fetches.
import { settle, cached } from './util.js';
import { optionChain } from './sources/options.js';
import { findUnusual, sideHint } from './unusual.js';

const DAY = 864e5;
export const FAR_MIN_DAYS = 45;
export const FAR_MAX_DAYS = 300;
const TARGETS = [60, 120, 200];
// "Very high" unusual for far dates: volume at least 3x open interest, 300+
// contracts and $250k+ of premium on one contract.
export const FAR_RULES = { minVolume: 300, minRatio: 3, minPremium: 250_000, minPrice: 0.05, maxItmPct: 15 };

const ok = (x) => typeof x === 'number' && isFinite(x);
const r2 = (x) => (ok(x) ? Math.round(x * 100) / 100 : null);
const daysTo = (exp, now) => (exp * 1000 - now) / DAY;

export function pickFarExpirations(exps, now = Date.now(), targets = TARGETS) {
  const usable = (exps || []).filter((e) => {
    const d = daysTo(e, now);
    return d >= FAR_MIN_DAYS && d <= FAR_MAX_DAYS;
  });
  const out = [];
  for (const t of targets) {
    let best = null;
    for (const e of usable) if (best == null || Math.abs(daysTo(e, now) - t) < Math.abs(daysTo(best, now) - t)) best = e;
    if (best != null && !out.includes(best)) out.push(best);
  }
  return out.sort((a, b) => a - b);
}

// Calls bought near the ask (or with no clear side) lean up; calls sold at the
// bid lean down. Puts the other way round.
export function leanOf(h) {
  const side = h.side !== undefined ? h.side : sideHint(h);
  if (h.type === 'C') return side === 'bid' ? 'down' : 'up';
  return side === 'bid' ? 'up' : 'down';
}

export function farFlowFrom(chains, now = Date.now()) {
  const list = (chains || []).filter((c) => c && c.chain !== false && (c.calls || []).length);
  if (!list.length) return { available: false };
  let cv = 0;
  let pv = 0;
  let coi = 0;
  let poi = 0;
  const exps = [];
  const hits = [];
  for (const ch of list) {
    const sum = (arr, k) => arr.reduce((s, c) => s + (ok(c[k]) ? c[k] : 0), 0);
    const e = { cv: sum(ch.calls, 'vol'), pv: sum(ch.puts || [], 'vol'), coi: sum(ch.calls, 'oi'), poi: sum(ch.puts || [], 'oi') };
    cv += e.cv;
    pv += e.pv;
    coi += e.coi;
    poi += e.poi;
    exps.push({
      exp: ch.expiration ? new Date(ch.expiration * 1000).toISOString().slice(0, 10) : null,
      dte: ch.expiration ? Math.max(0, Math.round(daysTo(ch.expiration, now))) : null,
      putCallVolume: e.cv ? r2(e.pv / e.cv) : null,
      putCallOi: e.coi ? r2(e.poi / e.coi) : null,
    });
    hits.push(...findUnusual(ch, now, FAR_RULES));
  }
  const orders = hits
    .sort((a, b) => b.premium - a.premium)
    .map((h) => ({ type: h.type, strike: h.strike, exp: h.exp ? new Date(h.exp * 1000).toISOString().slice(0, 10) : null, dte: h.dte, volume: h.volume, oi: h.oi, ratio: h.ratio, premium: h.premium, otmPct: h.otmPct, lean: leanOf(h) }));
  const upPremium = orders.filter((o) => o.lean === 'up').reduce((s, o) => s + o.premium, 0);
  const downPremium = orders.filter((o) => o.lean === 'down').reduce((s, o) => s + o.premium, 0);
  return {
    available: true,
    stale: list.some((c) => c.stale),
    expirations: exps,
    putCallVolume: cv ? r2(pv / cv) : null,
    putCallOi: coi ? r2(poi / coi) : null,
    orders: orders.slice(0, 8),
    unusualCount: orders.length,
    upPremium: Math.round(upPremium),
    downPremium: Math.round(downPremium),
  };
}

async function gather(env, ticker) {
  const now = Date.now();
  const base = await optionChain(env, ticker);
  if (!base.chain) return { ticker, available: false };
  const pick = pickFarExpirations(base.expirations, now);
  if (!pick.length) return { ticker, available: false };
  const chains = await Promise.all(pick.map((e) => settle(optionChain(env, ticker, String(e))).then((r) => (r.ok && r.value.chain ? r.value : null))));
  return { ticker, ...farFlowFrom(chains, now) };
}

export async function farFlow(env, ticker) {
  return cached(env, `farflow:v1:${ticker}`, 1800, () => gather(env, ticker));
}
