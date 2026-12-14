// Pinned ticker strip under the header on every page. Up to 6 tickers with
// live price and daily change. Saved in this browser when logged out, and to
// the account when logged in (local pins move to the account on first login).
import { esc, req, getMe, me } from './session.js';
import { quiet } from './idle.js';

const MAX = 6;
const KEY = 'pins';
const DEFAULTS = ['SPY', 'QQQ', 'IWM', 'VIX'];
const bar = document.getElementById('pins');
const IDX = { '^VIX': 'VIX', '^GSPC': 'SPX', '^DJI': 'DJI', '^NDX': 'NDX', '^IXIC': 'IXIC', '^RUT': 'RUT', '^TNX': 'TNX' };
const clean = (t) => {
  const s = String(t || '').trim().toUpperCase().replace(/^\$/, '');
  if (IDX[s]) return IDX[s];
  return /^[A-Z][A-Z0-9.\-]{0,9}$/.test(s) || /^\^[A-Z0-9.]{1,10}$/.test(s) ? s : null;
};

let pins = [];
let quotes = new Map();
let editing = false;
let timer = null;
let every = 60; // seconds between refreshes; the server says 30 while the market is open

function readLocal() {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw == null) return null;
    const a = JSON.parse(raw);
    return Array.isArray(a) ? a.map(clean).filter(Boolean).slice(0, MAX) : null;
  } catch {
    return null;
  }
}
function writeLocal(list) {
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
  } catch {}
}

async function load() {
  await getMe();
  const local = readLocal();
  if (me()) {
    try {
      const { pins: saved } = await req('GET', '/api/pins');
      if (saved == null) {
        // First login on this account: keep whatever this browser had.
        pins = local || DEFAULTS.slice();
        await req('PUT', '/api/pins', { pins });
      } else pins = saved;
      writeLocal(pins);
    } catch {
      pins = local || DEFAULTS.slice();
    }
  } else pins = local || DEFAULTS.slice();
  render();
  refresh();
}

async function save() {
  writeLocal(pins);
  if (me()) {
    try {
      await req('PUT', '/api/pins', { pins });
    } catch {}
  }
}

async function refresh(tries = 0) {
  clearTimeout(timer);
  if (pins.length && !quiet()) {
    try {
      const d = await req('GET', `/api/quotes?t=${pins.map(encodeURIComponent).join(',')}`);
      const moved = [];
      for (const q of d.items) {
        const old = quotes.get(q.ticker);
        const was = old && (old.ext ? old.ext.price : old.price);
        const now = q.ext ? q.ext.price : q.price;
        if (was != null && now != null && was !== now) moved.push([q.ticker, now > was]);
        quotes.set(q.ticker, q);
      }
      if (d.refreshSec) every = d.refreshSec;
      if (!editing) {
        render();
        for (const [t, up] of moved) {
          const a = bar.querySelector(`a.pin[data-t="${CSS.escape(t)}"]`);
          if (a) a.classList.add(up ? 'flash-up' : 'flash-down');
        }
      }
      if (d.items.some((q) => q.pending) && tries < 3) {
        timer = setTimeout(() => refresh(tries + 1), 1500);
        return;
      }
    } catch {}
  }
  timer = setTimeout(refresh, every * 1000);
}

const fmt = (v) => (v == null || !isFinite(v) ? '' : Number(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const pct = (v) => (v == null || !isFinite(v) ? '' : `${v > 0 ? '+' : ''}${v.toFixed(2)}%`);

function chip(t) {
  const q = quotes.get(t) || {};
  const c = q.change1d > 0 ? 'up' : q.change1d < 0 ? 'down' : '';
  const x = q.ext;
  const xc = x ? (x.changePct > 0 ? 'up' : x.changePct < 0 ? 'down' : '') : '';
  const ext = x ? `<span class="pin-ext"><span class="ext-tag ext-${x.session}">${x.session === 'pre' ? 'Pre' : x.session === 'overnight' ? 'Night' : 'AH'}</span><span class="${xc}">${pct(x.changePct)}</span></span>` : '';
  const body = q.price != null ? `<span class="pin-px">${fmt(q.price)}</span><span class="pin-ch ${c}">${pct(q.change1d)}</span>${ext}` : `<span class="pin-px muted">${q.error ? 'n/a' : '...'}</span>`;
  const title = x ? `${q.name || t}. ${x.session === 'pre' ? 'Pre-market' : x.session === 'overnight' ? 'Overnight' : 'After hours'} ${fmt(x.price)} (${pct(x.changePct)} vs the last close)` : q.name || t;
  return `<a class="pin" data-t="${esc(t)}" href="#/t/${encodeURIComponent(t)}" title="${esc(title)}"><b>${esc(t)}</b>${body}</a>`;
}

// The chips sit in a horizontal scroller. The edit and done buttons stay
// outside it so they are always visible.
const track = () => bar && bar.querySelector('.pins-track');

// Fade an edge only while there is more to see in that direction.
function updateFades() {
  const el = track();
  if (!el) return;
  const max = el.scrollWidth - el.clientWidth;
  el.classList.toggle('fade-l', el.scrollLeft > 2);
  el.classList.toggle('fade-r', max - el.scrollLeft > 2);
}

function render() {
  if (!bar) return;
  // Prices refresh by re-rendering, so keep where the person scrolled to.
  const old = track();
  const left = old ? old.scrollLeft : 0;
  if (editing) {
    bar.innerHTML = `<div class="wrap pins-inner editing">
      <div class="pins-track">
        ${pins.map((t) => `<span class="pin edit"><b>${esc(t)}</b><button type="button" class="pin-x" data-t="${esc(t)}" aria-label="Remove ${esc(t)}">&times;</button></span>`).join('')}
        ${pins.length < MAX ? `<form class="pin-add" autocomplete="off"><input type="text" maxlength="10" placeholder="Add ticker" aria-label="Add a ticker to pin" spellcheck="false" /><button type="submit">Add</button></form>` : `<span class="muted pin-note">${MAX} max</span>`}
        <span class="pin-msg muted" role="status"></span>
      </div>
      <button type="button" class="pin-done">Done</button>
    </div>`;
    const input = bar.querySelector('.pin-add input');
    if (input) input.focus();
  } else {
    bar.innerHTML = `<div class="wrap pins-inner">
      <div class="pins-track">${pins.length ? pins.map(chip).join('') : '<span class="muted pin-note">Pin up to 6 tickers here for quick prices.</span>'}</div>
      <button type="button" class="pin-edit" aria-label="Edit pinned tickers" title="Edit pinned tickers"><svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16v4z" stroke="currentColor" stroke-width="2" fill="none" stroke-linejoin="round"/></svg>${pins.length ? '' : '<span>Add</span>'}</button>
    </div>`;
    track().scrollLeft = left;
  }
  updateFades();
}

if (bar) {
  bar.addEventListener('click', async (e) => {
    if (e.target.closest('.pin-edit')) {
      editing = true;
      render();
    } else if (e.target.closest('.pin-done')) {
      editing = false;
      render();
      refresh();
    } else if (e.target.closest('.pin-x')) {
      pins = pins.filter((t) => t !== e.target.closest('.pin-x').dataset.t);
      await save();
      render();
    }
  });
  bar.addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = bar.querySelector('.pin-add input');
    const t = clean(input && input.value);
    const msg = bar.querySelector('.pin-msg');
    if (!t) {
      if (msg) msg.textContent = 'That does not look like a ticker.';
      return;
    }
    if (!pins.includes(t) && pins.length < MAX) pins.push(t);
    await save();
    render();
  });
  bar.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && editing) {
      editing = false;
      render();
      refresh();
    }
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') refresh();
  });
  window.addEventListener('mk-active', () => refresh());

  // Scrolling: touch swipe and trackpads work natively. A plain mouse wheel
  // scrolls sideways too, and a mouse can drag the strip.
  bar.addEventListener('scroll', updateFades, true); // scroll does not bubble
  window.addEventListener('resize', updateFades);
  bar.addEventListener(
    'wheel',
    (e) => {
      const el = track();
      if (!el || el.scrollWidth <= el.clientWidth || Math.abs(e.deltaX) >= Math.abs(e.deltaY)) return;
      const max = el.scrollWidth - el.clientWidth;
      // At either end, let the page scroll as usual.
      if ((e.deltaY < 0 && el.scrollLeft <= 0) || (e.deltaY > 0 && el.scrollLeft >= max)) return;
      e.preventDefault();
      el.scrollLeft += e.deltaY * (e.deltaMode === 1 ? 16 : 1);
    },
    { passive: false }
  );
  let dragged = false;
  bar.addEventListener('pointerdown', (e) => {
    const el = e.target.closest('.pins-track');
    if (!el || e.pointerType !== 'mouse' || e.button !== 0 || e.target.closest('input, button') || el.scrollWidth <= el.clientWidth) return;
    const x0 = e.clientX;
    const s0 = el.scrollLeft;
    dragged = false;
    const move = (ev) => {
      const dx = ev.clientX - x0;
      if (!dragged && Math.abs(dx) < 5) return;
      if (!dragged) el.classList.add('dragging');
      dragged = true;
      el.scrollLeft = s0 - dx;
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      el.classList.remove('dragging');
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  });
  // A drag should not also open the ticker it started on.
  bar.addEventListener(
    'click',
    (e) => {
      if (!dragged) return;
      dragged = false;
      e.preventDefault();
      e.stopPropagation();
    },
    true
  );
  bar.addEventListener('dragstart', (e) => e.target.closest && e.target.closest('a.pin') && e.preventDefault());
  window.addEventListener('auth-change', load);
  load();
}
