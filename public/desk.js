// Pro desk: saved stocks grid (#/desk) and the institutional detail page
// (#/desk/TICKER, in deskdetail.js). Data comes only from /api/desk, so the
// page works the same whichever source feeds it.
import { $, esc, ok, fmt, fmtPct, dir, tip, spark, rangeBar, RANGE_OPTS, rsiCls, gridList, inGrid, initStore, store, useList, addTicker, removeTicker, prefs, savePrefs, loadDesk, peekDesk, pool, liveQuotes, badge, wireSearch, TIER } from './deskcommon.js';

let liveTimer = null;

export function renderDesk(app, api) {
  clearInterval(liveTimer);
  document.body.classList.add('desk-mode');
  const m = location.hash.match(/^#\/desk\/([^/?]+)/);
  if (m) return import('/deskdetail.js').then((d) => d.renderDeskDetail(app, api, decodeURIComponent(m[1]).toUpperCase()));
  renderGrid(app, api);
}

async function renderGrid(app, api) {
  app.innerHTML = '<div class="desk"><div class="dk-loading big">Loading your grid</div></div>';
  await initStore();
  if (!location.hash.match(/^#\/desk\/?$/)) return;
  const p = prefs();
  const cards = new Map(); // ticker -> card data or { error }
  app.innerHTML = `<div class="desk">
    <div class="dk-head">
      <div>
        <h1>Pro desk <small>Saved stocks</small></h1>
        <p class="dk-sub">Composite Signal Score from technicals, smart money, fundamentals and sentiment. Click a card for the full analysis. <a href="#/outlook?src=saved">See what could happen next to your saved stocks</a></p>
      </div>
      <div class="dk-add">
        <input id="dkAdd" type="text" placeholder="Search or add a ticker, e.g. AMZN" autocomplete="off" spellcheck="false" aria-label="Add ticker" />
        <ul class="dk-sug" id="dkSug" hidden></ul>
        <button id="dkAddBtn" class="dk-btn primary">Add</button>
      </div>
    </div>
    <div class="dk-toolbar">
      <div class="dk-seg" id="dkFilter" role="tablist" aria-label="Filter by signal">
        ${[['all', 'All'], ['bull', 'Green'], ['neutral', 'Neutral'], ['bear', 'Red']].map(([k, l]) => `<button data-f="${k}" class="${p.filter === k ? 'on' : ''} f-${k}" role="tab">${l} <span class="mono" data-count="${k}"></span></button>`).join('')}
      </div>
      <label class="dk-sel">Sort
        <select id="dkSort">
          <option value="score">Score</option>
          <option value="change">% Change</option>
          <option value="rsi">RSI</option>
          <option value="ticker">Ticker</option>
        </select>
      </label>
      <label class="dk-sel"${tip('range')}>Range
        <select id="dkRange">${RANGE_OPTS.map(([d, l]) => `<option value="${d}">${l}</option>`).join('')}</select>
      </label>
      ${listPicker()}
      <span class="dk-live mono" id="dkLive"></span>
    </div>
    <p class="dk-msg" id="dkMsg" ${store().note ? '' : 'hidden'}>${esc(store().note)}</p>
    <div class="dk-grid" id="dkGrid"></div>
    <section class="dk-board" id="dkBoard">
      <div class="dk-head sm">
        <div><h2>Green right now <small>Mid and large caps, $2B+</small></h2><p class="dk-sub" id="dkBoardSub">Loading the scan</p><p class="dk-sub"><a href="#/outlook?src=desk">See what could happen next to the green ones</a></p></div>
        <div class="dk-seg sm" id="dkCap">${[['all', 'All'], ['Large', 'Large $10B+'], ['Mid', 'Mid $2B to $10B']].map(([k, l]) => `<button data-cap="${k}" class="${(p.cap || 'all') === k ? 'on' : ''}">${l}</button>`).join('')}</div>
      </div>
      <div class="dk-grid" id="dkBoardGrid"></div>
    </section>
    <p class="dk-note">${storeNote()} Research only, not financial advice. Dark pool figures are sample data until a feed is connected and are never scored.</p>
  </div>`;
  $('#dkSort', app).value = p.sort;
  $('#dkRange', app).value = String(p.range);

  const grid = $('#dkGrid', app);
  const draw = () => {
    const list = gridList();
    const counts = { all: list.length, bull: 0, neutral: 0, bear: 0 };
    for (const t of list) {
      const c = cards.get(t);
      if (c && c.signal) counts[c.signal.tier]++;
    }
    app.querySelectorAll('[data-count]').forEach((el) => (el.textContent = counts[el.dataset.count]));
    let rows = list.map((t) => ({ t, c: cards.get(t) }));
    if (p.filter !== 'all') rows = rows.filter((r) => r.c && r.c.signal && r.c.signal.tier === p.filter);
    const key = {
      score: (r) => (r.c && r.c.signal ? r.c.signal.score : -1),
      change: (r) => (r.c && ok(r.c.change1d) ? r.c.change1d : -1e9),
      rsi: (r) => (r.c && ok(r.c.rsi14) ? r.c.rsi14 : -1),
    }[p.sort];
    if (key) rows.sort((a, b) => key(b) - key(a));
    else rows.sort((a, b) => a.t.localeCompare(b.t));
    if (!list.length) {
      grid.innerHTML = '<div class="dk-empty">No saved stocks yet. Search above to add one.</div>';
      return;
    }
    if (!rows.length) {
      grid.innerHTML = '<div class="dk-empty">No saved stocks match this filter.</div>';
      return;
    }
    grid.innerHTML = rows.map((r) => cardHtml(r.t, r.c, p.range)).join('');
  };

  const fetchOne = async (t) => {
    try {
      const c = await loadDesk(api, t, 'card');
      cards.set(t, c);
    } catch (e) {
      cards.set(t, { error: e.message || 'Could not load' });
    }
    draw();
  };
  const loadAll = () => {
    const list = gridList();
    for (const t of list) {
      const c = peekDesk(t, 'card');
      if (c) cards.set(t, c);
    }
    draw();
    pool(list.filter((t) => !cards.has(t)), 3, fetchOne).then(live);
  };

  const flash = (msg) => {
    const el = $('#dkMsg', app);
    if (el) {
      el.textContent = msg;
      el.hidden = !msg;
    }
  };
  const add = async (t) => {
    if (!/^[A-Z0-9.^=-]{1,15}$/.test(t)) return;
    try {
      await addTicker(t);
      flash('');
    } catch (e) {
      flash(`Could not add ${t}: ${e.message}`);
      return;
    }
    draw();
    fetchOne(t);
  };
  const pick = wireSearch($('#dkAdd', app), $('#dkSug', app), api, add);
  $('#dkAddBtn', app).addEventListener('click', () => pick($('#dkAdd', app).value));

  $('#dkFilter', app).addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    p.filter = b.dataset.f;
    savePrefs(p);
    app.querySelectorAll('#dkFilter button').forEach((x) => x.classList.toggle('on', x === b));
    draw();
  });
  const lp = $('#dkList', app);
  if (lp)
    lp.addEventListener('change', async (e) => {
      await useList(+e.target.value);
      renderGrid(app, api);
    });
  $('#dkSort', app).addEventListener('change', (e) => {
    p.sort = e.target.value;
    savePrefs(p);
    draw();
  });
  $('#dkRange', app).addEventListener('change', (e) => {
    p.range = +e.target.value;
    savePrefs(p);
    draw();
  });
  grid.addEventListener('click', (e) => {
    const rm = e.target.closest('[data-rm]');
    if (rm) {
      e.preventDefault();
      e.stopPropagation();
      const t = rm.dataset.rm;
      removeTicker(t)
        .then(() => {
          cards.delete(t);
          flash('');
          draw();
        })
        .catch((err) => flash(`Could not remove ${t}: ${err.message}`));
      return;
    }
    const retry = e.target.closest('[data-retry]');
    if (retry) {
      e.preventDefault();
      cards.delete(retry.dataset.retry);
      draw();
      fetchOne(retry.dataset.retry);
      return;
    }
    const card = e.target.closest('[data-open]');
    if (card) location.hash = `#/desk/${encodeURIComponent(card.dataset.open)}`;
  });
  grid.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target.matches('[data-open]')) location.hash = `#/desk/${encodeURIComponent(e.target.dataset.open)}`;
  });

  // Live price overlay every minute while the grid is open.
  const live = async () => {
    if (!document.body.contains(grid)) return clearInterval(liveTimer);
    const list = gridList().filter((t) => cards.get(t) && !cards.get(t).error);
    if (!list.length) return;
    const q = await liveQuotes(api, list);
    for (const [t, x] of q) {
      const c = cards.get(t);
      if (!c) continue;
      c.price = x.price;
      if (ok(x.change1d)) c.change1d = x.change1d;
    }
    const el = $('#dkLive', app);
    if (el) el.textContent = q.size ? `Prices live ${new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}` : '';
    draw();
  };
  liveTimer = setInterval(live, 60e3);
  loadAll();
  mountBoard(app, api, p, () => draw(), fetchOne);
}

// Green list: mid and large caps scoring 65+ from the shared scan. Each visit
// also refreshes the stalest few stocks of the scan universe, one Worker
// request each, then redraws.
async function mountBoard(app, api, p, redrawGrid, fetchOne) {
  const box = $('#dkBoardGrid', app);
  const sub = $('#dkBoardSub', app);
  let data = null;
  let busy = 0;
  const paint = () => {
    if (!data || !document.body.contains(box)) return;
    const rows = data.green.filter((r) => (p.cap || 'all') === 'all' || r.cap === p.cap);
    const when = data.green.length ? Math.max(...data.green.map((r) => r.updatedAt)) : null;
    sub.innerHTML = `${data.green.length} of ${data.scored} scored mid and large caps are Green (65+). ${data.counts.neutral} neutral, ${data.counts.bear} red.${busy ? ` <span class="mono">Scanning ${busy} more…</span>` : ''} Scores refresh about every 12 hours${when ? `; newest ${new Date(when).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}` : ''}.`;
    box.innerHTML = rows.length ? rows.map((r) => cardHtml(r.ticker, r, p.range, true)).join('') : `<div class="dk-empty">${data.scored ? 'No stocks in this group are Green right now.' : 'The scan is just starting. Stocks appear here as they are scored.'}</div>`;
  };
  const load = async () => {
    try {
      data = await api('/api/desk/board');
    } catch (e) {
      sub.textContent = `Could not load the scan: ${e.message}`;
      return;
    }
    paint();
  };
  $('#dkCap', app).addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    p.cap = b.dataset.cap;
    savePrefs(p);
    app.querySelectorAll('#dkCap button').forEach((x) => x.classList.toggle('on', x === b));
    paint();
  });
  box.addEventListener('click', async (e) => {
    const sv = e.target.closest('[data-save]');
    if (sv) {
      e.preventDefault();
      e.stopPropagation();
      const t = sv.dataset.save;
      if (inGrid(t)) return;
      try {
        await addTicker(t);
        redrawGrid();
        fetchOne(t);
        paint();
      } catch {}
      return;
    }
    const card = e.target.closest('[data-open]');
    if (card) location.hash = `#/desk/${encodeURIComponent(card.dataset.open)}`;
  });
  box.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target.matches('[data-open]')) location.hash = `#/desk/${encodeURIComponent(e.target.dataset.open)}`;
  });
  await load();
  const stale = (data && data.stale) || [];
  if (!stale.length) return;
  busy = stale.length;
  paint();
  await pool(stale, 3, async (t) => {
    try {
      await loadDesk(api, t, 'card', true);
    } catch {}
    busy--;
    if (busy % 3 === 0) await load();
  });
  busy = 0;
  await load();
}

function listPicker() {
  const s = store();
  if (s.mode !== 'account' || !s.lists.length) return '';
  return `<label class="dk-sel">List <select id="dkList">${s.lists.map((l) => `<option value="${l.id}"${l.id === s.listId ? ' selected' : ''}>${esc(l.name)}</option>`).join('')}</select></label>`;
}

function storeNote() {
  const s = store();
  if (s.mode === 'account') {
    const l = s.lists.find((x) => x.id === s.listId);
    return `Saved to your account watchlist "${esc(l ? l.name : '')}" (also on the <a href="#/account">Watchlists</a> page).`;
  }
  return `Saved in this browser. <a href="#/login?next=${encodeURIComponent('#/desk')}">Log in</a> to keep the grid in your account watchlists.`;
}

function cardHtml(t, c, rangeDays, board = false) {
  if (!c) {
    return `<article class="dk-card loading" data-open="${esc(t)}" tabindex="0"><header><b class="mono dk-tk">${esc(t)}</b><button class="dk-x" data-rm="${esc(t)}" aria-label="Remove ${esc(t)}" title="Remove">×</button></header><div class="dk-skel"></div><div class="dk-skel short"></div><div class="dk-skel"></div></article>`;
  }
  if (c.error) {
    return `<article class="dk-card err"><header><b class="mono dk-tk">${esc(t)}</b><button class="dk-x" data-rm="${esc(t)}" aria-label="Remove ${esc(t)}" title="Remove">×</button></header><p class="muted">${esc(c.error)}</p><button class="dk-btn" data-retry="${esc(t)}">Retry</button></article>`;
  }
  const s = c.signal;
  const r = c.ranges && (c.ranges[rangeDays] || c.ranges[String(rangeDays)]);
  const rl = (RANGE_OPTS.find(([d]) => d === rangeDays) || [0, `${rangeDays}D`])[1];
  const soc = c.social || {};
  const socCls = soc.trend === 'Bullish' ? 'pos' : soc.trend === 'Bearish' ? 'neg' : '';
  const ins = c.insider || {};
  const insCls = ins.direction === 'Buying' ? 'pos' : /Selling|selling/.test(ins.direction || '') ? 'neg' : '';
  return `<article class="dk-card t-${s.tier}" data-open="${esc(t)}" tabindex="0" aria-label="${esc(t)} ${esc(TIER[s.tier].label)} ${s.score} of 100">
    <header>
      <div class="dk-id"><b class="mono dk-tk">${esc(t)}</b><span class="dk-nm">${esc(c.name || '')}</span></div>
      ${board ? `<span class="dk-capb">${esc(c.cap || '')} cap</span><button class="dk-x add${inGrid(t) ? ' on' : ''}" data-save="${esc(t)}" aria-label="Save ${esc(t)} to grid" title="${inGrid(t) ? 'In your grid' : 'Save to grid'}">${inGrid(t) ? '✓' : '+'}</button>` : `<button class="dk-x" data-rm="${esc(t)}" aria-label="Remove ${esc(t)}" title="Remove">×</button>`}
    </header>
    <div class="dk-px">
      <div><span class="mono dk-price">${fmt(c.price)}</span><span class="mono dk-chg ${dir(c.change1d)}">${fmtPct(c.change1d, 2)}</span></div>
      ${spark(c.spark)}
    </div>
    ${badge(s)}
    <div class="dk-pills">
      <span class="dk-pill ${rsiCls(c.rsi14)}"${tip('rsi')}>RSI <b class="mono">${ok(c.rsi14) ? c.rsi14.toFixed(0) : 'n/a'}</b></span>
      <span class="dk-pill ${socCls}"${tip('velocity')}>Social <b>${esc(soc.trend || 'n/a')}</b>${ok(soc.velocity) ? ` <b class="mono">${soc.velocity > 0 ? '▲' : soc.velocity < 0 ? '▼' : ''}${Math.abs(soc.velocity)}%</b>` : ''}</span>
      <span class="dk-pill ${insCls}"${tip('insider')}>Insiders <b>${esc(ins.direction || 'n/a')}</b></span>
    </div>
    ${rangeBar(r, `${rl} range`)}
    <div class="dk-mini" aria-hidden="true">${s.pillars.map((pl) => `<span title="${esc(pl.label)} ${pl.points}/${pl.max}"><i style="width:${Math.round((pl.points / pl.max) * 100)}%"></i></span>`).join('')}</div>
  </article>`;
}

