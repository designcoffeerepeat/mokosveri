// Forward log and track record for the market regime board (public/regime.js).
//
// There is no free history of SPY, QQQ and SPX option chains, so the board's
// exact rules cannot be replayed on the past. Instead the server reads the
// board every weekday at about 10:45 AM New York time, with the page's own
// functions, and saves what it said. Each run of the 2 minute cron does one
// step (one index, then the final call), so no single run fetches more than a
// handful of chains. regimeTrack() scores the saved calls against what the
// indexes did by the close.
import { optionChain } from './sources/options.js';
import { priceHistory } from './sources/history.js';
import { INDICES, expClose, contractsFrom, strikeTable, findFlip, regimeOf, sizeLevels, expectedMove, agreement, plainRead, overallVerdict } from '../public/regime.js';

const DAY = 864e5;
export const LOG_HOUR = 10;
export const LOG_MINUTES = [41, 43, 45, 47, 49];
const CALL = 'CALL';
const nyParts = (ms) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', hour: 'numeric', hourCycle: 'h23', weekday: 'short' }).formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, hour: +p.hour, wd: p.weekday };
};
export const nyDay = (ms) => nyParts(ms).day;

export function isRegimeLogTime(ms) {
  const p = nyParts(ms);
  return !['Sat', 'Sun'].includes(p.wd) && p.hour === LOG_HOUR && LOG_MINUTES.includes(new Date(ms).getUTCMinutes());
}

// The same expirations the page reads: the next four plus the next monthly.
async function chainsFor(env, sym, now) {
  const base = await optionChain(env, sym);
  if (!base.chain) throw new Error(base.chainError || 'Option chain unavailable');
  const exps = (base.expirations || []).filter((e) => expClose(e) > now && expClose(e) - now < 45 * DAY);
  const pick = exps.slice(0, 4);
  const monthly = exps.find((e) => {
    const d = new Date(e * 1000);
    return d.getUTCDay() === 5 && d.getUTCDate() >= 15 && d.getUTCDate() <= 21;
  });
  if (monthly && !pick.includes(monthly)) pick.push(monthly);
  const chains = [];
  for (const e of pick) {
    if (e === base.expiration) chains.push(base);
    else {
      try {
        const c = await optionChain(env, sym, String(e));
        if (c && c.chain) chains.push(c);
      } catch {}
    }
  }
  return { spot: base.price, chains };
}

// One index, boiled down to what the call needs. Far strikes (beyond 12%)
// carry almost no gamma inside the flip search window, so they are dropped
// to keep the run short.
export function summarize(id, spot, chains, now = Date.now()) {
  const contracts = contractsFrom(chains, now).filter((c) => Math.abs(c.k / spot - 1) <= 0.12);
  if (!contracts.length) throw new Error('No open interest in the chain');
  const rows = strikeTable(contracts, spot);
  const net = rows.reduce((t, r) => t + r.net, 0);
  const flip = findFlip(contracts, spot, 0.07, 56);
  const em = expectedMove(chains, spot, now);
  const levels = sizeLevels(rows, spot);
  return { id, spot, net: Math.round(net), flip, regime: regimeOf(net, spot, flip), em: { move: em.move }, levels };
}

// The final call from the saved index rows, using the page's own rules.
export function finalCall(rows) {
  const boards = rows.filter((r) => r && !r.error);
  const agree = agreement(boards.map((b) => b.regime));
  const p = plainRead(agree, boards, {}, []);
  const has = (id) => boards.some((b) => b.id === id);
  const src = { ES: has('SPX') ? 'SPX' : 'SPY', NQ: 'QQQ' };
  const actions = (p.actions || []).map((a) => ({ label: a.label, act: a.act, ready: !!a.ready, weak: !!a.weak, entry: a.entry || null, target: a.target || null, src: src[a.label] || a.label }));
  return { agree, verdict: overallVerdict(p.actions, agree.state), actions, spots: Object.fromEntries(boards.map((b) => [b.id, b.spot])), regimes: Object.fromEntries(boards.map((b) => [b.id, b.regime])) };
}

async function put(env, day, id, data, now) {
  await env.DB.prepare('INSERT OR REPLACE INTO regime_log (day, id, at, data) VALUES (?, ?, ?, ?)').bind(day, id, now, JSON.stringify(data)).run();
}

// One step per cron run: the next index not yet saved today, else the call.
export async function regimeLogStep(env, now = Date.now()) {
  const day = nyDay(now);
  const have = await env.DB.prepare('SELECT id, data FROM regime_log WHERE day = ?').bind(day).all();
  const got = new Map((have.results || []).map((r) => [r.id, JSON.parse(r.data)]));
  if (got.has(CALL)) return { day, done: true };
  const next = INDICES.find((ix) => !got.has(ix.id));
  if (next) {
    try {
      const { spot, chains } = await chainsFor(env, next.chain, now);
      if (!(spot > 0) || !chains.length) throw new Error('No usable option chain');
      // A holiday: the quote is from an earlier session, so nothing is logged.
      const quoteDay = chains[0].quoteTime ? nyDay(chains[0].quoteTime * 1000) : day;
      if (quoteDay !== day) {
        await put(env, day, next.id, { id: next.id, error: 'Market closed' }, now);
        return { day, id: next.id, closed: true };
      }
      const s = summarize(next.id, spot, chains, now);
      await put(env, day, next.id, s, now);
      return { day, id: next.id, regime: s.regime };
    } catch (e) {
      await put(env, day, next.id, { id: next.id, error: String(e && e.message ? e.message : e) }, now);
      return { day, id: next.id, error: true };
    }
  }
  const rows = INDICES.map((ix) => got.get(ix.id));
  if (rows.every((r) => r && r.error)) {
    await put(env, day, CALL, { skipped: rows[0].error }, now);
    return { day, skipped: true };
  }
  const call = finalCall(rows);
  await put(env, day, CALL, call, now);
  return { day, verdict: call.verdict.title };
}

// ---------- scoring ----------
const pct = (a, b) => (a > 0 && b > 0 ? (b / a - 1) * 100 : null);
const avg = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);

// days: [{ day, call, rows }], closes: { SPY: { 'YYYY-MM-DD': close } }.
// A lean is right when the index closed that day on its side of the price it
// was logged at. The baseline is the share of the same days that closed up
// from that price (what always leaning calls would have scored).
export function scoreCalls(days, closes) {
  const out = { days: 0, pending: 0, leans: {}, ready: { n: 0, right: 0 }, upShare: {}, regime: {}, sitOut: { n: 0, moves: [] }, inPlay: { n: 0, moves: [] }, recent: [] };
  const lab = (l) => (out.leans[l] = out.leans[l] || { n: 0, right: 0, calls: 0, puts: 0 });
  const up = (l) => (out.upShare[l] = out.upShare[l] || { n: 0, up: 0 });
  for (const d of days) {
    const c = d.call;
    if (!c || c.skipped || !c.actions) continue;
    const fut = c.actions.filter((a) => a.label === 'ES' || a.label === 'NQ');
    const moved = {};
    for (const id of Object.keys(c.spots || {})) {
      const close = closes[id] && closes[id][d.day];
      moved[id] = close != null ? pct(c.spots[id], close) : null;
    }
    if (Object.values(moved).every((m) => m == null)) {
      out.pending++;
      continue;
    }
    out.days++;
    for (const a of fut) {
      const m = moved[a.src];
      if (m == null) continue;
      const u = up(a.label);
      u.n++;
      if (m > 0) u.up++;
      if (a.act === 'calls' || a.act === 'puts') {
        const L = lab(a.label);
        L.n++;
        L[a.act]++;
        const right = a.act === 'calls' ? m > 0 : m < 0;
        if (right) L.right++;
        if (a.ready && !a.weak) {
          out.ready.n++;
          if (right) out.ready.right++;
        }
      }
    }
    const spx = moved.SPX ?? moved.SPY;
    if (spx != null) {
      const st = c.agree && c.agree.state;
      if (st) {
        const r = (out.regime[st] = out.regime[st] || { n: 0, moves: [] });
        r.n++;
        r.moves.push(Math.abs(spx));
      }
      const bucket = c.verdict && c.verdict.color === 'yellow' ? out.sitOut : out.inPlay;
      bucket.n++;
      bucket.moves.push(Math.abs(spx));
    }
    out.recent.push({ day: d.day, color: c.verdict && c.verdict.color, solid: c.verdict && c.verdict.solid, title: c.verdict && c.verdict.title, regime: c.agree && c.agree.state, es: (fut.find((a) => a.label === 'ES') || {}).act || null, nq: (fut.find((a) => a.label === 'NQ') || {}).act || null, spx: moved.SPX ?? moved.SPY ?? null, qqq: moved.QQQ ?? null });
  }
  for (const r of Object.values(out.regime)) {
    r.avgMove = avg(r.moves);
    delete r.moves;
  }
  for (const b of [out.sitOut, out.inPlay]) {
    b.avgMove = avg(b.moves);
    delete b.moves;
  }
  out.recent = out.recent.slice(-20).reverse();
  return out;
}

const barDay = (t) => nyDay(t * 1000);

export async function regimeTrack(env) {
  const res = await env.DB.prepare("SELECT day, id, data FROM regime_log WHERE day >= ? ORDER BY day").bind(nyDay(Date.now() - 400 * DAY)).all();
  const byDay = new Map();
  for (const r of res.results || []) {
    const d = byDay.get(r.day) || { day: r.day, rows: {} };
    d.rows[r.id] = JSON.parse(r.data);
    byDay.set(r.day, d);
  }
  const days = [...byDay.values()].map((d) => ({ day: d.day, call: d.rows[CALL] || null }));
  const closes = {};
  const today = nyDay(Date.now());
  for (const t of ['SPY', 'QQQ', 'SPX']) {
    closes[t] = {};
    try {
      const h = await priceHistory(env, t, '1y');
      for (const b of h.bars || []) {
        const day = barDay(b.t);
        // Today's bar is not a close until the session ends.
        if (day === today && nyParts(Date.now()).hour < 16) continue;
        closes[t][day] = b.c;
      }
    } catch {}
  }
  const s = scoreCalls(days, closes);
  return { since: days.length ? days[0].day : null, logged: days.filter((d) => d.call && !d.call.skipped).length, ...s, at: Date.now() };
}
