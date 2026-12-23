// Yahoo's daily history sometimes comes back with an empty row for the last
// finished session (seen for every US stock on Dec 23, 2026, until Yahoo
// repairs it). Skipping the row makes the day before it look like yesterday,
// so "today" turns into a two day move and 1M counts from the wrong day.
//
// The live quote in the same response still knows both numbers: its price is
// the close of its own day, and its day change gives the close before that.
// This puts them back in place, with no extra request. Rows it can't work out
// stay empty, nothing is guessed.
//
// Takes a Yahoo chart result. Returns the quote columns and the set of row
// indexes where only the close is known (no volume, high or low).
export function repairDaily(r, interval) {
  const q = (r.indicators && r.indicators.quote && r.indicators.quote[0]) || {};
  const none = { q, closeOnly: new Set() };
  const ts = r.timestamp || [];
  const m = r.meta || {};
  const price = Number(m.regularMarketPrice);
  if (interval !== '1d' || !q.close || !(price > 0) || !m.regularMarketTime) return none;
  const empty = (i) => !(Number(q.close[i]) > 0);
  const day = (t) => Math.floor((t + (m.gmtoffset || 0)) / 86400);
  // The row the live quote belongs to. Before the open that is yesterday's.
  let at = ts.length - 1;
  while (at >= 0 && day(ts[at]) > day(m.regularMarketTime)) at--;
  if (at < 0 || day(ts[at]) !== day(m.regularMarketTime)) return none;

  const out = {};
  for (const k of ['open', 'high', 'low', 'close', 'volume']) out[k] = (q[k] || []).slice();
  const closeOnly = new Set();
  if (empty(at)) {
    out.close[at] = price;
    out.high[at] = m.regularMarketDayHigh ?? null;
    out.low[at] = m.regularMarketDayLow ?? null;
    out.volume[at] = m.regularMarketVolume ?? null;
    if (!(m.regularMarketVolume > 0)) closeOnly.add(at);
  }
  const chg = m.regularMarketChangePercent;
  if (at > 0 && empty(at - 1) && typeof chg === 'number' && isFinite(chg) && chg > -100) {
    out.close[at - 1] = +(price / (1 + chg / 100)).toFixed(4);
    closeOnly.add(at - 1);
  }
  return { q: out, closeOnly };
}
