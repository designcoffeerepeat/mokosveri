// Pro desk data providers that have no free live source yet.
//
// Each provider is a function (env, ticker, ctx) => Promise<Result>, where
// Result always carries { source, sample }. `sample: true` means the numbers
// are placeholders, shown with a "Sample data" badge and never counted in the
// Composite Signal Score. To go live, write a function with the same shape
// (for example one that calls Polygon.io, Unusual Whales or FINRA ATS data with
// a key from `env`) and put it in PROVIDERS below. Nothing else changes.

/**
 * @typedef {Object} DarkPoolResult
 * @property {string} source          Who supplied the data.
 * @property {boolean} sample         True for placeholder data.
 * @property {number|null} offExchangePct  Off exchange (dark pool + internalized) share of total volume, %.
 * @property {number|null} avg20Pct   20 day average of the same, %.
 * @property {'Accumulation'|'Distribution'|'Neutral'|null} bias  Direction read, if the feed has one.
 * @property {string} note            One line shown under the numbers.
 */

// Small stable hash so a ticker's sample numbers do not jump between loads.
export function seeded(ticker, salt = 0) {
  let h = 2166136261 ^ salt;
  for (const ch of String(ticker)) {
    h ^= ch.charCodeAt(0);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 10000) / 10000;
}

/** @returns {Promise<DarkPoolResult>} */
export async function sampleDarkPool(env, ticker) {
  const a = seeded(ticker, 1);
  const b = seeded(ticker, 2);
  const avg = 38 + a * 12; // US large caps typically print 35% to 50% off exchange
  const today = avg + (b - 0.5) * 8;
  return {
    source: 'Sample data (no live dark pool feed connected)',
    sample: true,
    offExchangePct: +today.toFixed(1),
    avg20Pct: +avg.toFixed(1),
    bias: null,
    note: 'Placeholder until a dark pool feed (FINRA ATS, Polygon, Unusual Whales) is connected. Not used in the score.',
  };
}

export const PROVIDERS = {
  darkPool: sampleDarkPool,
};
