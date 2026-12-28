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

// Saves run one at a time, so quick moves reach the account in order.
let saving = Promise.resolve(true);
function save() {
  writeLocal(pins);
  if (!me()) return Promise.resolve(true);
  const list = pins.slice();
  saving = saving.then(async () => {
    try {
      await req('PUT', '/api/pins', { pins: list });
      return true;
    } catch {
      return false;
    }
  });
  return saving;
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

const GRIP = '<svg viewBox="0 0 10 16" width="8" height="13" fill="currentColor" aria-hidden="true"><circle cx="2" cy="3" r="1.4"/><circle cx="8" cy="3" r="1.4"/><circle cx="2" cy="8" r="1.4"/><circle cx="8" cy="8" r="1.4"/><circle cx="2" cy="13" r="1.4"/><circle cx="8" cy="13" r="1.4"/></svg>';

const gripLabel = (t, i, n) => `Move ${t}, ${i + 1} of ${n}. Use the arrow keys.`;

function editChip(t, i) {
  return `<span class="pin edit" data-t="${esc(t)}"><button type="button" class="pin-grip" aria-label="${esc(gripLabel(t, i, pins.length))}">${GRIP}</button><b>${esc(t)}</b><button type="button" class="pin-x" data-t="${esc(t)}" aria-label="Remove ${esc(t)}">&times;</button></span>`;
}

function editNote() {
  const parts = [];
  if (pins.length > 1) parts.push('Drag to rearrange.');
  if (pins.length >= MAX) parts.push(`${MAX} max.`);
  return parts.length ? `<span class="muted pin-note">${parts.join(' ')}</span>` : '';
}

function render() {
  if (!bar) return;
  // Prices refresh by re-rendering, so keep where the person scrolled to.
  const old = track();
  const left = old ? old.scrollLeft : 0;
  if (editing) {
    bar.innerHTML = `<div class="wrap pins-inner editing">
      <div class="pins-track">
        ${pins.map(editChip).join('')}
        ${pins.length < MAX ? `<form class="pin-add" autocomplete="off"><input type="text" maxlength="10" placeholder="Add ticker" aria-label="Add a ticker to pin" spellcheck="false" /><button type="submit">Add</button></form>` : ''}
        ${editNote()}
        <span class="pin-msg muted" role="status"></span>
      </div>
      <button type="button" class="pin-done">Done</button>
    </div>`;
    const input = bar.querySelector('.pin-add input');
    // On a phone, focusing would open the keyboard over the page.
    if (input && !matchMedia('(pointer: coarse)').matches) input.focus();
  } else {
    bar.innerHTML = `<div class="wrap pins-inner">
      <div class="pins-track">${pins.length ? pins.map(chip).join('') : '<span class="muted pin-note">Pin up to 6 tickers here for quick prices.</span>'}</div>
      <button type="button" class="pin-edit" aria-label="Edit or rearrange pinned tickers" title="Edit or rearrange pinned tickers"><svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16v4z" stroke="currentColor" stroke-width="2" fill="none" stroke-linejoin="round"/></svg>${pins.length ? '' : '<span>Add</span>'}</button>
    </div>`;
    track().scrollLeft = left;
  }
  updateFades();
}

// Rearranging, in edit mode only. Pointer events cover mouse, touch and pen
// (browser drag and drop does not work on most phones).
let drag = null;
const editChips = () => [...bar.querySelectorAll('.pin.edit')];

// Move a chip by shifting its neighbours around it. The chip itself never
// leaves the page, so it keeps its focus and the finger that is holding it.
function moveChip(el, to) {
  const list = editChips();
  const from = list.indexOf(el);
  if (to > from) el.before(...list.slice(from + 1, to + 1));
  else if (to < from) el.after(...list.slice(to, from));
}

async function commitOrder() {
  const list = editChips();
  const next = list.map((c) => c.dataset.t);
  if (next.join() === pins.join()) return;
  pins = next;
  list.forEach((c, i) => c.querySelector('.pin-grip').setAttribute('aria-label', gripLabel(c.dataset.t, i, list.length)));
  const ok = await save();
  const msg = bar.querySelector('.pin-msg');
  if (!ok && msg) msg.textContent = 'Could not save the new order to your account.';
}

// The chips wrap onto more lines on a phone, so read them like text: a chip
// comes before the pointer if it is on a line above, or to the left on this one.
// The held chip's own slot counts as a line too, or a chip alone on the last
// line would jump back and forth.
function dropIndex(el, x, y) {
  const list = editChips();
  const all = list.map((c) => c.getBoundingClientRect());
  const boxes = all.filter((_, i) => list[i] !== el);
  const cy = Math.min(Math.max(y, Math.min(...all.map((b) => b.top))), Math.max(...all.map((b) => b.bottom)));
  return boxes.filter((b) => b.bottom < cy || (b.top <= cy && b.left + b.width / 2 < x)).length;
}

function dragMove(e) {
  if (!drag || e.pointerId !== drag.id) return;
  const { el, dx, dy } = drag;
  if (!el.isConnected) return dragEnd(false);
  el.style.transform = ''; // measure its slot, not where it is being held
  moveChip(el, dropIndex(el, e.clientX, e.clientY));
  const r = el.getBoundingClientRect();
  el.style.transform = `translate(${e.clientX - dx - r.left}px, ${e.clientY - dy - r.top}px)`;
}

function dragEnd(keep) {
  if (!drag) return;
  const { el, from } = drag;
  drag = null;
  window.removeEventListener('pointermove', dragMove);
  window.removeEventListener('pointerup', dragUp);
  window.removeEventListener('pointercancel', dragUp);
  el.classList.remove('moving');
  el.style.transform = '';
  if (!el.isConnected) return;
  if (keep) commitOrder();
  else moveChip(el, from);
}
const dragUp = (e) => drag && e.pointerId === drag.id && dragEnd(e.type === 'pointerup');

function dragStart(e) {
  const el = e.target.closest('.pin.edit');
  if (!el || drag || e.button !== 0 || e.target.closest('.pin-x') || pins.length < 2) return;
  const r = el.getBoundingClientRect();
  drag = { el, id: e.pointerId, dx: e.clientX - r.left, dy: e.clientY - r.top, from: editChips().indexOf(el) };
  el.classList.add('moving');
  window.addEventListener('pointermove', dragMove);
  window.addEventListener('pointerup', dragUp);
  window.addEventListener('pointercancel', dragUp);
}

if (bar) {
  bar.addEventListener('pointerdown', dragStart);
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
    const grip = e.target.closest('.pin-grip');
    const step = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[e.key];
    if (grip && step && !drag) {
      e.preventDefault();
      const el = grip.closest('.pin.edit');
      const to = editChips().indexOf(el) + step;
      if (to < 0 || to >= pins.length) return;
      moveChip(el, to);
      const msg = bar.querySelector('.pin-msg');
      if (msg) msg.textContent = `${el.dataset.t} is now ${to + 1} of ${pins.length}.`;
      commitOrder();
    } else if (e.key === 'Escape' && drag) {
      dragEnd(false); // put it back, stay in edit mode
    } else if (e.key === 'Escape' && editing) {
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
