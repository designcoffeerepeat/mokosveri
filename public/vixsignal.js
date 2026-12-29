// VIX buy signal at the top of the home page. When the VIX (the market's fear
// gauge) is at 30 or higher the page shows a large green buy signal for the
// broad market; from 25 up to 30, one line saying it is getting close. Below 25,
// or on a missing or old quote, it shows nothing. Data: /api/quotes?t=VIX (free Yahoo quote).
import { quiet } from './idle.js';

export const LEVEL = 30;
export const NEAR = 25;
const HOUR = 3600e3;
// While the market is open a quote has to be recent. Closed, the last close
// stands, and four days covers the longest holiday weekend.
const OPEN_MAX_MS = HOUR;
const CLOSED_MAX_MS = 96 * HOUR;

// { state: 'buy' | 'near' | 'calm' | 'none', value, time, open } from one VIX quote.
export function vixState(q, now = Date.now()) {
  const none = { state: 'none' };
  if (!q || typeof q.price !== 'number' || !isFinite(q.price) || q.price <= 0 || !q.quoteTime) return none;
  const open = q.marketState === 'REGULAR';
  if (now - q.quoteTime > (open ? OPEN_MAX_MS : CLOSED_MAX_MS)) return none;
  // The VIX is published to two decimals, so compare what the reader sees.
  const value = Math.round(q.price * 100) / 100;
  return { state: value >= LEVEL ? 'buy' : value >= NEAR ? 'near' : 'calm', value, time: q.quoteTime, open };
}

const whenText = (t) => `${new Date(t).toLocaleString('en-US', { timeZone: 'America/New_York', weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })} New York time`;

export function vixHtml(q, now = Date.now()) {
  const s = vixState(q, now);
  if (s.state === 'none' || s.state === 'calm') return '';
  const v = s.value.toFixed(2);
  if (s.state === 'near') return `<div class="vix-quiet"><a href="#/t/VIX">VIX ${v}</a>. Getting close to a buy signal, which shows here at ${LEVEL}.</div>`;
  return `<section class="vix-buy" aria-label="VIX buy signal">
    <div class="vix-top"><div class="vix-word">Buy signal</div><div class="vix-num"><b>${v}</b><span>VIX</span></div></div>
    <p class="vix-lead">The VIX is at ${LEVEL} or higher. Fear is high, which can be a chance to buy the broad market, such as an S&amp;P 500 fund.</p>
    <p class="vix-note">This is about the whole market, not any single stock. Rebounds often start from fear like this, but prices can keep falling first. Not financial advice.</p>
    <div class="vix-links"><a href="#/t/SPY">Look at SPY</a><a href="#/sentiment">Market sentiment</a></div>
    <div class="vix-when">${s.open ? 'VIX as of' : 'Last VIX reading,'} ${whenText(s.time)}</div>
  </section>`;
}

let slotEl = null;
let api = null;
let timer = null;
let last = null;
let every = 60;
let shown = '';

function draw() {
  const html = vixHtml(last);
  // Redraw only on a change, so screen readers are not told the same thing twice.
  if (html !== shown) slotEl.innerHTML = shown = html;
  slotEl.hidden = !html;
}
async function load() {
  clearTimeout(timer);
  if (!slotEl) return;
  if (!quiet()) {
    try {
      const d = await api('/api/quotes?t=VIX');
      const q = (d.items || []).find((i) => i.ticker === 'VIX');
      if (q && q.price != null) last = q;
      every = Math.max(60, d.refreshSec || 60);
    } catch {} // keep the last quote; it stops counting once it is too old
    if (!slotEl) return;
    draw();
  }
  clearTimeout(timer);
  timer = setTimeout(load, every * 1000);
}

// Show the signal in `slot` on the home page, or stop (on = false).
export function showVix(slot, apiFn, on) {
  clearTimeout(timer);
  api = apiFn;
  slotEl = on ? slot : null;
  if (on) load();
  else slot.hidden = true;
}

if (typeof window !== 'undefined') {
  window.addEventListener('mk-active', load);
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && load());
}
