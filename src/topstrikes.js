// Top strikes lookup for the Options Research page: for one ticker, the call
// and the put with the most open interest and the most volume (today's
// session, or the last one when the market is closed), with strike and
// expiration. Reads the nearest MAX_EXPS expirations from the shared option
// chain cache, a few at a time so Yahoo does not rate limit the burst.
import { optionChain } from './sources/options.js';
import { settle } from './util.js';

export const MAX_EXPS = 12;
const BATCH = 4;
const TOP_N = 5;

const ok = (v) => typeof v === 'number' && isFinite(v);

// Flatten chains into contract rows, dropping expired dates.
export function contractRows(chains, now = Date.now()) {
  const rows = [];
  for (const ch of chains) {
    if (!ch || !ch.expiration) continue;
    // Yahoo dates are midnight UTC; the contract trades through that day's close.
    if (ch.expiration * 1000 + 86400e3 < now) continue;
    for (const [type, list] of [['C', ch.calls || []], ['P', ch.puts || []]]) {
      for (const c of list) {
        if (!ok(c.strike)) continue;
        rows.push({ type, exp: ch.expiration, strike: c.strike, oi: ok(c.oi) ? c.oi : 0, vol: ok(c.vol) ? c.vol : 0, last: ok(c.last) ? c.last : null, bid: ok(c.bid) ? c.bid : null, ask: ok(c.ask) ? c.ask : null, iv: ok(c.iv) ? c.iv : null });
      }
    }
  }
  return rows;
}

// Highest first; ties go to the nearer expiration, then the lower strike.
function topBy(rows, type, key, n = TOP_N) {
  return rows
    .filter((r) => r.type === type && r[key] > 0)
    .sort((a, b) => b[key] - a[key] || a.exp - b.exp || a.strike - b.strike)
    .slice(0, n);
}

export function rankStrikes(chains, price, now = Date.now()) {
  const rows = contractRows(chains, now);
  const withPct = (r) => ({ ...r, pct: ok(price) && price > 0 ? Math.round(((r.strike - price) / price) * 1000) / 10 : null });
  const pick = (type, key) => topBy(rows, type, key).map(withPct);
  const sum = (type, key) => rows.filter((r) => r.type === type).reduce((s, r) => s + r[key], 0);
  const exps = [...new Set(rows.map((r) => r.exp))].sort((a, b) => a - b);
  const byExp = exps.map((exp) => {
    const sub = rows.filter((r) => r.exp === exp);
    const one = (type, key) => {
      const t = topBy(sub, type, key, 1)[0];
      return t ? withPct(t) : null;
    };
    return { exp, callOi: one('C', 'oi'), callVol: one('C', 'vol'), putOi: one('P', 'oi'), putVol: one('P', 'vol') };
  });
  return {
    callOi: pick('C', 'oi'),
    callVol: pick('C', 'vol'),
    putOi: pick('P', 'oi'),
    putVol: pick('P', 'vol'),
    totals: { callOi: sum('C', 'oi'), callVol: sum('C', 'vol'), putOi: sum('P', 'oi'), putVol: sum('P', 'vol') },
    byExp,
  };
}

export async function topStrikes(env, ticker, deps = {}) {
  const load = deps.optionChain || optionChain;
  const now = deps.now || Date.now();
  const base = await load(env, ticker);
  if (!base.chain) throw new Error(base.chainError && /No option chain/.test(base.chainError) ? `No listed options found for ${ticker}.` : `Could not load the option chain for ${ticker} right now. Try again in a minute.`);
  const exps = (base.expirations || []).filter((e) => e * 1000 + 86400e3 >= now).slice(0, MAX_EXPS);
  const chains = [];
  for (let i = 0; i < exps.length; i += BATCH) {
    const part = await Promise.all(
      exps.slice(i, i + BATCH).map((e) => (e === base.expiration ? Promise.resolve(base) : settle(load(env, ticker, e)).then((r) => (r.ok && r.value.chain ? r.value : null)))),
    );
    chains.push(...part);
  }
  const got = chains.filter(Boolean);
  if (!got.length) got.push(base);
  return {
    ticker: base.symbol || ticker,
    name: base.name || '',
    price: base.price,
    at: Math.min(...got.map((c) => c.at || now)),
    stale: got.some((c) => c.stale),
    scanned: got.length,
    available: (base.expirations || []).length,
    missed: exps.length - got.length,
    ...rankStrikes(got, base.price, now),
  };
}
