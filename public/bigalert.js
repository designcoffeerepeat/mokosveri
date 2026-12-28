// Big options alert on the home page. Shown only when the latest twice a day
// check (10:30 AM and 3:00 PM New York time) found an extremely unusual
// options order; otherwise nothing at all. Data: /api/bigalert (src/bigalert.js).
import { money } from '/unusual.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const REFRESH_MS = 5 * 60e3;
let timer = null;

const int = (v) => Number(v || 0).toLocaleString('en-US');
const strike = (k) => `$${Number(k).toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
const expLabel = (s) => new Date(s * 1000).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', year: s * 1000 - Date.now() > 300 * 864e5 ? 'numeric' : undefined });
const kind = (a) => (a.type === 'C' ? 'call' : 'put');
const link = (a) => `#/options?t=${encodeURIComponent(a.ticker)}&exp=${a.exp}&k=${a.strike}&type=${a.type}`;
const leanWord = (l) => (l === 'up' ? 'betting on a rise' : 'betting on a drop');

// "likely a buy (low confidence)". Every order gets a best call; checks
// saved before that existed fall back to the direction of the bet.
export function sideText(a) {
  const r = a.read && a.read.side ? a.read : { side: (a.type === 'C') === (a.lean !== 'down') ? 'bought' : 'sold', confidence: 'low' };
  return `${r.confidence === 'high' ? '' : 'likely '}${r.side === 'bought' ? 'a buy' : 'a sell'} (${r.confidence} confidence)`;
}
const whyOf = (a) => (a.read && (a.read.why || []).length ? `Buy or sell: ${a.read.why.join('; ')}` : '');
export function itemText(a) {
  return `${a.ticker} ${strike(a.strike)} ${kind(a)}s expiring ${expLabel(a.exp)}: ${int(a.volume)} contracts, about ${money(a.premium)} in premium, ${a.oi ? `${a.ratio}x the open interest` : 'with no open interest before today'}, ${sideText(a)}`;
}
export function clusterText(c) {
  const what = c.calls && c.puts ? `${c.count} calls and puts` : `${c.count} ${c.calls ? 'call' : 'put'} contracts`;
  const how = c.lean === 'up' ? 'calls bought or puts sold' : 'puts bought or calls sold';
  return `${c.ticker}: about ${money(c.premium)} across ${what}, ${leanWord(c.lean)} (likely ${how})`;
}
const PAGE = '#/options-alerts';
function dayText(day) {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date());
  return day === today ? 'today' : new Date(`${day}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric', timeZone: 'UTC' });
}
function whenText(a) {
  return `Found at the ${a.label || ''} check ${dayText(a.day)} (New York time)`;
}
const rulesText = (r = {}) => `one contract with ${money(r.minPremium ?? 5e6)}+ in premium and volume ${r.minRatio ?? 5}x+ its open interest, or ${money(r.clusterPremium ?? 1e7)}+ of unusual bets on one stock leaning the same way`;

// The headline order, then the rest as list entries (clusters made mostly of
// the headline order are not repeated).
function parts(a) {
  const items = a.items || [];
  const clusters = (a.clusters || []).filter((c) => !items.some((i) => i.ticker === c.ticker && i.lean === c.lean && i.premium >= c.premium * 0.8));
  const head = items[0] ? itemText(items[0]) : clusterText(clusters[0]);
  const headWhy = items[0] ? whyOf(items[0]) : '';
  const headLink = items[0] ? link(items[0]) : `#/t/${encodeURIComponent(clusters[0].ticker)}`;
  const more = [
    ...items.slice(1).map((i) => `<li><a href="${link(i)}" title="${esc(whyOf(i))}">${esc(itemText(i))}</a></li>`),
    ...(items[0] ? clusters : clusters.slice(1)).map((c) => `<li><a href="#/t/${encodeURIComponent(c.ticker)}">${esc(clusterText(c))}</a></li>`),
  ];
  return { head, headLink, headWhy, more: more.join(''), count: more.length };
}
const moreLabel = (n) => (n ? `Show ${n} more` : 'Details');
const hasAny = (a) => a && ((a.items || []).length || (a.clusters || []).length);

// Home page: the alert when there is one, otherwise a small note linking to
// the past alerts.
// Closed it shows only the biggest order; open adds the rest and the notes.
export function alertHtml(d, open = false) {
  const a = d && d.alert;
  if (!hasAny(a)) {
    if (!d) return '';
    const l = d.last;
    const when = l ? ` at the latest check (${esc(l.label)} ${esc(dayText(l.day))})` : '';
    return `<div class="big-alert-quiet"><span>No big options alert${when}.</span> <a href="${PAGE}">See past alerts</a></div>`;
  }
  const { head, headLink, headWhy, more, count } = parts(a);
  return `<div class="uoa uoa-huge big-alert" role="alert">
    <div class="uoa-top">
      <span class="uoa-ico" aria-hidden="true">!</span>
      <div class="uoa-main">
        <div class="uoa-label">Big options alert, ${esc(a.label || '')} check ${esc(dayText(a.day))}</div>
        <a class="uoa-head" href="${headLink}">${esc(head)}</a>
      </div>
      <button type="button" class="uoa-more" data-big-more="${esc(moreLabel(count))}" aria-expanded="${open}" aria-controls="bigAlertMore">${open ? 'Hide' : esc(moreLabel(count))}</button>
    </div>
    <div id="bigAlertMore"${open ? '' : ' hidden'}>
    <div class="big-alert-meta">
      ${headWhy ? `<div class="uoa-meta">${esc(headWhy)}</div>` : ''}
      <div class="uoa-meta">${esc(whenText(a))}. Data delayed about 15 minutes. <a href="${PAGE}">Past alerts</a></div>
    </div>
    ${more ? `<ul class="big-alert-list">${more}</ul>` : ''}
    <p class="uoa-note">Checked twice a trading day, at 10:30 AM and 3:00 PM New York time. Flagged only for extreme activity: ${esc(rulesText(a.rules))}. Buy or sell is a best call from where trades printed against the bid and ask, implied volatility moves and, when those are silent, what big orders like it usually are; the confidence says how sure. Free data cannot show it for sure. Not financial advice.</p>
    </div>
  </div>`;
}

// The past alerts page (#/options-alerts).
export function historyHtml(d) {
  const list = (d && d.alerts) || [];
  const since = d && d.since ? new Date(d.since).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : null;
  const cards = list
    .filter(hasAny)
    .map((a) => {
      const { head, headLink, headWhy, more } = parts(a);
      return `<div class="uoa uoa-huge big-alert past">
        <div class="uoa-label">${esc(new Date(`${a.day}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }))}, ${esc(a.label)} check</div>
        <a class="uoa-head" href="${headLink}">${esc(head)}</a>
        ${headWhy ? `<div class="uoa-meta">${esc(headWhy)}</div>` : ''}
        ${more ? `<ul class="big-alert-list">${more}</ul>` : ''}
      </div>`;
    })
    .join('');
  const count = d && d.checks ? `${int(d.checks)} check${d.checks === 1 ? '' : 's'} on record${since ? ` since ${since}` : ''}, ${int(list.length)} with an alert.` : 'No checks on record yet.';
  return `<section class="hero"><h1>Past big options alerts</h1>
    <p>Every trading day at 10:30 AM and 3:00 PM New York time the site looks for extreme options orders: ${esc(rulesText(d && d.rules))}. Checks that found one are listed here, newest first. ${esc(count)}</p></section>
    ${cards ? `<div class="big-alert-past">${cards}</div>` : '<div class="card"><p class="muted">No big options alerts so far. Quiet checks are not listed.</p></div>'}
    <p class="uoa-note">Data from free Yahoo option chains, delayed about 15 minutes. Buy or sell is an estimate from where trades printed against the bid and ask, labelled with a confidence. Not financial advice. For every unusual order during the day, see <a href="#/options">Options Research</a>.</p>`;
}

export async function renderPastAlerts(app, api) {
  app.innerHTML = '<div class="loading"><div class="spinner"></div>Loading past alerts…</div>';
  try {
    app.innerHTML = historyHtml(await api('/api/bigalert/history'));
  } catch (e) {
    app.innerHTML = `<div class="card"><p>Could not load past alerts: ${esc(e && e.message ? e.message : e)}</p></div>`;
  }
}

let slotEl = null;
let open = false; // closed on every visit, kept across the 5 minute refresh

function toggle(e) {
  const btn = e.target.closest('[data-big-more]');
  if (!btn) return;
  open = !open;
  btn.setAttribute('aria-expanded', String(open));
  btn.textContent = open ? 'Hide' : btn.dataset.bigMore;
  document.getElementById('bigAlertMore').hidden = !open;
}

async function load(api) {
  let d = null;
  try {
    d = await api('/api/bigalert');
  } catch {
    return; // keep whatever is showing
  }
  if (!slotEl) return;
  slotEl.innerHTML = alertHtml(d, open);
  slotEl.hidden = !slotEl.innerHTML;
}

// Show the alert in `slot` on the home page, or stop (on = false).
export function showBigAlert(slot, api, on) {
  clearInterval(timer);
  timer = null;
  if (!on) {
    if (slotEl === slot) slotEl = null;
    return;
  }
  if (slotEl !== slot) open = false;
  slotEl = slot;
  slot.onclick = toggle;
  load(api);
  timer = setInterval(() => document.visibilityState === 'visible' && load(api), REFRESH_MS);
}
