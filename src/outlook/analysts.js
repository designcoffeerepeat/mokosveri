// What Wall Street analysts expect, split by time frame. Their price targets
// look about 12 months out, so those belong to the long term. For anything
// sooner the only dated forecasts they publish are for the next earnings
// reports, and the page says so instead of stretching a target to fit.
import { raw } from '../sources/yahoo.js';
import { daysBetween } from '../util.js';
import { addDays, daysUntil, horizonOf } from './horizons.js';

// The analyst facts in a Yahoo quote summary, shared with the stock page.
export function analystOf(q, { days = 90, max = 25 } = {}) {
  const fd = (q && q.financialData) || {};
  const udh = (q && q.upgradeDowngradeHistory && q.upgradeDowngradeHistory.history) || [];
  const actions = udh
    .map((h) => ({
      date: new Date(h.epochGradeDate * 1000).toISOString().slice(0, 10),
      firm: h.firm,
      action: h.action,
      fromGrade: h.fromGrade,
      toGrade: h.toGrade,
      ptAction: h.priceTargetAction || '',
      target: h.currentPriceTarget || null,
      priorTarget: h.priorPriceTarget || null,
    }))
    .filter((a) => daysBetween(a.date) <= days)
    .slice(0, max);
  const rt = (q && q.recommendationTrend && q.recommendationTrend.trend && q.recommendationTrend.trend[0]) || null;
  return {
    targetMean: raw(fd.targetMeanPrice),
    targetHigh: raw(fd.targetHighPrice),
    targetLow: raw(fd.targetLowPrice),
    recMean: raw(fd.recommendationMean),
    recKey: fd.recommendationKey,
    numAnalysts: raw(fd.numberOfAnalystOpinions),
    trend: rt ? { strongBuy: rt.strongBuy, buy: rt.buy, hold: rt.hold, sell: rt.sell, strongSell: rt.strongSell } : null,
    actions,
  };
}

const ok = (v) => typeof v === 'number' && isFinite(v);

// Which way estimates for a quarter have been moving over the last 30 days.
export function revisionLean(t) {
  if (!t) return null;
  const n = (t.up30 || 0) + (t.down30 || 0);
  if (n >= 2) {
    const share = (t.up30 || 0) / n;
    if (share >= 0.65) return 1;
    if (share <= 0.35) return -1;
  }
  if (ok(t.change30)) return t.change30 >= 2 ? 1 : t.change30 <= -2 ? -1 : 0;
  return n ? 0 : null;
}

// `facts` is stockKeyFacts (next report date), `trend` the EPS estimates.
export function analystView({ analyst, trend, facts, price, today }) {
  const by = Object.fromEntries((trend || []).map((t) => [t.period, t]));
  const out = { weeks: null, near: null, long: null };

  // The next two reports, each in the time frame its date falls in. The second
  // is about a quarter after the first, so its date is an estimate.
  const first = facts && facts.earningsDate ? facts.earningsDate : null;
  const reports = [];
  if (first && by['This quarter']) reports.push({ date: first, estimate: !!facts.earningsEstimate, session: facts.earningsSession || null, ...by['This quarter'] });
  if (first && by['Next quarter']) reports.push({ date: addDays(first, 91), estimate: true, session: null, ...by['Next quarter'] });
  for (const r of reports) {
    const h = horizonOf(daysUntil(r.date, today));
    if (h === 'long' || !ok(r.eps)) continue;
    const item = { date: r.date, estimate: r.estimate, session: r.session, eps: r.eps, epsGrowth: r.epsGrowth, revGrowth: r.revGrowth, up30: r.up30, down30: r.down30, change30: r.change30, lean: revisionLean(r) };
    if (!out[h]) out[h] = { reports: [item], lean: item.lean };
    else out[h].reports.push(item);
  }

  const a = analyst;
  if (a && a.targetMean > 0 && price > 0 && a.numAnalysts > 0) {
    const upside = (a.targetMean / price - 1) * 100;
    const calls = (a.actions || []).filter((x) => x.target > 0 || /up|down/i.test(x.action || ''));
    const raised = calls.filter((x) => x.target > 0 && x.priorTarget > 0 && x.target > x.priorTarget).length;
    const cut = calls.filter((x) => x.target > 0 && x.priorTarget > 0 && x.target < x.priorTarget).length;
    const t = a.trend || {};
    const buy = (t.strongBuy || 0) + (t.buy || 0);
    const sell = (t.sell || 0) + (t.strongSell || 0);
    const next = by['Next year'];
    out.long = {
      target: a.targetMean,
      high: a.targetHigh,
      low: a.targetLow,
      upside,
      count: a.numAnalysts,
      recMean: a.recMean,
      buy,
      hold: t.hold || 0,
      sell,
      raised,
      cut,
      calls: calls.slice(0, 8).map((x) => ({ date: x.date, firm: x.firm, grade: x.toGrade || null, action: x.action || null, from: x.fromGrade || null, target: x.target, prior: x.priorTarget })),
      nextYear: next && (ok(next.epsGrowth) || ok(next.revGrowth)) ? { end: next.end, epsGrowth: next.epsGrowth, revGrowth: next.revGrowth, change30: next.change30 } : null,
      lean: a.numAnalysts < 2 ? null : upside >= 10 && (!ok(a.recMean) || a.recMean <= 2.6) ? 1 : upside <= 0 || (ok(a.recMean) && a.recMean >= 3.5) ? -1 : 0,
    };
  }
  return out;
}
