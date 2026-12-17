// Big options alert: twice a trading day (10:30 AM and 3:00 PM New York time)
// look for extremely unusual options orders and, only when one turns up, show
// a banner on the home page. Nothing is shown otherwise.
//
// Two sources, both free Yahoo option chains (delayed about 15 minutes):
//  - near dated: the rolling unusual options scan (src/unusual.js), which
//    keeps every ticker's flags for today, up to about 75 days out;
//  - months out: in the 40 minutes before each check, every other run of the
//    unusual options cron reads about 2 to 9 months out for a batch of tickers
//    instead (the same expirations and rules as the YOLO page, src/farflow.js).
// At the check, the results are filtered with much stricter rules (EXTREME)
// and saved in one D1 cache row. No new cron, no paid data.
import { fetchChain } from './sources/options.js';
import { fetchWithTimeout } from './util.js';
import { readState as nearState, universe, nyDate } from './unusual.js';
import { findUnusual } from './unusual.js';
import { FAR_RULES, pickFarExpirations, leanOf } from './farflow.js';
import { keyOf } from './flow.js';

export const ALERT_KEY = 'bigalert:v1';
export const FAR_KEY = 'bigalert:far:v1';
const DAY = 864e5;
const FETCH_BUDGET = 26; // chain fetches per run (Workers Free allows 50 subrequests)
const FAR_EXPS = 3;
// How long a found alert stays on the home page if no newer check replaces it.
export const SHOW_MS = 20 * 3600e3;

// Check times in New York minutes after midnight, and the months-out scan
// window before each one.
export const SLOTS = [
  { id: 'am', at: 630, label: '10:30 AM' },
  { id: 'pm', at: 900, label: '3:00 PM' },
];
const FAR_WINDOW = 40;
const COMPOSE_WINDOW = 15;

// "Crazy" unusual, far stricter than the everyday banner rules:
//  - one contract with $5M+ of premium and volume 5x+ its open interest, or
//  - $10M+ of flagged bets on one ticker leaning the same way, over 3+ contracts.
export const EXTREME = { minPremium: 5_000_000, minRatio: 5, clusterPremium: 10_000_000, clusterCount: 3 };

const nyParts = (ms) => {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit', weekday: 'short', hour12: false })
      .formatToParts(new Date(ms))
      .map((x) => [x.type, x.value])
  );
  return { mins: (+p.hour % 24) * 60 + +p.minute, wd: p.weekday };
};

// What the alert job should do at this moment: scan months out ('far'), make
// the check ('compose'), or nothing. slot is 'YYYY-MM-DD-am' style.
export function alertPhase(ms = Date.now()) {
  const { mins, wd } = nyParts(ms);
  if (wd === 'Sat' || wd === 'Sun') return null;
  for (const s of SLOTS) {
    const slot = `${nyDate(ms)}-${s.id}`;
    if (mins >= s.at - FAR_WINDOW && mins < s.at) return { phase: 'far', slot, label: s.label };
    if (mins >= s.at && mins < s.at + COMPOSE_WINDOW) return { phase: 'compose', slot, label: s.label };
  }
  return null;
}

// Which jobs the unusual options cron (every 2 minutes, odd minutes) runs:
// every other run in a months-out window goes to the far scan, and the first
// runs after each check time add the check after the regular scan.
export function cronAlertJobs(ms) {
  const p = alertPhase(ms);
  if (!p) return ['unusual'];
  if (p.phase === 'far') return new Date(ms).getUTCMinutes() % 4 === 3 ? ['bigalert'] : ['unusual'];
  return ['unusual', 'bigalert'];
}

async function readKey(env, k) {
  try {
    if (env.DB) {
      const row = await env.DB.prepare('SELECT v FROM cache WHERE k = ?').bind(k).first();
      return row ? JSON.parse(row.v) : null;
    }
    if (env.CACHE) return await env.CACHE.get(k, 'json');
  } catch {}
  return null;
}
async function writeKey(env, k, val) {
  const v = JSON.stringify(val);
  try {
    if (env.DB) await env.DB.prepare('INSERT OR REPLACE INTO cache (k, v, exp) VALUES (?, ?, ?)').bind(k, v, Date.now() + 7 * DAY).run();
    else if (env.CACHE) await env.CACHE.put(k, v);
  } catch {}
}
export const readAlert = (env) => readKey(env, ALERT_KEY);

const slim = (h, now) => ({
  ticker: h.ticker,
  type: h.type,
  strike: h.strike,
  exp: h.exp,
  dte: h.exp ? Math.max(0, Math.round((h.exp * 1000 - now) / DAY)) : h.dte,
  volume: h.volume,
  oi: h.oi,
  ratio: h.ratio,
  price: h.price,
  premium: h.premium,
  otmPct: h.otmPct,
  side: h.side ?? null,
  lean: leanOf(h),
});

// One months-out batch. deps (tests): fetch, getCrumb, sleep, now, tickers.
export async function scanFar(env, slot, deps = {}) {
  const now = deps.now ?? Date.now();
  let st = await readKey(env, FAR_KEY);
  if (!st || st.slot !== slot) st = { slot, cursor: 0, hits: {}, scanned: 0, done: false };
  if (st.done) return { skipped: 'all tickers scanned', slot };
  const list = deps.tickers || (await universe(env));

  let fetches = 0;
  const base = deps.fetch || fetchWithTimeout;
  const counted = (url, opts, ms) => {
    if (fetches >= FETCH_BUDGET) return Promise.reject(new Error('fetch budget used'));
    fetches++;
    return base(url, opts, ms);
  };
  const chainDeps = { fetch: counted, getCrumb: deps.getCrumb, sleep: deps.sleep };
  const errors = [];
  let failures = 0;
  let n = 0;
  while (st.cursor < list.length && FETCH_BUDGET - fetches >= FAR_EXPS + 1) {
    const t = list[st.cursor];
    try {
      const first = await fetchChain(env, t, '', chainDeps);
      const hits = [];
      for (const e of pickFarExpirations(first.expirations, now)) {
        const ch = await fetchChain(env, t, String(e), chainDeps);
        hits.push(...findUnusual(ch, now, FAR_RULES));
      }
      if (hits.length) st.hits[t] = hits.sort((a, b) => b.premium - a.premium).slice(0, 6).map((h) => slim(h, now));
      failures = 0;
    } catch (e) {
      const msg = String(e && e.message ? e.message : e);
      errors.push(`${t}: ${msg}`);
      if (/budget/.test(msg)) break;
      if (++failures >= 2) {
        st.cursor++;
        break;
      }
    }
    st.cursor++;
    n++;
  }
  st.scanned = st.cursor;
  st.done = st.cursor >= list.length;
  st.universe = list.length;
  await writeKey(env, FAR_KEY, st);
  return { slot, scanned: n, cursor: st.cursor, of: list.length, fetches, errors: errors.slice(0, 3) };
}

// Pure: the alert from today's near dated flags and the months-out batch.
export function buildAlert(near, far, slot, now = Date.now(), rules = EXTREME) {
  const today = slot.slice(0, 10);
  const all = new Map();
  for (const v of Object.values((near && near.tickers) || {})) {
    if (v.day !== today) continue;
    for (const h of v.hits || []) all.set(`${h.ticker}:${keyOf(h)}`, slim(h, now));
  }
  if (far && far.slot === slot) for (const hits of Object.values(far.hits || {})) for (const h of hits) all.set(`${h.ticker}:${keyOf(h)}`, h);

  const list = [...all.values()];
  const items = list.filter((h) => h.premium >= rules.minPremium && (h.oi ? h.ratio >= rules.minRatio : true));
  // One way bets stacked on one ticker.
  const groups = new Map();
  for (const h of list) {
    const k = `${h.ticker}:${h.lean}`;
    const g = groups.get(k) || { ticker: h.ticker, lean: h.lean, premium: 0, count: 0, calls: 0, puts: 0, top: null };
    g.premium += h.premium;
    g.count++;
    if (h.type === 'C') g.calls++;
    else g.puts++;
    if (!g.top || h.premium > g.top.premium) g.top = h;
    groups.set(k, g);
  }
  const clusters = [...groups.values()]
    .filter((g) => g.premium >= rules.clusterPremium && g.count >= rules.clusterCount)
    .map((g) => ({ ...g, premium: Math.round(g.premium) }))
    .sort((a, b) => b.premium - a.premium);
  items.sort((a, b) => b.premium - a.premium);
  return {
    slot,
    day: today,
    at: now,
    found: items.length + clusters.length > 0,
    items: items.slice(0, 8),
    clusters: clusters.slice(0, 5),
    checked: { near: Object.values((near && near.tickers) || {}).filter((v) => v.day === today).length, far: far && far.slot === slot ? far.scanned || 0 : 0 },
    rules,
  };
}

// The check: build and save the alert once per slot.
export async function composeAlert(env, slot, label, deps = {}) {
  const now = deps.now ?? Date.now();
  const prev = await readAlert(env);
  if (prev && prev.slot === slot && !deps.force) return { skipped: 'already checked', slot };
  const [near, far] = await Promise.all([nearState(env), readKey(env, FAR_KEY)]);
  const a = { ...buildAlert(near, far, slot, now), label };
  // A quiet check replaces an earlier alert, so the banner goes away.
  await writeKey(env, ALERT_KEY, a);
  return { slot, found: a.found, items: a.items.length, clusters: a.clusters.length, checked: a.checked };
}

// The cron job: whatever the current phase needs.
export async function runBigAlert(env, deps = {}) {
  const now = deps.now ?? Date.now();
  const p = alertPhase(now);
  if (!p) return { skipped: 'outside the check windows' };
  if (p.phase === 'far') return scanFar(env, p.slot, deps);
  return composeAlert(env, p.slot, p.label, deps);
}

// What the home page gets: the latest check only when it found something and
// is recent; otherwise { alert: null } and nothing is shown.
export function alertView(a, now = Date.now()) {
  if (!a || !a.found || now - a.at > SHOW_MS) return { alert: null };
  return { alert: { slot: a.slot, day: a.day, label: a.label, at: a.at, items: a.items, clusters: a.clusters, checked: a.checked, rules: a.rules } };
}
