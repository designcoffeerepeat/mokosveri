// Lasting winners: the stocks that keep making a pick list (Breakout watch or
// Under the radar) day after day, as opposed to names that show up once and
// vanish. Every list build records the day's picks in D1 (table pick_days,
// migration 0012). The board looks back over the last 60 trading days the list
// was built and ranks each stock still on it by staying power: how often it
// qualified over the last 20 and 60 days, its current streak, and how strong
// its score has been. Rules live in STAYING and leaderboard() below.

export const WINDOWS = [5, 20, 60]; // trading days the list was built
export const LOOKBACK_DAYS = 95; // calendar days read from D1 (covers 60 weekdays)
export const ACTIVE_WITHIN = 3; // seen in the last this many builds counts as still on the list
export const FELL_OFF_WITHIN = 20; // dropped names stay listed this many builds
export const STAYING = { h20: 35, h60: 20, streak: 25, score: 20, streakCap: 15 };

const isWeekday = (day) => ![0, 6].includes(new Date(`${day}T12:00:00Z`).getUTCDay());
const addDays = (day, n) => new Date(Date.parse(`${day}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const clamp01 = (x) => Math.max(0, Math.min(1, x));
const avg = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : null);

// D1 statements recording one build's picks for the day. Upserts that change
// nothing are skipped by the WHERE, so hourly rebuilds cost a write only when
// a stock is new that day or its score or grade moved.
export function dayStatements(env, picks, today, list) {
  if (!env.DB || !isWeekday(today)) return [];
  return picks.map((p) =>
    env.DB.prepare(
      `INSERT INTO pick_days (list, day, ticker, score, grade, price, name) VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (list, day, ticker) DO UPDATE SET score = excluded.score, grade = excluded.grade, price = excluded.price, name = excluded.name
       WHERE pick_days.score IS NOT excluded.score OR pick_days.grade IS NOT excluded.grade`,
    ).bind(list, today, p.ticker, p.score ?? null, (p.reliability && p.reliability.grade) || null, p.price ?? null, p.name || null),
  );
}

// Tier label from how often a stock qualified and how long it has held.
export function tier(r) {
  if (r.rate20 >= 0.75 && r.streak >= 10) return 'Core';
  if (r.rate20 >= 0.5 || r.streak >= 5) return 'Steady';
  return 'Emerging';
}

// Staying power, 0 to 100.
export function stayingPower({ h20, d20, h60, d60, streak, avgScore }) {
  const s = STAYING;
  const scorePart = avgScore == null ? 0.5 : clamp01((avgScore - 30) / 40);
  return Math.round(s.h20 * (d20 ? h20 / d20 : 0) + s.h60 * (d60 ? h60 / d60 : 0) + s.streak * Math.min(streak, s.streakCap) / s.streakCap + s.score * scorePart);
}

// Minimum days on the list (out of the last 20 builds) to be ranked. Lower
// while the history is still short.
export const needHits = (d20) => (d20 >= 10 ? 5 : Math.max(2, Math.ceil(d20 / 2)));

// Rank stocks by staying power from pick_days rows ({ day, ticker, score, grade, price, name }).
export function leaderboard(rows) {
  const days = [...new Set(rows.map((r) => r.day).filter(isWeekday))].sort().reverse().slice(0, Math.max(...WINDOWS));
  const idx = new Map(days.map((d, i) => [d, i]));
  const by = new Map();
  for (const r of rows) {
    if (!idx.has(r.day)) continue;
    if (!by.has(r.ticker)) by.set(r.ticker, []);
    by.get(r.ticker).push(r);
  }
  const [w5, w20, w60] = WINDOWS;
  const d5 = Math.min(w5, days.length);
  const d20 = Math.min(w20, days.length);
  const d60 = Math.min(w60, days.length);
  const need = needHits(d20);
  const all = [];
  for (const [ticker, rs] of by) {
    rs.sort((a, b) => (a.day < b.day ? -1 : 1)); // oldest first
    const on = new Set(rs.map((r) => idx.get(r.day)));
    const hits = (n) => [...on].filter((i) => i < n).length;
    const lastIdx = Math.min(...on);
    let streak = 0;
    for (let i = lastIdx; on.has(i); i++) streak++;
    // Longest run in the window, for names that fell off.
    let best = 0;
    for (const i of on) {
      if (on.has(i - 1)) continue;
      let n = 0;
      while (on.has(i + n)) n++;
      best = Math.max(best, n);
    }
    const scores = rs.map((r) => r.score).filter((x) => x != null);
    const last10 = scores.slice(-10);
    const trend = last10.length >= 4 ? +(avg(last10.slice(-3)) - avg(last10.slice(0, 3))).toFixed(1) : null;
    const priced = rs.filter((r) => r.price != null);
    const firstPx = priced[0];
    const lastPx = priced[priced.length - 1];
    const latest = rs[rs.length - 1];
    const name = [...rs].reverse().find((r) => r.name);
    const h5 = hits(w5);
    const h20 = hits(w20);
    const h60 = hits(w60);
    const avgScore = last10.length ? +avg(last10).toFixed(1) : null;
    const row = {
      ticker,
      name: name ? name.name : '',
      grade: [...rs].reverse().find((r) => r.grade)?.grade || null,
      score: [...rs].reverse().find((r) => r.score != null)?.score ?? null,
      avgScore,
      trend,
      streak: lastIdx === 0 ? streak : 0,
      bestStreak: best,
      h5,
      h20,
      h60,
      rate20: d20 ? +(h20 / d20).toFixed(2) : 0,
      firstSeen: rs[0].day,
      lastSeen: latest.day,
      buildsAgo: lastIdx,
      // Price change from the first priced day in the window to the latest.
      ret: firstPx && lastPx && firstPx !== lastPx && firstPx.price ? +((lastPx.price / firstPx.price - 1) * 100).toFixed(2) : null,
      retFrom: firstPx ? firstPx.day : null,
      // Last 20 builds, oldest first: true where it was on the list.
      strip: Array.from({ length: d20 }, (_, i) => on.has(d20 - 1 - i)),
    };
    row.staying = stayingPower({ h20, d20, h60, d60, streak: lastIdx < ACTIVE_WITHIN ? streak : 0, avgScore });
    row.tier = tier(row);
    all.push(row);
  }
  const winners = all
    .filter((r) => r.buildsAgo < ACTIVE_WITHIN && r.h20 >= need)
    .sort((a, b) => b.staying - a.staying || b.streak - a.streak || b.h60 - a.h60);
  const fellOff = all
    .filter((r) => r.buildsAgo >= ACTIVE_WITHIN && r.buildsAgo < FELL_OFF_WITHIN && (r.bestStreak >= 5 || r.h20 >= 8))
    .sort((a, b) => a.buildsAgo - b.buildsAgo || b.bestStreak - a.bestStreak)
    .slice(0, 12);
  return {
    days: days.length,
    since: days.length ? days[days.length - 1] : null,
    latest: days[0] || null,
    windows: { d5, d20, d60 },
    winners,
    fellOff,
    rules: { need, activeWithin: ACTIVE_WITHIN, weights: STAYING },
  };
}

export async function winnersBoard(env, list = 'breakout', today = new Date().toISOString().slice(0, 10)) {
  if (!env.DB) return { list, ...leaderboard([]) };
  const { results } = await env.DB.prepare('SELECT day, ticker, score, grade, price, name FROM pick_days WHERE list = ? AND day >= ?').bind(list, addDays(today, -LOOKBACK_DAYS)).all();
  return { list, ...leaderboard(results || []), updated: new Date().toISOString() };
}
