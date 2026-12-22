// Odds from prediction markets on one company: Polymarket (real money) and
// Manifold (play money, but its questions run years out). Every bet is shown
// with its own question, end date and link. Same-day "up or down" bets are
// left out, and so are ones with a wide gap between buyers and sellers, whose
// price says little.
import { daysUntil, horizonOf } from './horizons.js';
import { nameMatcher, namedIn, bareName } from './names.js';
import { getJSON, BROWSER_UA } from '../util.js';
import { cleanCopy } from '../analysis/summary.js';

const headers = { 'User-Agent': BROWSER_UA, Accept: 'application/json' };
const MAX_SPREAD = 0.15;
const num = (s) => Number(String(s).replace(/[$,]/g, ''));
const r2 = (x) => Math.round(x * 100) / 100;
const first = (v) => {
  if (Array.isArray(v)) return v[0];
  try {
    return JSON.parse(v)[0];
  } catch {
    return null;
  }
};

// "$165.05", "$4T" or "10 trillion USD", as a price per share.
function levelOf(text, { price, marketCap }) {
  const m = String(text).match(/\$\s?(\d[\d,]*(?:\.\d+)?)\s?(t|tn|trillion|b|bn|billion)?\b/i) || String(text).match(/\b(\d+(?:\.\d+)?)[- ]?(trillion|billion)(?: usd| dollars?)?\b/i);
  if (!m) return null;
  let v = num(m[1]);
  const unit = (m[2] || '')[0];
  if (unit) {
    if (!marketCap || !price) return null;
    v = ((v * (unit.toLowerCase() === 't' ? 1e12 : 1e9)) / marketCap) * price;
  }
  return v > 0 ? v : null;
}

// Being more likely than not to end above a higher price is a bullish bet, and
// the other way round. Doubting a far-off price is not a view either way.
function sideOf(level, p, price, below = false) {
  if (!level || !price) return null;
  if (!below) return level > price * 1.03 && p >= 0.5 ? 1 : level < price * 0.97 && p < 0.5 ? -1 : null;
  return level < price * 0.97 && p >= 0.5 ? -1 : level > price * 1.03 && p < 0.5 ? 1 : null;
}

const mentions = (matcher, ticker, title) => title.includes(`(${ticker})`) || namedIn(title, matcher);

// Songs, shows and model scoreboards say nothing about a share price, and
// gossip about a real person has no place here.
const OFF_TOPIC = /\b(?:songs?|albums?|artists?|movies?|films?|shows?|episodes?|seasons?|box office|arena|scores?|leaderboard|app store|says?|mentions?|tweets?|hot ?dogs?|encryption|affairs?|scandals?|divorce\w*|arrest\w*|jail|prison|dies?|dead|death|vs)\b/i;
// A bet that is all but settled tells nobody anything.
const settled = (p) => p <= 0.05 || p >= 0.95;
const BLANK = /_{2,}|\.{3}|\u2026/;

export function polyBets(json, ctx) {
  const { ticker, name, price, today } = ctx;
  const matcher = nameMatcher(ticker, name);
  const out = [];
  for (const e of (json && json.events) || []) {
    if (!e || e.closed || e.ended || e.active === false || !e.slug) continue;
    const title = cleanCopy(e.title || '').replace(/\s+/g, ' ').trim();
    if (/\bup or down\b/i.test(title) || OFF_TOPIC.test(title) || !mentions(matcher, ticker, title)) continue;
    const end = String(e.endDate || '').slice(0, 10);
    if (!end || daysUntil(end, today) < 2) continue;
    const link = `https://polymarket.com/event/${e.slug}`;
    const base = { src: 'Polymarket', title, link, end };
    const rows = (e.markets || [])
      .filter((m) => m && !m.closed)
      .map((m) => ({ label: cleanCopy(m.groupItemTitle || ''), q: cleanCopy(m.question || ''), p: Number(first(m.outcomePrices)), spread: Number(m.spread) }))
      .filter((m) => m.p >= 0 && m.p <= 1 && (isNaN(m.spread) || m.spread <= MAX_SPREAD));
    if (!rows.length) continue;
    if (/\b(?:close|closes|finish|finishes|end)\b.*\babove\b/i.test(title) && rows.length > 1) {
      const bet = aboveLadder(rows, price);
      if (bet) out.push({ ...base, kind: 'above', ...bet });
    } else if (/\b(?:hit|touch|reach)\b/i.test(title) && rows.some((r) => /[\u2191\u2193]/.test(r.label))) {
      const bet = touchLadder(rows, price);
      if (bet) out.push({ ...base, kind: 'touch', ...bet });
    } else if (/\bby\b[^?]*(?:___|\.\.\.|\?)/i.test(title) && rows.length > 1 && levelOf(title, ctx)) {
      // One price, several dates: the last date inside each time frame.
      const level = levelOf(title, ctx);
      const byH = {};
      for (const r of rows) {
        const d = Date.parse(`${r.label} 12:00 UTC`);
        if (!d) continue;
        const day = new Date(d).toISOString().slice(0, 10);
        const left = daysUntil(day, today);
        if (left >= 2 && (!byH[horizonOf(left)] || byH[horizonOf(left)].end < day)) byH[horizonOf(left)] = { end: day, p: r.p };
      }
      for (const b of Object.values(byH)) out.push({ ...base, kind: 'touch', end: b.end, [level > price ? 'up' : 'down']: [r2(level), b.p], side: b.p >= 0.5 ? (level > price ? 1 : -1) : null });
    } else if (rows.length === 1) {
      const { p, q } = rows[0];
      if (settled(p)) continue;
      // With one answer left, its own question fills in the "above ___".
      if (BLANK.test(title)) base.title = q;
      if (!base.title || BLANK.test(base.title)) continue;
      const level = /\b(?:above|below|over|under|reach|market cap|close|hit)\b/i.test(title) ? levelOf(title, ctx) : null;
      const below = /\b(?:below|under)\b/i.test(title);
      if (level && price && level > price * 0.1 && level < price * 12) out.push({ ...base, kind: 'yes', p, level: r2(level), below, side: sideOf(level, p, price, below) });
      else out.push({ ...base, kind: 'event', p });
    } else if (/\b(?:revenue|earnings|eps|deliver)/i.test(title) && /above/i.test(title)) {
      const bet = midpoint(rows.map((r) => ({ k: num((r.label.match(/[\d.,]+/) || [''])[0]), p: r.p, label: r.label })).filter((r) => r.k > 0));
      if (bet) out.push({ ...base, kind: 'number', mid: bet.near.label, p: bet.near.p });
    }
  }
  return out;
}

// The price where a ladder of "above $X" bets crosses even odds.
function midpoint(rows) {
  const s = [...rows].sort((a, b) => a.k - b.k);
  if (s.length < 2) return null;
  let mid = null;
  for (let i = 1; i < s.length; i++) {
    const [a, b] = [s[i - 1], s[i]];
    if (a.p >= 0.5 && b.p < 0.5) mid = a.k + ((a.p - 0.5) / Math.max(1e-6, a.p - b.p)) * (b.k - a.k);
  }
  const near = [...s].sort((a, b) => Math.abs(a.p - 0.5) - Math.abs(b.p - 0.5))[0];
  return { mid, near, rows: s };
}
function aboveLadder(rows, price) {
  const m = midpoint(rows.map((r) => ({ k: num((r.label.match(/\$?\s?[\d,]+(?:\.\d+)?/) || [''])[0]), p: r.p })).filter((r) => r.k > 0));
  if (!m || !m.mid) return null;
  // Two rungs that say the most: the nearest ones on either side of even odds.
  const hi = m.rows.filter((r) => r.p < 0.5).sort((a, b) => b.p - a.p)[0];
  const lo = m.rows.filter((r) => r.p >= 0.5).sort((a, b) => a.p - b.p)[0];
  return { mid: r2(m.mid), rows: [lo, hi].filter(Boolean).map((r) => [r.k, r.p]), side: price ? (m.mid > price * 1.02 ? 1 : m.mid < price * 0.98 ? -1 : 0) : null };
}
function touchLadder(rows, price) {
  const parse = (arrow) => rows.filter((r) => r.label.includes(arrow)).map((r) => ({ k: num((r.label.match(/[\d,]+(?:\.\d+)?/) || [''])[0]), p: r.p }));
  const pick = (list, ok) => list.filter((r) => r.k > 0 && ok(r.k) && r.p >= 0.03 && r.p <= 0.9).sort((a, b) => b.p - a.p)[0];
  const up = pick(parse('\u2191'), (k) => !price || k > price * 1.01);
  const down = pick(parse('\u2193'), (k) => !price || k < price * 0.99);
  return up || down ? { up: up ? [up.k, up.p] : null, down: down ? [down.k, down.p] : null, side: null } : null;
}

// Manifold: only plain price questions with enough forecasters.
export const MIN_FORECASTERS = 10;
export function manifoldBets(list, ctx) {
  const { ticker, name, price, today, now = Date.now() } = ctx;
  const matcher = nameMatcher(ticker, name);
  const out = [];
  for (const m of Array.isArray(list) ? list : []) {
    if (!m || m.outcomeType !== 'BINARY' || m.isResolved || !(m.probability >= 0) || (m.uniqueBettorCount || 0) < MIN_FORECASTERS || !m.closeTime) continue;
    if (m.createdTime && now - m.createdTime > 730 * 864e5) continue;
    const title = cleanCopy(m.question || '').replace(/\s+/g, ' ').trim();
    // Races between two companies ("overtake Nvidia") are not about one price.
    if (OFF_TOPIC.test(title) || !mentions(matcher, ticker, title) || /\b(?:overtake|exceeds? (?:[A-Z]{3,5}|Apple|Nvidia|Tesla) stock|merge|merger|purchase|acquire|before dropping)\b/i.test(title) || /\b(?:or|OR|and|vs\.?|than|before) (?:Apple|Microsoft|Nvidia|NVIDIA|Tesla|Google|Amazon|Meta|[A-Z]{3,5}\b)/.test(title)) continue;
    const end = new Date(Math.min(m.closeTime, 4e12)).toISOString().slice(0, 10);
    const days = daysUntil(end, today);
    if (days < 7 || days > 365 * 12) continue;
    const p = m.probability;
    if (settled(p)) continue;
    const base = { src: 'Manifold', title, link: /^https:\/\/manifold\.markets\//.test(m.url || '') ? m.url : `https://manifold.markets/${m.creatorUsername}/${m.slug}`, end, people: m.uniqueBettorCount, p: r2(p) };
    if (/\boutperform\b.*\bs&p\b/i.test(title)) {
      out.push({ ...base, kind: 'event', side: p >= 0.55 ? 1 : p <= 0.45 ? -1 : 0 });
      continue;
    }
    if (!/\b(?:stock|share|shares|price|close|closes|trade|trades|market cap|reach|hit|above|below)\b/i.test(title)) continue;
    const level = levelOf(title, ctx);
    if (!level || !price || level < price * 0.15 || level > price * 10) continue;
    const below = /\b(?:below|under|or lower|drop to|fall to)\b/i.test(title);
    out.push({ ...base, kind: 'yes', level: r2(level), below, side: sideOf(level, p, price, below) });
  }
  return out;
}

export async function fetchBets(ctx) {
  const bare = bareName(ctx.name) || ctx.ticker;
  const get = (url) => getJSON(url, { headers }, 9000).then((v) => ({ v })).catch((e) => ({ e }));
  const poly = (q) => get(`https://gamma-api.polymarket.com/public-search?q=${encodeURIComponent(q)}&limit_per_type=12&events_status=active&optimized=true`);
  const mani = (q) => get(`https://api.manifold.markets/v0/search-markets?term=${encodeURIComponent(q)}&filter=open&sort=liquidity&limit=30`);
  const [a, b, c] = await Promise.all([poly(ctx.ticker), poly(`${bare} stock`), mani(bare)]);
  if (a.e && b.e && c.e) throw a.e;
  const seen = new Set();
  const list = [];
  for (const x of [...(a.v ? polyBets(a.v, ctx) : []), ...(b.v ? polyBets(b.v, ctx) : []), ...(c.v ? manifoldBets(c.v, ctx) : [])]) {
    const k = `${x.link}:${x.end}`;
    if (!seen.has(k)) list.push(x);
    seen.add(k);
  }
  return { bets: pickBets(list, ctx.today), missing: [a.e && b.e ? 'Polymarket' : null, c.e ? 'Manifold' : null].filter(Boolean) };
}

// A few per time frame. For Polymarket's weekly and monthly ladders the one
// that runs longest inside the time frame says the most.
export function pickBets(list, today, per = 4) {
  const out = [];
  const byH = { weeks: [], near: [], long: [] };
  for (const b of list) {
    const h = horizonOf(daysUntil(b.end, today));
    if (h) byH[h].push({ ...b, h });
  }
  for (const h of Object.keys(byH)) {
    const best = {};
    const rest = [];
    for (const b of byH[h]) {
      if (b.src === 'Polymarket' && (b.kind === 'above' || b.kind === 'touch')) {
        if (!best[b.kind] || b.end > best[b.kind].end) best[b.kind] = b;
      } else rest.push(b);
    }
    const rank = (b) => (b.kind === 'yes' ? 0 : b.kind === 'number' ? 1 : 2) * 10 + (b.src === 'Polymarket' ? 0 : 1) + Math.abs(b.p - 0.5);
    out.push(...[best.above, best.touch].filter(Boolean), ...rest.sort((x, y) => rank(x) - rank(y)).slice(0, per - Object.keys(best).length));
  }
  return out;
}
