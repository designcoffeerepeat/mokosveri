// The three lights for one trade: what most likely happens by about a month,
// four months and a year from now. Pure functions; the page (public/sim.js)
// loads the data through public/tradesignals.js, where the site's analyses plug
// in.
//
// How a light is decided:
//   1. Evidence. Every analysis on the site is read for the stock and grouped so
//      each kind counts once. That gives a lean from -1 to 1 per time frame.
//   2. Range. The spread of likely prices comes from option prices (the outlook's
//      odds), nudged by the evidence, by a third of a normal move at most.
//      Signals like these have a small edge at best, so they never move it far.
//   3. The trade. Shares or the option are valued across that whole spread on
//      that date, time decay, bid and ask and fees included. That gives the
//      chance of making money, the average result and the range of results.
//   4. The light. See rules() below. It judges the trade, not the stock: buying
//      a put on a weak stock can be green.
// After an option expires there is nothing left to judge, so later time frames
// say "ended" instead of showing a light.
import { TIMES, readAll, evidence, FEEDS } from './tradesignals.js';
import { ACTIONS, FEE, ok, money, optValue, optDelta, impliedVol, daysTo, expDay, expText, strikeText, profileOf, markOf } from './simcommon.js';

const DAY = 864e5;
const NUDGE = 0.35; // standard deviations at full agreement
const MIN_COVER = 0.35;
const pct = (v, d = 0) => `${(v * 100).toFixed(d)}%`;
const iso = (ms) => new Date(ms).toISOString().slice(0, 10);
const dayText = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

// The day a light looks at, or null once the option has expired.
export function dayFor(time, trade, now) {
  if (trade.kind !== 'option') return time.target;
  const left = daysTo(trade.exp, now);
  const before = TIMES[TIMES.indexOf(time) - 1];
  if (before && left <= before.maxDays) return null;
  return Math.min(time.target, left);
}

// Yearly swing size for a stretch: from option prices, or failing that from
// how much the stock really moved.
function swing(time, data, days) {
  const o = data.likely && data.likely.odds && data.likely.odds[time.ol];
  if (o && ok(o.iv) && o.iv > 0) return { vol: o.iv, basis: o.basis === 'swings' ? 'past swings' : 'option prices' };
  const c = ((data.analysis && data.analysis.series) || []).map((x) => x[1]).filter((x) => x > 0);
  if (c.length < 40) return null;
  const r = c.slice(-Math.max(60, Math.min(250, Math.round(days)))).map((x, i, a) => (i ? Math.log(x / a[i - 1]) : 0)).slice(1);
  const m = r.reduce((a, b) => a + b, 0) / r.length;
  return { vol: Math.sqrt((r.reduce((a, b) => a + (b - m) ** 2, 0) / (r.length - 1)) * 252), basis: 'past swings' };
}

// Possible prices `days` from now with their weights, shifted by `lean`.
const STEPS = Array.from({ length: 121 }, (_, i) => -3.6 + i * 0.06);
const WEIGHTS = STEPS.map((z) => Math.exp((-z * z) / 2));
const WSUM = WEIGHTS.reduce((a, b) => a + b, 0);
export function spread(S, vol, days, lean = 0, q = 0) {
  const T = Math.max(days, 0.5) / 365;
  const sd = vol * Math.sqrt(T);
  const at = (z) => S * Math.exp((0.04 - q - (vol * vol) / 2) * T + sd * (z + lean * NUDGE));
  return { prices: STEPS.map(at), lo: at(-0.9945), mid: at(0), hi: at(0.9945) };
}

const line = (tone, text, w = 1) => ({ tone, text, w });

// The light itself, from the numbers. `a` is the evidence seen from the trade's
// side: 1 when everything on the site points the way the trade needs.
export function rules({ style, a, win, ev, cover, cautions, atExpiry = true }) {
  let light;
  if (style === 'own') light = a >= 0.15 && ev > 0 ? 'green' : a <= -0.15 ? 'red' : 'yellow';
  // Shorting shares can lose without limit, so it takes more to go green.
  else if (style === 'short') light = a >= 0.25 && ev > 0 ? 'green' : a <= 0 ? 'red' : 'yellow';
  // Bought options: the stock has to move enough, soon enough. ev is the average
  // result as a share of the cost.
  else if (style === 'bought') light = a >= 0.15 && ev >= 0.04 && win >= 0.35 ? 'green' : a <= -0.1 || ev <= -0.2 || win < 0.2 ? 'red' : 'yellow';
  // Sold options win small and often, and lose big now and then.
  else if (style === 'sold') light = win >= (atExpiry ? 0.62 : 0.57) && a >= -0.12 && ev >= -0.1 ? 'green' : win < 0.5 || a <= -0.35 ? 'red' : 'yellow';
  else light = win < 0.65 || a <= -0.1 ? 'red' : 'yellow'; // uncovered calls never get a green
  if (light === 'green' && (cover < MIN_COVER || cautions)) light = 'yellow';
  return light;
}

// trade: see simcommon.js. quote: { px, bid, ask, last, mark } for what is being
// traded, spot for the stock. account: { covered } when known.
export function checkTrade({ trade, quote, spot, data, failed = [], account = {}, now = Date.now() }) {
  const a = ACTIONS[trade.action];
  const option = trade.kind === 'option';
  const n = trade.qty * (option ? 100 : 1);
  const info = data.analysis || {};
  const fund = info.isFund || info.type === 'ETF';
  const readings = readAll(trade.ticker, data);
  // Limit prices are what you would trade at if it fills.
  const px = trade.otype === 'limit' || trade.otype === 'stoplimit' ? trade.limit : trade.otype === 'stop' ? trade.stop : quote.px;
  const yieldNow = info.dividend && ok(info.dividend.yieldPct) ? info.dividend.yieldPct / 100 : 0;
  const q = Math.min(0.2, yieldNow);
  const left = option ? daysTo(trade.exp, now) : null;
  const mark = ok(quote.mark) ? quote.mark : px;
  const iv = option ? impliedVol(trade.type, mark, spot, trade.strike, left / 365, q) : null;

  // Closing a trade is judged by what keeping it would do.
  const hold = a.opens ? a.side : -a.side;
  const stockSide = option && trade.type === 'P' ? -hold : hold;
  const covered = !!account.covered;
  const style = !option ? (hold > 0 ? 'own' : 'short') : hold > 0 ? 'bought' : trade.type === 'C' && !covered ? 'uncovered' : 'sold';

  // ---------- the trade as a whole ----------
  const profile = profileOf(trade, px);
  const notes = [];
  if (option && a.opens) {
    const gap = quote.bid > 0 && quote.ask > 0 ? (quote.ask - quote.bid) / ((quote.ask + quote.bid) / 2) : null;
    if (gap == null) notes.push(line('heads', 'There is no live bid and ask right now, so the price is a guess from the last trade.', 2));
    else if (gap > 0.15) notes.push(line('bad', `The gap between bid and ask is wide (${pct(gap)} of the price). You lose about half of it the moment you trade.`, 3));
    if (style === 'uncovered') notes.push(line('bad', `This call is not covered by shares. If ${trade.ticker} runs up, the loss has no limit, and many brokers will not allow it.`, 5));
    if (covered && trade.type === 'C' && a.side < 0) notes.push(line('heads', `Covered by your ${trade.ticker} shares. The real cost of being wrong is giving up gains above ${money(trade.strike + px)}, not an unlimited loss.`, 2));
    if (style === 'sold' && trade.type === 'P') notes.push(line('heads', `If ${trade.ticker} ends under ${strikeText(trade.strike)} you buy ${n} shares at that price, so only sell this put if you want them.`, 2));
  }
  const ivCheck = data.longopts && data.longopts.iv;
  const pricey = option && ivCheck && ivCheck.level === 'pricey';
  const cheap = option && ivCheck && ivCheck.level === 'cheap';
  const facts = info.keyFacts || {};
  const report = facts.earningsDate && facts.earningsDate >= iso(now) ? facts.earningsDate : null;
  const reportIn = report ? Math.round((Date.parse(report) - Date.parse(iso(now))) / DAY) : null;
  const ex = info.dividend && info.dividend.exDate && info.dividend.exDate > iso(now) ? info.dividend.exDate : null;
  const rsi = info.technicals && info.technicals.rsi14;

  const lights = {};
  for (const time of TIMES) {
    const days = dayFor(time, trade, now);
    if (days == null || (option && left <= 0)) {
      lights[time.id] = { light: 'ended', day: null, why: [line('heads', `Nothing to judge: this option expires ${expText(trade.exp)}, before this time frame.`)] };
      continue;
    }
    const day = option && days === left ? expDay(trade.exp) : iso(now + days * DAY);
    const ev0 = evidence(readings, time.id, fund);
    const sw = option && iv ? { vol: iv, basis: 'option prices' } : swing(time, data, days);
    const why = [];
    if (!sw || !ok(px) || !ok(spot)) {
      lights[time.id] = { light: 'none', day, lean: ev0.lean, cover: ev0.coverage, why: [line('heads', option ? 'No fair option price right now, so this cannot be judged. Try again while the market is open.' : 'Not enough price history to judge this.')] };
      continue;
    }
    const dist = spread(spot, sw.vol, days, ev0.lean, q);
    const rest = option ? Math.max(0, left - days) / 365 : 0;
    // Entry is the price traded at. A position kept open pays half the gap
    // between bid and ask to get out before expiration.
    const exitCut = option && rest > 0 && quote.bid > 0 && quote.ask > 0 ? Math.min((quote.ask - quote.bid) / 2, mark * 0.25) : 0;
    const fee = option ? FEE * trade.qty * (rest > 0 ? 2 : 1) : 0;
    const base = a.opens ? px : mark; // keeping it is measured from today's value
    const pnlAt = (S) => {
      const v = option ? optValue(trade.type, S, trade.strike, rest, iv || sw.vol, q) : S + spot * q * (days / 365);
      return hold * (v - base) * n - exitCut * n - (a.opens ? fee : 0);
    };
    let win = 0;
    let avg = 0;
    dist.prices.forEach((S, i) => {
      const r = pnlAt(S);
      if (r > 0) win += WEIGHTS[i];
      avg += WEIGHTS[i] * r;
    });
    win /= WSUM;
    avg /= WSUM;
    const range = [pnlAt(dist.lo), pnlAt(dist.hi)].sort((x, y) => x - y);
    const lean = ev0.lean * stockSide;

    // ---------- reasons ----------
    for (const p of ev0.parts.filter((x) => x.text && Math.abs(x.dir) >= 0.1).slice(0, 3)) why.push(line(p.dir * stockSide > 0 ? 'good' : 'bad', p.text, 2 + Math.abs(p.dir) * p.weight * 10));
    if (!why.length) why.push(line('heads', 'The signals on the site cancel out: no clear push either way.', 2));
    let cautions = 0;
    if (option) {
      const move = trade.type === 'C' ? profile.breakeven / spot - 1 : 1 - profile.breakeven / spot;
      if (a.opens && hold > 0) {
        if (move > 0) why.push(line(win < 0.4 ? 'bad' : 'heads', `${trade.ticker} has to ${trade.type === 'C' ? 'rise' : 'fall'} ${pct(move, 1)} to ${money(profile.breakeven)} by ${dayText(expDay(trade.exp))} to break even.`, 3));
        if (rest > 0) {
          const lost = mark - optValue(trade.type, spot, trade.strike, rest, iv || sw.vol, q);
          if (lost / mark > 0.08) why.push(line('bad', `Time decay: if the stock stands still, the option loses about ${pct(lost / mark)} of its value by then.`, 2.5));
        }
        if (pricey) {
          cautions++;
          why.push(line('bad', 'Options on this stock are expensive right now, so buyers overpay.', 3));
        } else if (cheap) why.push(line('good', 'Options on this stock are cheap right now, which favors buyers.', 2));
      } else if (a.opens) {
        why.push(line(win >= (rest > 0 ? 0.57 : 0.62) ? 'good' : 'bad', rest > 0 ? `About ${Math.round(win * 100)} in 100 chance you could buy it back at a profit by then.` : `About ${Math.round(win * 100)} in 100 chance the premium you collect covers any loss at expiration.`, 3));
        if (pricey) why.push(line('good', 'Options on this stock are expensive right now, which favors sellers.', 2));
        else if (cheap) why.push(line('heads', 'Options on this stock are cheap right now, so sellers are paid little for the risk.', 2));
      }
    }
    if (reportIn != null && reportIn <= days && (time.id === 'short' || option)) {
      if (time.id === 'short') why.push(line('heads', `Earnings around ${dayText(report)}${facts.earningsEstimate ? ' (estimated)' : ''}: expect a jump either way${option && hold > 0 ? ', and option prices often drop right after' : ''}.`, 2.6));
      if (option && a.opens && time.id === 'short' && reportIn <= 14) cautions++;
    }
    if (ex && covered && option && trade.type === 'C' && hold < 0 && ex <= day) why.push(line('heads', `Ex-dividend ${dayText(ex)}: calls in the money are sometimes exercised just before it.`, 1.8));
    if (time.id === 'short' && a.opens && stockSide > 0 && hold > 0 && ok(rsi) && rsi > 75) {
      cautions++;
      why.push(line('bad', `It has run up very fast (RSI ${Math.round(rsi)}). Pullbacks are common from here.`, 2.8));
    }
    if (time.id === 'short') why.push(...readings.filter((r) => r.id === 'regime').map((r) => line('heads', `${r.text}.`, 1.2)));
    if (ev0.coverage < MIN_COVER) why.push(line('heads', `Little data: only ${pct(ev0.coverage)} of what the site normally looks at had something to say.`, 4));
    if (option && a.opens && notes.some((x) => x.w === 3)) cautions++;

    const size = option && hold > 0 ? Math.abs(base * n) : style === 'own' || style === 'short' ? spot * n : Math.abs(base * n);
    let light = rules({ style, a: lean, win, ev: size ? avg / size : 0, cover: ev0.coverage, cautions, atExpiry: days === left });
    if (!a.opens) {
      light = { green: 'red', red: 'green', yellow: 'yellow' }[light];
      for (const x of why) x.tone = { good: 'bad', bad: 'good', heads: 'heads' }[x.tone];
    }
    lights[time.id] = {
      light, day, days: Math.round(days), basis: sw.basis, lean: ev0.lean, cover: ev0.coverage,
      win, avg, lo: range[0], hi: range[1], priceLo: dist.lo, priceHi: dist.hi, atExpiry: option && days === left,
      why: why.sort((x, y) => y.w - x.w).slice(0, 5).map(({ tone, text }) => ({ tone, text })),
    };
  }
  return {
    lights, notes: notes.sort((x, y) => y.w - x.w).map(({ tone, text }) => ({ tone, text })), readings, style, closing: !a.opens, covered,
    px, spot, iv, delta: option && iv ? optDelta(trade.type, spot, trade.strike, left / 365, iv, q) : null,
    profile, missing: failed.map((id) => FEEDS[id].label), dates: (data.likely && data.likely.dates) || null, at: now,
  };
}

// The price a market order would get now, and the fair value next to it.
export function quoteFor(trade, q, contract) {
  const buy = ACTIONS[trade.action].side > 0;
  if (trade.kind === 'stock') return { px: (buy ? q.ask : q.bid) || q.last, bid: q.bid, ask: q.ask, last: q.last, mark: q.last };
  if (!contract) return null;
  const mark = markOf(contract, trade.type, q.last);
  return { px: (buy ? contract.ask : contract.bid) || mark, bid: contract.bid, ask: contract.ask, last: contract.last, mark };
}
