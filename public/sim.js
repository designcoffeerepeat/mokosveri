// Paper trading simulator (#/sim). An order ticket laid out like a broker's, an
// analysis with short, medium and long term lights before anything is placed,
// and a pretend account that keeps every trade. The account lives in the Worker
// (src/sim/); the analysis runs here (tradecheck.js) on what the rest of the site
// already works out (tradesignals.js). Pure HTML helpers are exported for tests.
import { req, getMe, me } from './session.js';
import { wireSearch } from './deskcommon.js';
import { chartHtml } from './paper.js';
import { quiet } from './idle.js';
import { TIMES, gather } from './tradesignals.js';
import { checkTrade, quoteFor } from './tradecheck.js';
import { ACTIONS, OTYPES, TIFS, FEE, ok, money, cleanTrade, contractIn, daysTo, expText, strikeText, itemKey, itemLabel, qtyText, tradeText, profileOf } from './simcommon.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const NY = { timeZone: 'America/New_York' };
const stamp = (ms) => `${new Date(ms).toLocaleString('en-US', { ...NY, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })} ET`;
const opens = (ms) => `${new Date(ms).toLocaleString('en-US', { ...NY, weekday: 'long', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })} ET`;
const dayText = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const tone = (v) => (Math.round(v * 100) > 0 ? 'up' : Math.round(v * 100) < 0 ? 'down' : '');
const plus = (v, f) => (ok(v) ? `${Math.round(v * 100) > 0 ? '+' : ''}${f(v)}` : 'n/a');
const gainText = (v, d = 2) => plus(v, (x) => money(x, d));
const pctText = (v) => plus(v, (x) => `${x.toFixed(2)}%`);
const link = (t) => `<a href="#/t/${encodeURIComponent(t)}">${esc(t)}</a>`;
const limitless = (v, d = 2) => (v === Infinity ? 'Unlimited' : money(v, d));
const LIGHT = { green: 'Green', yellow: 'Yellow', red: 'Red', ended: 'Ended', none: 'No light' };
const STALE_MS = 20 * 60e3;

// ---------- pieces ----------
const cell = (label, value, cls = '') => `<div><small>${label}</small><b class="${cls}">${value}</b></div>`;
export function tilesHtml(d) {
  if (!d) return '';
  const gain = d.value - d.startCash;
  const s = d.stats || {};
  return `<div class="sm-tiles">
    <div class="sm-tile main"><small>Account value</small><b>${money(d.value)}</b><span class="${tone(gain)}">${gainText(gain)} (${pctText((gain / d.startCash) * 100)})</span></div>
    <div class="sm-tile"><small>Cash available to invest</small><b>${money(Math.max(0, d.available))}</b><span class="muted">${d.reserved > 0 ? `${money(d.reserved, 0)} set aside for short positions` : `${money(d.cash)} cash`}</span></div>
    <div class="sm-tile"><small>Open orders</small><b>${d.orders.length}</b><span class="muted">${d.positions.length} position${d.positions.length === 1 ? '' : 's'} held</span></div>
    <div class="sm-tile"><small>Same money in S&amp;P 500</small><b>${ok(d.spyValue) ? money(d.spyValue) : 'n/a'}</b><span class="muted">${s.closed ? `${s.won} of ${s.closed} closed trades made money` : 'No closed trades yet'}</span></div>
  </div>`;
}

const LEGEND = { green: 'The signals and the odds favor this trade.', yellow: 'Mixed, or the odds do not pay for the risk.', red: 'The signals or the odds are against it.' };
export function lightHtml(time, l, closing) {
  const on = ['green', 'yellow', 'red'].includes(l.light);
  const nums = on && ok(l.win)
    ? `<dl class="sm-nums"><div><dt>${closing ? 'Keeping it makes money' : 'Makes money'}</dt><dd>${Math.round(l.win * 100)} in 100</dd></div>
       <div><dt>Likely price</dt><dd>${money(l.priceLo)} to ${money(l.priceHi)}</dd></div>
       <div><dt>${closing ? 'If you keep it' : 'Likely result'}</dt><dd><span class="${tone(l.lo)}">${gainText(l.lo, 0)}</span> to <span class="${tone(l.hi)}">${gainText(l.hi, 0)}</span></dd></div></dl>`
    : '';
  return `<section class="sm-light ${esc(l.light)}" aria-label="${time.label}: ${LIGHT[l.light]}">
    <header><i class="sm-bulb" aria-hidden="true"></i><div><h3>${time.label}</h3><small>${l.day ? `by ${esc(dayText(l.day))}${l.atExpiry ? ', at expiration' : ''}` : time.span}</small></div><b>${LIGHT[l.light]}</b></header>
    ${nums}<ul>${l.why.map((w) => `<li class="${esc(w.tone)}">${esc(w.text)}</li>`).join('')}</ul></section>`;
}
export function reportHtml(r, trade) {
  const seen = new Set();
  const all = r.readings.filter((x) => !seen.has(x.label + x.text) && seen.add(x.label + x.text));
  const dir = (x) => (x.dir == null ? ['heads', 'shown, not counted'] : x.dir > 0.05 ? ['good', 'points up'] : x.dir < -0.05 ? ['bad', 'points down'] : ['heads', 'neutral']);
  const c = r.lights;
  const basis = TIMES.some((t) => c[t.id].basis === 'past swings') ? ' Some ranges use past price swings because no fair option prices reach that far.' : '';
  return `<p class="sm-what">${r.closing ? 'Is now a good time to get out?' : 'What most likely happens with this trade?'} <b>${esc(tradeText(trade))}</b>${ok(r.px) ? ` <span class="muted">(figured at ${money(r.px)}${trade.kind === 'option' ? ' a share' : ''})</span>` : ''}</p>
    <div class="sm-lights">${TIMES.map((t) => lightHtml(t, c[t.id], r.closing)).join('')}</div>
    ${r.notes.length ? `<ul class="sm-notes">${r.notes.map((x) => `<li class="${esc(x.tone)}">${esc(x.text)}</li>`).join('')}</ul>` : ''}
    <p class="muted small sm-key">${Object.entries(LEGEND).map(([k, v]) => `<span><i class="sm-dot ${k}"></i>${v}</span>`).join('')}</p>
    ${r.missing.length ? `<p class="sm-missing small"><b>Did not load, so not counted:</b> ${r.missing.map(esc).join(', ')}.</p>` : ''}
    <details class="sm-all"><summary>Everything the site says about ${esc(trade.ticker)} (${all.length})</summary><ul>${all.map((x) => `<li class="${dir(x)[0]}"><b>${esc(x.label)}</b> ${esc(x.text)} <span class="muted">${dir(x)[1]}</span></li>`).join('')}</ul></details>
    <p class="muted small">Likely means 2 in 3 odds. The odds come from option prices, moved a little by the signals.${basis} A green light is a lean, not a promise.</p>`;
}

const mini = (lights) => (lights ? `<span class="sm-mini" role="img" aria-label="${TIMES.map((t) => `${t.label} ${LIGHT[(lights[t.id] && lights[t.id].light) || lights[t.id]] || 'none'}`).join(', ')}">${TIMES.map((t) => `<i class="sm-dot ${esc((lights[t.id] && lights[t.id].light) || lights[t.id])}" title="${t.label}"></i>`).join('')}</span>` : '');

// Why an option order has no price to fill at. The free options feed runs about
// 15 minutes late, so every bid and ask is blank for a while after the open.
export function blankText(at, open) {
  const by = new Date(open + 20 * 60e3).toLocaleTimeString('en-US', { ...NY, hour: 'numeric', minute: '2-digit' });
  return at < open + 25 * 60e3
    ? `Waiting for the first option prices of the day. They reach this site about 15 minutes late, so expect them around ${by} ET. A market order then fills on its own.`
    : 'Waiting for a price: this option has no bid or ask right now. A market order fills when one shows up or at the next trade, or at the closing quote. With none of those it lapses.';
}
export function ordersHtml(d) {
  if (!d.orders.length) return '<div class="empty">No orders are waiting.</div>';
  return `<ul class="sm-list">${d.orders.map((o) => `<li><div><b>${esc(tradeText(o))}</b><div class="muted small">${esc(TIFS[o.tif])} order, placed ${esc(stamp(o.at))}. ${d.at < d.session.open && !d.session.on ? `The market opens ${esc(opens(d.session.open))}.` : o.blank ? esc(blankText(d.at, d.session.open)) : `Now ${money(o.last)}.`}</div></div><button type="button" class="btn-ghost sm" data-cancel="${o.id}">Cancel order</button></li>`).join('')}</ul>`;
}
export function holdingsHtml(d, past = false) {
  if (!d.positions.length) return `<div class="empty">${past ? 'Nothing was held when this account was closed.' : 'Nothing held yet. Trades you complete show up here.'}</div>`;
  return `<ul class="sm-list pos">${d.positions.map((p) => {
    const short = p.qty < 0;
    const close = p.kind === 'stock' ? (short ? 'cover' : 'sell') : short ? 'btc' : 'stc';
    const tag = p.kind === 'option' && short ? (p.type === 'C' ? (p.covered ? 'covered call' : 'uncovered call') : 'cash secured put') : short ? 'sold short' : '';
    return `<li><div class="sm-id"><b>${p.kind === 'stock' ? link(p.ticker) : esc(p.label)}</b>${tag ? ` <span class="chip">${tag}</span>` : ''}<div class="muted small">${short ? 'Short ' : ''}${esc(qtyText(p, Math.abs(p.qty)))} at ${money(p.avg)}, ${past ? 'last' : 'now'} ${money(p.px)}${p.late ? ' (last known)' : ''}</div></div>
      <div class="sm-val"><b>${money(p.value)}</b><span class="${tone(p.gain)}">${gainText(p.gain)} (${pctText(p.gainPct)})</span></div>
      ${past ? '' : `<div class="sm-btns"><button type="button" class="btn-ghost sm" data-close="${esc(p.key)}" data-act="${close}">${ACTIONS[close].label}</button>${p.kind === 'stock' && p.qty >= 100 ? `<button type="button" class="btn-ghost sm" data-call="${esc(p.ticker)}">Sell a call</button>` : ''}</div>`}</li>`;
  }).join('')}</ul>`;
}
export function watchHtml(d) {
  if (!d.watch.length) return '<div class="empty">Nothing watched yet. Analyze a trade and choose Add to watchlist, or add the symbol above without trading it.</div>';
  return `<ul class="sm-list pos">${d.watch.map((w) => {
    const spy = w.spy && d.spy && !w.ended ? (d.spy / w.spy - 1) * 100 : null;
    return `<li><div class="sm-id"><b>${w.trade.kind === 'stock' ? link(w.trade.ticker) : esc(w.label)}</b> ${mini(w.lights)}<div class="muted small">Added ${esc(stamp(w.addedAt))} at ${money(w.addedPx)}${w.ended ? ', expired' : ''}</div></div>
      <div class="sm-val"><b>${money(w.px)}</b><span class="${tone(w.pct)}">${pctText(w.pct)}</span>${ok(spy) ? `<span class="muted">S&amp;P 500 ${pctText(spy)}</span>` : ''}</div>
      <div class="sm-btns">${w.ended ? '' : `<button type="button" class="btn-ghost sm" data-use="${w.id}">Trade</button>`}<button type="button" class="btn-ghost sm" data-unwatch="${w.id}" aria-label="Remove ${esc(w.label)}">Remove</button></div></li>`;
  }).join('')}</ul>`;
}
// The watchlist over time: $1,000 in the average idea since each was added,
// next to the same money in the S&P 500 over the same days.
export function watchTrack(d) {
  const items = new Map(d.watch.map((w) => [String(w.id), w]));
  const out = [];
  for (const day of d.watchDays || []) {
    const r = [];
    const s = [];
    for (const [id, px] of Object.entries(day.px)) {
      const w = items.get(id);
      if (!w || !(w.addedPx > 0)) continue;
      r.push(px / w.addedPx);
      if (w.spy && day.spy) s.push(day.spy / w.spy);
    }
    const avg = (a) => a.reduce((x, y) => x + y, 0) / a.length;
    if (r.length && s.length) out.push({ day: day.day, value: 1000 * avg(r), spy: 1000 * avg(s) });
  }
  return out;
}

const KIND = { placed: 'Order', filled: 'Filled', cancelled: 'Canceled', lapsed: 'Lapsed', worthless: 'Expired', settled: 'Expired', assigned: 'Assigned', dividend: 'Dividend', split: 'Split' };
export function logHtml(d, n = 15) {
  if (!d.log.length) return '<div class="empty">No activity yet. Every order, fill and expiration is listed here, newest first.</div>';
  return `<ol class="sm-log">${d.log.slice(0, n).map((e) => `<li><span class="sm-kind ${esc(e.kind)}">${KIND[e.kind] || ''}</span><div>${esc(e.text)}<div class="muted small">${esc(stamp(e.at))}</div></div><div class="sm-val">${ok(e.amount) && e.amount ? `<b>${gainText(e.amount)}</b>` : ''}${ok(e.gain) ? `<span class="${tone(e.gain)}">${e.gain < 0 ? 'Lost' : 'Made'} ${money(Math.abs(e.gain))}</span>` : ''}</div></li>`).join('')}</ol>${d.log.length > n ? '<button type="button" class="bo-more" data-more="log">Show more</button>' : ''}`;
}
export function checksHtml(d, n = 10) {
  if (!d.checks.length) return '<div class="empty">No analyses yet. Each one is saved here, whether or not you complete the trade.</div>';
  const res = (c, t) => {
    const r = c.results && c.results[t.id];
    return r && ok(r.pnl) ? ` <span class="${tone(r.pnl)}">${t.label}: ${r.pnl >= 0 ? 'made' : 'lost'} ${money(Math.abs(r.pnl), 0)}.</span>` : '';
  };
  return `<ul class="sm-list">${d.checks.slice(0, n).map((c) => `<li><div><b>${esc(tradeText(c.trade))}</b> ${mini(c.report.lights)}<div class="muted small">${esc(stamp(c.at))}, ${c.decision === 'placed' ? 'you completed it' : c.decision === 'passed' ? 'you passed' : 'not decided'}.${TIMES.map((t) => res(c, t)).join('')}</div></div></li>`).join('')}</ul>${d.checks.length > n ? '<button type="button" class="bo-more" data-more="checks">Show more</button>' : ''}`;
}
export function scoreHtml(score) {
  const total = TIMES.reduce((s, t) => s + Object.values(score[t.id]).reduce((x, y) => x + y.n, 0), 0);
  if (!total) return '<div class="empty">The first lights are scored about a month after you run them. Every analysis counts, also the trades you passed on, so you can see whether the lights are worth following.</div>';
  const c = (x) => (x.n ? `${x.won} of ${x.n}` : '<span class="muted">none</span>');
  return `<div class="tbl-wrap"><table><thead><tr><th>Made money</th>${['green', 'yellow', 'red'].map((l) => `<th><i class="sm-dot ${l}"></i>${LIGHT[l]}</th>`).join('')}</tr></thead><tbody>${TIMES.map((t) => `<tr><td>${t.label}</td>${['green', 'yellow', 'red'].map((l) => `<td>${c(score[t.id][l])}</td>`).join('')}</tr>`).join('')}</tbody></table></div>
    <p class="muted small pp-foot">${total < 30 ? 'Too few to judge yet: wait for at least 30. ' : ''}The lights are useful only if green ones make money clearly more often than red ones.</p>`;
}
const RULES = `<div class="pp-rules"><ul>
  <li><b>Market orders</b> buy at the ask and sell at the bid. Shares use the last price when no close bid and ask are shown. If the market is closed, the order waits for the open. Option bids and asks reach this site about 15 minutes late, so option orders placed before or just after the open fill around 9:45 to 9:50 AM ET.</li>
  <li><b>Limit and stop orders</b> fill when a real trade reaches your price, checked against 5 minute prices, or when the live quote does. A thinly traded option can miss a fill that a real order would get.</li>
  <li><b>Fees:</b> shares are free, options cost ${money(FEE)} a contract. Taxes and margin interest are not counted. Dividends are.</li>
  <li><b>Covered calls</b> lock 100 shares per contract. A call without the shares is uncovered: it needs margin, asks you to confirm, and never gets a green light. A put you sell sets aside the cash to buy the shares.</li>
  <li><b>At expiration</b> options you own are cashed out at what they are worth. Calls you sold hand over your shares at the strike, puts you sold buy them.</li>
  <li><b>The lights</b> read the whole site: score, Pro desk, trend, chart levels, analysts, insiders (open market buys with their own cash only), Congress, options bets, forecasts, news and market mood. Each kind of evidence counts once. The weights are judgment calls and have not been proven, which is why every light is scored later.</li>
  </ul><p class="muted small">Pretend money only. No real orders are placed. Not financial advice. Prices from Yahoo Finance, some may be delayed.</p></div>`;

// ---------- the page ----------
const opt = (v, label, cur) => `<option value="${esc(v)}"${String(v) === String(cur) ? ' selected' : ''}>${esc(label)}</option>`;
const fld = (label, inner, cls = '') => `<label class="fld ${cls}"><span>${label}</span>${inner}</label>`;

// ---------- starting over and past accounts ----------
const many = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
// What starting over does to this account, said before it happens.
export function warnHtml(d, cash) {
  const has = [d.positions.length && many(d.positions.length, 'position'), d.orders.length && many(d.orders.length, 'waiting order')].filter(Boolean).join(' and ');
  return `<div class="sm-warn" role="alertdialog" aria-labelledby="smWarnT"><h3 id="smWarnT" tabindex="-1">Close this account and start over?</h3>
    <p>This account is worth <b>${money(d.value)}</b>${has ? ` and has <b>${has}</b>` : ''}. You will start again with <b>${money(cash, 0)}</b> and no holdings.</p>
    <ul>${d.positions.length ? '<li>Positions are not sold. They are kept as they are now, at their last prices, and stop following the market.</li>' : ''}
      ${d.orders.length ? '<li>Waiting orders are canceled.</li>' : ''}
      <li>Nothing is deleted. You can look at this account any time under Past accounts, but you cannot trade in it again.</li>
      <li>Your watchlist, past analyses and the record of the lights carry over.</li></ul>
    <div class="sm-acts"><button type="button" class="btn-primary" data-keep>Keep this account</button><button type="button" class="btn-ghost danger" data-over="${cash}">Close it and start over</button></div><p class="auth-err" role="alert"></p></div>`;
}
export function pastHtml(past) {
  if (!past.length) return '<div class="empty">None yet. If you start over, the account you close is kept here.</div>';
  return `<ul class="sm-list">${past.map((p) => {
    const gain = p.closed_value - p.start_cash;
    return `<li><div><b><a href="#/sim/past/${p.id}">${esc(stamp(p.created_at))} to ${esc(stamp(p.closed_at))}</a></b><div class="muted small">Holdings, activity and performance</div></div><div class="sm-val"><b>${money(p.closed_value)}</b><span class="${tone(gain)}">${gainText(gain)} (${pctText((gain / p.start_cash) * 100)})</span></div></li>`;
  }).join('')}</ul>`;
}
async function renderPast(app, id) {
  const back = '<p class="sm-back"><a href="#/sim">Back to your current account</a></p>';
  app.innerHTML = '<div class="empty"><div class="spinner"></div></div>';
  const mark = app.firstElementChild;
  const say = (html) => (app.innerHTML = `<section class="hero"><h1>Past account</h1></section><div class="card empty">${html}</div>${back}`);
  await getMe();
  if (!mark.isConnected) return;
  if (!me()) return say(`<a href="#/login?next=${encodeURIComponent(`#/sim/past/${id}`)}">Log in</a> to see your past accounts.`);
  let d;
  try {
    d = await req('GET', `/api/sim/past/${id}`);
  } catch (e) {
    return mark.isConnected && say(esc(e.message));
  }
  if (!mark.isConnected) return;
  const gain = d.value - d.startCash;
  const s = d.stats || {};
  const shown = { log: 30, checks: 10 };
  app.innerHTML = `<section class="hero"><h1>Past account</h1><p>Open from ${esc(stamp(d.startedAt))} to ${esc(stamp(d.closedAt))}. You closed it by starting over, so it can be viewed but not traded.</p></section>${back}
    <div class="sm-tiles">
      <div class="sm-tile main"><small>Final value</small><b>${money(d.value)}</b><span class="${tone(gain)}">${gainText(gain)} (${pctText((gain / d.startCash) * 100)})</span></div>
      <div class="sm-tile"><small>Started with</small><b>${money(d.startCash)}</b><span class="muted">${money(d.cash)} cash at the end</span></div>
      <div class="sm-tile"><small>Closed trades</small><b>${s.closed || 0}</b><span class="muted">${s.closed ? `${s.won} made money` : many(d.positions.length, 'position') + ' still held'}</span></div>
      <div class="sm-tile"><small>Same money in S&amp;P 500</small><b>${ok(d.spyValue) ? money(d.spyValue) : 'n/a'}</b><span class="muted">over the same days</span></div>
    </div>
    <h2 class="section">Holdings <small class="muted">as they were on the last day</small></h2><div class="card">${holdingsHtml(d, true)}</div>
    <h2 class="section">Performance <small class="muted">account value each day</small></h2><div class="card sm-chart" id="smPastChart"></div>
    <h2 class="section">Activity <small class="muted">orders and fills, newest first</small></h2><div class="card" id="smLog">${logHtml(d, shown.log)}</div>
    <h2 class="section">Past analyses</h2><div class="card" id="smChecks">${d.checks.length ? checksHtml(d, shown.checks) : '<div class="empty">None from that time.</div>'}</div>`;
  const box = app.querySelector('#smPastChart');
  box.innerHTML = chartHtml(d.days, d.startCash, Math.max(280, Math.floor(box.clientWidth) - 36), 'This account');
  for (const [sel, k, html] of [['#smLog', 'log', logHtml], ['#smChecks', 'checks', checksHtml]]) {
    app.querySelector(sel).addEventListener('click', (e) => {
      if (!e.target.closest('[data-more]')) return;
      shown[k] += 30;
      e.currentTarget.innerHTML = html(d, shown[k]);
    });
  }
}

export async function renderSim(app, api) {
  const old = location.hash.match(/^#\/sim\/past\/(\d+)/);
  if (old) return renderPast(app, old[1]);
  const q0 = new URLSearchParams((location.hash.split('?')[1] || ''));
  const wantAct = ACTIONS[q0.get('a')] ? q0.get('a') : null;
  // The ticket. Strings where the person types.
  const f = { kind: q0.get('k') === 'option' || (wantAct && ACTIONS[wantAct].kind === 'option') ? 'option' : 'stock', ticker: '', action: { stock: 'buy', option: 'bto' }, qty: { stock: '100', option: '1' }, type: q0.get('type') === 'P' ? 'P' : 'C', strike: Number(q0.get('strike')) || null, exp: Number(q0.get('exp')) || null, otype: 'market', limit: '', stop: '', tif: 'day' };
  if (wantAct) f.action[f.kind] = wantAct;
  let quote = null;
  let chain = null;
  let report = null; // { trade, r, check, at, state }
  let acct = null;
  let busy = false;
  let seq = 0;
  let timer = null;
  const shown = { log: 15, checks: 10 };

  app.innerHTML = `<section class="hero"><h1>Paper trading</h1><p>Practice with pretend money. Enter a trade, see what the whole site makes of it, then decide.</p></section>
    <div id="smAcct"></div>
    <h2 class="section">Order ticket</h2>
    <div class="card sm-ticket" id="smTicket"></div>
    <div id="smReport" aria-live="polite"></div>
    <div id="smBook"></div>`;
  const root = app.querySelector('#smTicket');
  const alive = () => root.isConnected;
  const $ = (s) => app.querySelector(s);

  const trade = () => cleanTrade({ kind: f.kind, ticker: f.ticker, action: f.action[f.kind], qty: Number(f.qty[f.kind]), otype: f.otype, limit: f.limit, stop: f.stop, tif: f.tif, type: f.type, strike: f.strike, exp: f.exp });
  const contract = () => (chain && chain.expiration === f.exp ? contractIn(chain, f) : null);
  // Free shares of this stock in the account, for covered calls.
  const freeShares = () => {
    if (!acct) return 0;
    const held = acct.positions.filter((p) => p.kind === 'stock' && p.ticker === f.ticker && p.qty > 0).reduce((n, p) => n + p.qty, 0);
    const calls = acct.positions.filter((p) => p.kind === 'option' && p.ticker === f.ticker && p.type === 'C' && p.qty < 0).reduce((n, p) => n - p.qty * (p.mult || 100), 0);
    const wait = acct.orders.filter((o) => o.ticker === f.ticker).reduce((n, o) => n + (o.action === 'sell' ? o.qty : o.action === 'sto' && o.type === 'C' && !o.uncovered ? o.qty * 100 : 0), 0);
    return Math.max(0, held - calls - wait);
  };
  const isCovered = (t) => {
    if (t.kind !== 'option' || t.type !== 'C') return false;
    if (t.action === 'sto') return freeShares() >= t.qty * 100;
    const p = acct && acct.positions.find((x) => x.key === itemKey(t));
    return !!(p && p.covered);
  };

  // ---------- ticket ----------
  const strip = (cells) => `<div class="sm-strip">${cells.map(([a, b, c]) => cell(a, b, c)).join('')}</div>`;
  const size = (p, n) => (p > 0 ? `${money(p)}${n > 0 ? ` x ${Number(n).toLocaleString('en-US')}` : ''}` : 'n/a');
  function quoteStrip() {
    if (!f.ticker) return '';
    if (!quote) return '<div class="loading-note"><div class="spinner sm"></div>Getting the price</div>';
    if (quote.error) return `<p class="auth-err">${esc(quote.error)}</p>`;
    return `<div class="sm-name"><b>${esc(quote.name)}</b> <a href="#/t/${encodeURIComponent(f.ticker)}">${esc(f.ticker)}</a><span class="muted small">${quote.time ? `As of ${esc(stamp(quote.time))}` : ''} <button type="button" class="sm-refresh" data-refresh>Refresh</button></span></div>
      ${strip([['Last price', money(quote.last)], ['Change', `${gainText(quote.change)} (${pctText(quote.changePct)})`, tone(quote.change)], ['Bid x size', size(quote.bid, quote.bidSize)], ['Ask x size', size(quote.ask, quote.askSize)], ['Volume', ok(quote.volume) ? quote.volume.toLocaleString('en-US') : 'n/a'], ["Day's range", ok(quote.low) ? `${money(quote.low)} to ${money(quote.high)}` : 'n/a']])}`;
  }
  function contractStrip() {
    const c = contract();
    if (!c) return '';
    return `<div class="sm-name"><b>${esc(itemLabel({ ...f, kind: 'option' }))}</b><span class="muted small">${chain.at ? `As of ${esc(stamp(chain.at))}` : ''}</span></div>
      ${strip([['Last price', money(c.last)], ['Bid', c.bid > 0 ? money(c.bid) : 'n/a'], ['Ask', c.ask > 0 ? money(c.ask) : 'n/a'], ['Volume', (c.vol || 0).toLocaleString('en-US')], ['Open interest', (c.oi || 0).toLocaleString('en-US')], ['Days left', String(Math.max(0, Math.ceil(daysTo(f.exp, Date.now()))))]])}`;
  }
  function profileStrip() {
    const t = trade();
    if (t.error || !quote || quote.error) return '';
    const q = quoteFor(t.trade, quote, contract());
    const px = /limit$/.test(t.trade.otype) ? t.trade.limit : t.trade.otype === 'stop' ? t.trade.stop : q && q.px;
    const a = ACTIONS[t.trade.action];
    const p = q && profileOf(t.trade, px);
    if (!p || !ok(px)) return '';
    const total = cell(a.side > 0 ? 'Estimated cost' : 'Estimated proceeds', money(p.total));
    if (!a.opens) return `<div class="sm-strip three">${total}</div>`;
    const cov = isCovered(t.trade) && t.trade.action === 'sto';
    return `<h3 class="sm-h">${f.kind === 'option' ? 'Profile at expiration' : 'Estimate'}</h3><div class="sm-strip three">${total}
      ${cell('Estimated maximum gain', limitless(p.maxGain), 'up')}${cell('Estimated break even', money(p.breakeven))}
      ${cell('Estimated maximum loss', cov ? 'Covered by your shares' : limitless(p.maxLoss), cov ? '' : 'down')}</div>`;
  }
  const strikes = () => (chain ? (f.type === 'C' ? chain.calls : chain.puts).map((c) => c.strike) : []);

  function paintTicket() {
    const act = f.action[f.kind];
    const exps = (chain && chain.expirations) || (quote && quote.exps) || [];
    const stockTypes = Object.entries(OTYPES);
    root.innerHTML = `
      <div class="ccx-tabs sm-tabs" role="tablist">${[['stock', 'Stocks and ETFs'], ['option', 'Options']].map(([k, l]) => `<button type="button" role="tab" aria-selected="${f.kind === k}" class="${f.kind === k ? 'on' : ''}" data-kind="${k}">${l}</button>`).join('')}</div>
      <form autocomplete="off">
      <div class="sm-sec"><div class="sm-row">
        <div class="fld sm-sym"><span id="smSymL">${f.kind === 'option' ? 'Underlying symbol' : 'Symbol'}</span><input id="smSym" value="${esc(f.ticker)}" placeholder="e.g. AAPL" aria-labelledby="smSymL" autocapitalize="characters" autocorrect="off" spellcheck="false" enterkeyhint="search" /><ul class="suggest" id="smSug" hidden></ul></div>
        <button type="button" class="sm-link" data-goto="holdings">View holdings</button></div>
        <div id="smQuote">${quoteStrip()}</div></div>
      <div class="sm-sec"><h3 class="sm-h">${f.kind === 'option' ? 'Option' : 'Order'}</h3><div class="sm-row">
        ${fld('Action', `<select name="action">${Object.entries(ACTIONS).filter(([, a]) => a.kind === f.kind).map(([k, a]) => opt(k, a.label, act)).join('')}</select>`)}
        ${fld(f.kind === 'option' ? 'Contracts' : 'Quantity', `<input name="qty" inputmode="numeric" pattern="[0-9]*" value="${esc(f.qty[f.kind])}" />`, 'narrow')}
        ${f.kind === 'option' ? `${fld('Expiration date', `<select name="exp"${exps.length ? '' : ' disabled'}>${exps.length ? exps.map((e) => opt(e, expText(e), f.exp)).join('') : '<option>Pick a symbol</option>'}</select>`)}
        ${fld('Strike price', `<select name="strike"${strikes().length ? '' : ' disabled'}>${strikes().length ? strikes().map((k) => opt(k, strikeText(k), f.strike)).join('') : `<option>${f.ticker && exps.length ? 'Loading' : 'Pick a symbol'}</option>`}</select>`)}
        ${fld('Call/Put', `<select name="type">${opt('C', 'Call', f.type)}${opt('P', 'Put', f.type)}</select>`, 'narrow')}` : ''}</div>
        <div id="smContract">${f.kind === 'option' ? contractStrip() : ''}</div></div>
      <div class="sm-sec"><h3 class="sm-h">Details</h3><div class="sm-row">
        ${fld('Order type', `<select name="otype">${stockTypes.filter(([k]) => f.kind === 'stock' || !/^stop/.test(k)).map(([k, l]) => opt(k, l, f.otype)).join('')}</select>`)}
        ${/^stop/.test(f.otype) ? fld('Stop price', `<input name="stop" inputmode="decimal" value="${esc(f.stop)}" placeholder="0.00" />`, 'narrow') : ''}
        ${/limit$/.test(f.otype) ? fld('Limit price', `<input name="limit" inputmode="decimal" value="${esc(f.limit)}" placeholder="0.00" />`, 'narrow') : ''}
        ${fld('Duration', `<select name="tif"${f.otype === 'market' ? ' disabled' : ''}>${Object.entries(TIFS).map(([k, l]) => opt(k, l, f.otype === 'market' ? 'day' : f.tif)).join('')}</select>`)}</div>
        <div id="smProfile">${profileStrip()}</div></div>
      <div class="sm-go"><button type="submit" class="btn-primary">Analyze this trade</button><button type="button" class="btn-ghost" data-watch>Add to watchlist</button><p class="auth-err" id="smErr" role="alert"></p></div></form>`;
    wireSearch($('#smSym'), $('#smSug'), api, setTicker);
  }
  const paintBits = () => {
    $('#smQuote').innerHTML = quoteStrip();
    $('#smContract').innerHTML = f.kind === 'option' ? contractStrip() : '';
    $('#smProfile').innerHTML = profileStrip();
  };
  const err = (m) => {
    const el = $('#smErr');
    if (el) el.textContent = m || '';
  };
  // Any change to the ticket makes the last analysis one for a different trade.
  function clearReport() {
    if (!report) return;
    report = null;
    $('#smReport').innerHTML = '';
  }

  async function loadQuote() {
    const t = f.ticker;
    try {
      const q = await req('GET', `/api/sim/quote/${encodeURIComponent(t)}`);
      if (t === f.ticker) quote = q;
    } catch (e) {
      if (t === f.ticker) quote = { error: e.message };
    }
  }
  async function loadChain() {
    const t = f.ticker;
    const my = ++seq;
    const get = (d) => api(`/api/options/${encodeURIComponent(t)}${d ? `?date=${d}` : ''}`);
    try {
      let c = await get(f.exp);
      const list = c.expirations || [];
      if (!c.chain || !list.length) throw new Error(`${t} has no listed options we can load right now.`);
      if (!list.includes(f.exp)) {
        // About a month out is a sensible place to start.
        f.exp = list.reduce((b, e) => (Math.abs(daysTo(e, Date.now()) - 30) < Math.abs(daysTo(b, Date.now()) - 30) ? e : b), list[0]);
        f.strike = f.strike || null;
      }
      if (c.expiration !== f.exp) c = await get(f.exp);
      if (my !== seq || !alive()) return;
      chain = c;
      const ks = strikes();
      if (ks.length && !ks.includes(f.strike)) f.strike = ks.reduce((b, k) => (Math.abs(k - (f.strike || c.price)) < Math.abs(b - (f.strike || c.price)) ? k : b), ks[0]);
    } catch (e) {
      if (my !== seq || !alive()) return;
      chain = null;
      paintTicket();
      return err(e.message);
    }
    paintTicket();
  }
  async function setTicker(t, keep = false) {
    if (!t) return;
    clearReport();
    f.ticker = t;
    quote = null;
    chain = null;
    if (!keep) {
      f.strike = null;
      f.limit = '';
      f.stop = '';
    }
    paintTicket();
    history.replaceState(null, '', `#/sim?t=${encodeURIComponent(t)}${f.kind === 'option' ? '&k=option' : ''}`);
    await Promise.all([loadQuote().then(() => alive() && f.ticker === t && paintBits()), f.kind === 'option' ? loadChain() : null]);
  }
  function setKind(k) {
    if (k === f.kind) return;
    clearReport();
    f.kind = k;
    if (k === 'option' && /^stop/.test(f.otype)) f.otype = 'market';
    f.limit = '';
    f.stop = '';
    paintTicket();
    if (k === 'option' && f.ticker && !chain) loadChain();
  }
  // Fills the ticket from a holding or a watched idea.
  function useTrade(t, action, qty) {
    clearReport();
    const same = f.ticker === t.ticker;
    f.kind = t.kind;
    f.action[t.kind] = action;
    if (qty) f.qty[t.kind] = String(qty);
    f.otype = 'market';
    if (t.kind === 'option' && t.exp) Object.assign(f, { type: t.type, strike: t.strike, exp: t.exp });
    if (same && quote && !quote.error) {
      paintTicket();
      if (t.kind === 'option') loadChain();
    } else setTicker(t.ticker, true);
    $('#smTicket').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  root.addEventListener('click', (e) => {
    const k = e.target.closest('[data-kind]');
    if (k) return setKind(k.dataset.kind);
    if (e.target.closest('[data-refresh]')) return void Promise.all([loadQuote(), f.kind === 'option' ? loadChain() : null]).then(() => alive() && paintBits());
    if (e.target.closest('[data-goto]')) return $('#smHold') ? $('#smHold').scrollIntoView({ behavior: 'smooth' }) : err('Log in to see your holdings.');
    if (e.target.closest('[data-watch]')) addWatch();
  });
  root.addEventListener('input', (e) => {
    const n = e.target.name;
    if (!['qty', 'limit', 'stop'].includes(n)) return;
    clearReport();
    if (n === 'qty') f.qty[f.kind] = e.target.value;
    else f[n] = e.target.value;
    $('#smProfile').innerHTML = profileStrip();
  });
  root.addEventListener('change', (e) => {
    const el = e.target;
    if (el.id === 'smSym') {
      const v = el.value.trim().toUpperCase().replace(/^\$/, '');
      if (v && v !== f.ticker) setTicker(v);
      return;
    }
    if (el.tagName !== 'SELECT') return;
    clearReport();
    if (el.name === 'action') f.action[f.kind] = el.value;
    else if (el.name === 'exp' || el.name === 'strike') f[el.name] = Number(el.value);
    else f[el.name] = el.value;
    // A limit starts from the fair price, as a place to adjust from.
    if (el.name === 'otype' && quote && !quote.error) {
      const q = quoteFor({ kind: f.kind, action: f.action[f.kind], type: f.type }, quote, contract());
      const at = q && ok(q.mark) ? q.mark.toFixed(2) : '';
      if (/limit$/.test(f.otype) && !f.limit) f.limit = at;
      if (/^stop/.test(f.otype) && !f.stop) f.stop = at;
    }
    if (el.name === 'exp') {
      chain = { ...chain, expiration: null, calls: [], puts: [] };
      paintTicket();
      loadChain();
    } else {
      if (el.name === 'type' && strikes().length && !strikes().includes(f.strike)) f.strike = strikes().reduce((b, k) => (Math.abs(k - f.strike) < Math.abs(b - f.strike) ? k : b));
      paintTicket();
      const again = root.querySelector(`[name="${el.name}"]`);
      if (again) again.focus({ preventScroll: true });
    }
  });
  root.addEventListener('submit', (e) => {
    e.preventDefault();
    analyze();
  });

  // ---------- analysis ----------
  async function analyze() {
    if (busy) return;
    err('');
    const typed = $('#smSym').value.trim().toUpperCase().replace(/^\$/, '');
    if (typed && typed !== f.ticker) await setTicker(typed);
    const t = trade();
    if (t.error) return err(t.error);
    if (quote && quote.error) return err(quote.error);
    if (f.kind === 'option' && !contract()) return err('Wait for the option prices to load, then try again.');
    busy = true;
    const go = root.querySelector('[type="submit"]');
    go.disabled = true;
    const box = $('#smReport');
    box.innerHTML = '<h2 class="section">Analysis</h2><div class="card sm-load"><div class="spinner"></div><p id="smStep">Asking every part of the site</p><progress max="1" value="0" aria-label="Analysis progress"></progress></div>';
    box.scrollIntoView({ behavior: 'smooth', block: 'start' });
    try {
      const tr = t.trade;
      const [g] = await Promise.all([
        gather(tr.ticker, api, (n, of) => {
          const bar = box.querySelector('progress');
          if (!bar) return;
          bar.value = n / of;
          $('#smStep').textContent = `${n} of ${of} checks in`;
        }),
        loadQuote(),
      ]);
      if (!alive()) return;
      if (!quote || quote.error) throw new Error((quote && quote.error) || 'No price right now.');
      const now = trade(); // someone may have edited the ticket meanwhile
      if (JSON.stringify(now.trade) !== JSON.stringify(tr)) {
        box.innerHTML = '';
        return err('The trade changed while it was being analyzed. Run it again.');
      }
      const r = checkTrade({ trade: tr, quote: quoteFor(tr, quote, contract()) || {}, spot: quote.last, data: g.data, failed: g.failed, account: { covered: isCovered(tr) } });
      report = { trade: tr, r, at: Date.now(), check: null, state: 'ready' };
      if (me()) {
        try {
          const lights = Object.fromEntries(TIMES.map((x) => [x.id, r.lights[x.id]]));
          report.check = (await req('POST', '/api/sim/check', { trade: tr, report: { lights, px: r.px, spot: r.spot, missing: r.missing } })).id;
        } catch (e) {
          report.msg = `The analysis could not be saved: ${e.message}`;
        }
      }
      paintBits();
      paintReport();
    } catch (e) {
      if (alive()) box.innerHTML = `<h2 class="section">Analysis</h2><div class="card empty">The analysis did not finish: ${esc(e.message)}</div>`;
    } finally {
      busy = false;
      const b = root.querySelector('[type="submit"]');
      if (b) b.disabled = false;
    }
  }
  function paintReport() {
    if (!report) return;
    const { trade: t, r, state, check, msg } = report;
    const s = quote && quote.session;
    const naked = r.style === 'uncovered' && t.action === 'sto';
    const wait = s && !s.on ? `<p class="small sm-wait">The market is closed. Your order will wait and ${t.otype === 'market' ? 'fill at the open' : 'be checked from the open'}, ${esc(opens(s.open))}.</p>` : '';
    const act = state === 'done'
      ? `<p class="sm-done" role="status">${esc(msg)}</p>`
      : !me()
        ? `<p>To complete this trade and track it, <a href="#/login?next=${encodeURIComponent(`#/sim?t=${t.ticker}`)}">log in</a>.</p>`
        : `${naked ? '<label class="sm-ack"><input type="checkbox" id="smNaked" /> <span>I understand this call is uncovered and the loss has no limit.</span></label>' : ''}${wait}
          <div class="sm-acts"><button type="button" class="btn-primary" data-do="place"${check ? '' : ' disabled'}>Complete the trade</button><button type="button" class="btn-ghost" data-do="pass">Pass on it</button><button type="button" class="btn-ghost" data-do="watch">Add to watchlist</button></div>
          <p class="auth-err" role="alert">${esc(msg || '')}</p>`;
    $('#smReport').innerHTML = `<h2 class="section">Analysis</h2><div class="card sm-report">${reportHtml(r, t)}<div class="sm-decide">${act}</div></div>`;
  }
  $('#smReport').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-do]');
    if (!b || !report || busy) return;
    const what = b.dataset.do;
    const say = (m) => {
      if (!report) return;
      report.msg = m;
      const el = $('#smReport .auth-err');
      if (el) el.textContent = m;
    };
    if (what === 'watch') return say(await saveWatch(report.trade, Object.fromEntries(TIMES.map((x) => [x.id, report.r.lights[x.id].light]))));
    if (what === 'place' && Date.now() - report.at > STALE_MS) return say('This analysis is more than 20 minutes old. Run it again so the price and the lights are current.');
    const mine = report;
    busy = true;
    b.disabled = true;
    try {
      if (what === 'pass') {
        if (mine.check) await req('POST', '/api/sim/pass', { check: mine.check });
        mine.msg = 'Passed. The analysis is saved, so you can see later how it would have done.';
      } else {
        const box = $('#smNaked');
        const d = await req('POST', '/api/sim/order', { trade: mine.trade, check: mine.check, uncovered: !!(box && box.checked) });
        mine.msg = d.filled ? `Done. ${d.text}.` : d.blank ? `Order placed: ${d.text}. ${blankText(Date.now(), d.opensAt)}` : d.open ? `Order placed: ${d.text}. It is waiting for its price.` : `Order placed: ${d.text}. It waits for the open, ${opens(d.opensAt)}.`;
      }
      mine.state = 'done';
      if (mine === report) paintReport();
      loadAccount();
    } catch (x) {
      say(x.message);
      if (b.isConnected) b.disabled = false;
    } finally {
      busy = false;
    }
  });

  // ---------- watchlist ----------
  async function saveWatch(t, lights) {
    if (!me()) return 'Log in to keep a watchlist.';
    try {
      const d = await req('POST', '/api/sim/watch', { trade: t, lights });
      loadAccount();
      return `${itemLabel(t)} ${d.had ? 'is already on' : 'was added to'} this watchlist.`;
    } catch (e) {
      return e.message;
    }
  }
  async function addWatch() {
    if (!f.ticker) return err('Enter a symbol first.');
    const t = f.kind === 'option' ? { kind: 'option', ticker: f.ticker, type: f.type, strike: f.strike, exp: f.exp } : { kind: 'stock', ticker: f.ticker };
    err(await saveWatch(t, null));
  }

  // ---------- account ----------
  function paintAccount(full) {
    $('#smAcct').innerHTML = `${tilesHtml(acct)}<p class="muted small sm-since"><span class="live-dot${acct.session.on ? ' on' : ''}"></span>${acct.session.on ? 'Market open' : `Market closed, opens ${esc(opens(acct.session.open))}`}. Pretend money, started ${esc(stamp(acct.startedAt))} with ${money(acct.startCash, 0)}.${acct.past && acct.past.length ? ' <a href="#/sim" data-past>Past accounts</a>' : ''}</p>`;
    if (!full) {
      $('#smOrders').innerHTML = ordersHtml(acct);
      $('#smHold').innerHTML = holdingsHtml(acct);
      $('#smWatch').innerHTML = watchHtml(acct);
      return;
    }
    const w = Math.max(280, Math.floor($('#smBook').clientWidth) - 36);
    const track = watchTrack(acct);
    $('#smBook').innerHTML = `
      <h2 class="section">Open orders</h2><div class="card" id="smOrders">${ordersHtml(acct)}</div>
      <h2 class="section">Holdings</h2><div class="card" id="smHold">${holdingsHtml(acct)}</div>
      <h2 class="section">Performance <small class="muted">account value each day</small></h2><div class="card sm-chart">${chartHtml(acct.days, acct.startCash, w, 'This account')}</div>
      <h2 class="section">Simulator watchlist <small class="muted">since you added each one</small></h2><div class="card"><div id="smWatch">${watchHtml(acct)}</div>${acct.watch.length ? `<div class="sm-chart line"><p class="small muted">$1,000 in the average idea, from the day each was added</p>${chartHtml(track, 1000, w, 'Watchlist average')}</div>` : ''}</div>
      <h2 class="section">Were the lights right?</h2><div class="card">${scoreHtml(acct.score)}</div>
      <h2 class="section">Activity <small class="muted">newest first</small></h2><div class="card" id="smLog">${logHtml(acct, shown.log)}</div>
      <h2 class="section">Past analyses</h2><div class="card" id="smChecks">${checksHtml(acct, shown.checks)}</div>
      <h2 class="section">How it works</h2><div class="card">${RULES}</div>
      <h2 class="section">Past accounts</h2><div class="card" id="smPast">${pastHtml(acct.past)}</div>
      <details class="card sm-reset"><summary>Start over with a new account</summary><form><label class="fld"><span>Starting money</span><input name="cash" inputmode="numeric" value="${Math.round(acct.startCash)}" /></label><button type="submit" class="btn-ghost danger">Start over</button><p class="muted small">You get a warning first. This account is then closed and kept under Past accounts.</p><p class="auth-err" role="alert"></p></form><div id="smWarn"></div></details>`;
  }
  async function loadAccount(live = false) {
    clearTimeout(timer);
    if (!alive()) return;
    if (!(live && quiet())) {
      try {
        const d = await req('GET', live ? '/api/sim/live' : '/api/sim');
        if (!alive()) return;
        // Something filled or settled since: load the log and charts too.
        if (live && acct && d.seq !== acct.seq) return loadAccount();
        acct = live ? { ...acct, ...d } : d;
        paintAccount(!live);
      } catch (e) {
        if (alive() && !acct) $('#smAcct').innerHTML = `<div class="card empty">Could not load your account: ${esc(e.message)}</div>`;
      }
    }
    if (alive()) timer = setTimeout(() => loadAccount(!!acct), ((acct && acct.refreshSec) || 60) * 1000);
  }
  $('#smBook').addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b || !acct) return;
    const d = b.dataset;
    if ('keep' in d) {
      $('#smWarn').innerHTML = '';
      app.querySelector('.sm-reset form').hidden = false;
    } else if (d.over) {
      b.disabled = true;
      try {
        const r = await req('POST', '/api/sim/reset', { cash: Number(d.over), account: acct.id });
        acct = null;
        clearReport();
        await loadAccount();
        if (!alive()) return;
        window.scrollTo({ top: 0 });
        $('#smAcct').insertAdjacentHTML('afterbegin', `<p class="sm-new" role="status">Your new account is open.${r.past ? ` <a href="#/sim/past/${r.past}">View the account you closed</a>` : ''}</p>`);
      } catch (x) {
        b.disabled = false;
        const box = $('#smWarn .auth-err');
        if (box) box.textContent = x.message;
      }
    } else if (d.more) {
      shown[d.more] += 30;
      if (d.more === 'log') $('#smLog').innerHTML = logHtml(acct, shown.log);
      else $('#smChecks').innerHTML = checksHtml(acct, shown.checks);
    } else if (d.close) {
      const p = acct.positions.find((x) => x.key === d.close);
      if (p) useTrade(p, d.act, Math.abs(p.qty));
    } else if (d.call) {
      f.exp = null;
      f.strike = null;
      f.type = 'C';
      const p = acct.positions.find((x) => x.kind === 'stock' && x.ticker === d.call);
      useTrade({ kind: 'option', ticker: d.call }, 'sto', Math.max(1, Math.floor(p.qty / 100)));
    } else if (d.use) {
      const w = acct.watch.find((x) => x.id === Number(d.use));
      if (w) useTrade(w.trade, w.trade.kind === 'option' ? 'bto' : 'buy');
    } else if (d.cancel || d.unwatch) {
      b.disabled = true;
      try {
        if (d.cancel) await req('POST', '/api/sim/cancel', { order: Number(d.cancel) });
        else await req('DELETE', '/api/sim/watch', { id: Number(d.unwatch) });
      } catch {}
      loadAccount();
    }
  });
  // The first button only shows the warning. Closing takes a second, separate tap.
  $('#smBook').addEventListener('submit', (e) => {
    e.preventDefault();
    const form = e.target;
    const cash = Math.round(Number(form.cash.value.replace(/[$,\s]/g, '')));
    const ok = cash >= 100 && cash <= 1e8;
    form.querySelector('.auth-err').textContent = ok ? '' : 'Pick a starting amount from $100 to $100,000,000.';
    if (!ok || !acct) return;
    form.hidden = true;
    $('#smWarn').innerHTML = warnHtml(acct, cash);
    $('#smWarnT').focus();
  });
  $('#smAcct').addEventListener('click', (e) => {
    if (!e.target.closest('[data-past]')) return;
    e.preventDefault();
    $('#smPast').scrollIntoView({ behavior: 'smooth', block: 'center' });
  });

  paintTicket();
  const start = (q0.get('t') || '').trim().toUpperCase();
  if (start) setTicker(start, true);
  await getMe();
  if (!alive()) return;
  if (me()) loadAccount();
  else {
    $('#smAcct').innerHTML = `<div class="card sm-login"><p>You can analyze any trade here. <a href="#/login?next=${encodeURIComponent('#/sim')}">Log in</a> to get a pretend $100,000, complete trades and keep a record.</p></div>`;
    $('#smBook').innerHTML = `<h2 class="section">How it works</h2><div class="card">${RULES}</div>`;
  }
}
