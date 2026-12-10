// Unusual options activity: large orders in a contract compared with its open
// interest, found by scanning free Yahoo option chains (delayed about 15
// minutes). A scan job runs every couple of minutes while the market is open
// (its own cron, UNUSUAL_CRON in src/index.js) and also lazily from visits. Each
// run checks a small batch of tickers (three expirations each) and keeps
// rotating through the universe, so every ticker is rechecked every 15 to 20
// minutes and a run stays inside the Workers Free 50 fetch and CPU limits.
// Results live in one D1 cache row (KV when there is no D1).
//
// What free chain data can show: today's volume per contract, yesterday's open
// interest, bid, ask and last trade. It cannot show single orders, sweeps or
// blocks, or whether the buyer or the seller started the trade, so the page
// says so. When volume is several times the open interest, most of today's
// contracts must be new positions, which is what makes it unusual.
import { fetchChain } from './sources/options.js';
import { fetchWithTimeout } from './util.js';
import { hasAlpaca, occSymbol, optionTrades } from './sources/alpaca.js';
import { analyzePrints, orderKind, inferSide, followUp, keyOf } from './flow.js';

export const STATE_KEY = 'unusual:v1';
const DAY = 864e5;

// Liquid names where large option orders tend to show up first.
export const CORE = [
  'SPY', 'QQQ', 'IWM', 'NVDA', 'TSLA', 'AAPL', 'AMZN', 'META', 'MSFT', 'GOOGL',
  'AMD', 'AVGO', 'NFLX', 'PLTR', 'COIN', 'MSTR', 'MU', 'SMCI', 'ARM', 'INTC',
  'BABA', 'UBER', 'HOOD', 'SOFI', 'JPM', 'BAC', 'XLF', 'XLE', 'TLT', 'GLD',
  'SLV', 'LLY', 'UNH', 'BA', 'DIS', 'ORCL', 'CRM', 'SHOP', 'XOM', 'GME',
];
const MAX_WATCH = 25; // extra tickers from users' watchlists
const FETCH_BUDGET = 26; // chain fetches per run (Workers Free allows 50 subrequests)
const EXPS_PER_TICKER = 3;
const MAX_DAYS_OUT = 75;
const KEEP_HITS = 4; // per ticker
const KEEP_MS = 4 * DAY;
export const FRESH_MS = 30 * 60e3; // how long a new flag counts as "just hit the radar" // drop a ticker's results after this long without a fresh scan

// Flag rules. Premium is volume x price x 100 (price is the bid/ask midpoint
// when both are there, else the last trade).
// Contracts deeper than maxItmPct in the money are left out: huge volume there
// with no open interest is mostly dividend capture, financing (conversions)
// or adjusted contracts after a split, not a bet on a move.
export const RULES = { minVolume: 500, minRatio: 2, minPremium: 500_000, minPrice: 0.05, maxItmPct: 15 };
// Banner color tiers by premium.
export const tierOf = (premium) => (premium >= 5e6 ? 'huge' : premium >= 1e6 ? 'large' : 'notable');

const ok = (v) => typeof v === 'number' && isFinite(v);

const nyParts = (ms) => {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short', hour12: false })
      .formatToParts(new Date(ms))
      .map((x) => [x.type, x.value])
  );
  return { date: `${p.year}-${p.month}-${p.day}`, mins: (+p.hour % 24) * 60 + +p.minute, wd: p.weekday };
};
// Regular session, plus 15 minutes after the close for the delayed data to land.
export function marketOpen(ms = Date.now()) {
  const p = nyParts(ms);
  return !['Sat', 'Sun'].includes(p.wd) && p.mins >= 570 && p.mins < 975;
}
export const nyDate = (ms) => nyParts(ms).date;

function contractPrice(c) {
  if (ok(c.bid) && ok(c.ask) && c.bid > 0 && c.ask >= c.bid) return (c.bid + c.ask) / 2;
  return ok(c.last) && c.last > 0 ? c.last : null;
}

// Where the last trade printed against the quote. Only a hint: Yahoo's bid and
// ask are a snapshot and the last trade may be one small lot.
export function sideHint(c) {
  if (!ok(c.last) || !ok(c.bid) || !ok(c.ask) || c.ask <= c.bid) return null;
  const pos = (c.last - c.bid) / (c.ask - c.bid);
  if (pos >= 0.8) return 'ask';
  if (pos <= 0.2) return 'bid';
  return null;
}

// Unusual contracts in one parsed chain (see parseChain).
export function findUnusual(chain, now = Date.now(), rules = RULES) {
  const out = [];
  const S = chain.price;
  const exp = chain.expiration;
  const dte = exp ? Math.max(0, Math.round((exp * 1000 - now) / DAY)) : null;
  for (const [type, list] of [['C', chain.calls || []], ['P', chain.puts || []]]) {
    for (const c of list) {
      const vol = c.vol || 0;
      if (vol < rules.minVolume) continue;
      const oi = ok(c.oi) ? c.oi : 0;
      const ratio = vol / Math.max(oi, 1);
      if (ratio < rules.minRatio) continue;
      const px = contractPrice(c);
      if (!(px >= rules.minPrice)) continue;
      const premium = vol * px * 100;
      if (premium < rules.minPremium) continue;
      if (ok(S) && S > 0 && (type === 'C' ? S - c.strike : c.strike - S) / S > rules.maxItmPct / 100) continue;
      out.push({
        ticker: chain.symbol,
        type,
        strike: c.strike,
        exp,
        dte,
        volume: vol,
        oi,
        ratio: Math.round(ratio * 10) / 10,
        price: Math.round(px * 100) / 100,
        premium: Math.round(premium),
        tier: tierOf(premium),
        underlying: S,
        otmPct: ok(S) && S > 0 ? Math.round(((type === 'C' ? c.strike - S : S - c.strike) / S) * 1000) / 10 : null,
        iv: ok(c.iv) ? Math.round(c.iv * 1000) / 10 : null,
        side: sideHint(c),
        bid: ok(c.bid) ? c.bid : null,
        ask: ok(c.ask) ? c.ask : null,
        last: ok(c.last) ? c.last : null,
        ivRaw: ok(c.iv) ? c.iv : null,
      });
    }
  }
  return out;
}

// Which expirations to scan: the nearest one at least a day out (same-day
// contracts always trade many times their open interest, so they are skipped)
// and the next ones after it, up to MAX_DAYS_OUT.
export function pickExpirations(list, now = Date.now(), n = EXPS_PER_TICKER) {
  const today = nyDate(now);
  return (list || [])
    .filter((e) => {
      const ms = e * 1000;
      return nyDate(ms) > today && ms - now < MAX_DAYS_OUT * DAY;
    })
    .slice(0, n);
}

// The tickers to scan, core list first, then watchlist names not in it.
export async function universe(env) {
  const set = new Set(CORE);
  if (env.DB) {
    try {
      const { results } = await env.DB.prepare('SELECT ticker, COUNT(*) AS n FROM watchlist_items GROUP BY ticker ORDER BY n DESC LIMIT ?').bind(MAX_WATCH * 2).all();
      let added = 0;
      for (const r of results || []) {
        const t = String(r.ticker || '').toUpperCase();
        if (!/^[A-Z][A-Z.\-]{0,6}$/.test(t) || set.has(t)) continue;
        set.add(t);
        if (++added >= MAX_WATCH) break;
      }
    } catch {}
  }
  return [...set];
}

export async function readState(env) {
  try {
    if (env.DB) {
      const row = await env.DB.prepare('SELECT v FROM cache WHERE k = ?').bind(STATE_KEY).first();
      return row ? JSON.parse(row.v) : null;
    }
    if (env.CACHE) return await env.CACHE.get(STATE_KEY, 'json');
  } catch {}
  return null;
}

async function writeState(env, st) {
  const v = JSON.stringify(st);
  try {
    if (env.DB) await env.DB.prepare('INSERT OR REPLACE INTO cache (k, v, exp) VALUES (?, ?, ?)').bind(STATE_KEY, v, Date.now() + 30 * DAY).run();
    else if (env.CACHE) await env.CACHE.put(STATE_KEY, v);
  } catch {}
}

// Match an earlier session's flags against today's open interest. Yahoo keeps
// yesterday's figure until the new one is out, so an unchanged number waits.
function resolvePending(st, t, oiNow, now) {
  const p = st.pending && st.pending[t];
  if (!p) return;
  const items = [];
  let waiting = false;
  for (const h of p.hits) {
    const oi = oiNow.get(keyOf(h));
    if (oi == null) continue; // expired or no longer scanned
    if (oi === h.oi) {
      waiting = true;
      continue;
    }
    items.push({ ticker: h.ticker, type: h.type, strike: h.strike, exp: h.exp, volume: h.volume, oi: h.oi, premium: h.premium, tier: h.tier, read: h.read, kind: h.kind, follow: followUp(h, oi) });
  }
  if (items.length) {
    st.followups = st.followups || {};
    st.followups[t] = { day: p.day, checked: now, items };
  }
  if (!waiting) delete st.pending[t];
}

// Trade prints for the biggest flags among the tickers just scanned (one
// request, at most 8 contracts so the shared 10,000 print limit covers them).
async function addPrints(env, st, tickers, now, fetchFn) {
  const hits = tickers.flatMap((t) => st.tickers[t].hits).sort((a, b) => b.premium - a.premium).slice(0, 8);
  if (!hits.length) return;
  const sym = new Map(hits.map((h) => [occSymbol(h.ticker, h.exp, h.type, h.strike), h]));
  const { trades, more } = await optionTrades(env, [...sym.keys()], nyDate(now), { fetch: fetchFn });
  for (const [s, h] of sym) {
    const list = trades[s];
    if (!list || !list.length) continue;
    const a = analyzePrints(list);
    h.prints = { n: a.prints, volume: a.volume, sweepVol: a.sweepVol, blockVol: a.blockVol, spreadVol: a.spreadVol, buyVol: a.buyVol, sellVol: a.sellVol, largest: a.largest, partial: more || undefined };
    // Prints run 15 minutes behind, so early in a burst they can cover only a
    // sliver of the volume. Read them only once they cover 30% of it.
    if (a.volume < h.volume * 0.3) {
      h.kind = null;
      h.read = inferSide(h, null, null);
      continue;
    }
    h.kind = orderKind(a);
    h.read = inferSide(h, null, a);
  }
}

// One scan run. deps (tests): fetch, getCrumb, sleep, now, tickers.
export async function scanUnusual(env, deps = {}) {
  const now = deps.now ?? Date.now();
  const open = marketOpen(now);
  const st = (await readState(env)) || { cursor: 0, tickers: {}, closedRuns: 0 };
  const list = deps.tickers || (await universe(env));
  const batchGuess = Math.ceil(list.length / Math.floor(FETCH_BUDGET / EXPS_PER_TICKER));
  // Outside market hours the numbers do not change: do one full sweep after
  // the close and then rest until the next session.
  if (!open) {
    if ((st.closedRuns || 0) > batchGuess) return { skipped: 'market closed', tickers: list.length };
    st.closedRuns = (st.closedRuns || 0) + 1;
  } else st.closedRuns = 0;

  let fetches = 0;
  const base = deps.fetch || fetchWithTimeout;
  const counted = (url, opts, ms) => {
    if (fetches >= FETCH_BUDGET) return Promise.reject(new Error('fetch budget used'));
    fetches++;
    return base(url, opts, ms);
  };
  const chainDeps = { fetch: counted, getCrumb: deps.getCrumb, sleep: deps.sleep };

  const prints = hasAlpaca(env) && open;
  const reserve = prints ? 1 : 0; // one fetch kept for the trade prints
  const flagged = [];
  let cursor = (st.cursor || 0) % Math.max(list.length, 1);
  let scanned = 0;
  let failures = 0;
  const errors = [];
  while (scanned < list.length && FETCH_BUDGET - fetches - reserve >= EXPS_PER_TICKER + 1) {
    const t = list[cursor];
    const prev = st.tickers[t];
    try {
      // The expiration list is reused from the last scan the same day, which
      // saves the extra fetch for the nearest (often same-day) expiration.
      let exps = prev && prev.expDay === nyDate(now) && prev.exps ? prev.exps : null;
      let first = null;
      if (!exps) {
        first = await fetchChain(env, t, '', chainDeps);
        exps = pickExpirations(first.expirations, now);
      }
      const hits = [];
      const oiNow = new Map();
      let price = null;
      for (const e of exps) {
        const ch = first && first.expiration === e ? first : await fetchChain(env, t, String(e), chainDeps);
        price = ch.price ?? price;
        hits.push(...findUnusual(ch, now));
        for (const [type, list] of [['C', ch.calls || []], ['P', ch.puts || []]]) for (const c of list) oiNow.set(keyOf({ type, strike: c.strike, exp: ch.expiration }), c.oi);
      }
      hits.sort((a, b) => b.premium - a.premium);
      const today = nyDate(now);
      // Earlier flags for this ticker: same day ones give the flow since the
      // last scan; an earlier session's flags wait for the new open interest.
      const before = new Map();
      if (prev && prev.day === today) for (const h of prev.hits || []) before.set(keyOf(h), h);
      else if (prev && (prev.hits || []).length) {
        st.pending = st.pending || {};
        st.pending[t] = { day: prev.day, hits: prev.hits };
      }
      const kept = hits.slice(0, KEEP_HITS).map((h) => {
        const p = before.get(keyOf(h));
        const out = { ...h, firstSeen: p ? p.firstSeen || p.at || now : now };
        // Just hit the radar: the ticker was already scanned today and this
        // contract was not flagged then, so it crossed the thresholds since.
        if (p && p.newAt) out.newAt = p.newAt;
        else if (!p && prev && prev.day === today) out.newAt = now;
        if (p && p.prints) Object.assign(out, { prints: p.prints, kind: p.kind });
        out.read = inferSide(out, p || null, out.prints || null);
        return out;
      });
      st.tickers[t] = { at: now, day: today, expDay: today, exps, price, hits: kept };
      resolvePending(st, t, oiNow, now);
      if (kept.length) flagged.push(t);
      failures = 0;
    } catch (e) {
      const msg = String(e && e.message ? e.message : e);
      errors.push(`${t}: ${msg}`);
      if (/budget/.test(msg)) break;
      // Keep the ticker's last good result. Two failures in a row usually
      // means Yahoo is refusing for now, so stop and try again next run.
      if (++failures >= 2) {
        cursor = (cursor + 1) % list.length;
        break;
      }
    }
    cursor = (cursor + 1) % list.length;
    scanned++;
  }
  if (prints && flagged.length) {
    const r = await addPrints(env, st, flagged, now, counted).catch((e) => String(e && e.message ? e.message : e));
    if (typeof r === 'string') errors.push(`prints: ${r}`);
  }
  // Forget tickers that left the universe or have not been scanned in days.
  const keep = new Set(list);
  for (const [t, v] of Object.entries(st.tickers)) if (!keep.has(t) || now - v.at > KEEP_MS) delete st.tickers[t];
  for (const [t, v] of Object.entries(st.pending || {})) if (now - Date.parse(`${v.day}T20:00:00Z`) > KEEP_MS) delete st.pending[t];
  for (const [t, v] of Object.entries(st.followups || {})) if (now - Date.parse(`${v.day}T20:00:00Z`) > KEEP_MS) delete st.followups[t];
  st.cursor = cursor;
  st.updated = now;
  st.universe = list.length;
  st.lastErrors = errors.slice(0, 5);
  if (scanned) st.lastOk = now;
  await writeState(env, st);
  return { scanned, fetches, errors: errors.length, cursor };
}

// What the page gets: the biggest flags from the latest session scanned.
export function alertsFrom(st, now = Date.now(), limit = 12, opts = {}) {
  if (!st || !st.tickers) return { alerts: [], updated: null, session: null, open: marketOpen(now), universe: 0 };
  const days = Object.values(st.tickers).map((v) => v.day).filter(Boolean).sort();
  const session = days[days.length - 1] || null;
  const alerts = [];
  for (const v of Object.values(st.tickers)) {
    if (v.day !== session) continue;
    for (const h of v.hits || []) alerts.push({ ...h, at: v.at });
  }
  alerts.sort((a, b) => b.premium - a.premium);
  return {
    alerts: alerts.slice(0, limit),
    fresh: alerts.filter((a) => a.newAt && now - a.newAt <= FRESH_MS).sort((a, b) => b.newAt - a.newAt || b.premium - a.premium).slice(0, 6),
    total: alerts.length,
    updated: st.lastOk || st.updated || null,
    session,
    open: marketOpen(now),
    universe: st.universe || Object.keys(st.tickers).length,
    scanned: Object.values(st.tickers).filter((v) => v.day === session).length,
    rules: RULES,
    errors: (st.lastErrors || []).length ? st.lastErrors : undefined,
    prints: !!opts.prints,
    followups: latestFollowups(st),
  };
}

// The most recent session's flags with their next day open interest check.
export function latestFollowups(st, limit = 10) {
  const all = Object.values(st.followups || {});
  const day = all.map((v) => v.day).sort().pop();
  if (!day) return null;
  const items = all.filter((v) => v.day === day).flatMap((v) => v.items).sort((a, b) => b.premium - a.premium);
  return { day, items: items.slice(0, limit), total: items.length };
}
