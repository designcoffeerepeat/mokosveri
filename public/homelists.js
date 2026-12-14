// Home page sidebar: the signed-in user's watchlists as a compact accordion
// (ticker, price, today's change), with live prices for the open sections.
// Open sections and each list's sort are remembered in this browser.
import { esc, req, getMe, me } from './session.js';
import { quiet } from './idle.js';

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

  function paint(l, moved = new Map()) {
    const body = el.querySelector(`.side-item[data-id="${l.id}"] .side-body`);
    if (!body) return;
    if (!l.tickers.length) {
      body.innerHTML = '<p class="side-empty muted">Empty. Add tickers from any ticker page.</p>';
      return;
    }
    const s = sorts[l.id];
    const arrow = (k) => (s && s.key === k ? (s.dir > 0 ? ' ▲' : ' ▼') : '');
    body.innerHTML = `<table class="side-tbl"><thead><tr>${COLS.map(
      (c) => `<th${c.key === 'ticker' ? '' : ' class="num"'} aria-sort="${s && s.key === c.key ? (s.dir > 0 ? 'ascending' : 'descending') : 'none'}"><button type="button" class="th-btn" data-k="${c.key}">${c.label}${arrow(c.key)}</button></th>`
    ).join('')}</tr></thead><tbody>${rows(l)
      .map((r) => {
        const f = moved.has(r.ticker) ? (moved.get(r.ticker) ? ' flash-up' : ' flash-down') : '';
        const x = r.ext;
        const t = x ? ` title="${esc(extTitle(x))}"` : '';
        const xPx = x ? `<div class="ext"${t}><span class="ext-tag ext-${x.session}">${EXT_TAG[x.session]}</span>${fmt(x.price)}</div>` : '';
        const xCh = x ? `<div class="ext ${cls(x.changePct)}"${t}>${pct(x.changePct)}</div>` : '';
        return `<tr><td class="mono"><a href="#/t/${encodeURIComponent(r.ticker)}">${esc(r.ticker)}</a></td><td class="num${f}">${r.price != null ? fmt(r.price) : '<span class="muted">...</span>'}${xPx}</td><td class="num${f}"><span class="${cls(r.change1d)}">${pct(r.change1d)}</span>${xCh}</td></tr>`;
      })
      .join('')}</tbody></table>`;
  }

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
    const th = e.target.closest('.th-btn');
    if (!th) return;
    const id = +th.closest('.side-item').dataset.id;
    const col = COLS.find((c) => c.key === th.dataset.k);
    const s = sorts[id];
    if (!s || s.key !== col.key) sorts[id] = { key: col.key, dir: col.first };
    else if (s.dir === col.first) sorts[id] = { key: col.key, dir: -col.first };
    else delete sorts[id];
    save(SORT_KEY, sorts);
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
