// Track record for the pick lists (Breakout watch on the home page, and Under
// the radar). Every build logs its picks to D1 (table breakout_picks,
// migrations 0007 and 0009, one `list` per page) as "spells": a spell opens the day a stock
// first makes the list and stays open while it keeps reappearing. Each spell is
// scored later on what the stock did 5 and 20 trading days after it was first
// picked, against SPY over the same days, and whether it actually closed above
// its breakout line. The summary is what lets the home page say whether the
// list has been worth anything, and whether the reliability grade means
// anything, instead of asking anyone to take it on faith.
import { chart } from './sources/yahoo.js';
import { pool } from './util.js';
import { dayStatements } from './winners.js';

// A gap of up to this many calendar days (a weekend, a holiday, a day it
// dipped off the list) still counts as the same spell.
const SPELL_GAP_DAYS = 5;
const EVAL_PER_RUN = 20; // price histories per evaluation run (plus SPY)
export const MIN_SAMPLE = 30; // picks needed before the summary claims anything

export const nyDay = (ms = Date.now()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms));
const addDays = (day, n) => new Date(Date.parse(`${day}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const isWeekday = (day) => ![0, 6].includes(new Date(`${day}T12:00:00Z`).getUTCDay());

// Open spells (stocks on the list recently), keyed by ticker.
export async function openSpells(env, today = nyDay(), list = 'breakout') {
  if (!env.DB) return new Map();
  try {
    const { results } = await env.DB.prepare('SELECT id, ticker, first_day, last_day, days_seen, entry_px, entry_spy FROM breakout_picks WHERE list = ? AND last_day >= ? ORDER BY id DESC').bind(list, addDays(today, -SPELL_GAP_DAYS)).all();
    const m = new Map();
    for (const r of results || []) if (!m.has(r.ticker)) m.set(r.ticker, r);
    return m;
  } catch {
    return new Map();
  }
}

// Record this build's picks: extend a stock's open spell or start a new one,
// and mark the day in pick_days.
export async function logPicks(env, picks, spyPx, spells, today = nyDay(), list = 'breakout') {
  if (!env.DB || !picks.length) return;
  // Also the day by day record behind Lasting winners (src/winners.js).
  const stmts = dayStatements(env, picks, today, list);
  for (const p of picks) {
    const s = spells.get(p.ticker);
    if (s) {
      if (s.last_day === today) continue;
      stmts.push(env.DB.prepare('UPDATE breakout_picks SET last_day = ?, days_seen = days_seen + ? WHERE id = ?').bind(today, isWeekday(today) ? 1 : 0, s.id));
    } else {
      stmts.push(
        env.DB.prepare('INSERT INTO breakout_picks (list, ticker, first_day, last_day, days_seen, entry_px, entry_spy, trigger_px, score, grade) VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?, ?)').bind(
          list, p.ticker, today, today, p.price, spyPx ?? null, p.trigger ?? null, p.score ?? null, (p.reliability && p.reliability.grade) || null,
        ),
      );
    }
  }
  if (stmts.length) await env.DB.batch(stmts);
}

// Forward results for one spell from daily bars (stock and SPY). Returns the
// fields to store; r20/s20/broke/done only once 20 trading days have passed.
export function spellOutcome(row, bars, spyBars) {
  const day = (b) => nyDay(b.t * 1000);
  const fwd = bars.filter((b) => day(b) > row.first_day);
  const spy = new Map((spyBars || []).map((b) => [day(b), b.c]));
  const pct = (a, b) => (a != null && b ? +((a / b - 1) * 100).toFixed(2) : null);
  const out = {};
  if (fwd.length >= 5) {
    out.r5 = pct(fwd[4].c, row.entry_px);
    out.s5 = pct(spy.get(day(fwd[4])), row.entry_spy);
  }
  if (row.trigger_px && fwd.slice(0, 20).some((b) => b.c > row.trigger_px)) out.broke = 1;
  if (fwd.length >= 20) {
    out.r20 = pct(fwd[19].c, row.entry_px);
    out.s20 = pct(spy.get(day(fwd[19])), row.entry_spy);
    if (out.broke == null) out.broke = 0;
    out.done = 1;
  }
  return out;
}

// Score spells that are old enough. Runs on its own (cron slot or the track
// endpoint) so its price fetches get a fresh subrequest budget.
export async function evalPicks(env, today = nyDay()) {
  if (!env.DB) return { evaluated: 0 };
  const { results } = await env.DB.prepare('SELECT * FROM breakout_picks WHERE done = 0 AND first_day <= ? ORDER BY (r5 IS NULL) DESC, first_day LIMIT ?').bind(addDays(today, -7), EVAL_PER_RUN).all();
  const rows = results || [];
  if (!rows.length) return { evaluated: 0 };
  const spy = await chart(env, 'SPY', '6mo').catch(() => null);
  let evaluated = 0;
  const stmts = [];
  await pool(rows, 5, async (row) => {
    const px = await chart(env, row.ticker, '6mo').catch(() => null);
    const stale = row.first_day < addDays(today, -60);
    if (!px || !px.bars.length) {
      if (stale) stmts.push(env.DB.prepare('UPDATE breakout_picks SET done = 1 WHERE id = ?').bind(row.id));
      return;
    }
    const o = spellOutcome(row, px.bars, spy && spy.bars);
    if (stale) o.done = 1;
    const keys = Object.keys(o);
    if (!keys.length) return;
    evaluated++;
    stmts.push(env.DB.prepare(`UPDATE breakout_picks SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).bind(...keys.map((k) => o[k]), row.id));
  });
  if (stmts.length) await env.DB.batch(stmts);
  return { evaluated, checked: rows.length };
}

// Aggregate stats for one horizon (5 or 20 trading days).
export function horizonStats(rows, h) {
  const rs = rows.filter((r) => r[`r${h}`] != null && r[`s${h}`] != null);
  if (!rs.length) return { n: 0 };
  const avg = (f) => +(rs.reduce((a, r) => a + f(r), 0) / rs.length).toFixed(2);
  const med = (() => {
    const x = rs.map((r) => r[`r${h}`] - r[`s${h}`]).sort((a, b) => a - b);
    const m = x.length >> 1;
    return +(x.length % 2 ? x[m] : (x[m - 1] + x[m]) / 2).toFixed(2);
  })();
  return {
    n: rs.length,
    avg: avg((r) => r[`r${h}`]),
    spy: avg((r) => r[`s${h}`]),
    excess: avg((r) => r[`r${h}`] - r[`s${h}`]),
    medianExcess: med,
    beat: rs.filter((r) => r[`r${h}`] > r[`s${h}`]).length,
    up: rs.filter((r) => r[`r${h}`] > 0).length,
  };
}

export function summarize(rows, today = nyDay()) {
  const done20 = rows.filter((r) => r.done && r.r20 != null);
  const byGrade = {};
  for (const [k, gs] of [['strong', ['A', 'B']], ['weak', ['C', 'D']]]) {
    const g = rows.filter((r) => gs.includes(r.grade));
    byGrade[k] = { h5: horizonStats(g, 5), h20: horizonStats(g, 20) };
  }
  const recent = rows
    .filter((r) => r.r5 != null)
    .sort((a, b) => (a.first_day < b.first_day ? 1 : -1))
    .slice(0, 12)
    .map((r) => ({ ticker: r.ticker, day: r.first_day, grade: r.grade, r5: r.r5, s5: r.s5, r20: r.r20, s20: r.s20, broke: r.broke }));
  return {
    since: rows.length ? rows.reduce((m, r) => (r.first_day < m ? r.first_day : m), rows[0].first_day) : null,
    picks: rows.length,
    active: rows.filter((r) => r.last_day >= addDays(today, -1)).length,
    waiting: rows.filter((r) => r.r5 == null).length,
    h5: horizonStats(rows, 5),
    h20: horizonStats(rows, 20),
    brokeOut: done20.length ? { n: done20.length, yes: done20.filter((r) => r.broke).length } : { n: 0 },
    byGrade,
    recent,
    minSample: MIN_SAMPLE,
  };
}

export async function trackSummary(env, list = 'breakout') {
  if (!env.DB) return summarize([]);
  const { results } = await env.DB.prepare('SELECT ticker, first_day, last_day, grade, r5, s5, r20, s20, broke, done FROM breakout_picks WHERE list = ? ORDER BY id DESC LIMIT 3000').bind(list).all();
  return { ...summarize(results || []), updated: new Date().toISOString() };
}
