// Shared by the paper trading page (public/sim.js), its analysis
// (public/tradecheck.js) and the Worker (src/sim/): what a trade looks like,
// its labels, and option prices. Pure functions only.
//
// A trade: { kind: 'stock' | 'option', ticker, action, qty,
//            otype: 'market' | 'limit' | 'stop' | 'stoplimit', limit, stop, tif: 'day' | 'gtc',
//            type: 'C' | 'P', strike, exp }      (last three for options; exp as Yahoo's epoch seconds)
export const ok = (v) => typeof v === 'number' && isFinite(v);
export const FEE = 0.65; // dollars per option contract, a common broker fee. Stocks are free.
export const RATE = 0.04;
const DAY = 864e5;

// side: 1 buys, -1 sells. opens: adds a position rather than closing one.
export const ACTIONS = {
  buy: { kind: 'stock', label: 'Buy', side: 1, opens: true },
  sell: { kind: 'stock', label: 'Sell', side: -1, opens: false },
  short: { kind: 'stock', label: 'Sell short', side: -1, opens: true },
  cover: { kind: 'stock', label: 'Buy to cover', side: 1, opens: false },
  bto: { kind: 'option', label: 'Buy to open', side: 1, opens: true },
  sto: { kind: 'option', label: 'Sell to open', side: -1, opens: true },
  btc: { kind: 'option', label: 'Buy to close', side: 1, opens: false },
  stc: { kind: 'option', label: 'Sell to close', side: -1, opens: false },
};
export const OTYPES = { market: 'Market', limit: 'Limit', stop: 'Stop', stoplimit: 'Stop limit' };
export const TIFS = { day: 'Day', gtc: 'Good till canceled' };
export const GTC_DAYS = 180;

export const money = (v, d = 2) => (ok(v) ? `${v < 0 ? '-' : ''}$${Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d })}` : 'n/a');
export const strikeText = (k) => `$${Number(k).toLocaleString('en-US', { maximumFractionDigits: 3 })}`;
export const expDay = (exp) => new Date(exp * 1000).toISOString().slice(0, 10);
export const expText = (exp) => new Date(exp * 1000).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
export const itemKey = (t) => (t.kind === 'option' ? `${t.ticker}|${t.exp}|${t.type}|${t.strike}` : t.ticker);
export const itemLabel = (t) => (t.kind === 'option' ? `${t.ticker} ${expText(t.exp)} ${strikeText(t.strike)} ${t.type === 'C' ? 'call' : 'put'}` : t.ticker);
const plural = (n, w) => `${Number(n).toLocaleString('en-US')} ${w}${n === 1 ? '' : 's'}`;
export const qtyText = (t, n = t.qty) => (t.kind === 'option' ? plural(n, 'contract') : plural(n, 'share'));
export function priceText(t) {
  if (t.otype === 'limit') return `limit ${money(t.limit)}`;
  if (t.otype === 'stop') return `stop ${money(t.stop)}`;
  if (t.otype === 'stoplimit') return `stop ${money(t.stop)}, limit ${money(t.limit)}`;
  return 'market price';
}
export const tradeText = (t) => `${ACTIONS[t.action].label} ${qtyText(t)} of ${itemLabel(t)}, ${priceText(t)}`;

// Stocks and funds that list on an exchange: no indices, futures or coins.
export const tradable = (t) => /^[A-Z][A-Z0-9]{0,5}([.-][A-Z]{1,2})?$/.test(t || '');

// Reads a trade someone sent. Returns { trade } or { error } in plain words.
export function cleanTrade(x) {
  const a = x && ACTIONS[x.action];
  if (!a || a.kind !== x.kind) return { error: 'Pick what you want to do.' };
  const ticker = String(x.ticker || '').trim().toUpperCase().replace(/^\$/, '');
  if (!tradable(ticker)) return { error: 'Enter a stock or ETF symbol.' };
  const qty = Number(x.qty);
  const cap = x.kind === 'option' ? 10000 : 1e6;
  if (!Number.isInteger(qty) || qty < 1 || qty > cap) return { error: `Enter a whole number of ${x.kind === 'option' ? 'contracts' : 'shares'}.` };
  if (!OTYPES[x.otype]) return { error: 'Pick an order type.' };
  if (x.kind === 'option' && /^stop/.test(x.otype)) return { error: 'Option orders here are market or limit.' };
  const trade = { kind: x.kind, ticker, action: x.action, qty, otype: x.otype, tif: x.tif === 'gtc' && x.otype !== 'market' ? 'gtc' : 'day' };
  for (const [k, on, word] of [['limit', /limit$/.test(x.otype), 'limit price'], ['stop', /^stop/.test(x.otype), 'stop price']]) {
    if (!on) continue;
    const v = Math.round(Number(x[k]) * 1e4) / 1e4;
    if (!(v > 0) || v > 1e6) return { error: `Enter a ${word}.` };
    trade[k] = v;
  }
  if (x.kind === 'option') {
    const strike = Number(x.strike);
    const exp = Number(x.exp);
    if (!['C', 'P'].includes(x.type)) return { error: 'Pick call or put.' };
    if (!(strike > 0) || strike > 1e6) return { error: 'Pick a strike price.' };
    if (!Number.isInteger(exp) || exp < 1e9 || exp > 1e10) return { error: 'Pick an expiration date.' };
    Object.assign(trade, { type: x.type, strike, exp });
  }
  return { trade };
}

// ---------- option prices ----------
export function ncdf(x) {
  const t = 1 / (1 + (0.3275911 * Math.abs(x)) / Math.SQRT2);
  const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-(x * x) / 2);
  return x >= 0 ? (1 + y) / 2 : (1 - y) / 2;
}
const d1Of = (S, K, T, v, q) => (Math.log(S / K) + (RATE - q + (v * v) / 2) * T) / (v * Math.sqrt(T));
export function optValue(type, S, K, T, v, q = 0) {
  if (!(T > 0) || !(v > 0)) return Math.max(0, type === 'C' ? S - K : K - S);
  const d1 = d1Of(S, K, T, v, q);
  const d2 = d1 - v * Math.sqrt(T);
  const call = S * Math.exp(-q * T) * ncdf(d1) - K * Math.exp(-RATE * T) * ncdf(d2);
  return type === 'C' ? call : call - S * Math.exp(-q * T) + K * Math.exp(-RATE * T);
}
export function optDelta(type, S, K, T, v, q = 0) {
  if (!(T > 0) || !(v > 0)) return null;
  const n = Math.exp(-q * T) * ncdf(d1Of(S, K, T, v, q));
  return type === 'C' ? n : n - Math.exp(-q * T);
}
export function impliedVol(type, price, S, K, T, q = 0) {
  if (!(price > 0) || !(T > 0)) return null;
  let lo = 0.03;
  let hi = 4;
  if (price <= optValue(type, S, K, T, lo, q) || price >= optValue(type, S, K, T, hi, q)) return null;
  for (let i = 0; i < 40; i++) {
    const m = (lo + hi) / 2;
    if (optValue(type, S, K, T, m, q) > price) hi = m;
    else lo = m;
  }
  return (lo + hi) / 2;
}

// What one contract is worth now. The middle of a real bid and ask first. An
// ask with no bid is a contract nobody will pay for, valued at half the ask.
// Then the last trade, never under what exercising would bring.
export function markOf(c, type, S) {
  const floor = ok(S) && c ? Math.max(0, type === 'C' ? S - c.strike : c.strike - S) : 0;
  if (!c) return null;
  if (c.bid > 0 && c.ask >= c.bid) return (c.bid + c.ask) / 2;
  if (c.last > 0) return Math.max(c.last, floor);
  if (c.ask > 0) return Math.max(c.ask / 2, floor);
  return null;
}
export const contractIn = (chain, t) => (chain && (t.type === 'C' ? chain.calls : chain.puts) || []).find((c) => Math.abs(c.strike - t.strike) < 1e-6) || null;

// Options stop trading at 4 PM New York time; 21:00 UTC is close enough for
// counting days. Order handling uses the exact time (src/sim/clock.js).
export const daysTo = (exp, now) => (exp * 1000 + 21 * 3600e3 - now) / DAY;

// Profit and loss at expiration (or for shares, at any price), in dollars.
// Infinity means no limit. `px` is the price per share paid or received.
export function profileOf(t, px) {
  if (!ok(px)) return null;
  const a = ACTIONS[t.action];
  if (t.kind === 'stock') {
    const total = px * t.qty;
    return a.side > 0 ? { total, maxGain: Infinity, maxLoss: total, breakeven: px } : { total, maxGain: total, maxLoss: Infinity, breakeven: px };
  }
  const n = t.qty * 100;
  const total = px * n;
  const call = t.type === 'C';
  const breakeven = call ? t.strike + px : t.strike - px;
  const other = call ? Infinity : Math.max(0, breakeven) * n;
  return a.side > 0 ? { total, maxGain: other, maxLoss: total, breakeven } : { total, maxGain: total, maxLoss: other, breakeven };
}
