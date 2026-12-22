// The stocks the signal pages are showing right now, so the outlook page looks
// ahead for the same names. Everything is read from what those pages already
// stored: no fetches.
import { boardPage } from '../desk/board.js';
import { yoloList, FUNDS } from '../yololist.js';
import { AIPICKS_KEY, HELD_KEY, INDEX, TBILLS, SECTOR_FUNDS } from '../aipicks.js';
import { RADAR_KEY } from '../radar.js';
import { cached } from '../util.js';

// `to` is where each page lives. Saved stocks are the visitor's own, sent along
// with the request.
export const PAGES = [
  { id: 'saved', label: 'Saved stocks', to: '#/desk' },
  { id: 'desk', label: 'Pro desk', to: '#/desk' },
  { id: 'yolo', label: 'YOLO', to: '/yolo' },
  { id: 'buzz', label: 'Buzz', to: '#/' },
  { id: 'strategies', label: 'Strategies', to: '#/ai-picks' },
  { id: 'breakout', label: 'Breakout watch', to: '#/' },
  { id: 'radar', label: 'Under the radar', to: '#/radar' },
];
const MAX_EACH = { desk: 30, yolo: 24, buzz: 34, strategies: 40, breakout: 20, radar: 12 };
export const MAX_STOCKS = 90;
const NOT_STOCKS = new Set([...Object.keys(FUNDS), ...Object.keys(SECTOR_FUNDS), INDEX, TBILLS, 'VOO', 'VTI', 'IVV', 'TQQQ', 'SQQQ', 'SOXL', 'SOXS', 'UVXY', 'VXX', 'TLT', 'GLD', 'SLV', 'IBIT', 'USO', 'SMH', 'ARKK', 'BITO', 'HYG', 'XBI', 'KRE', 'EEM', 'FXI', 'KWEB']);

// `lists` maps a page id to its rows in page order. Names on more pages come
// first, then the ones highest up on any page.
export function shapeSignals(lists, max = MAX_STOCKS) {
  const by = new Map();
  for (const p of PAGES) {
    const seen = new Set();
    for (const r of lists[p.id] || []) {
      const t = r && r.ticker;
      if (!t || seen.has(t) || NOT_STOCKS.has(t) || /ETF|FUND|INDEX/i.test(r.type || '') || /[=^]/.test(t)) continue;
      if (seen.size >= MAX_EACH[p.id]) break;
      seen.add(t);
      const x = by.get(t) || { ticker: t, name: '', on: [], best: 999 };
      x.on.push(p.id);
      x.name = x.name || r.name || '';
      x.best = Math.min(x.best, seen.size);
      by.set(t, x);
    }
  }
  return [...by.values()]
    .sort((a, b) => b.on.length - a.on.length || a.best - b.best || a.ticker.localeCompare(b.ticker))
    .slice(0, max)
    .map(({ ticker, name, on }) => ({ ticker, name, on }));
}

// Adds saved stocks to the list, ahead of others on as many pages.
export const MAX_SAVED = 40;
export function withSaved(signals, saved = []) {
  const by = new Map(signals.map((s) => [s.ticker, s]));
  for (const t of saved.slice(0, MAX_SAVED)) {
    if (/[=^]|-USD$/.test(t)) continue;
    const x = by.get(t) || { ticker: t, name: '', on: [] };
    by.set(t, { ...x, on: ['saved', ...x.on.filter((p) => p !== 'saved')] });
  }
  return [...by.values()].sort((a, b) => b.on.length - a.on.length || b.on.includes('saved') - a.on.includes('saved'));
}

export async function signalStocks(env) {
  return cached(env, 'olsig:v2', 1200, async () => {
    const kv = (k) => env.CACHE.get(k, 'json').catch(() => null);
    const db = async (k) => {
      const r = await env.DB.prepare('SELECT v FROM cache WHERE k = ?').bind(k).first().catch(() => null);
      return r ? JSON.parse(r.v) : null;
    };
    const [desk, yolo, buzz, ai, held, breakout, radar] = await Promise.all([
      boardPage(env).catch(() => null),
      yoloList(env).catch(() => null),
      kv('buzz:v1'),
      kv(AIPICKS_KEY),
      db(HELD_KEY),
      kv('breakout:v1'),
      db(RADAR_KEY),
    ]);
    const b = buzz || {};
    return shapeSignals({
      desk: desk && desk.green,
      yolo: yolo && yolo.items,
      buzz: [...(b.positive || []), ...(b.negative || []), ...(b.mostTalked || [])],
      strategies: ai ? (ai.strategies || []).flatMap((s) => s.holdings || []) : held,
      breakout: breakout && breakout.picks,
      radar: radar && radar.picks,
    });
  });
}
