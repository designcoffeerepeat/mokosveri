// YOLO or not: one green, yellow or red light for a ticker, in plain words.
// Pure functions only (no fetches, no DOM), so the page and the tests share
// them. Input is the Pro desk report (/api/desk/TICKER, scored by
// src/desk/score.js) and optionally the market sentiment read
// (/api/sentiment). Nothing new is fetched or scored here: this only turns
// the existing numbers into a light and simple reasons.
//
// Insider buying follows the site rule: the desk report only counts SEC Form 4
// code P open market purchases at a real price (no grants, option exercises,
// $0 rows or compensation), and 10b5-1 plan trades are flagged. Plan trades
// are called "autopilot plan" trades here.

const ok = (x) => typeof x === 'number' && isFinite(x);

export function money(v) {
  if (!ok(v)) return 'some money';
  const a = Math.abs(v);
  if (a >= 1e9) return `$${(a / 1e9).toFixed(1)} billion`;
  if (a >= 1e6) return `$${(a / 1e6).toFixed(1)} million`;
  if (a >= 1e3) return `$${Math.round(a / 1e3)} thousand`;
  return `$${Math.round(a)}`;
}

const reason = (kind, w, text) => ({ kind, w, text });

// Market mood from the sentiment composite (-100 very bearish to +100 very bullish).
export function marketMood(sent) {
  const rating = sent && sent.rating;
  if (!rating || !ok(rating.score)) return null;
  const s = rating.score;
  const light = s >= 20 ? 'green' : s <= -20 ? 'red' : 'yellow';
  const mood = s >= 60 ? 'Party mode' : s >= 20 ? 'Upbeat' : s > -20 ? 'So-so' : s > -60 ? 'Nervous' : 'Gloomy';
  const line =
    s >= 20
      ? 'The overall stock market is in a good mood right now.'
      : s <= -20
        ? 'The overall stock market is in a sour mood right now.'
        : 'The overall stock market is in a so-so mood right now.';
  const comp = Object.fromEntries((rating.components || []).filter((c) => c.available && ok(c.score)).map((c) => [c.id, c.score]));
  const reasons = [];
  if (ok(comp.trend)) {
    if (comp.trend >= 25) reasons.push(reason('good', 3, 'Big US stocks as a group have been going up.'));
    else if (comp.trend <= -25) reasons.push(reason('bad', 3, 'Big US stocks as a group have been going down.'));
  }
  if (ok(comp.vix)) {
    if (comp.vix >= 25) reasons.push(reason('good', 2, 'Prices are calm, not jumping around much day to day.'));
    else if (comp.vix <= -25) reasons.push(reason('bad', 2, 'Prices are jumpy right now. Big daily swings are more likely.'));
  }
  if (ok(comp.fearGreed)) {
    if (comp.fearGreed >= 50) reasons.push(reason('heads', 1, 'Investors are feeling greedy. That often shows up near short term tops.'));
    else if (comp.fearGreed <= -50) reasons.push(reason('heads', 1, 'Investors are scared. Bargains sometimes show up then, but it can get worse first.'));
  }
  if (ok(comp.recession)) {
    if (comp.recession >= 30) reasons.push(reason('good', 1, 'Betting sites see a low chance of a recession.'));
    else if (comp.recession <= -30) reasons.push(reason('bad', 2, 'Betting sites see a real chance of a recession.'));
  }
  if (ok(comp.insiders)) {
    if (comp.insiders >= 30) reasons.push(reason('good', 1, 'People who run companies are buying their own stock more than usual.'));
    else if (comp.insiders <= -30) reasons.push(reason('bad', 1, 'People who run companies are buying their own stock less than usual.'));
  }
  if (ok(comp.funds)) {
    if (comp.funds >= 30) reasons.push(reason('good', 1, 'Famous big money investors have been adding stocks.'));
    else if (comp.funds <= -30) reasons.push(reason('bad', 1, 'Famous big money investors have been trimming or hedging.'));
  }
  // Nudge for the ticker light: a good market helps a little, a bad one more.
  const nudge = s >= 20 ? 3 : s <= -60 ? -8 : s <= -20 ? -4 : 0;
  return { score: s, light, mood, line, reasons: sortReasons(reasons), nudge };
}

function sortReasons(list) {
  return list.slice().sort((a, b) => b.w - a.w);
}

function newsTone(news) {
  const t = (news || []).map((n) => n.tone).filter(ok);
  if (t.length < 3) return null;
  return t.reduce((s, x) => s + x, 0) / t.length;
}

// Plain reasons from a desk report. Each is good, bad or a heads up.
export function plainReasons(r) {
  const out = [];
  const t = r.technicals || {};
  const p = ok(t.price) ? t.price : r.quote && r.quote.price;

  // Trend.
  if (ok(p) && ok(t.sma50) && ok(t.sma200)) {
    if (p > t.sma50 && p > t.sma200) out.push(reason('good', 3, 'It has been climbing. The price is above its usual level for the last few months and the last year.'));
    else if (p < t.sma50 && p < t.sma200) out.push(reason('bad', 3, 'It has been sliding. The price is below its usual level for the last few months and the last year.'));
    else if (p > t.sma200) out.push(reason('heads', 1, 'It is up over the past year but has dipped lately.'));
    else out.push(reason('heads', 1, 'It is bouncing lately but still down over the past year.'));
  }
  // Speed of the move.
  if (ok(t.rsi14)) {
    if (t.rsi14 > 75) out.push(reason('bad', 2, 'It shot up really fast lately. Stocks that run this hot often cool off for a bit.'));
    else if (t.rsi14 > 70) out.push(reason('heads', 1, 'It has run up fast lately, so a breather would not be surprising.'));
    else if (t.rsi14 < 30) out.push(reason('heads', 1, 'It dropped hard and fast. Sometimes that bounces, sometimes it keeps falling.'));
  }
  // Versus the market.
  if (ok(t.relStrength3m)) {
    const pts = Math.round(Math.abs(t.relStrength3m));
    if (t.relStrength3m > 5) out.push(reason('good', 2, `Over the last 3 months it beat the overall stock market by ${pts} points.`));
    else if (t.relStrength3m < -5) out.push(reason('bad', 2, `Over the last 3 months it trailed the overall stock market by ${pts} points.`));
  }
  // Busy trading day.
  if (ok(t.rvol) && t.rvol >= 1.5 && ok(t.change1d) && t.change1d !== 0) {
    out.push(t.change1d > 0 ? reason('good', 1, 'Way more people than usual traded it today, and it went up.') : reason('bad', 1, 'Way more people than usual traded it today, and it went down.'));
  }

  // Insiders: code P buys only (already filtered by the desk report).
  const ins = r.insider;
  if (ins && ins.applicable && ins.net) {
    const n = ins.net;
    if (n.buyers > 0) {
      const who = n.buyers === 1 ? '1 person who helps run the company' : `${n.buyers} people who help run the company`;
      let text = `${who} bought ${money(n.buyValue)} of its shares with their own money in the last 3 months.`;
      if (n.csuiteBuy) text += ' That includes a top boss.';
      if (n.planBuys) text += ` ${n.planBuys === 1 ? 'One of those buys was' : 'Some of those buys were'} set up ahead of time on an autopilot plan, so ${n.planBuys === 1 ? 'it counts' : 'they count'} for less.`;
      out.push(reason('good', 3 + (n.buyers >= 3 ? 1 : 0) + (n.csuiteBuy ? 1 : 0), text));
    }
    if (n.sellValue > 0 && n.discretionaryNet < 0) {
      const disc = n.sellValue - (n.planSellValue || 0);
      if (disc > 0) out.push(reason('bad', Math.abs(n.discretionaryNet) >= 2e6 ? 2 : 1, `People who run the company sold about ${money(disc)} of shares by choice lately.`));
    } else if (n.sellValue > 0 && n.planSellValue >= n.sellValue && !n.buyers) {
      out.push(reason('heads', 0, 'Insiders sold some shares, but on autopilot plans set up in advance. That usually says little.'));
    }
  }

  // Options traders.
  const o = r.options;
  if (o && o.available && ok(o.putCallRatio)) {
    // Both put/call reads: by volume (today's trading) and by open interest
    // (bets still open). They count only when they agree.
    const v = o.putCallRatio;
    const oi = o.putCallOi;
    const hasOi = ok(oi);
    const volUp = v < 0.7;
    const volDown = v > 1.2;
    const oiUp = hasOi && oi < 0.8;
    const oiDown = hasOi && oi > 1.3;
    const both = hasOi ? ', both in today\'s trading and in the bets still open.' : '.';
    if (volUp && (oiUp || !hasOi)) out.push(reason('good', 2, `People betting with options are mostly betting it goes up${both}`));
    else if (volDown && (oiDown || !hasOi)) out.push(reason('bad', 2, `People betting with options are mostly betting it goes down or buying protection${both}`));
    else if ((volUp && oiDown) || (volDown && oiUp)) out.push(reason('heads', 0, `Options bets are mixed: today's trading leans ${volUp ? 'up' : 'down'}, but the bets already open lean ${oiUp ? 'up' : 'down'}.`));
    const bull = o.bullishOrders || 0;
    const bear = o.bearishOrders || 0;
    if (bull + bear >= 2 && bull >= 2 * bear) out.push(reason('good', 1, 'A few big money bets placed recently point up.'));
    else if (bull + bear >= 2 && bear >= 2 * bull) out.push(reason('bad', 1, 'A few big money bets placed recently point down.'));
  }

  // Short sellers.
  const sh = r.short;
  if (sh && ok(sh.shortPctFloat) && sh.shortPctFloat >= 20) out.push(reason('heads', 2, 'A lot of people are betting against it. That can make the price swing wildly both ways.'));

  // Analysts, growth, earnings date.
  const f = r.fundamentals;
  const an = f && f.analyst;
  if (an && ok(an.upsidePct)) {
    if (an.upsidePct >= 15) out.push(reason('good', 2, `Wall Street analysts think it could be worth about ${Math.round(an.upsidePct)}% more than today.`));
    else if (an.upsidePct < 0) out.push(reason('bad', 2, 'It already costs more than what Wall Street analysts think it is worth.'));
  }
  if (an && ok(an.recMean) && an.recMean >= 3) out.push(reason('bad', 1, 'Most analysts say hold or sell, not buy.'));
  if (an && ok(an.upgrades) && ok(an.downgrades)) {
    if (an.upgrades > an.downgrades) out.push(reason('good', 1, 'Analysts have been raising their opinion of it this month.'));
    else if (an.downgrades > an.upgrades) out.push(reason('bad', 1, 'Analysts have been lowering their opinion of it this month.'));
  }
  const rev = f && (f.metrics || []).find((m) => m.key === 'revGrowth');
  if (rev && ok(rev.value)) {
    if (rev.value >= 15) out.push(reason('good', 1, `Sales are growing fast, up ${Math.round(rev.value)}% in a year.`));
    else if (rev.value < 0) out.push(reason('bad', 1, `Sales are shrinking, down ${Math.round(Math.abs(rev.value))}% in a year.`));
  }
  const days = f && f.earnings && f.earnings.daysTo;
  if (ok(days) && days <= 7) out.push(reason('heads', 2, days === 0 ? 'It reports results today. Prices can jump or drop hard right after.' : `It reports results in ${days} day${days === 1 ? '' : 's'}. Prices can jump or drop hard right after.`));

  // News and chatter.
  const tone = newsTone(r.news);
  if (ok(tone)) {
    if (tone > 0.15) out.push(reason('good', 1, 'Recent news about it is mostly upbeat.'));
    else if (tone < -0.15) out.push(reason('bad', 1, 'Recent news about it is mostly gloomy.'));
  }
  const so = r.social;
  if (so) {
    if (so.trend === 'Bullish') out.push(reason('good', 1, 'Chatter about it online is mostly excited.'));
    else if (so.trend === 'Bearish') out.push(reason('bad', 1, 'Chatter about it online is mostly negative.'));
    if (ok(so.velocity) && so.velocity >= 100) out.push(reason('heads', 1, 'It is suddenly getting talked about a lot more. Hype can fade fast.'));
  }

  // Congress.
  const c = r.congress;
  if (c && c.buys > c.sells) out.push(reason('good', 1, 'Members of Congress bought it recently.'));
  else if (c && c.sells > c.buys) out.push(reason('bad', 1, 'Members of Congress sold it recently.'));

  return sortReasons(out);
}

// Chart breakout read from the report's own daily bars (3 month and 1 year
// high and low, today's volume vs the last 10 days). A breakout is a close at
// a new high on heavy trading; a breakdown is the same at a new low.
export function breakoutOf(r) {
  const t = (r && r.technicals) || {};
  const rg = (r && r.ranges) || {};
  const m3 = rg[90] || rg['90'];
  const y1 = rg[252] || rg['252'];
  if (!m3 || !ok(m3.offHighPct)) return null;
  const heavy = ok(t.rvol) && t.rvol >= 1.5;
  const up = ok(t.change1d) && t.change1d > 0;
  const down = ok(t.change1d) && t.change1d < 0;
  const yearHigh = y1 && ok(y1.offHighPct) && y1.offHighPct >= -1;
  const span = yearHigh ? 'the past year' : 'the last 3 months';
  if (m3.offHighPct >= -1 && heavy && up) return { kind: 'up', nudge: 3, label: 'Breakout', text: `It just pushed up to its highest price of ${span} with way more trading than usual. That is a breakout, and those often keep running for a while (not always).` };
  if (ok(m3.pos) && m3.pos <= 0.02 && heavy && down) return { kind: 'down', nudge: -3, label: 'Breakdown', text: 'It just dropped to its lowest price of the last 3 months with way more trading than usual. Drops like that often keep going for a bit.' };
  if (m3.offHighPct >= -3) return { kind: 'near', nudge: 0, label: 'Near a breakout', text: `It is pressing right up against its highest price of ${span}. A push through could start a run, a turn back could mean it stalls.` };
  return null;
}

export const LIGHTS = {
  green: { word: 'YOLO!', sub: 'Most signs point up right now.' },
  yellow: { word: 'Hmm, maybe.', sub: 'Mixed signals. Maybe wait and watch.' },
  red: { word: 'Nope.', sub: 'Most signs point the wrong way right now.' },
};

// Light for a bare desk score (the chips and the all stocks grid), with the
// same market nudge and cut offs as the full verdict.
export function lightFor(base, market = null) {
  if (!ok(base)) return { light: null, score: null };
  const score = Math.max(0, Math.min(100, Math.round(base + (market ? market.nudge : 0))));
  let light = score >= 65 ? 'green' : score < 40 ? 'red' : 'yellow';
  if (light === 'green' && market && market.score <= -60) light = 'yellow';
  return { light, score };
}

// The light. Starts from the Pro desk score (0 to 100), nudged by the market
// mood. 65 and up is green, under 40 is red, the rest yellow. Thin data or a
// gloomy market can only hold a green back to yellow, never push to red.
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const monthOf = (d) => (d && /^\d{4}-\d{2}/.test(d) ? `${MONTHS[+d.slice(5, 7) - 1]} ${d.slice(0, 4)}` : 'a few months out');

// Months-out options flow (/api/farflow/TICKER): very unusual bets placed on
// contracts 2 to 9 months away, plus put/call by volume and open interest out
// there. Returns a badge, a light nudge and reasons, or null.
export function farOf(f) {
  if (!f || !f.available) return null;
  const reasons = [];
  let kind = null;
  let nudge = 0;
  const orders = f.orders || [];
  const up = f.upPremium || 0;
  const down = f.downPremium || 0;
  const side = up >= 1e6 && up >= 2 * down ? 'up' : down >= 1e6 && down >= 2 * up ? 'down' : null;
  if (side) {
    const top = orders.find((x) => x.lean === side) || orders[0];
    const what = `${top.volume.toLocaleString('en-US')} ${top.type === 'C' ? 'calls' : 'puts'} at the $${top.strike} strike for ${monthOf(top.exp)}, about ${Math.round(top.ratio)} times the bets already open there`;
    kind = side;
    nudge = side === 'up' ? 3 : -3;
    const total = money(side === 'up' ? up : down);
    reasons.push(
      reason(
        side === 'up' ? 'good' : 'bad',
        3,
        `Big new bets that it goes ${side} months from now: about ${total} today (biggest: ${what}). Bets this large and this far out are rare.`,
      ),
    );
  } else if (orders.length) {
    reasons.push(reason('heads', 1, `There is unusual options betting a few months out (about ${money(up + down)}), but it is not clearly one way.`));
  }
  const v = f.putCallVolume;
  const oi = f.putCallOi;
  if (ok(v) && ok(oi)) {
    if (v < 0.6 && oi < 0.8) reasons.push(reason('good', 1, 'Options bets a few months out lean up too, both in today\'s trading and in the bets still open.'));
    else if (v > 1.2 && oi > 1.3) reasons.push(reason('bad', 1, 'Options bets a few months out lean down, both in today\'s trading and in the bets still open.'));
  }
  if (!reasons.length) return null;
  return { kind, nudge, label: kind === 'up' ? 'Big bets months out' : kind === 'down' ? 'Big bearish bets months out' : null, reasons };
}

export function yoloVerdict(report, sent = null, watch = null, far = null) {
  if (!report || !report.signal || !ok(report.signal.score)) return null;
  const market = marketMood(sent);
  const base = report.signal.score;
  const bo = breakoutOf(report);
  const fo = farOf(far);
  let { light, score } = lightFor(base + (bo ? bo.nudge : 0) + (fo ? fo.nudge : 0), market);
  const notes = [];
  const coverage = ok(report.signal.coverage) ? report.signal.coverage : 1;
  if (coverage < 0.5) {
    notes.push('We could not find much info on this one, so treat the light with extra salt.');
    if (light === 'green') light = 'yellow';
  }
  if (score >= 65 && light === 'yellow' && coverage >= 0.5) {
    notes.push('The stock looks good, but the whole market is gloomy, so we toned it down to yellow.');
  }
  const reasons = fo ? sortReasons([...plainReasons(report), ...fo.reasons]) : plainReasons(report);
  if (bo) reasons.unshift({ kind: bo.kind === 'up' ? 'good' : bo.kind === 'down' ? 'bad' : 'heads', w: 3, text: bo.text });
  const onWatch = watch && (watch.picks || []).some((p) => p.ticker === report.ticker);
  if (onWatch) reasons.unshift({ kind: 'good', w: 3, text: 'It is on our Breakout watch list: insiders, Congress or online chatter are lining up behind it before the chart has really moved.' });
  return {
    ticker: report.ticker,
    name: report.name || report.ticker,
    price: report.quote ? report.quote.price : null,
    change1d: report.quote ? report.quote.change1d : null,
    light,
    ...LIGHTS[light],
    score,
    base,
    market,
    breakout: bo,
    onWatch: !!onWatch,
    farBets: fo && fo.label ? { kind: fo.kind, label: fo.label } : null,
    goods: reasons.filter((x) => x.kind === 'good').slice(0, 4),
    bads: reasons.filter((x) => x.kind === 'bad').slice(0, 4),
    heads: reasons.filter((x) => x.kind === 'heads').slice(0, 3),
    notes,
    asOf: report.asOf || null,
  };
}
