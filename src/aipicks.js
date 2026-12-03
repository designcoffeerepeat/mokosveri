// AI portfolio picks page (#/ai-picks): the stocks ChatGPT, Claude, Gemini and
// Grok each chose with $100k in a Reddit experiment, grouped into near, medium
// and long term strategies and enriched with this site's live data (price,
// returns, score) and SEC Form 4 insider buying (code P only).
import { daysAgo, settle } from './util.js';
import { buildRows } from './watchlist.js';

export const AIPICKS_KEY = 'aipicks:v1';
export const INSIDER_WINDOW_DAYS = 90;

// The source post. Picks are copied from the post as written; the horizon
// buckets follow the post where it gives one, otherwise the AI's own stated
// reasoning (catalyst trades are near term, growth themes medium, compounders
// and index or dividend anchors long term).
export const POST = {
  title: 'I gave ChatGPT, Claude, Gemini and Grok $100k each',
  subreddit: 'r/TheRaceTo10Million',
  url: 'https://www.reddit.com/r/TheRaceTo10Million/comments/1yc0rtm/i_gave_chatgpt_claude_gemini_and_grok_100k_each/',
  posted: null,
  budget: 100000,
};

// One entry per AI. Each pick: ticker, amount (dollars of the $100k) or pct,
// horizon ('near' | 'medium' | 'long') and why (the AI's reasoning, short).
export const MODELS = [
  { id: 'chatgpt', name: 'ChatGPT', picks: [] },
  { id: 'claude', name: 'Claude', picks: [] },
  { id: 'gemini', name: 'Gemini', picks: [] },
  { id: 'grok', name: 'Grok', picks: [] },
];

export const HORIZONS = [
  { id: 'near', label: 'Near term', span: 'Weeks to 3 months', note: 'Catalyst and momentum trades. Size small, set a stop, and take profits into strength.' },
  { id: 'medium', label: 'Medium term', span: '3 to 12 months', note: 'Growth themes the AIs expect to play out over the next few earnings cycles.' },
  { id: 'long', label: 'Long term', span: '1 year and longer', note: 'Compounders and anchors to hold through drawdowns and add to on dips.' },
];

const pctOf = (p, budget) => (p.pct != null ? p.pct : p.amount != null ? (p.amount / budget) * 100 : null);

// Every picked ticker once, with which AIs chose it, their allocations and
// reasons, in its horizon bucket. A ticker the AIs put in different buckets
// goes in the one most of them chose (ties go to the longer horizon).
export function groupPicks(models = MODELS, budget = POST.budget) {
  const byT = new Map();
  for (const m of models) {
    for (const p of m.picks || []) {
      const t = String(p.ticker || '').toUpperCase();
      if (!t) continue;
      if (!byT.has(t)) byT.set(t, { ticker: t, name: p.name || null, by: [] });
      const e = byT.get(t);
      if (!e.name && p.name) e.name = p.name;
      e.by.push({ model: m.name, modelId: m.id, amount: p.amount ?? null, pct: pctOf(p, budget), horizon: p.horizon || 'medium', why: p.why || '' });
    }
  }
  const order = HORIZONS.map((h) => h.id);
  const picks = [...byT.values()].map((e) => {
    const votes = new Map();
    for (const b of e.by) votes.set(b.horizon, (votes.get(b.horizon) || 0) + 1);
    const horizon = [...votes.entries()].sort((a, b) => b[1] - a[1] || order.indexOf(b[0]) - order.indexOf(a[0]))[0][0];
    const totalPct = e.by.reduce((s, b) => s + (b.pct || 0), 0);
    return { ...e, horizon, count: e.by.length, avgPct: e.by.length ? totalPct / e.by.length : null };
  });
  // Most AIs first, then the biggest average allocation.
  picks.sort((a, b) => b.count - a.count || (b.avgPct || 0) - (a.avgPct || 0) || a.ticker.localeCompare(b.ticker));
  return HORIZONS.map((h) => ({ ...h, picks: picks.filter((p) => p.horizon === h.id) }));
}

// Tickers two or more AIs picked independently.
export function consensus(groups) {
  return groups.flatMap((g) => g.picks).filter((p) => p.count >= 2).sort((a, b) => b.count - a.count || (b.avgPct || 0) - (a.avgPct || 0));
}

export const allTickers = (models = MODELS) => [...new Set(models.flatMap((m) => (m.picks || []).map((p) => String(p.ticker || '').toUpperCase())).filter(Boolean))];

// Open market insider purchases (Form 4 code P, real price, real value) in the
// last INSIDER_WINDOW_DAYS for these tickers. Grants (A), exercises and
// conversions (M) and $0 transactions never count. 10b5-1 plan buys are
// counted separately so the page can flag them.
export async function insiderBuys(env, tickers, days = INSIDER_WINDOW_DAYS) {
  const out = new Map();
  if (!env.DB || !tickers.length) return out;
  const marks = tickers.map(() => '?').join(',');
  const r = await env.DB.prepare(
    `SELECT ticker, COUNT(DISTINCT accession || owner_cik) AS buys, COUNT(DISTINCT owner_cik) AS buyers, SUM(value) AS value,
       SUM(CASE WHEN plan_10b5 = 1 THEN 1 ELSE 0 END) AS plan_rows, MAX(tx_date) AS last
     FROM insider_tx WHERE code = 'P' AND price > 0 AND value > 0 AND tx_date >= ? AND ticker IN (${marks})
     GROUP BY ticker`
  )
    .bind(daysAgo(days), ...tickers)
    .all();
  for (const x of r.results || []) out.set(x.ticker, { buys: x.buys || 0, buyers: x.buyers || 0, value: x.value || 0, plan10b5: (x.plan_rows || 0) > 0, last: x.last || null });
  return out;
}

export async function buildAiPicks(env) {
  const groups = groupPicks();
  const tickers = allTickers();
  const [rowsR, insR] = await Promise.all([settle(tickers.length ? buildRows(env, tickers.map((t) => ({ ticker: t }))) : Promise.resolve([])), settle(insiderBuys(env, tickers))]);
  const rows = new Map(((rowsR.ok && rowsR.value) || []).map((r) => [r.ticker, r]));
  const ins = (insR.ok && insR.value) || new Map();
  const live = (t) => {
    const r = rows.get(t);
    if (!r) return null;
    return { name: r.name, price: r.price ?? null, change1d: r.change1d ?? null, ret1m: r.ret1m ?? null, ret3m: r.ret3m ?? null, ret1y: r.ret1y ?? null, ytd: r.ytd ?? null, rsi: r.rsi ?? null, vs200: r.vs200 ?? null, score: r.score ?? null, verdict: r.verdict || null, spark: r.spark || null, pending: !!r.pending };
  };
  const enrich = (p) => ({ ...p, name: p.name || (rows.get(p.ticker) || {}).name || null, live: live(p.ticker), insider: ins.get(p.ticker) || null });
  const outGroups = groups.map((g) => ({ ...g, picks: g.picks.map(enrich) }));
  return {
    post: POST,
    models: MODELS.map((m) => ({ id: m.id, name: m.name, picks: (m.picks || []).map((p) => ({ ...p, ticker: String(p.ticker).toUpperCase(), pct: pctOf(p, POST.budget) })) })),
    groups: outGroups,
    consensus: consensus(outGroups).map((p) => p.ticker),
    insiderDays: INSIDER_WINDOW_DAYS,
    pending: tickers.some((t) => (rows.get(t) || {}).pending),
    insiderError: insR.ok ? null : insR.error,
    updated: new Date().toISOString(),
  };
}
