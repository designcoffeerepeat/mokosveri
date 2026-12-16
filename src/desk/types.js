// Pro desk data contracts (JSDoc only, no runtime code). The Worker builds a
// DeskReport per ticker at /api/desk/TICKER; the page renders only from it,
// so any source can be swapped (Polygon, Finnhub, Unusual Whales...) by
// changing src/desk/report.js or src/desk/providers.js without touching the UI.

/**
 * @typedef {'bull'|'neutral'|'bear'} Tier
 *
 * @typedef {Object} PillarItem
 * @property {string} text
 * @property {number} pts            Signed points this rule moved its pillar.
 *
 * @typedef {Object} Pillar
 * @property {'technicals'|'smart'|'fundamentals'|'sentiment'} id
 * @property {string} label
 * @property {number} max
 * @property {number} points         0..max, after clamping.
 * @property {number} neutral        Midpoint the pillar starts from.
 * @property {number} delta          points - neutral.
 * @property {boolean} hasData
 * @property {PillarItem[]} items
 *
 * @typedef {Object} Signal
 * @property {number} score          0..100.
 * @property {Tier} tier
 * @property {string} label          "Bullish / Buy Zone", "Neutral / Hold" or "Bearish / Avoid".
 * @property {Pillar[]} pillars
 * @property {number} coverage       Share of pillars with data, 0..1.
 *
 * @typedef {Object} RangeStat
 * @property {number} days
 * @property {number} hi
 * @property {number} lo
 * @property {number} pos            0..1, where the price sits in the range.
 * @property {number} offHighPct     % below the high (negative or 0).
 *
 * @typedef {Object} InsiderRow
 * @property {string} date
 * @property {string} owner
 * @property {string} title
 * @property {'P'|'S'} code          Form 4 code: P open market buy, S open market sale.
 * @property {number} shares
 * @property {number} price
 * @property {number} value
 * @property {boolean} plan10b5
 *
 * @typedef {Object} DeskCard        What the watchlist grid needs.
 * @property {string} ticker
 * @property {string} name
 * @property {number} price
 * @property {number|null} change1d
 * @property {number[]} spark        Last 30 daily closes.
 * @property {Signal} signal         Pillars trimmed to {id,label,points,max}.
 * @property {number|null} rsi14
 * @property {{trend:'Bullish'|'Bearish'|'Neutral'|'Quiet', velocity:number|null}} social
 * @property {{direction:'Buying'|'Selling'|'None', netValue:number}} insider
 * @property {Object<string, RangeStat>} ranges   Keyed by days: 14, 30, 90, 252.
 *
 * @typedef {Object} DeskReport      Everything the detail page renders.
 * @property {string} ticker
 * @property {string} name
 * @property {string} asOf
 * @property {{price:number, change1d:number|null}} quote
 * @property {Signal} signal
 * @property {Object} technicals
 * @property {Object} insider        { rows: InsiderRow[], net, days }
 * @property {Object} options        Put/call, premium split, ATM IV, IV rank, large orders.
 * @property {Object} institutions   13F ownership change, top buyers and sellers.
 * @property {import('./providers.js').DarkPoolResult} darkPool
 * @property {Object} short          Short % of float, days to cover, squeeze risk.
 * @property {Object} social         Per source and aggregate sentiment, mention velocity.
 * @property {Object[]} news         Headlines with tone and catalyst tags.
 * @property {Object} fundamentals   Valuation vs peers, analyst consensus, earnings.
 * @property {Object<string, boolean>} sources  Which feeds answered.
 */

export {};
