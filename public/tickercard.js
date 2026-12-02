// Hover card for ticker symbols anywhere on the site: full name, asset type
// and a one or two sentence description of what the company or fund does.
// Works on every link to a ticker page (#/t/TICKER) and on any element with a
// data-ticker attribute. A link that holds more than the symbol (a whole card
// or row) only shows the card when the pointer is on the symbol itself.
// Mouse: hover. Keyboard: focus. Touch: press and hold (a normal tap still
// opens the ticker page). Profiles come from /api/profile/:ticker, fetched on
// first hover and kept for the visit.

const SHOW_DELAY = 280;
const HIDE_DELAY = 180;
const HOLD_MS = 450;

// The ticker a #/t/ link points to.
export function tickerFromHref(href) {
  const m = /^#\/t\/([^?#/]+)/.exec(String(href || ''));
  if (!m) return null;
  try {
    return decodeURIComponent(m[1]).toUpperCase();
  } catch {
    return null;
  }
}

// Whether an element's text is the ticker symbol (allowing a leading $ and a
// trailing mark such as an arrow or star, but not more words).
export function isSymbolText(text, t) {
  const s = String(text || '').replace(/\s+/g, ' ').trim().toUpperCase().replace(/^\$/, '');
  if (!t || !s.startsWith(t)) return false;
  const rest = s.slice(t.length).trim();
  return rest.length <= 2 && !/[A-Z0-9]/.test(rest);
}

// The element to anchor a card to, and its ticker, for an event target.
export function findTicker(target) {
  let el = target && target.nodeType === 1 ? target : target && target.parentElement;
  const path = [];
  for (; el && el !== document.body; el = el.parentElement) {
    if (el.dataset && el.dataset.ticker) return { el, t: String(el.dataset.ticker).toUpperCase() };
    if (el.dataset && el.dataset.notickercard !== undefined) return null;
    path.push(el);
    if (el.tagName === 'A') {
      const t = tickerFromHref(el.getAttribute('href'));
      if (!t) return null;
      for (const n of path) if (isSymbolText(n.textContent, t)) return { el: n, t };
      return null;
    }
  }
  return null;
}

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export function cardHtml(t, p) {
  if (!p) return `<div class="tkc-head"><span class="tkc-sym">${esc(t)}</span></div><p class="tkc-load">Loading…</p>`;
  const kind = p.type ? `<span class="tkc-type">${esc(p.type)}</span>` : '';
  const sub = [p.sector, p.industry].filter(Boolean).join(' · ') || [p.category, p.family].filter(Boolean).join(' · ');
  const name = p.name && p.name !== t ? `<div class="tkc-name">${esc(p.name)}</div>` : '';
  const sum = p.summary ? `<p class="tkc-sum">${esc(p.summary)}</p>` : `<p class="tkc-sum muted">${p.error ? 'Description unavailable right now.' : 'No description available for this symbol.'}</p>`;
  return `<div class="tkc-head"><span class="tkc-sym">${esc(t)}</span>${kind}</div>${name}${sub ? `<div class="tkc-sub">${esc(sub)}</div>` : ''}${sum}<a class="tkc-open" href="#/t/${encodeURIComponent(t)}">Open ${esc(t)}</a>`;
}

const profiles = new Map();
function loadProfile(t) {
  if (!profiles.has(t)) {
    const p = fetch(`/api/profile/${encodeURIComponent(t)}`)
      .then((r) => r.json().catch(() => ({})).then((d) => (r.ok ? d : { error: d.error || 'unavailable' })))
      .catch(() => ({ error: 'offline' }))
      .then((d) => {
        // Let a failed lookup be tried again on the next hover.
        if (d.error) profiles.delete(t);
        return d;
      });
    profiles.set(t, p);
  }
  return profiles.get(t);
}

function init() {
  const card = document.createElement('div');
  card.className = 'tkc';
  card.id = 'tkCard';
  card.setAttribute('role', 'tooltip');
  card.hidden = true;
  document.body.appendChild(card);

  let cur = null; // { el, t }
  let showTimer = 0;
  let hideTimer = 0;
  let viaTouch = false;

  function place(el) {
    const r = el.getBoundingClientRect();
    const vw = document.documentElement.clientWidth;
    const vh = window.innerHeight;
    const w = card.offsetWidth;
    const h = card.offsetHeight;
    let left = Math.min(Math.max(12, r.left), vw - w - 12);
    let top = r.bottom + 8;
    if (top + h > vh - 8 && r.top - h - 8 > 8) top = r.top - h - 8;
    card.style.left = `${Math.max(12, left)}px`;
    card.style.top = `${Math.max(8, top)}px`;
  }

  function show(hit, touch = false) {
    clearTimeout(hideTimer);
    if (cur && cur.el !== hit.el) cur.el.removeAttribute('aria-describedby');
    cur = hit;
    viaTouch = touch;
    card.classList.toggle('touch', touch);
    card.innerHTML = cardHtml(hit.t, null);
    card.hidden = false;
    hit.el.setAttribute('aria-describedby', card.id);
    place(hit.el);
    loadProfile(hit.t).then((p) => {
      if (cur !== hit || card.hidden) return;
      card.innerHTML = cardHtml(hit.t, p);
      place(hit.el);
    });
  }

  function hide() {
    clearTimeout(showTimer);
    clearTimeout(hideTimer);
    if (cur) cur.el.removeAttribute('aria-describedby');
    cur = null;
    card.hidden = true;
  }
  const hideSoon = () => {
    clearTimeout(showTimer);
    clearTimeout(hideTimer);
    hideTimer = setTimeout(hide, HIDE_DELAY);
  };

  // Mouse and pen hover.
  document.addEventListener('pointerover', (e) => {
    if (e.pointerType === 'touch') return;
    if (card.contains(e.target)) return clearTimeout(hideTimer);
    const hit = findTicker(e.target);
    if (!hit) return;
    if (cur && cur.el === hit.el) return clearTimeout(hideTimer);
    clearTimeout(showTimer);
    showTimer = setTimeout(() => show(hit), cur ? 60 : SHOW_DELAY);
  });
  document.addEventListener('pointerout', (e) => {
    if (e.pointerType === 'touch' || viaTouch) return;
    const to = e.relatedTarget;
    if (to && (card.contains(to) || (cur && cur.el.contains(to)))) return;
    const from = findTicker(e.target);
    if (from || card.contains(e.target)) hideSoon();
  });

  // Keyboard focus.
  document.addEventListener('focusin', (e) => {
    if (card.contains(e.target)) return clearTimeout(hideTimer);
    const hit = findTicker(e.target);
    if (hit && e.target.matches(':focus-visible')) show(hit);
  });
  document.addEventListener('focusout', (e) => {
    if (!viaTouch && cur && !card.contains(e.relatedTarget)) hideSoon();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && cur) hide();
  });

  // Touch: press and hold shows the card; the tap that ends the hold does
  // not follow the link. A tap outside the card closes it.
  let hold = 0;
  let start = null;
  let swallowClick = false;
  document.addEventListener(
    'pointerdown',
    (e) => {
      if (e.pointerType !== 'touch') return;
      if (cur && viaTouch && !card.contains(e.target)) hide();
      const hit = findTicker(e.target);
      if (!hit) return;
      start = { x: e.clientX, y: e.clientY };
      clearTimeout(hold);
      hold = setTimeout(() => {
        swallowClick = true;
        show(hit, true);
      }, HOLD_MS);
    },
    { passive: true }
  );
  const cancelHold = () => clearTimeout(hold);
  document.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'touch' && start && Math.hypot(e.clientX - start.x, e.clientY - start.y) > 10) cancelHold();
  }, { passive: true });
  document.addEventListener('pointerup', cancelHold, { passive: true });
  document.addEventListener('pointercancel', cancelHold, { passive: true });
  document.addEventListener(
    'click',
    (e) => {
      if (!swallowClick) return;
      swallowClick = false;
      if (card.contains(e.target)) return;
      e.preventDefault();
      e.stopPropagation();
    },
    true
  );
  document.addEventListener('contextmenu', (e) => {
    if (findTicker(e.target) && (swallowClick || (cur && viaTouch))) e.preventDefault();
  });

  // Close on navigation, scroll and resize (the anchor moves away).
  window.addEventListener('hashchange', hide);
  window.addEventListener('scroll', (e) => cur && !card.contains(e.target) && hide(), { passive: true, capture: true });
  window.addEventListener('resize', () => cur && hide());
  card.addEventListener('click', (e) => {
    if (e.target.closest('.tkc-open')) hide();
  });
}

if (typeof document !== 'undefined' && document.addEventListener && document.body !== undefined) {
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
}
