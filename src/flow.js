// Reading an unusual options order: was it likely bought or sold, a sweep, a
// block or a spread leg, and did it open new positions? Everything here is an
// inference and is labelled with a confidence.
//
//  - Trade prints (optional, free Alpaca feed): OPRA condition codes mark
//    intermarket sweeps (ISO) and multi-leg (spread) trades outright, floor and
//    auction crosses point to negotiated blocks, prints at the same moment on
//    several exchanges are a sweep, and the tick test (each print against the
//    one before it) gives the aggressor side.
//  - Chain snapshots (always): where the last trade sat in the bid/ask, and
//    whether implied volatility rose or fell while the new volume came in.
//    Buyers lifting offers push IV up; sellers hitting bids push it down.
//  - Next day open interest (always): OI rising by most of the volume means
//    new positions were opened; falling means positions were closed.

// OPRA trade condition codes (Options Price Reporting Authority).
const ISO = new Set(['S', 'b', 'd']); // intermarket sweep executions
const MULTI_LEG = new Set('fghijklmnopqrst'.split('')); // spread and stock/option combos
const CROSS = new Set(['a', 'c', 'e']); // auction, cross and floor trades (negotiated)
const SKIP = new Set(['A', 'C', 'E', 'G', 'u', 'v']); // cancels, compression, after hours
export const BLOCK_MIN = 200; // contracts in one print
const CLUSTER_MS = 1000;

export const keyOf = (h) => `${h.type}${h.strike}@${h.exp}`;

// Summarise one contract's prints for the day.
export function analyzePrints(prints) {
  const list = (prints || []).filter((p) => p && p.s > 0 && p.p > 0 && !SKIP.has(p.c));
  const out = { prints: list.length, volume: 0, sweepVol: 0, blockVol: 0, spreadVol: 0, buyVol: 0, sellVol: 0, largest: null };
  if (!list.length) return out;
  // Sweeps: ISO flagged prints, plus bursts that hit two or more exchanges
  // within a second.
  const ms = list.map((p) => Date.parse(p.t));
  const inBurst = new Array(list.length).fill(false);
  for (let i = 0; i < list.length; ) {
    let j = i;
    while (j + 1 < list.length && ms[j + 1] - ms[i] <= CLUSTER_MS) j++;
    if (j > i && new Set(list.slice(i, j + 1).map((p) => p.x)).size >= 2) for (let k = i; k <= j; k++) inBurst[k] = true;
    i = j + 1;
  }
  let lastPx = null;
  let lastSide = 0;
  list.forEach((p, i) => {
    out.volume += p.s;
    const leg = MULTI_LEG.has(p.c);
    if (leg) out.spreadVol += p.s;
    else if (ISO.has(p.c) || inBurst[i]) out.sweepVol += p.s;
    else if (p.s >= BLOCK_MIN || CROSS.has(p.c)) out.blockVol += p.s;
    if (!out.largest || p.s > out.largest.size) out.largest = { size: p.s, price: p.p, at: p.t, cond: p.c || '', exch: p.x || '' };
    // Tick test. Spread legs trade at a package price, so they are left out.
    if (leg) return;
    const side = lastPx == null ? 0 : p.p > lastPx ? 1 : p.p < lastPx ? -1 : lastSide;
    if (side > 0) out.buyVol += p.s;
    else if (side < 0) out.sellVol += p.s;
    lastPx = p.p;
    lastSide = side;
  });
  return out;
}

// What kind of order the prints look like.
export function orderKind(a) {
  if (!a || !a.volume) return null;
  const share = (v) => v / a.volume;
  if (share(a.spreadVol) >= 0.5) return { kind: 'spread', confidence: 'high', why: `${pct(share(a.spreadVol))} of the contracts traded as part of a multi-leg (spread) order` };
  if (share(a.sweepVol) >= 0.4) return { kind: 'sweep', confidence: share(a.sweepVol) >= 0.6 ? 'high' : 'medium', why: `${pct(share(a.sweepVol))} of the contracts were intermarket sweeps (filled across exchanges at once)` };
  if (share(a.blockVol) >= 0.4) return { kind: 'block', confidence: share(a.blockVol) >= 0.6 ? 'high' : 'medium', why: `${pct(share(a.blockVol))} of the contracts came in large single prints or crosses (largest ${a.largest.size.toLocaleString('en-US')})` };
  return { kind: 'split', confidence: 'medium', why: `spread over ${a.prints.toLocaleString('en-US')} smaller prints, no single sweep or block` };
}

const pct = (x) => `${Math.round(x * 100)}%`;

// Likely bought or sold. `hit` is the flagged contract now, `prev` the same
// contract at the previous scan (or null), `prints` the analyzePrints result
// (or null). Returns { side: 'bought' | 'sold' | null, confidence, why[] }.
export function inferSide(hit, prev = null, prints = null) {
  const why = [];
  let score = 0;
  let signals = 0;
  if (prints && prints.buyVol + prints.sellVol >= Math.max(50, prints.volume * 0.3)) {
    const b = prints.buyVol / (prints.buyVol + prints.sellVol);
    if (b >= 0.6 || b <= 0.4) {
      const strong = b >= 0.75 || b <= 0.25;
      score += (b >= 0.6 ? 1 : -1) * (strong ? 3 : 2);
      signals++;
      why.push(b >= 0.6 ? `${pct(b)} of the volume traded on upticks (buyers paying up)` : `${pct(1 - b)} of the volume traded on downticks (sellers hitting bids)`);
    }
  }
  if (hit.side === 'ask' || hit.side === 'bid') {
    score += hit.side === 'ask' ? 1 : -1;
    signals++;
    why.push(hit.side === 'ask' ? 'last trade at or near the ask' : 'last trade at or near the bid');
  }
  if (prev && hit.ivRaw != null && prev.ivRaw != null && hit.volume - prev.volume >= Math.max(200, prev.volume * 0.2)) {
    const d = (hit.ivRaw - prev.ivRaw) * 100;
    if (Math.abs(d) >= 1) {
      score += d > 0 ? 1 : -1;
      signals++;
      why.push(`implied volatility ${d > 0 ? 'rose' : 'fell'} ${Math.abs(d).toFixed(1)} points while ${(hit.volume - prev.volume).toLocaleString('en-US')} more contracts traded`);
    }
  }
  if (!signals || score === 0) return { side: null, confidence: null, why: why.length ? [...why, 'signals disagree'] : [] };
  const side = score > 0 ? 'bought' : 'sold';
  const mag = Math.abs(score);
  const conflict = signals > 1 && mag < signals; // at least one signal pointed the other way
  const confidence = mag >= 4 && !conflict ? 'high' : mag >= 2 && !conflict ? 'medium' : 'low';
  return { side, confidence, why };
}

// Next session's open interest against the flagged volume.
export function followUp(hit, newOi) {
  if (newOi == null || !hit.volume) return null;
  const change = newOi - (hit.oi || 0);
  const share = change / hit.volume;
  const verdict = share >= 0.6 ? 'opened' : share <= -0.3 ? 'closed' : 'mixed';
  return {
    change,
    newOi,
    verdict,
    why:
      verdict === 'opened'
        ? `open interest rose ${change.toLocaleString('en-US')} on ${hit.volume.toLocaleString('en-US')} contracts traded: mostly new positions`
        : verdict === 'closed'
          ? `open interest fell ${(-change).toLocaleString('en-US')}: mostly existing positions closed`
          : `open interest changed ${change >= 0 ? '+' : ''}${change.toLocaleString('en-US')} on ${hit.volume.toLocaleString('en-US')} traded: a mix, or opened and closed the same day`,
  };
}
