// Pro desk report for one ticker: the full analysis (cached by /api/analyze)
// plus option chain, 13F holders, earnings, peers and our own mention history,
// shaped into a DeskReport (see types.js) and scored with deskScore.
import { settle, daysBetween } from '../util.js';
import { chart, quoteSummaryModules, raw } from '../sources/yahoo.js';
import { optionChain } from '../sources/options.js';
import { valuation, peers as peerList, earnings as earningsFor } from '../sources/fundamentals.js';
import { tickerInsiderFromDb } from '../sources/sec.js';
import { atr } from '../analysis/technicals.js';
import { findUnusual, readState, sideHint } from '../unusual.js';
import { deskScore } from './score.js';
import { PROVIDERS } from './providers.js';

const ok = (x) => typeof x === 'number' && isFinite(x);
const r2 = (x, d = 2) => (ok(x) ? +x.toFixed(d) : null);
const DAY = 864e5;
export const RANGE_DAYS = [14, 30, 90, 252];
export const INSIDER_WINDOW = 90;
const isCSuite = (t) => /CEO|Chief Executive|CFO|Chief Financial|President|Chair|COO|Chief Operating/i.test(t || '');

// ---------- price ranges and momentum ----------
export function rangeStats(bars, days, price = null) {
  if (!bars || !bars.length) return null;
  const w = bars.slice(-days);
  const hi = Math.max(...w.map((b) => (ok(b.h) ? b.h : b.c)));
  const lo = Math.min(...w.map((b) => (ok(b.l) ? b.l : b.c)));
  const p = ok(price) ? price : w[w.length - 1].c;
  return { days, hi: r2(hi), lo: r2(lo), pos: hi > lo ? r2(Math.min(1, Math.max(0, (p - lo) / (hi - lo))), 3) : 0.5, offHighPct: hi ? r2((p / hi - 1) * 100, 1) : null };
}

export function momentum(bars) {
  if (!bars || bars.length < 15) return {};
  const n = bars.length;
  const prev10 = bars.slice(-11, -1).filter((b) => !b.closeOnly).map((b) => b.v || 0);
  const avg10 = prev10.reduce((s, v) => s + v, 0) / (prev10.length || 1);
  const a = atr(bars, 14);
  const last = bars[n - 1].c;
  return { rvol10: avg10 ? r2(bars[n - 1].v / avg10) : null, avgVol10: Math.round(avg10), lastVol: bars[n - 1].v || 0, atr14: r2(a), atrPct: a && last ? r2((a / last) * 100) : null };
}

// ---------- insiders ----------
// Merges the analysis rows (SEC direct, 30 days) with our Form 4 store (90
// days). Only code P buys with a real price and code S sales are kept, per the
// insider buying rule: grants (A), exercises (M), $0 and compensation rows
// never count as buying. 10b5-1 trades are flagged.
export function insiderRows(analysisTx, dbRows) {
  const out = [];
  const seen = new Set();
  const add = (x) => {
    const code = x.code;
    if (code !== 'P' && code !== 'S') return;
    if (code === 'P' && !(Number(x.price) > 0 && Number(x.shares) > 0) ) return;
    if (code === 'P' && x.comp) return;
    const date = x.date || x.tx_date;
    const k = `${String(x.owner || '').toLowerCase()}|${date}|${code}|${Math.round(Number(x.shares) || 0)}`;
    if (seen.has(k)) return;
    seen.add(k);
    out.push({ date, owner: x.owner || '', title: x.title || '', code, shares: Number(x.shares) || 0, price: r2(Number(x.price)), value: Math.round(Number(x.value) || (Number(x.shares) || 0) * (Number(x.price) || 0)), plan10b5: !!(x.plan10b5 || x.plan_10b5) });
  };
  for (const x of analysisTx || []) add(x);
  for (const x of dbRows || []) add(x);
  return out.sort((a, b) => String(b.date).localeCompare(String(a.date)));
}

export function insiderNet(rows) {
  const buys = rows.filter((r) => r.code === 'P');
  const sells = rows.filter((r) => r.code === 'S');
  const real = buys.filter((b) => !b.plan10b5);
  const planBuys = buys.length - real.length;
  // 10b5-1 plan buys count at half weight.
  const buyValue = real.reduce((s, b) => s + b.value, 0) + 0.5 * buys.filter((b) => b.plan10b5).reduce((s, b) => s + b.value, 0);
  const sellValue = sells.reduce((s, b) => s + b.value, 0);
  const planSellValue = sells.filter((s) => s.plan10b5).reduce((a, b) => a + b.value, 0);
  const netValue = buyValue - sellValue;
  const buyers = new Set(buys.map((b) => b.owner)).size;
  // Direction reads discretionary money: open market buys against sales made
  // outside 10b5-1 plans (scheduled plan sales say little about conviction).
  const discNet = buyValue - (sellValue - planSellValue);
  const direction = !rows.length ? 'None' : discNet > 0 ? 'Buying' : discNet < 0 ? 'Selling' : netValue < 0 ? 'Plan selling' : 'None';
  return {
    buyers,
    sellers: new Set(sells.map((b) => b.owner)).size,
    buyValue: Math.round(buyValue),
    sellValue: Math.round(sellValue),
    planSellValue: Math.round(planSellValue),
    planBuys,
    netValue: Math.round(netValue),
    discretionaryNet: Math.round(discNet),
    csuiteBuy: buys.some((b) => isCSuite(b.title)),
    direction,
  };
}

// ---------- options ----------
const LARGE = { minVolume: 250, minRatio: 1.2, minPremium: 100_000, minPrice: 0.05, maxItmPct: 15 };
const mid = (c) => (ok(c.bid) && ok(c.ask) && c.ask >= c.bid && c.ask > 0 ? (c.bid + c.ask) / 2 : ok(c.last) ? c.last : 0);

export function orderTag(type, side) {
  if (side === 'ask') return type === 'C' ? 'Bullish' : 'Bearish';
  if (side === 'bid') return type === 'C' ? 'Bearish' : 'Bullish';
  return type === 'C' ? 'Bullish lean' : 'Bearish lean';
}

export function optionsSummary(chain, now = Date.now(), extraHits = []) {
  if (!chain || !chain.chain || !(chain.calls || []).length) return { available: false, note: 'No listed options found.' };
  let callVol = 0;
  let putVol = 0;
  let callPrem = 0;
  let putPrem = 0;
  let callOi = 0;
  let putOi = 0;
  for (const c of chain.calls) {
    callVol += c.vol || 0;
    callOi += c.oi || 0;
    callPrem += (c.vol || 0) * mid(c) * 100;
  }
  for (const c of chain.puts) {
    putVol += c.vol || 0;
    putOi += c.oi || 0;
    putPrem += (c.vol || 0) * mid(c) * 100;
  }
  const S = chain.price;
  const near = (list) => list.reduce((b, c) => (!b || Math.abs(c.strike - S) < Math.abs(b.strike - S) ? c : b), null);
  const atmC = near(chain.calls);
  const atmP = near(chain.puts);
  const ivs = [atmC && atmC.iv, atmP && atmP.iv].filter((x) => ok(x) && x > 0.01 && x < 5);
  const atmIv = ivs.length ? ivs.reduce((s, x) => s + x, 0) / ivs.length : null;
  const hits = [...findUnusual(chain, now, LARGE), ...extraHits];
  const seen = new Set();
  const orders = [];
  for (const h of hits.sort((a, b) => b.premium - a.premium)) {
    const k = `${h.type}${h.strike}@${h.exp}`;
    if (seen.has(k)) continue;
    seen.add(k);
    const side = h.side !== undefined ? h.side : sideHint(h);
    orders.push({ type: h.type, strike: h.strike, exp: h.exp ? new Date(h.exp * 1000).toISOString().slice(0, 10) : null, dte: h.dte ?? null, volume: h.volume, oi: h.oi, premium: h.premium, price: h.price, side: side || null, tag: orderTag(h.type, side) });
  }
  const bullish = orders.filter((o) => /^Bullish/.test(o.tag)).length;
  const bearish = orders.filter((o) => /^Bearish/.test(o.tag)).length;
  const tot = callPrem + putPrem;
  return {
    available: true,
    stale: !!chain.stale,
    expiration: chain.expiration ? new Date(chain.expiration * 1000).toISOString().slice(0, 10) : null,
    dte: chain.expiration ? Math.max(0, Math.round((chain.expiration * 1000 - now) / DAY)) : null,
    callVolume: callVol,
    putVolume: putVol,
    putCallRatio: callVol ? r2(putVol / callVol) : null,
    callOi,
    putOi,
    putCallOi: callOi ? r2(putOi / callOi) : null,
    callPremium: Math.round(callPrem),
    putPremium: Math.round(putPrem),
    netPremium: Math.round(callPrem - putPrem),
    callPremiumShare: tot ? r2(callPrem / tot, 3) : null,
    atmIv: atmIv != null ? r2(atmIv * 100, 1) : null,
    orders: orders.slice(0, 10),
    bullishOrders: bullish,
    bearishOrders: bearish,
  };
}

// IV rank from our own daily ATM IV readings (kept by the long-term options check).
export function ivRankFrom(hist) {
  const h = (hist || []).slice(-252).map((x) => x[1]).filter(ok);
  if (h.length < 30) return { ivRank: null, readings: h.length };
  const cur = h[h.length - 1];
  const lo = Math.min(...h);
  const hi = Math.max(...h);
  return { ivRank: hi > lo ? Math.round(((cur - lo) / (hi - lo)) * 100) : 50, readings: h.length };
}

// ---------- institutions (13F via Yahoo holders) ----------
export function institutionsFrom(q) {
  if (!q) return null;
  const mh = q.majorHoldersBreakdown || {};
  const list = ((q.institutionOwnership && q.institutionOwnership.ownershipList) || [])
    .map((h) => ({
      name: h.organization,
      pctHeld: ok(raw(h.pctHeld)) ? r2(raw(h.pctHeld) * 100) : null,
      shares: raw(h.position),
      value: raw(h.value),
      pctChange: ok(raw(h.pctChange)) ? r2(raw(h.pctChange) * 100, 1) : null,
      reportDate: ok(raw(h.reportDate)) ? new Date(raw(h.reportDate) * 1000).toISOString().slice(0, 10) : null,
    }))
    .filter((h) => h.name);
  let now = 0;
  let prev = 0;
  for (const h of list) {
    if (!ok(h.shares) || !ok(h.pctChange) || h.pctChange <= -100) continue;
    now += h.shares;
    prev += h.shares / (1 + h.pctChange / 100);
  }
  const withChg = list.filter((h) => ok(h.pctChange));
  return {
    instOwnPct: ok(raw(mh.institutionsPercentHeld)) ? r2(raw(mh.institutionsPercentHeld) * 100, 1) : null,
    insiderOwnPct: ok(raw(mh.insidersPercentHeld)) ? r2(raw(mh.insidersPercentHeld) * 100, 1) : null,
    institutions: raw(mh.institutionsCount),
    changePct: prev ? r2((now / prev - 1) * 100, 1) : null,
    holders: list.length,
    buyers: withChg.filter((h) => h.pctChange > 0).sort((a, b) => b.pctChange * (b.value || 1) - a.pctChange * (a.value || 1)).slice(0, 5),
    sellers: withChg.filter((h) => h.pctChange < 0).sort((a, b) => a.pctChange * (a.value || 1) - b.pctChange * (b.value || 1)).slice(0, 5),
    reportDate: list.map((h) => h.reportDate).filter(Boolean).sort().pop() || null,
    source: 'SEC 13F filings via Yahoo Finance (top 10 holders)',
  };
}

// ---------- short interest ----------
export function squeezeRisk(shortPctFloat, daysToCover, trendUp = false) {
  if (!ok(shortPctFloat)) return { level: 'Unknown', why: 'No short interest data' };
  const dtc = ok(daysToCover) ? daysToCover : 0;
  if (shortPctFloat >= 20 && (dtc >= 5 || trendUp)) return { level: 'High', why: `${shortPctFloat.toFixed(0)}% of float short${dtc ? `, ${dtc.toFixed(1)} days to cover` : ''}${trendUp ? ', price trending up' : ''}` };
  if (shortPctFloat >= 10 || dtc >= 5) return { level: 'Elevated', why: `${shortPctFloat.toFixed(1)}% of float short, ${dtc.toFixed(1)} days to cover` };
  return { level: 'Low', why: `${shortPctFloat.toFixed(1)}% of float short` };
}

// ---------- social ----------
// Mention velocity: today's Reddit mentions against the average of the prior
// days we have stored (up to 7). Until 3 prior days exist, it falls back to
// ApeWisdom's own 24 hours ago count.
export function updateMentionHist(hist, day, mentions, keep = 15) {
  const h = (hist || []).filter((x) => x[0] !== day);
  h.push([day, mentions]);
  return h.sort((a, b) => (a[0] < b[0] ? -1 : 1)).slice(-keep);
}
export function mentionVelocity(hist, day, mentions, mentions24hAgo) {
  if (!ok(mentions)) return { velocity: null, basis: null };
  const prior = (hist || []).filter((x) => x[0] < day).slice(-7).map((x) => x[1]).filter(ok);
  if (prior.length >= 3) {
    const avg = prior.reduce((s, x) => s + x, 0) / prior.length;
    return { velocity: avg ? r2((mentions / avg - 1) * 100, 0) : null, basis: `${prior.length} day average`, avg: r2(avg, 1) };
  }
  if (ok(mentions24hAgo) && mentions24hAgo > 0) return { velocity: r2((mentions / mentions24hAgo - 1) * 100, 0), basis: '24 hours ago', avg: mentions24hAgo };
  return { velocity: null, basis: null };
}

export function socialFrom(analysis, mention) {
  const soc = (analysis && analysis.social) || {};
  const st = soc.st;
  const ape = soc.ape;
  const news = (analysis && analysis.news) || [];
  const tone = (x) => (x > 0.15 ? 'pos' : x < -0.15 ? 'neg' : 'neu');
  const nPos = news.filter((n) => tone(n.tone) === 'pos').length;
  const nNeg = news.filter((n) => tone(n.tone) === 'neg').length;
  const nNeu = news.length - nPos - nNeg;
  const stBull = st ? st.bullish || 0 : 0;
  const stBear = st ? st.bearish || 0 : 0;
  const stNeu = st ? Math.max(0, (st.messages || 0) - stBull - stBear) : 0;
  const bull = stBull + nPos;
  const bear = stBear + nNeg;
  const neu = stNeu + nNeu;
  const tot = bull + bear + neu;
  const agg = tot ? { bullPct: Math.round((bull / tot) * 100), bearPct: Math.round((bear / tot) * 100), neutralPct: 100 - Math.round((bull / tot) * 100) - Math.round((bear / tot) * 100), samples: tot } : null;
  const trend = !agg || agg.samples < 5 ? 'Quiet' : agg.bullPct - agg.bearPct >= 20 ? 'Bullish' : agg.bearPct - agg.bullPct >= 20 ? 'Bearish' : 'Neutral';
  return {
    aggregate: agg,
    trend,
    sources: [
      { id: 'x', name: 'X / Twitter', available: false, note: 'Not connected (needs a paid X API key)' },
      st ? { id: 'stocktwits', name: 'StockTwits', available: true, bull: stBull, bear: stBear, neutral: stNeu, messages: st.messages || 0, watchers: st.watchers || null, perHour: st.msgsPerHour ?? null } : { id: 'stocktwits', name: 'StockTwits', available: false, note: 'No data right now' },
      ape ? { id: 'reddit', name: 'Reddit (ApeWisdom)', available: true, mentions: ape.mentions, mentions24hAgo: ape.mentions24hAgo, rank: ape.rank, upvotes: ape.upvotes, note: 'Mention counts only, no tone' } : { id: 'reddit', name: 'Reddit (ApeWisdom)', available: false, note: 'Not in the top mentioned stocks' },
      { id: 'news', name: 'Financial news', available: news.length > 0, pos: nPos, neg: nNeg, neutral: nNeu, count: news.length },
    ],
    mentions: ape ? ape.mentions : null,
    mentions24hAgo: ape ? ape.mentions24hAgo : null,
    velocity: mention.velocity,
    velocityBasis: mention.basis,
    velocityAvg: mention.avg ?? null,
    trending: !!soc.trending,
    stBullShare: stBull + stBear ? r2(stBull / (stBull + stBear), 3) : null,
    stTagged: stBull + stBear,
  };
}

// ---------- fundamentals ----------
const avg = (xs) => {
  const v = xs.filter((x) => ok(x));
  return v.length ? v.reduce((s, x) => s + x, 0) / v.length : null;
};
export function fundamentalsFrom(analysis, self, peerVals, earn, price) {
  const a = (analysis && analysis.analyst) || null;
  const metrics = [
    ['pe', 'P/E (trailing)', 'x'],
    ['forwardPe', 'Forward P/E', 'x'],
    ['evEbitda', 'EV/EBITDA', 'x'],
    ['revGrowth', 'Revenue growth', '%'],
    ['ps', 'Price/Sales', 'x'],
    ['grossMargin', 'Gross margin', '%'],
  ].map(([k, label, unit]) => ({ key: k, label, unit, value: self ? r2(self[k], 1) : null, peer: r2(avg((peerVals || []).map((p) => (p[k] > 0 || unit === '%' ? p[k] : null))), 1) }));
  const hist = earn && earn.history ? earn.history.slice(-4) : [];
  const beats = hist.filter((h) => ok(h.actual) && ok(h.estimate) && h.actual >= h.estimate).length;
  const nextDate = analysis && analysis.earningsDate;
  const actions = a ? (a.actions || []).slice(0, 10) : [];
  const recent = actions.filter((x) => daysBetween(x.date) <= 30);
  return {
    metrics,
    peers: (peerVals || []).map((p) => ({ ticker: p.ticker, name: p.name })),
    analyst: a
      ? {
          trend: a.trend,
          targetMean: a.targetMean,
          targetHigh: a.targetHigh,
          targetLow: a.targetLow,
          upsidePct: ok(a.targetMean) && ok(price) ? r2((a.targetMean / price - 1) * 100, 1) : null,
          recMean: a.recMean,
          recKey: a.recKey,
          numAnalysts: a.numAnalysts,
          actions,
          upgrades: recent.filter((x) => x.action === 'up').length,
          downgrades: recent.filter((x) => x.action === 'down').length,
        }
      : null,
    earnings: {
      next: nextDate || null,
      session: (nextDate && analysis.earningsSession) || null,
      daysTo: nextDate ? Math.max(0, Math.round((new Date(nextDate + 'T12:00:00Z') - Date.now()) / DAY)) : null,
      history: hist.map((h) => ({ ...h, surprisePct: r2(h.surprisePct, 1), beat: ok(h.actual) && ok(h.estimate) ? h.actual >= h.estimate : null })),
      beats,
      quarters: hist.length,
      revisions: earn && earn.trend ? earn.trend.map((t) => ({ period: t.period, eps: r2(t.eps), change30: r2(t.change30, 1), change90: r2(t.change90, 1), up30: t.up30, down30: t.down30 })) : [],
    },
  };
}

// Same day (0DTE) contracts always trade far above open interest and swamp the
// flow read, so the nearest expiration at least 2 days out is used.
export function pickFlowExpiry(base, now = Date.now()) {
  if (!base || !base.expiration) return null;
  if (base.expiration * 1000 - now >= 2 * DAY) return null;
  return (base.expirations || []).find((e) => e * 1000 - now >= 2 * DAY) || null;
}
async function flowChain(env, ticker, now) {
  const base = await optionChain(env, ticker);
  const next = base.chain ? pickFlowExpiry(base, now) : null;
  if (!next) return base;
  const r = await settle(optionChain(env, ticker, String(next)));
  return r.ok && r.value.chain ? r.value : base;
}

// ---------- assembly ----------
const HOLDERS = 'institutionOwnership,majorHoldersBreakdown';

async function readJson(env, key) {
  try {
    const row = env.DB && (await env.DB.prepare('SELECT v FROM cache WHERE k = ?').bind(key).first());
    return row ? JSON.parse(row.v) : null;
  } catch {
    return null;
  }
}
async function writeJson(env, key, val, ttlMs) {
  try {
    if (env.DB) await env.DB.prepare('INSERT OR REPLACE INTO cache (k, v, exp) VALUES (?, ?, ?)').bind(key, JSON.stringify(val), Date.now() + ttlMs).run();
  } catch {}
}

export async function buildDeskReport(env, ticker, analysis, opts = {}) {
  const now = Date.now();
  const a = analysis;
  const isStock = a.type === 'Stock';
  const skip = (fn) => (isStock ? settle(fn()) : Promise.resolve({ ok: false, error: 'not applicable' }));
  const [barsR, chainR, holdR, earnR, selfR, peersR, dbIns, ivHist, mentHist, uoa, dark] = await Promise.all([
    settle(chart(env, ticker, '1y')),
    a.type === 'Index' ? Promise.resolve({ ok: false }) : settle(flowChain(env, ticker, now)),
    skip(() => quoteSummaryModules(env, ticker, HOLDERS, 'holders', 6 * 3600)),
    skip(() => earningsFor(env, ticker)),
    skip(() => valuation(env, ticker)),
    skip(() => peerList(env, ticker, 4)),
    isStock && env.DB ? settle(tickerInsiderFromDb(env, ticker, INSIDER_WINDOW)) : Promise.resolve({ ok: false }),
    readJson(env, `ivh:v2:${ticker}`),
    readJson(env, `desk:ment:v1:${ticker}`),
    settle(readState(env)),
    settle(PROVIDERS.darkPool(env, ticker)),
  ]);

  const bars = barsR.ok ? barsR.value.bars : [];
  const t = a.technicals || {};
  const price = ok(t.price) ? t.price : bars.length ? bars[bars.length - 1].c : null;
  const mom = momentum(bars);
  const ranges = Object.fromEntries(RANGE_DAYS.map((d) => [d, rangeStats(bars, d, price)]));
  const technicals = {
    price,
    change1d: r2(t.change1d),
    rsi14: r2(t.rsi14, 1),
    macd: r2(t.macd, 3),
    macdSignal: r2(t.macdSignal, 3),
    macdHist: r2(t.macdHist, 3),
    macdCross: t.macdCross || null,
    sma50: r2(t.sma50),
    sma200: r2(t.sma200),
    hi52: ranges[252] ? ranges[252].hi : null,
    lo52: ranges[252] ? ranges[252].lo : null,
    relStrength3m: r2(t.relStrength3m, 1),
    rvol: mom.rvol10 ?? null,
    ...mom,
  };

  // Insiders, 90 days.
  const rows = isStock ? insiderRows(a.insider && a.insider.transactions, dbIns.ok ? dbIns.value : []) : [];
  const net = insiderNet(rows);

  // Options.
  const st = uoa.ok ? uoa.value : null;
  const extra = st && st.tickers && st.tickers[ticker] ? (st.tickers[ticker].hits || []) : [];
  const options = chainR.ok ? optionsSummary(chainR.value, now, extra) : { available: false, note: a.type === 'Index' ? 'Options on indices are not covered.' : 'Option chain unavailable right now.' };
  if (options.available) Object.assign(options, ivRankFrom(ivHist));

  // Institutions and short interest.
  const institutions = holdR.ok ? institutionsFrom(holdR.value) : null;
  const pos = a.positioning || {};
  const shortPct = ok(pos.shortPctFloat) ? r2(pos.shortPctFloat * 100, 1) : null;
  const trendUp = ok(t.sma50) && ok(price) && price > t.sma50;
  const short = { shortPctFloat: shortPct, daysToCover: r2(pos.daysToCover, 1), shortChangePct: ok(pos.shortChange) ? r2(pos.shortChange * 100, 1) : null, asOf: pos.asOf || null, squeeze: squeezeRisk(shortPct, pos.daysToCover, trendUp) };

  // Social with our own mention history.
  const ape = a.social && a.social.ape;
  const day = new Date(now).toISOString().slice(0, 10);
  const mention = mentionVelocity(mentHist, day, ape ? ape.mentions : null, ape ? ape.mentions24hAgo : null);
  if (ape && ok(ape.mentions)) {
    const last = (mentHist || []).find((x) => x[0] === day);
    if (!last || last[1] !== ape.mentions) {
      const p = writeJson(env, `desk:ment:v1:${ticker}`, updateMentionHist(mentHist, day, ape.mentions), 30 * DAY);
      if (opts.waitUntil) opts.waitUntil(p);
      else await p;
    }
  }
  const social = socialFrom(a, mention);

  // Fundamentals.
  const fundamentals = isStock ? fundamentalsFrom(a, selfR.ok ? selfR.value : null, peersR.ok ? peersR.value : [], earnR.ok ? earnR.value : null, price) : null;

  // Congress (90 days, from the analysis).
  const cg = Array.isArray(a.congress) ? a.congress : [];
  const congress = { buys: cg.filter((c) => c.type === 'buy').length, sells: cg.filter((c) => c.type === 'sell').length };

  const peerFwd = fundamentals ? (fundamentals.metrics.find((m) => m.key === 'forwardPe') || {}).peer : null;
  const selfFwd = fundamentals ? (fundamentals.metrics.find((m) => m.key === 'forwardPe') || {}).value : null;
  const revG = fundamentals ? (fundamentals.metrics.find((m) => m.key === 'revGrowth') || {}).value : null;
  const an = fundamentals && fundamentals.analyst;
  const signal = deskScore({
    technicals,
    smart: {
      insider: isStock ? net : null,
      options: options.available ? options : null,
      institutions,
      short: isStock ? short : null,
      congress: isStock ? congress : null,
    },
    fundamentals: fundamentals
      ? { upsidePct: an && an.upsidePct, recMean: an && an.recMean, forwardPe: selfFwd, peerForwardPe: peerFwd, revGrowth: revG, beats: fundamentals.earnings.beats, quarters: fundamentals.earnings.quarters, revUp: sumOf(fundamentals.earnings.revisions, 'up30', 2), revDown: sumOf(fundamentals.earnings.revisions, 'down30', 2) }
      : null,
    sentiment: {
      newsScore: a.newsMeta ? newsScoreOf(a.news) : null,
      newsCount: (a.news || []).length,
      stBullShare: social.stBullShare,
      stTagged: social.stTagged,
      mentionVelocity: social.velocity,
      upgrades: an ? an.upgrades : null,
      downgrades: an ? an.downgrades : null,
    },
  });

  return {
    ticker,
    name: a.name,
    type: a.type,
    sector: a.sector,
    industry: a.industry,
    exchange: a.exchange,
    currency: a.currency,
    marketCap: a.marketCap,
    asOf: new Date(now).toISOString(),
    analysisAsOf: a.asOf,
    quote: { price: r2(price), change1d: r2(t.change1d) },
    signal,
    spark: bars.slice(-30).map((b) => r2(b.c)),
    ranges,
    technicals,
    insider: { rows: rows.slice(0, 25), net, days: INSIDER_WINDOW, applicable: isStock, rule: 'Buys are SEC Form 4 code P open market purchases at a real price only. Grants (A), option exercises (M), $0 and compensation rows are excluded. 10b5-1 plan trades are flagged.' },
    options,
    institutions,
    darkPool: dark.ok ? dark.value : null,
    short,
    congress,
    social,
    news: (a.news || []).slice(0, 12).map((n) => ({ title: n.title, link: n.link, publisher: n.publisher || n.source || '', time: n.time, tone: n.tone, catalyst: n.catalyst || null })),
    fundamentals,
    sources: {
      price: barsR.ok,
      analysis: true,
      options: chainR.ok && !!options.available,
      holders: holdR.ok,
      earnings: earnR.ok,
      peers: peersR.ok && (peersR.value || []).length > 0,
      form4Store: dbIns.ok,
      unusualScan: uoa.ok,
    },
    sample: ['darkPool'],
  };
}

function sumOf(list, k, n) {
  const v = (list || []).slice(0, n).map((x) => x[k]).filter(ok);
  return v.length ? v.reduce((s, x) => s + x, 0) : null;
}

// Recency weighted average tone of the scored headlines, -1..1.
function newsScoreOf(items) {
  let num = 0;
  let den = 0;
  for (const n of items || []) {
    if (!ok(n.tone)) continue;
    const w = Math.pow(0.5, (n.ageDays || 0) / 3);
    num += n.tone * w;
    den += w;
  }
  return den ? num / den : null;
}

// The slice of a report the watchlist grid needs.
export function cardOf(r) {
  return {
    ticker: r.ticker,
    name: r.name,
    type: r.type,
    price: r.quote.price,
    change1d: r.quote.change1d,
    spark: r.spark,
    signal: { score: r.signal.score, tier: r.signal.tier, label: r.signal.label, pillars: r.signal.pillars.map((p) => ({ id: p.id, label: p.label, points: p.points, max: p.max })) },
    rsi14: r.technicals.rsi14,
    social: { trend: r.social.trend, velocity: r.social.velocity },
    insider: { direction: r.insider.applicable ? r.insider.net.direction : 'None', netValue: r.insider.net.netValue, discretionaryNet: r.insider.net.discretionaryNet },
    ranges: r.ranges,
    asOf: r.asOf,
  };
}
