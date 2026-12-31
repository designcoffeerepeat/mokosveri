// Home page sidebar: the signed-in user's watchlists as a compact accordion
// (ticker, price, today's change), with live prices for the open sections.
// Open sections and each list's sort are remembered in this browser. Dragging a
// ticker by its handle saves "My order" to the account, the same order the
// Watchlist page uses.
import { esc, req, getMe, me } from './session.js';
import { quiet } from './idle.js';
import { GRIP } from './grip.js';

const OPEN_KEY = 'homeListsOpen';
const SORT_KEY = 'homeListsSort';
const load = (k) => {
  try {
    const v = JSON.parse(localStorage.getItem(k));
    return v && typeof v === 'object' ? v : null;
  } catch {
    return null;
  }
};
const save = (k, v) => {
  try {
    localStorage.setItem(k, JSON.stringify(v));
  } catch {}
};
const fmt = (v) => (v == null || !isFinite(v) ? '' : Number(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const pct = (v) => (v == null || !isFinite(v) ? '' : `${v > 0 ? '+' : ''}${v.toFixed(2)}%`);
const cls = (v) => (v > 0 ? 'up' : v < 0 ? 'down' : '');
const EXT_TAG = { pre: 'Pre', post: 'AH', overnight: 'Night' };
const EXT_NAME = { pre: 'Pre-market', post: 'After hours', overnight: 'Overnight' };
const EXT_MARKETS = ['pre-market', 'after hours', 'overnight'];
const extTitle = (x) => `${EXT_NAME[x.session]} ${fmt(x.price)} (${pct(x.changePct)} vs the last close), as of ${new Date(x.time).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit' })}`;

// Sort cycles per column: first direction, flipped, then back to the list's own order.
const COLS = [
  { key: 'ticker', label: 'Ticker', first: 1 },
  { key: 'price', label: 'Price', first: -1 },
  { key: 'change1d', label: 'Chg', first: -1 },
];

// Logged out: market benchmarks (index futures, VIX, bitcoin) and a handful of
// stocks in the news, picked by the server from the news and buzz boards.
export function defaultHtml(d, signedIn = false) {
  const groups = (d && d.groups) || [];
  const body = (g) => {
    if (!g.items.length) return `<p class="side-empty muted">${g.id === 'news' ? 'Gathering the stocks in the news...' : 'Prices are loading...'}</p>`;
    return `<table class="side-tbl side-def"><thead><tr><th>Ticker</th><th class="num">Price</th><th class="num">Chg</th></tr></thead><tbody>${g.items
      .map((r) => {
        const x = r.ext;
        const t = x ? ` title="${esc(extTitle(x))}"` : '';
        const xPx = x ? `<div class="ext"${t}><span class="ext-tag ext-${x.session}">${EXT_TAG[x.session]}</span>${fmt(x.price)}</div>` : '';
        const xCh = x ? `<div class="ext ${cls(x.changePct)}"${t}>${pct(x.changePct)}</div>` : '';
        const sub = [r.name, r.why].filter(Boolean).join('. ');
        // In the news: why it is there, under the row, across all three columns.
        const why = r.why ? `<tr class="side-why-row"><td colspan="3"><div class="side-why"><span class="side-why-tag">${esc(r.why)}${r.summary ? ':' : ''}</span>${r.summary ? ` ${esc(r.summary)}` : ''}</div></td></tr>` : '';
        return `<tr${sub ? ` title="${esc(sub)}"` : ''}${why ? ' class="side-has-why"' : ''}><td class="mono"><a href="#/t/${encodeURIComponent(r.ticker)}">${esc(r.ticker)}</a>${r.name ? `<div class="side-nm">${esc(r.name)}</div>` : ''}</td><td class="num">${r.price != null ? fmt(r.price) : '<span class="muted">...</span>'}${xPx}</td><td class="num"><span class="${cls(r.change1d)}">${pct(r.change1d)}</span>${xCh}</td></tr>${why}`;
      })
      .join('')}</tbody></table>`;
  };
  const live = d && d.market === 'open';
  const ext = d && EXT_MARKETS.includes(d.market);
  const liveHtml = d && d.market ? `<span class="live-dot${live ? ' on' : ext ? ' ext' : ''}"></span>${live ? 'Live' : esc(d.market)}` : '';
  return `<div class="side-card card">
    <div class="side-h"><span>Market watch</span><span class="side-live muted" role="status">${liveHtml}</span></div>
    ${groups.map((g) => `<div class="side-grp" data-id="${esc(g.id)}"><div class="side-grp-h">${esc(g.name)}</div><div class="side-body">${body(g)}</div></div>`).join('')}
    ${signedIn ? '' : '<p class="side-cta side-cta-foot muted"><a href="#/login">Log in</a> to build your own watchlists here with live prices.</p>'}
  </div>`;
}

function mountDefault(el, signedIn) {
  let timer = null;
  let fastTries = 0;
  const placeholder = { groups: [{ id: 'markets', name: 'Markets', items: [] }, { id: 'news', name: 'In the news', items: [] }] };
  el.innerHTML = defaultHtml(placeholder, signedIn);
  async function refresh() {
    clearTimeout(timer);
    if (!el.isConnected) return;
    let d = null;
    if (!quiet()) {
      d = await req('GET', '/api/homedefault').catch(() => null);
      if (d && el.isConnected) el.innerHTML = defaultHtml(d, signedIn);
    }
    // Poll sooner while the news picks are still building, a few times at most
    // (a quiet news day can leave a group empty for hours).
    const empty = d && d.groups.some((g) => !g.items.length) && fastTries++ < 3;
    if (el.isConnected) timer = setTimeout(refresh, (empty ? 20 : (d && d.refreshSec) || 60) * 1000);
  }
  const onVisible = () => {
    if (!el.isConnected) return document.removeEventListener('visibilitychange', onVisible), window.removeEventListener('mk-active', onVisible);
    if (document.visibilityState === 'visible') refresh();
  };
  document.addEventListener('visibilitychange', onVisible);
  window.addEventListener('mk-active', onVisible);
  refresh();
}

// Signed in: the watchlists, with the market watch card below them.
// Logged out: just the market watch card, with an invite to log in.
export async function mountHomeLists(el) {
  await getMe();
  const wlEl = document.createElement('div');
  const defEl = document.createElement('div');
  el.replaceChildren(wlEl, defEl);
  mountDefault(defEl, !!me());
  if (me()) mountLists(wlEl);
}

async function mountLists(el) {
  let lists;
  try {
    lists = (await req('GET', '/api/watchlist/tickers')).lists;
  } catch {
    el.innerHTML = '';
    return;
  }
  const open = load(OPEN_KEY) || { [lists[0].id]: true }; // first visit: first list open
  const sorts = load(SORT_KEY) || {};
  const quotes = new Map(); // ticker -> { price, change1d, ext }
  let meta = {};
  let timer = null;

  el.innerHTML = `<div class="side-card card">
    <div class="side-h"><span>Watchlists</span><span class="side-live muted" role="status"></span><a href="#/account" class="muted">Manage</a></div>
    ${lists
      .map(
        (l) => `<details class="side-item" data-id="${l.id}"${open[l.id] ? ' open' : ''}>
          <summary><span class="acc-chev" aria-hidden="true"></span><span class="acc-name">${esc(l.name)}</span><span class="wl-count">${l.tickers.length}</span></summary>
          <div class="side-body"></div>
          <p class="side-msg muted" role="status"></p>
        </details>`
      )
      .join('')}
  </div>`;

  const rows = (l) => {
    const s = sorts[l.id];
    const list = l.tickers.map((t) => ({ ticker: t, ...(quotes.get(t) || {}) }));
    if (s) {
      list.sort((a, b) => {
        const x = a[s.key];
        const y = b[s.key];
        if (x == null) return 1;
        if (y == null) return -1;
        return (typeof x === 'string' ? x.localeCompare(y) : x - y) * s.dir;
      });
    }
    return list;
  };

  const section = (l) => el.querySelector(`.side-item[data-id="${l.id}"]`);
  const gripLabel = (t, i, n) => `Move ${t}, ${i + 1} of ${n}. Use the arrow keys.`;

  function paint(l, moved = new Map()) {
    const body = section(l) && section(l).querySelector('.side-body');
    if (!body || (drag && drag.l === l)) return; // a held row is redrawn when it is let go
    if (!l.tickers.length) {
      body.innerHTML = '<p class="side-empty muted">Empty. Add tickers from any ticker page.</p>';
      return;
    }
    // Prices refresh by redrawing, so a handle in use keeps its focus.
    const held = body.contains(document.activeElement) && document.activeElement.closest('.side-grip');
    const heldT = held && held.closest('tr').dataset.t;
    const s = sorts[l.id];
    const grips = !s && l.tickers.length > 1; // a column sort would hide any move
    const arrow = (k) => (s && s.key === k ? (s.dir > 0 ? ' ▲' : ' ▼') : '');
    body.innerHTML = `<table class="side-tbl${grips ? ' side-mv' : ''}"><thead><tr>${COLS.map(
      (c) => `<th${c.key === 'ticker' ? '' : ' class="num"'} aria-sort="${s && s.key === c.key ? (s.dir > 0 ? 'ascending' : 'descending') : 'none'}"><button type="button" class="th-btn" data-k="${c.key}">${c.label}${arrow(c.key)}</button></th>`
    ).join('')}</tr></thead><tbody>${rows(l)
      .map((r, i) => {
        const f = moved.has(r.ticker) ? (moved.get(r.ticker) ? ' flash-up' : ' flash-down') : '';
        const x = r.ext;
        const t = x ? ` title="${esc(extTitle(x))}"` : '';
        const xPx = x ? `<div class="ext"${t}><span class="ext-tag ext-${x.session}">${EXT_TAG[x.session]}</span>${fmt(x.price)}</div>` : '';
        const xCh = x ? `<div class="ext ${cls(x.changePct)}"${t}>${pct(x.changePct)}</div>` : '';
        const grip = grips ? `<button type="button" class="side-grip" aria-label="${esc(gripLabel(r.ticker, i, l.tickers.length))}" title="Drag to rearrange">${GRIP}</button>` : '';
        return `<tr data-t="${esc(r.ticker)}"><td class="mono">${grip}<a href="#/t/${encodeURIComponent(r.ticker)}">${esc(r.ticker)}</a></td><td class="num${f}">${r.price != null ? fmt(r.price) : '<span class="muted">...</span>'}${xPx}</td><td class="num${f}"><span class="${cls(r.change1d)}">${pct(r.change1d)}</span>${xCh}</td></tr>`;
      })
      .join('')}</tbody></table>${s && l.tickers.length > 1 ? `<p class="side-sorted muted">Sorted by ${{ ticker: 'ticker', price: 'price', change1d: 'change' }[s.key]}. <button type="button" class="side-unsort">Use my order</button> to rearrange.</p>` : ''}`;
    if (heldT) {
      const again = body.querySelector(`tr[data-t="${CSS.escape(heldT)}"] .side-grip`);
      if (again) again.focus({ preventScroll: true });
    }
  }

  // ---------- rearranging ----------
  // Pointer events cover mouse, touch and pen. Only the handle starts a drag,
  // so tapping a ticker still opens it and swiping a row still scrolls.
  let drag = null;
  const say = (l, m) => section(l) && (section(l).querySelector('.side-msg').textContent = m);
  const trs = (tbody) => [...tbody.children];

  // One save at a time per list; moves made meanwhile go out as one more save.
  const saving = new Map(); // list id -> true when the order changed again
  async function saveOrder(l) {
    if (saving.has(l.id)) return saving.set(l.id, true);
    let ok;
    do {
      saving.set(l.id, false);
      ok = await req('PUT', '/api/watchlist/order', { list: l.id, tickers: l.tickers }).then(() => true, () => false);
    } while (saving.get(l.id));
    saving.delete(l.id);
    if (!ok) say(l, 'Could not save the new order to your account.');
  }

  // Shift the neighbours around the row. The row itself never leaves the page,
  // so the finger holding it is not dropped.
  function moveRow(row, to) {
    const list = trs(row.parentElement);
    const from = list.indexOf(row);
    if (to > from) row.before(...list.slice(from + 1, to + 1));
    else if (to < from) row.after(...list.slice(to, from));
  }

  function place() {
    const { row, dy, y } = drag;
    const tbody = row.parentElement;
    row.style.transform = ''; // measure its slot, not where it is being held
    const h = row.offsetHeight;
    const box = tbody.getBoundingClientRect();
    const top = Math.min(Math.max(y - dy, box.top), box.bottom - h);
    const mid = top + h / 2;
    const others = trs(tbody).filter((r) => r !== row);
    // Rows differ in height, so compare against where the others sit without this one.
    let edge = box.top;
    let to = 0;
    for (const r of others) {
      if (mid < edge + (r.offsetHeight + h) / 2) break;
      edge += r.offsetHeight;
      to++;
    }
    moveRow(row, to);
    row.style.transform = `translateY(${top - row.getBoundingClientRect().top}px)`;
  }

  // Near the top or bottom of the screen the page scrolls along, for long lists.
  function autoScroll() {
    if (!drag) return;
    if (!drag.row.isConnected) return dragEnd(false);
    const EDGE = 60;
    const TOP = 120; // clear of the sticky header
    const box = drag.row.parentElement.getBoundingClientRect();
    const over = drag.y - (window.innerHeight - EDGE);
    const under = TOP - drag.y;
    const by = drag.moved && over > 0 && box.bottom > window.innerHeight - EDGE ? over : drag.moved && under > 0 && box.top < TOP ? -under : 0;
    if (by) {
      window.scrollBy({ top: Math.max(-12, Math.min(12, by / 4)), behavior: 'instant' });
      place();
    }
    drag.raf = requestAnimationFrame(autoScroll);
  }

  function dragMove(e) {
    if (!drag || e.pointerId !== drag.id) return;
    if (!drag.row.isConnected) return dragEnd(false);
    drag.moved = true;
    drag.y = e.clientY;
    place();
  }
  const dragUp = (e) => drag && e.pointerId === drag.id && dragEnd(e.type === 'pointerup');
  const dragKey = (e) => e.key === 'Escape' && dragEnd(false); // put it back

  function dragEnd(keep) {
    if (!drag) return;
    const { l, row, raf } = drag;
    const next = trs(row.parentElement).map((r) => r.dataset.t);
    cancelAnimationFrame(raf);
    drag = null;
    window.removeEventListener('pointermove', dragMove);
    window.removeEventListener('pointerup', dragUp);
    window.removeEventListener('pointercancel', dragUp);
    window.removeEventListener('keydown', dragKey);
    if (!row.isConnected) return;
    if (keep && next.join() !== l.tickers.join()) {
      l.tickers = next;
      say(l, '');
      saveOrder(l);
    }
    paint(l);
  }

  el.addEventListener('pointerdown', (e) => {
    const grip = e.target.closest('.side-grip');
    if (!grip || drag || e.button !== 0) return;
    const row = grip.closest('tr');
    const l = lists.find((x) => x.id === +grip.closest('.side-item').dataset.id);
    drag = { l, row, id: e.pointerId, y: e.clientY, dy: e.clientY - row.getBoundingClientRect().top };
    row.classList.add('moving');
    window.addEventListener('pointermove', dragMove);
    window.addEventListener('pointerup', dragUp);
    window.addEventListener('pointercancel', dragUp);
    window.addEventListener('keydown', dragKey);
    drag.raf = requestAnimationFrame(autoScroll);
  });

  el.addEventListener('keydown', (e) => {
    const grip = e.target.closest('.side-grip');
    const step = { ArrowUp: -1, ArrowDown: 1 }[e.key];
    if (!grip || !step || drag) return;
    e.preventDefault();
    const l = lists.find((x) => x.id === +grip.closest('.side-item').dataset.id);
    const t = grip.closest('tr').dataset.t;
    const to = l.tickers.indexOf(t) + step;
    if (to < 0 || to >= l.tickers.length) return;
    l.tickers = l.tickers.filter((x) => x !== t);
    l.tickers.splice(to, 0, t);
    paint(l);
    say(l, `${t} is now ${to + 1} of ${l.tickers.length}.`);
    saveOrder(l);
  });

  function paintLive() {
    const s = el.querySelector('.side-live');
    if (!s || !meta.at) return;
    const live = meta.market === 'open';
    const ext = EXT_MARKETS.includes(meta.market);
    s.innerHTML = `<span class="live-dot${live ? ' on' : ext ? ' ext' : ''}"></span>${live ? 'Live' : meta.market ? esc(meta.market) : ''}`;
    s.title = `Updated ${new Date(meta.at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', second: '2-digit' })}. Quotes from Yahoo Finance, some may be delayed.`;
  }

  async function refresh() {
    clearTimeout(timer);
    if (!el.isConnected) return;
    const openLists = lists.filter((l) => el.querySelector(`.side-item[data-id="${l.id}"]`).open && l.tickers.length);
    if (!quiet() && openLists.length) {
      const results = await Promise.all(openLists.map((l) => req('GET', `/api/watchlist/live?list=${l.id}`).catch(() => null)));
      results.forEach((d, i) => {
        if (!d) return;
        meta = { refreshSec: d.refreshSec, market: d.market, at: d.at };
        const moved = new Map();
        for (const q of d.items) {
          const old = quotes.get(q.ticker);
          const was = old && (old.ext ? old.ext.price : old.price);
          const now = q.ext ? q.ext.price : q.price;
          if (was != null && was !== now) moved.set(q.ticker, now > was);
          quotes.set(q.ticker, { price: q.price, change1d: q.change1d, ext: q.ext || null });
        }
        paint(openLists[i], moved);
      });
      paintLive();
    }
    if (el.isConnected) timer = setTimeout(refresh, (meta.refreshSec || 60) * 1000);
  }

  for (const l of lists) paint(l);

  el.addEventListener('toggle', (e) => {
    const d = e.target.closest && e.target.closest('.side-item');
    if (!d) return;
    open[d.dataset.id] = d.open;
    save(OPEN_KEY, open);
    if (d.open) refresh();
  }, true); // toggle does not bubble, so listen in the capture phase

  el.addEventListener('click', (e) => {
    const un = e.target.closest('.side-unsort');
    if (un) {
      const l = lists.find((x) => x.id === +un.closest('.side-item').dataset.id);
      delete sorts[l.id];
      save(SORT_KEY, sorts);
      return paint(l);
    }
    const th = e.target.closest('.th-btn');
    if (!th) return;
    const id = +th.closest('.side-item').dataset.id;
    const col = COLS.find((c) => c.key === th.dataset.k);
    const s = sorts[id];
    if (!s || s.key !== col.key) sorts[id] = { key: col.key, dir: col.first };
    else if (s.dir === col.first) sorts[id] = { key: col.key, dir: -col.first };
    else delete sorts[id];
    save(SORT_KEY, sorts);
    say(lists.find((l) => l.id === id), '');
    paint(lists.find((l) => l.id === id));
  });

  const onVisible = () => {
    if (!el.isConnected) return document.removeEventListener('visibilitychange', onVisible), window.removeEventListener('mk-active', onVisible);
    if (document.visibilityState === 'visible') refresh();
  };
  document.addEventListener('visibilitychange', onVisible);
  window.addEventListener('mk-active', onVisible);
  refresh();
}
