// Pro desk Composite Signal Score, 0 to 100, built from four pillars:
//   Technicals 30, Smart money 30, Fundamentals 20, Sentiment 20.
// Every pillar starts at its midpoint (neutral) and each rule moves it up or
// down; the pillar is then held inside [0, max]. A pillar with no data stays at
// its midpoint, so missing data pulls the score toward Neutral, never toward
// Buy or Avoid. The score is the sum of the four pillars.
//
// Tiers: 65 to 100 Bullish / Buy Zone, 40 to 64 Neutral / Hold, 0 to 39
// Bearish / Avoid.
//
// Input is a DeskFacts object (see src/desk/types.js). Pure: no fetches.

export const PILLARS = [
  { id: 'technicals', label: 'Technicals', max: 30 },
  { id: 'smart', label: 'Smart money', max: 30 },
  { id: 'fundamentals', label: 'Fundamentals', max: 20 },
  { id: 'sentiment', label: 'Sentiment', max: 20 },
];

export const TIERS = {
  bull: { id: 'bull', label: 'Bullish / Buy Zone', short: 'Bullish', min: 65 },
  neutral: { id: 'neutral', label: 'Neutral / Hold', short: 'Neutral', min: 40 },
  bear: { id: 'bear', label: 'Bearish / Avoid', short: 'Bearish', min: 0 },
};

export function tierOf(score) {
  if (!(typeof score === 'number' && isFinite(score))) return TIERS.neutral;
  if (score >= TIERS.bull.min) return TIERS.bull;
  if (score >= TIERS.neutral.min) return TIERS.neutral;
  return TIERS.bear;
}

const ok = (x) => typeof x === 'number' && isFinite(x);
const clampTo = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const pct = (v, d = 0) => `${v > 0 ? '+' : ''}${v.toFixed(d)}%`;

function pillar(def, rules, hasData) {
  const mid = def.max / 2;
  const items = rules.filter((r) => r && r.pts !== 0);
  const raw = mid + items.reduce((s, r) => s + r.pts, 0);
  const points = hasData ? Math.round(clampTo(raw, 0, def.max)) : mid;
  if (!hasData) items.push({ text: 'No data for this pillar, held at neutral', pts: 0 });
  else if (!items.length) items.push({ text: 'Nothing stands out either way, neutral', pts: 0 });
  return { ...def, points, neutral: mid, delta: points - mid, items, hasData };
}

const rule = (text, pts) => ({ text, pts });

// ---------- Technicals (30) ----------
export function technicalRules(t) {
  if (!t || !ok(t.price)) return { rules: [], has: false };
  const r = [];
  if (ok(t.sma50)) r.push(t.price > t.sma50 ? rule('Price above the 50 day average', 3) : rule('Price below the 50 day average', -3));
  if (ok(t.sma200)) r.push(t.price > t.sma200 ? rule('Price above the 200 day average', 3) : rule('Price below the 200 day average', -3));
  if (ok(t.sma50) && ok(t.sma200)) r.push(t.sma50 > t.sma200 ? rule('50 day above 200 day (uptrend structure)', 2) : rule('50 day below 200 day (downtrend structure)', -2));
  if (ok(t.rsi14)) {
    if (t.rsi14 > 75) r.push(rule(`RSI ${t.rsi14.toFixed(0)}: overbought, stretched`, -3));
    else if (t.rsi14 > 70) r.push(rule(`RSI ${t.rsi14.toFixed(0)}: overbought`, -1));
    else if (t.rsi14 >= 50) r.push(rule(`RSI ${t.rsi14.toFixed(0)}: healthy momentum`, 2));
    else if (t.rsi14 < 30) r.push(rule(`RSI ${t.rsi14.toFixed(0)}: oversold, bounce setup`, 1));
    else if (t.rsi14 < 45) r.push(rule(`RSI ${t.rsi14.toFixed(0)}: weak momentum`, -1));
  }
  if (ok(t.macdHist)) {
    r.push(t.macdHist > 0 ? rule('MACD above its signal line', 2) : rule('MACD below its signal line', -2));
    if (t.macdCross === 'bullish') r.push(rule('Fresh bullish MACD cross', 1));
    if (t.macdCross === 'bearish') r.push(rule('Fresh bearish MACD cross', -1));
  }
  if (ok(t.relStrength3m)) {
    if (t.relStrength3m > 5) r.push(rule(`Beating the S&P 500 by ${t.relStrength3m.toFixed(0)} pts over 3 months`, 2));
    else if (t.relStrength3m < -5) r.push(rule(`Lagging the S&P 500 by ${Math.abs(t.relStrength3m).toFixed(0)} pts over 3 months`, -2));
  }
  if (ok(t.hi52) && ok(t.lo52) && t.hi52 > t.lo52) {
    const pos = (t.price - t.lo52) / (t.hi52 - t.lo52);
    if (pos >= 0.9) r.push(rule('Trading in the top 10% of its 52 week range', 1));
    else if (pos <= 0.1) r.push(rule('Trading in the bottom 10% of its 52 week range', -1));
  }
  if (ok(t.rvol) && t.rvol >= 1.5 && ok(t.change1d)) {
    r.push(t.change1d > 0 ? rule(`Up on ${t.rvol.toFixed(1)}x normal volume`, 1) : rule(`Down on ${t.rvol.toFixed(1)}x normal volume`, -1));
  }
  return { rules: r, has: true };
}

// ---------- Smart money (30) ----------
// Insider buying counts only SEC Form 4 code P open market purchases with a
// real price (see insiderNet in report.js). 10b5-1 plan trades are flagged and
// carry half weight. Dark pool data is not scored while it is sample data.
export function smartRules(s) {
  if (!s) return { rules: [], has: false };
  const r = [];
  let has = false;
  const ins = s.insider;
  if (ins) {
    has = true;
    if (ins.buyers > 0) {
      r.push(rule(`${ins.buyers} insider${ins.buyers > 1 ? 's' : ''} bought ${money(ins.buyValue)} on the open market (90 days)`, 4 + clampTo(Math.round(Math.log10(Math.max(ins.buyValue, 1) / 1e5) * 1.5), 0, 3)));
      if (ins.buyers >= 3) r.push(rule('Cluster buy: 3 or more insiders', 4));
      if (ins.csuiteBuy) r.push(rule('C-suite open market buy', 2));
      if (ins.planBuys) r.push(rule(`${ins.planBuys} buy${ins.planBuys > 1 ? 's' : ''} under a 10b5-1 plan (counted at half weight)`, 0));
    }
    if (ins.sellValue > 0 && ins.netValue < 0) {
      const heavy = Math.abs(ins.netValue) >= 25e6;
      const discretionary = ins.sellValue - (ins.planSellValue || 0);
      const p = discretionary <= 0 ? 0 : heavy ? -3 : Math.abs(ins.netValue) >= 2e6 ? -2 : -1;
      r.push(rule(`Insiders net sold ${money(Math.abs(ins.netValue))}${ins.planSellValue ? ` (${money(ins.planSellValue)} under 10b5-1 plans)` : ''}`, p));
    }
  }
  const o = s.options;
  if (o && ok(o.putCallRatio)) {
    has = true;
    if (o.putCallRatio < 0.6) r.push(rule(`Put/call volume ${o.putCallRatio.toFixed(2)}: call heavy`, 3));
    else if (o.putCallRatio < 0.8) r.push(rule(`Put/call volume ${o.putCallRatio.toFixed(2)}: leans calls`, 1));
    else if (o.putCallRatio > 1.4) r.push(rule(`Put/call volume ${o.putCallRatio.toFixed(2)}: put heavy`, -3));
    else if (o.putCallRatio > 1.1) r.push(rule(`Put/call volume ${o.putCallRatio.toFixed(2)}: leans puts`, -1));
    if (ok(o.callPremiumShare)) {
      if (o.callPremiumShare >= 0.7) r.push(rule(`${Math.round(o.callPremiumShare * 100)}% of option premium in calls`, 2));
      else if (o.callPremiumShare <= 0.3) r.push(rule(`${Math.round((1 - o.callPremiumShare) * 100)}% of option premium in puts`, -2));
    }
    const bull = o.bullishOrders || 0;
    const bear = o.bearishOrders || 0;
    if (bull + bear >= 2 && bull >= 2 * bear) r.push(rule(`${bull} bullish vs ${bear} bearish large orders`, 2));
    else if (bull + bear >= 2 && bear >= 2 * bull) r.push(rule(`${bear} bearish vs ${bull} bullish large orders`, -2));
  }
  const inst = s.institutions;
  if (inst && ok(inst.changePct)) {
    has = true;
    if (inst.changePct >= 2) r.push(rule(`Top institutions added ${pct(inst.changePct, 1)} last quarter (13F)`, 2));
    else if (inst.changePct <= -2) r.push(rule(`Top institutions cut ${pct(inst.changePct, 1)} last quarter (13F)`, -2));
  }
  const sh = s.short;
  if (sh && ok(sh.shortPctFloat)) {
    has = true;
    if (sh.shortPctFloat >= 20) r.push(rule(`Short interest ${sh.shortPctFloat.toFixed(0)}% of float`, -2));
    else if (sh.shortPctFloat >= 10) r.push(rule(`Short interest ${sh.shortPctFloat.toFixed(0)}% of float`, -1));
  }
  const c = s.congress;
  if (c && c.buys + c.sells > 0) {
    has = true;
    if (c.buys > c.sells) r.push(rule(`Congress: ${c.buys} buy${c.buys > 1 ? 's' : ''} vs ${c.sells} sale${c.sells === 1 ? '' : 's'} (90 days)`, 2));
    else if (c.sells > c.buys) r.push(rule(`Congress: ${c.sells} sale${c.sells > 1 ? 's' : ''} vs ${c.buys} buy${c.buys === 1 ? '' : 's'} (90 days)`, -1));
  }
  return { rules: r, has };
}

// ---------- Fundamentals (20) ----------
export function fundamentalRules(f) {
  if (!f) return { rules: [], has: false };
  const r = [];
  let has = false;
  if (ok(f.upsidePct)) {
    has = true;
    if (f.upsidePct >= 20) r.push(rule(`Average analyst target ${pct(f.upsidePct)} above the price`, 3));
    else if (f.upsidePct >= 10) r.push(rule(`Average analyst target ${pct(f.upsidePct)} above the price`, 2));
    else if (f.upsidePct < 0) r.push(rule(`Price is above the average analyst target (${pct(f.upsidePct)})`, -3));
  }
  if (ok(f.recMean)) {
    has = true;
    if (f.recMean <= 2) r.push(rule(`Consensus rating ${f.recMean.toFixed(1)} (Buy)`, 2));
    else if (f.recMean >= 3) r.push(rule(`Consensus rating ${f.recMean.toFixed(1)} (Hold or worse)`, -2));
  }
  if (ok(f.forwardPe) && ok(f.peerForwardPe) && f.forwardPe > 0 && f.peerForwardPe > 0) {
    has = true;
    const rel = f.forwardPe / f.peerForwardPe - 1;
    if (rel <= -0.15) r.push(rule(`Forward P/E ${f.forwardPe.toFixed(1)} vs peers ${f.peerForwardPe.toFixed(1)}: cheaper`, 2));
    else if (rel >= 0.3) r.push(rule(`Forward P/E ${f.forwardPe.toFixed(1)} vs peers ${f.peerForwardPe.toFixed(1)}: richer`, -2));
  }
  if (ok(f.revGrowth)) {
    has = true;
    if (f.revGrowth >= 15) r.push(rule(`Revenue growing ${pct(f.revGrowth)} a year`, 2));
    else if (f.revGrowth < 0) r.push(rule(`Revenue shrinking ${pct(f.revGrowth)} a year`, -2));
  }
  if (ok(f.beats) && ok(f.quarters) && f.quarters >= 3) {
    has = true;
    if (f.beats === f.quarters && f.quarters >= 4) r.push(rule(`Beat EPS estimates ${f.beats} of the last ${f.quarters} quarters`, 2));
    else if (f.beats >= 3) r.push(rule(`Beat EPS estimates ${f.beats} of the last ${f.quarters} quarters`, 1));
    else if (f.beats <= 1) r.push(rule(`Beat EPS estimates only ${f.beats} of the last ${f.quarters} quarters`, -2));
  }
  if (ok(f.revUp) && ok(f.revDown) && f.revUp + f.revDown >= 2) {
    has = true;
    if (f.revUp > f.revDown) r.push(rule(`EPS estimates revised up ${f.revUp} vs down ${f.revDown} (30 days)`, 1));
    else if (f.revDown > f.revUp) r.push(rule(`EPS estimates revised down ${f.revDown} vs up ${f.revUp} (30 days)`, -1));
  }
  return { rules: r, has };
}

// ---------- Sentiment (20) ----------
export function sentimentRules(s) {
  if (!s) return { rules: [], has: false };
  const r = [];
  let has = false;
  if (ok(s.newsScore) && s.newsCount > 0) {
    has = true;
    const p = Math.round(clampTo(s.newsScore, -1, 1) * 4);
    if (p) r.push(rule(`News tone ${p > 0 ? 'positive' : 'negative'} across ${s.newsCount} recent headlines`, p));
  }
  if (ok(s.stBullShare) && s.stTagged >= 10) {
    has = true;
    if (s.stBullShare >= 0.7) r.push(rule(`StockTwits ${Math.round(s.stBullShare * 100)}% bullish`, 2));
    else if (s.stBullShare <= 0.4) r.push(rule(`StockTwits only ${Math.round(s.stBullShare * 100)}% bullish`, -2));
  }
  if (ok(s.mentionVelocity)) {
    has = true;
    if (s.mentionVelocity >= 50 && ok(s.stBullShare) && s.stBullShare >= 0.55) r.push(rule(`Mentions up ${pct(s.mentionVelocity)} with bullish chatter`, 2));
    else if (s.mentionVelocity >= 50 && ok(s.stBullShare) && s.stBullShare <= 0.45) r.push(rule(`Mentions up ${pct(s.mentionVelocity)} with bearish chatter`, -2));
  }
  if (ok(s.upgrades) && ok(s.downgrades) && s.upgrades + s.downgrades > 0) {
    has = true;
    const d = s.upgrades - s.downgrades;
    if (d > 0) r.push(rule(`${s.upgrades} upgrade${s.upgrades > 1 ? 's' : ''} vs ${s.downgrades} downgrade${s.downgrades === 1 ? '' : 's'} (30 days)`, Math.min(2, d)));
    else if (d < 0) r.push(rule(`${s.downgrades} downgrade${s.downgrades > 1 ? 's' : ''} vs ${s.upgrades} upgrade${s.upgrades === 1 ? '' : 's'} (30 days)`, Math.max(-2, d)));
  }
  return { rules: r, has };
}

export function deskScore(facts) {
  const f = facts || {};
  const parts = [technicalRules(f.technicals), smartRules(f.smart), fundamentalRules(f.fundamentals), sentimentRules(f.sentiment)];
  const pillars = PILLARS.map((def, i) => pillar(def, parts[i].rules, parts[i].has));
  const score = pillars.reduce((s, p) => s + p.points, 0);
  const tier = tierOf(score);
  return { score, tier: tier.id, label: tier.label, short: tier.short, pillars, coverage: pillars.filter((p) => p.hasData).length / pillars.length };
}

function money(v) {
  if (!ok(v)) return 'n/a';
  const a = Math.abs(v);
  if (a >= 1e9) return `$${(v / 1e9).toFixed(2)}B`;
  if (a >= 1e6) return `$${(v / 1e6).toFixed(1)}M`;
  if (a >= 1e3) return `$${(v / 1e3).toFixed(0)}K`;
  return `$${v.toFixed(0)}`;
}
