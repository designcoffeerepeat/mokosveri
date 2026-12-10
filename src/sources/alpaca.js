// Option trade prints from Alpaca's free market data plan (the "indicative"
// feed: every OPRA trade with its size, exchange and condition code, delayed
// 15 minutes). Optional: switched on by the ALPACA_KEY_ID and ALPACA_SECRET
// secrets from a free Alpaca account (paper trading is enough, no money needed).
// Without them the scanner falls back to chain snapshots only.
import { fetchWithTimeout } from '../util.js';

export const hasAlpaca = (env) => !!(env && env.ALPACA_KEY_ID && env.ALPACA_SECRET);

// OCC style contract symbol: NVDA261218C00150000
export function occSymbol(ticker, expSec, type, strike) {
  const d = new Date(expSec * 1000);
  const yymmdd = `${String(d.getUTCFullYear()).slice(2)}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}`;
  return `${ticker.replace(/[.\-]/g, '')}${yymmdd}${type}${String(Math.round(strike * 1000)).padStart(8, '0')}`;
}

// Today's prints for up to `symbols.length` contracts, oldest first per symbol.
// One request (the limit is shared by all symbols, so callers keep the list short).
export async function optionTrades(env, symbols, startIso, deps = {}) {
  const get = deps.fetch || fetchWithTimeout;
  const qs = new URLSearchParams({ symbols: symbols.join(','), start: startIso, limit: '10000', sort: 'asc' });
  const r = await get(`https://data.alpaca.markets/v1beta1/options/trades?${qs}`, { headers: { 'APCA-API-KEY-ID': env.ALPACA_KEY_ID, 'APCA-API-SECRET-KEY': env.ALPACA_SECRET, Accept: 'application/json' } }, 9000);
  if (!r.ok) throw new Error(`Alpaca trades HTTP ${r.status}`);
  const d = await r.json();
  return { trades: d.trades || {}, more: !!d.next_page_token };
}
