// The paper trading account: placing orders, filling them, and what happens to
// positions later. Pure functions over a plain state object, so every rule can
// be tested offline. src/sim/store.js loads and saves it.
//
// state: { cash, pos: [], orders: [], next, done: { ticker: day }, stats }
// A position's qty is negative when sold short; avg is the price per share.
//
// The rules, also shown on the page:
//   - Market orders buy at the ask and sell at the bid. With no fresh bid and
//     ask, shares use the last price. A closed market means the order waits.
//   - A waiting order fills when a real trade reaches its price (5 minute
//     bars that started after it was placed), or when the live quote does.
//   - Options cost FEE per contract. Shares are free.
//   - Selling a call with 100 free shares per contract is covered and locks
//     those shares. Without them it is uncovered and needs margin. Selling a
//     put sets aside the cash to buy the shares.
//   - At expiration: options you own are cashed out for what they are worth,
//     covered calls hand over the shares at the strike, puts you sold buy them.
import { ACTIONS, FEE, itemKey, itemLabel, tradeText, qtyText, money, ok } from '../../public/simcommon.js';

export const MAX_POSITIONS = 60;
export const MAX_ORDERS = 25;
const cents = (v) => Math.round(v * 100) / 100;
const mult = (p) => (p.kind === 'option' ? p.mult || 100 : 1);

export const newState = (cash) => ({ cash, pos: [], orders: [], next: 1, done: {}, stats: { closed: 0, won: 0, gain: 0, fees: 0, dividends: 0 } });
export const copy = (s) => JSON.parse(JSON.stringify(s));
const find = (s, t) => s.pos.find((p) => itemKey(p) === itemKey(t));
export const heldQty = (s, t) => (find(s, t) || { qty: 0 }).qty;
export const worth = (p) => p.qty * (ok(p.px) ? p.px : p.avg) * mult(p);
export const valueOf = (s) => cents(s.cash + s.pos.reduce((t, p) => t + worth(p), 0));

// Shares of a ticker, and how many are spoken for by covered calls and by
// orders waiting to sell them or to sell calls against them.
export function sharesFor(s, ticker) {
  const held = Math.max(0, heldQty(s, { kind: 'stock', ticker }));
  const calls = s.pos.filter((p) => p.kind === 'option' && p.ticker === ticker && p.type === 'C' && p.qty < 0).reduce((n, p) => n - p.qty * mult(p), 0);
  const locked = Math.min(held, calls);
  const waiting = s.orders.filter((o) => o.ticker === ticker).reduce((n, o) => n + (o.action === 'sell' ? o.qty : o.action === 'sto' && o.type === 'C' && !o.uncovered ? o.qty * 100 : 0), 0);
  return { held, calls, locked, free: Math.max(0, held - locked - waiting) };
}

// Margin for an uncovered call, per share: the option's value plus the larger
// of 20% of the stock less what it is out of the money, or 10% of the stock.
const callMargin = (S, K, px) => px + Math.max(0.2 * S - Math.max(0, K - S), 0.1 * S);

// Cash that has to stay put for short positions.
export function reserved(s) {
  let r = 0;
  const left = new Map();
  for (const p of s.pos.filter((x) => x.qty < 0)) {
    const n = -p.qty * mult(p);
    const px = ok(p.px) ? p.px : p.avg;
    if (p.kind === 'stock') r += 1.5 * n * px;
    else if (p.type === 'P') r += p.strike * n;
    else {
      if (!left.has(p.ticker)) left.set(p.ticker, Math.max(0, heldQty(s, { kind: 'stock', ticker: p.ticker })));
      const cover = Math.min(n, left.get(p.ticker));
      left.set(p.ticker, left.get(p.ticker) - cover);
      r += (n - cover) * callMargin(p.spot || p.strike, p.strike, px);
    }
  }
  return cents(r);
}
// What an order would tie up, at price px (and stock price spot for calls).
export function needs(o, px, spot) {
  const a = ACTIONS[o.action];
  // Closing always goes through: the cash for it is already set aside, and
  // getting out of a losing short must never be refused.
  if (!a.opens) return 0;
  if (o.kind === 'stock') return o.action === 'short' ? 0.5 * o.qty * px : a.side > 0 ? o.qty * px : 0;
  const n = o.qty * 100;
  if (a.side > 0) return n * px + FEE * o.qty;
  if (o.type === 'C' && !o.uncovered) return 0;
  return (o.type === 'P' ? o.strike - px : callMargin(spot || o.strike, o.strike, px) - px) * n + FEE * o.qty;
}
export const available = (s) => cents(s.cash - reserved(s) - s.orders.reduce((t, o) => t + (o.hold || 0), 0));

// Checks a trade against the account. `px` is the expected price per share.
// Returns { error } or { order } ready to be added.
export function review(s, trade, { px, spot, allowUncovered = false }) {
  const a = ACTIONS[trade.action];
  const have = heldQty(s, trade);
  const waiting = s.orders.filter((o) => itemKey(o) === itemKey(trade) && !ACTIONS[o.action].opens).reduce((n, o) => n + o.qty, 0);
  const what = itemLabel(trade);
  const order = { ...trade };
  if (s.orders.length >= MAX_ORDERS) return { error: `You have ${MAX_ORDERS} orders waiting. Cancel one first.` };
  if (a.opens && !have && s.pos.length >= MAX_POSITIONS) return { error: `The simulator holds up to ${MAX_POSITIONS} positions.` };
  if (a.opens && have * a.side < 0) {
    const fix = { buy: 'cover', short: 'sell', bto: 'btc', sto: 'stc' }[trade.action];
    return { error: `You already ${have > 0 ? 'own' : 'are short'} ${what}. Use ${ACTIONS[fix].label} instead.` };
  }
  if (!a.opens) {
    if (trade.action === 'sell') {
      const sh = sharesFor(s, trade.ticker);
      if (sh.held < trade.qty) return { error: sh.held ? `You own ${qtyText(trade, sh.held)} of ${trade.ticker}.` : `This account does not own any ${trade.ticker}. To bet on a drop, use Sell short.` };
      if (sh.free < trade.qty) return { error: `${sh.free} of your ${sh.held} ${trade.ticker} shares are free to sell. The rest cover calls you sold or are in another order.` };
    } else if (Math.abs(have) - waiting < trade.qty || have * a.side >= 0) {
      const n = have * a.side < 0 ? Math.abs(have) - waiting : 0;
      return { error: n > 0 ? `You can close ${qtyText(trade, n)} of ${what}.` : `This account has no ${a.side > 0 ? 'short ' : ''}position in ${what} to close.` };
    }
  }
  if (trade.action === 'sto' && trade.type === 'C' && sharesFor(s, trade.ticker).free < trade.qty * 100) {
    if (!allowUncovered) return { error: `This call is not covered: it takes ${trade.qty * 100} free ${trade.ticker} shares. Buy the shares first, or confirm that you want an uncovered call.`, uncovered: true };
    order.uncovered = true;
  }
  if (!ok(px)) return { error: `No price for ${what} right now, so the order cannot be checked against your cash. Try again in a minute.` };
  const at = trade.otype === 'limit' || trade.otype === 'stoplimit' ? (a.side > 0 ? trade.limit : Math.max(trade.limit, px)) : trade.otype === 'stop' ? Math.max(trade.stop, px) : px;
  order.hold = cents(Math.max(0, needs(order, at, spot)));
  if (order.hold > available(s)) return { error: `This needs about ${money(order.hold)} and ${money(Math.max(0, available(s)))} is available.` };
  return { order };
}

// ---------- fills ----------
// The first moment a waiting order would have filled. `bars` are regular
// session bars, oldest first, that began after the order was placed.
// Returns { px, at } or { triggered } for a stop limit whose stop was reached.
export function fillFromBars(o, bars) {
  const buy = ACTIONS[o.action].side > 0;
  let triggered = !!o.triggered;
  for (const b of bars) {
    const at = b.t * 1000;
    if (o.otype === 'market') return { px: b.o, at };
    let from = b.o; // best known price once the order is live inside this bar
    if (/^stop/.test(o.otype) && !triggered) {
      if (buy ? b.h < o.stop : b.l > o.stop) continue;
      triggered = true;
      from = buy ? Math.max(o.stop, b.o) : Math.min(o.stop, b.o);
      if (o.otype === 'stop') return { px: from, at };
      if (buy ? from <= o.limit : from >= o.limit) return { px: from, at };
      continue; // jumped past the limit: wait for it to come back
    }
    if (buy ? b.l <= o.limit : b.h >= o.limit) return { px: buy ? Math.min(o.limit, from) : Math.max(o.limit, from), at };
  }
  return triggered && !o.triggered ? { triggered: true } : null;
}

// The same from a live quote { bid, ask, last } while the market is open.
export function fillFromQuote(o, q, at) {
  if (!q) return null;
  const buy = ACTIONS[o.action].side > 0;
  const near = (v) => (o.kind === 'stock' ? v > 0 && q.last > 0 && Math.abs(v / q.last - 1) < 0.02 : v > 0);
  let px = buy ? q.ask : q.bid;
  if (!near(px)) px = o.kind === 'stock' ? q.last : null;
  if (!(px > 0)) return null;
  if (/^stop/.test(o.otype) && !o.triggered) {
    if (!(q.last > 0) || (buy ? q.last < o.stop : q.last > o.stop)) return null;
    if (o.otype === 'stop') return { px, at };
    return (buy ? px <= o.limit : px >= o.limit) ? { px, at } : { triggered: true };
  }
  if (o.otype === 'market' || o.otype === 'stop') return { px, at };
  return (buy ? px <= o.limit : px >= o.limit) ? { px, at } : null;
}

const log = (events, at, kind, x) => events.push({ at, kind, ...x });
function closed(s, gain) {
  s.stats.closed++;
  if (gain > 0) s.stats.won++;
  s.stats.gain = cents(s.stats.gain + gain);
}
export function drop(s, id) {
  s.orders = s.orders.filter((o) => o.id !== id);
}

// Applies a fill to the state. A fill the account can no longer afford (the
// price jumped while the order waited) cancels the order instead.
export function applyFill(s, o, { px, at }, events) {
  const a = ACTIONS[o.action];
  drop(s, o.id);
  const stop = (why) => log(events, at, 'cancelled', { ticker: o.ticker, text: `${tradeText(o)}: canceled. ${why}`, order_id: o.id, check_id: o.check });
  const n = o.qty * (o.kind === 'option' ? 100 : 1);
  const fee = o.kind === 'option' ? cents(FEE * o.qty) : 0;
  if (a.opens && needs(o, px, o.spot) > available(s) + 0.005) return stop(`It would have filled at ${money(px)}, more than the account had available.`);
  if (o.action === 'sto' && o.type === 'C' && !o.uncovered && sharesFor(s, o.ticker).free < n) return stop('The shares that covered it are no longer free.');
  let p = find(s, o);
  let gain = null;
  if (a.opens) {
    if (!p) {
      p = { kind: o.kind, ticker: o.ticker, qty: 0, avg: 0, at, div: at, split: at, ...(o.kind === 'option' ? { type: o.type, strike: o.strike, exp: o.exp } : {}) };
      s.pos.push(p);
    }
    p.avg = (Math.abs(p.qty) * p.avg + o.qty * px) / (Math.abs(p.qty) + o.qty);
    p.qty += a.side * o.qty;
    p.fees = cents((p.fees || 0) + fee);
    p.px = px;
    if (o.spot) p.spot = o.spot;
    if (o.check) p.check = o.check;
    delete s.done[o.ticker]; // look for splits and dividends again
  } else {
    if (!p || p.qty * a.side >= 0 || Math.abs(p.qty) < o.qty) return stop('The position is no longer there to close.');
    // The fee paid to open is part of what the trade made.
    const open = cents(((p.fees || 0) * o.qty) / Math.abs(p.qty));
    gain = cents(-a.side * (px - p.avg) * o.qty * mult(p) - fee - open);
    p.fees = cents((p.fees || 0) - open);
    p.qty += a.side * o.qty;
    if (!p.qty) s.pos = s.pos.filter((x) => x !== p);
    closed(s, gain);
  }
  const amount = cents(-a.side * px * o.qty * mult(p) - fee);
  s.cash = cents(s.cash + amount);
  s.stats.fees = cents(s.stats.fees + fee);
  const verb = { buy: 'Bought', sell: 'Sold', short: 'Sold short', cover: 'Bought to cover', bto: 'Bought to open', sto: 'Sold to open', btc: 'Bought to close', stc: 'Sold to close' }[o.action];
  log(events, at, 'filled', { ticker: o.ticker, text: `${verb} ${qtyText(o)} of ${itemLabel(o)} at ${money(px)}${fee ? `, ${money(fee)} fee` : ''}`, qty: o.qty, price: px, amount, gain, order_id: o.id, check_id: o.check });
  return true;
}

// ---------- splits, dividends, expiration ----------
// `c` is the ticker's daily chart: { splits, dividends, bars }.
export function corporate(s, ticker, c, now, events) {
  const mine = s.pos.filter((p) => p.ticker === ticker);
  for (const sp of c.splits || []) {
    const t = sp.t * 1000;
    const hit = mine.filter((p) => t > p.split && t <= now);
    if (!hit.length || !(sp.ratio > 0)) continue;
    for (const p of hit) {
      p.split = t;
      p.avg /= sp.ratio;
      if (ok(p.px)) p.px /= sp.ratio;
      if (p.spot) p.spot /= sp.ratio;
      if (p.kind === 'stock') {
        const all = p.qty * sp.ratio;
        const whole = Math.trunc(all + Math.sign(all) * 1e-9);
        const cash = cents((all - whole) * (ok(p.px) ? p.px : p.avg));
        p.qty = whole;
        if (cash) s.cash = cents(s.cash + cash);
      } else {
        p.strike = Math.round((p.strike / sp.ratio) * 1000) / 1000;
        if (Number.isInteger(sp.ratio)) p.qty *= sp.ratio;
        else p.mult = mult(p) * sp.ratio;
      }
    }
    s.pos = s.pos.filter((p) => p.qty);
    const words = sp.ratio >= 1 ? `${+sp.ratio.toFixed(4)} for 1 split` : `1 for ${+(1 / sp.ratio).toFixed(4)} reverse split`;
    log(events, t, 'split', { ticker, text: `${ticker} ${words}: share counts and prices adjusted` });
    for (const o of s.orders.filter((x) => x.ticker === ticker && x.at < t)) {
      drop(s, o.id);
      log(events, t, 'cancelled', { ticker, text: `${tradeText(o)}: canceled because of the split`, order_id: o.id, check_id: o.check });
    }
  }
  for (const d of c.dividends || []) {
    const t = d.t * 1000;
    const p = s.pos.find((x) => x.ticker === ticker && x.kind === 'stock');
    if (!p || t <= p.div || t > now) continue;
    p.div = t;
    const amount = cents(p.qty * d.amount);
    s.cash = cents(s.cash + amount);
    s.stats.dividends = cents(s.stats.dividends + amount);
    log(events, t, 'dividend', { ticker, text: amount > 0 ? `Dividend on ${qtyText(p)} of ${ticker}, ${money(d.amount, 4)} a share` : `Paid the dividend on ${qtyText(p, -p.qty)} of ${ticker} sold short`, qty: Math.abs(p.qty), price: d.amount, amount });
  }
}

// Settles one expired option against the stock's closing price that day.
export function expire(s, p, close, at, events) {
  const n = Math.abs(p.qty) * mult(p);
  const each = Math.max(0, p.type === 'C' ? close - p.strike : p.strike - close);
  const label = `${qtyText(p, Math.abs(p.qty))} of ${itemLabel(p)}`;
  const base = { ticker: p.ticker, qty: Math.abs(p.qty), check_id: p.check };
  const fees = p.fees || 0;
  s.pos = s.pos.filter((x) => x !== p);
  if (each < 0.01) {
    const gain = cents(-p.qty * p.avg * mult(p) - fees);
    closed(s, gain);
    return log(events, at, 'worthless', { ...base, text: `${label} expired worthless with ${p.ticker} at ${money(close)}${p.qty < 0 ? '. You keep the premium' : ''}`, amount: 0, gain });
  }
  if (p.qty < 0) {
    // Shares change hands where the account can deliver or take them.
    const st = find(s, { kind: 'stock', ticker: p.ticker });
    if (p.type === 'C' ? st && st.qty >= n : !(st && st.qty < 0) && s.cash - reserved(s) >= n * p.strike) {
      const premium = cents(p.avg * n - fees);
      const cash = cents((p.type === 'C' ? 1 : -1) * n * p.strike);
      let gain = premium;
      if (p.type === 'C') {
        gain = cents(premium + (p.strike - st.avg) * n);
        st.qty -= n;
        if (!st.qty) s.pos = s.pos.filter((x) => x !== st);
      } else if (st) {
        st.avg = (st.avg * st.qty + p.strike * n) / (st.qty + n);
        st.qty += n;
      } else s.pos.push({ kind: 'stock', ticker: p.ticker, qty: n, avg: p.strike, px: close, at, div: at, split: at, check: p.check });
      s.cash = cents(s.cash + cash);
      closed(s, gain);
      return log(events, at, 'assigned', { ...base, text: `${label} was assigned: ${p.type === 'C' ? 'sold' : 'bought'} ${n} ${p.ticker} shares at ${money(p.strike)}`, price: p.strike, amount: cash, gain });
    }
  }
  const amount = cents(Math.sign(p.qty) * each * n);
  const gain = cents(Math.sign(p.qty) * (each - p.avg) * n - fees);
  s.cash = cents(s.cash + amount);
  closed(s, gain);
  log(events, at, 'settled', { ...base, text: `${label} expired with ${p.ticker} at ${money(close)}: ${p.qty > 0 ? 'cashed out' : 'bought back'} at ${money(each)} a share`, price: each, amount, gain });
}
