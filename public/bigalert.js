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

export function itemText(a) {
  return `${a.ticker} ${strike(a.strike)} ${kind(a)}s expiring ${expLabel(a.exp)}: ${int(a.volume)} contracts, about ${money(a.premium)} in premium, ${a.oi ? `${a.ratio}x the open interest` : 'with no open interest before today'}`;
}
export function clusterText(c) {
  const what = c.calls && c.puts ? `${c.count} calls and puts` : `${c.count} ${c.calls ? 'call' : 'put'} contracts`;
  return `${c.ticker}: about ${money(c.premium)} across ${what}, ${leanWord(c.lean)}`;
}
function whenText(a) {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date());
  const day = a.day === today ? 'today' : new Date(`${a.day}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric', timeZone: 'UTC' });
  return `Found at the ${a.label || ''} check ${day} (New York time)`;
}

export function alertHtml(d) {
  const a = d && d.alert;
  if (!a || (!(a.items || []).length && !(a.clusters || []).length)) return '';
  const items = a.items || [];
  const clusters = (a.clusters || []).filter((c) => !items.some((i) => i.ticker === c.ticker && i.lean === c.lean && i.premium >= c.premium * 0.8));
  const head = items[0] ? itemText(items[0]) : clusterText(clusters[0]);
  const headLink = items[0] ? link(items[0]) : `#/t/${encodeURIComponent(clusters[0].ticker)}`;
  const more = [
    ...items.slice(1).map((i) => `<li><a href="${link(i)}">${esc(itemText(i))}</a></li>`),
    ...(items[0] ? clusters : clusters.slice(1)).map((c) => `<li><a href="#/t/${encodeURIComponent(c.ticker)}">${esc(clusterText(c))}</a></li>`),
  ].join('');
  const r = a.rules || {};
  return `<div class="uoa uoa-huge big-alert" role="alert">
    <div class="uoa-top">
      <span class="uoa-ico" aria-hidden="true">!</span>
      <div class="uoa-main">
        <div class="uoa-label">Big options alert</div>
        <a class="uoa-head" href="${headLink}">${esc(head)}</a>
        <div class="uoa-meta">${esc(whenText(a))}. Data delayed about 15 minutes.</div>
      </div>
    </div>
    ${more ? `<ul class="big-alert-list">${more}</ul>` : ''}
    <p class="uoa-note">Checked twice a trading day, at 10:30 AM and 3:00 PM New York time. Flagged only for extreme activity: one contract with ${money(r.minPremium ?? 5e6)}+ in premium and volume ${r.minRatio ?? 5}x+ its open interest, or ${money(r.clusterPremium ?? 1e7)}+ of unusual bets on one stock leaning the same way. Whether each order was bought or sold is a guess from free data. Not financial advice.</p>
  </div>`;
}

let slotEl = null;
async function load(api) {
  let d = null;
  try {
    d = await api('/api/bigalert');
  } catch {
    return; // keep whatever is showing
  }
  if (!slotEl) return;
  slotEl.innerHTML = alertHtml(d);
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
  slotEl = slot;
  load(api);
  timer = setInterval(() => document.visibilityState === 'visible' && load(api), REFRESH_MS);
}
