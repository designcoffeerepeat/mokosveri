// The outlook page (#/outlook): every stock the signal pages are showing right
// now, with its likely range and who expects what over each time frame. All
// rows come in one request. The ones that are out of date are then read again,
// a few at a time, while the page is open. Also the short strip that Pro desk
// and YOLO show for a single stock.
import { HZ, agree, arrow, count, day, esc, isNum, list, marksOf, mergeRow, money, moveText, rangeText, rowLeans, rowScore, tone, word } from './outlooklogic.js';
import { HOW, more, pollItem, skel, viewItem } from './outlook.js';

const COLS = [...HZ, { id: 'none', label: 'No date given', short: 'No date given', span: 'which way, not by when' }];
const SORTS = [
  ['pages', 'On the most signal pages'],
  ['up', 'Most agree it goes up'],
  ['down', 'Most agree it goes down'],
  ['clash', 'Where they disagree'],
  ['upside', 'Highest analyst target'],
];
const LANES = 3;
const PER_VISIT = 24;
const today = () => new Date().toISOString().slice(0, 10);
const stockLink = (t, base = '') => `${base}#/t/${encodeURIComponent(t)}?s=what-could-happen-next`;

// ---------- one time frame of one stock ----------
export function cellHtml(r, h) {
  const o = r.likely && r.likely[h];
  const range = o && r.p > 0 ? `<div class="ow-r" title="Likely range${o[4] ? ` by ${esc(day(o[4], today()))}` : ''}, two times out of three${o[3] === 'swings' ? '. Its options hardly trade, so this is only how far it usually moves' : ''}"><b>${rangeText(o[0], o[1], r.p)}</b><small>${moveText(o[0], o[1], r.p)}</small></div>` : '';
  const marks = marksOf(r, h, today()).map((m) => `<span class="ow-m ${tone(m.v)}" title="${esc(m.title)}">${m.v == null ? '' : `<i aria-hidden="true">${arrow(m.v)}</i><span class="ol-sr">${word(m.v)}: </span>`}${esc(m.text)}</span>`);
  return `${range}${marks.length ? `<div class="ow-ms">${marks.join('')}</div>` : ''}`;
}
// Cells where two or more groups have a view are shaded by how they line up.
const shade = (r, h) => {
  if (h === 'none') return '';
  const a = agree(rowLeans(r)[h]);
  return a.n > 1 ? ` ow-${a.tone}` : '';
};

function rowHtml(r, pages, busy) {
  const on = (r.on || []).map((id) => pages[id]).filter(Boolean);
  const read = r.at && Object.keys(r.at).length;
  const cells = COLS.map((c, i) => {
    const html = cellHtml(r, c.id);
    const blank = busy ? skel(1) : !read ? (i ? '' : '<span class="muted">Not read yet</span>') : c.id === 'none' ? '' : '<span class="muted">No views found</span>';
    return `<td data-l="${c.label}" class="ow-c${shade(r, c.id)}${html || blank ? '' : ' ow-blank'}">${html || blank}</td>`;
  });
  return `<tr data-t="${esc(r.t)}"><th scope="row"><a href="${stockLink(r.t)}"><b class="mono">${esc(r.t)}</b><span>${esc(r.n || '')}</span></a><div class="ow-on">${isNum(r.p) ? `${money(r.p)}, ` : ''}${on.length ? `on ${esc(list(on))}` : ''}</div></th>${cells.join('')}</tr>`;
}

export function sortRows(rows, by) {
  if (by === 'pages') return rows;
  const s = new Map(rows.map((r) => [r, rowScore(r)]));
  const key = { up: (x) => (x.views ? x.up * 10 - x.clash * 5 + x.views / 10 : -99), down: (x) => (x.views ? -x.up * 10 - x.clash * 5 + x.views / 10 : -99), clash: (x) => x.clash * 10 + x.views / 10, upside: (x) => x.upside ?? -999 }[by];
  return [...rows].sort((a, b) => key(s.get(b)) - key(s.get(a)));
}

// ---------- the whole market ----------
const voteRow = (votes) => Object.fromEntries(COLS.map((c) => [c.id, votes && votes[c.id] && votes[c.id].lean != null ? [votes[c.id].lean, votes[c.id].up, votes[c.id].down, votes[c.id].fence] : null]));
// The poll that fills a cell: one that names a time first, then one that does not.
function pollMark(polls) {
  const all = (polls || []).filter((p) => p.lean);
  const p = all.find((x) => x.h) || all[0];
  return p ? [p.h || 'none', Math.round(p.lean.up), Math.round(p.lean.down), p.votes] : null;
}
function marketHtml(m, open) {
  const r = { ...(m.row || {}), t: 'SPY', people: voteRow(m.votes), crowd: { ...((m.row || {}).crowd || {}), poll: pollMark(m.polls) } };
  const views = (m.views || []).map(viewItem);
  const polls = (m.polls || []).map(pollItem);
  return `<div class="card ow-mkt"><div class="ow-mg">${COLS.map((c) => `<section class="ow-c${shade(r, c.id)}"><h3>${c.label}<small>${c.span}</small></h3>${cellHtml(r, c.id) || '<span class="muted small">No views found</span>'}</section>`).join('')}</div>
    <p class="ol-fine ow-mn">Price ranges are for SPY, the biggest S&amp;P 500 fund, now ${isNum(r.p) ? money(r.p) : 'n/a'}.${m.level ? ` The index itself is at ${Math.round(m.level).toLocaleString('en-US')}.` : ''} <a href="${stockLink('SPY')}">See its full outlook</a></p>
    <div class="ow-say"><div><h4 class="ol-h4">What famous investors say about the market</h4>${more('views', views, 4, open, 'calls') || '<p class="ol-p muted">No clear calls on the whole market in the news lately.</p>'}</div>
    <div><h4 class="ol-h4">What StockTwits voters say</h4>${more('polls', polls, 1, open, 'polls') || '<p class="ol-p muted">No open polls on the market.</p>'}</div></div></div>`;
}

// ---------- reading what is out of date ----------
// A few misses in a row mean a source is down or has had enough of us. Reading
// further back in the posts is a nice extra, so that stops at the first miss.
const GIVE_UP = 4;
const DIGS = 10; // stocks per visit
export async function readAhead(due, { api, live, onRow, onStep = () => {}, more = false }) {
  const jobs = due.flatMap(([t, parts]) => parts.map((p) => [t, p]));
  const missed = {}; // misses in a row for each part
  let next = 0;
  let done = 0;
  const lane = async () => {
    while (next < jobs.length && live()) {
      const [t, part] = jobs[next++];
      if ((missed[part] || 0) < (more ? 1 : GIVE_UP)) {
        while (document.hidden && live()) await new Promise((r) => setTimeout(r, 1500));
        try {
          const row = await api(`/api/outlook/${encodeURIComponent(t)}/${part}?for=page${more ? '&more=1' : ''}`);
          missed[part] = row.late ? (missed[part] || 0) + 1 : 0;
          if (live()) onRow(t, row);
        } catch {
          missed[part] = (missed[part] || 0) + 1;
        }
      }
      done++;
      if (live()) onStep(done, jobs.length, t);
    }
  };
  await Promise.all(Array.from({ length: LANES }, lane));
  return done;
}

// The visitor's saved stocks join the list. A slow or failed answer only
// leaves them out.
const savedStocks = () =>
  Promise.race([
    import('/deskcommon.js').then((m) => m.savedTickers()).then((l) => l.slice(0, 40)),
    new Promise((r) => setTimeout(() => r([]), 4000)),
  ]).catch(() => []);

export async function renderOutlook(app, api) {
  document.title = 'Outlook · Moko Research';
  const asked = new URLSearchParams(location.hash.split('?')[1] || '');
  app.innerHTML = `<section class="hero"><h1>What could happen next</h1><p>The signal pages say what is happening now. This page takes the stocks they are showing and looks ahead: where options prices say each one is likely to be, and which way analysts, famous investors and social think it goes, in weeks, the near term and the long term.</p></section>
    <h2 class="section">The whole market <small class="muted">S&amp;P 500</small></h2><div id="owMkt"><div class="card ol-card">${skel(5)}</div></div>
    <h2 class="section">Stocks on your signal pages <small class="muted" id="owCount"></small></h2>
    <div class="ow-bar"><div class="ow-src" id="owSrc" role="group" aria-label="Show stocks from"></div><label class="ow-sort">Sort by <select id="owSort">${SORTS.map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select></label></div>
    <div id="owList"><div class="card ol-card">${skel(8)}</div></div>
    <div class="ow-foot"><span id="owStep" role="status" class="muted small"></span><button type="button" class="ol-more" id="owMore" hidden></button></div>
    <p class="ol-fine">The price range is where options prices say the stock should end two times out of three. An arrow shows which way a group points: <span class="up">▲</span> up, <span class="down">▼</span> down, <span class="muted">◆</span> neither way. A shaded box means two or more groups have a view on that time frame: green when they agree on up, red when they agree on down, gray when they do not agree. Tap a stock for the sources behind it.</p>
    ${HOW}`;
  const root = app.querySelector('#owList');
  const live = () => root.isConnected;
  const $ = (s) => app.querySelector(s);
  let d;
  try {
    const saved = await savedStocks();
    d = await api(`/api/outlook${saved.length ? `?with=${saved.map(encodeURIComponent).join(',')}` : ''}`);
  } catch (e) {
    if (!live()) return;
    $('#owMkt').innerHTML = '';
    root.innerHTML = `<div class="err"><h2>The outlook could not load</h2><p class="muted">${esc(e.message)}</p></div>`;
    return;
  }
  if (!live()) return;
  const pages = Object.fromEntries(d.pages.map((p) => [p.id, p.label]));
  const rows = new Map(d.stocks.map((s) => [s.t, s]));
  const open = new Set();
  const busy = new Set();
  let due = d.stale || [];
  let src = d.pages.some((p) => p.id === asked.get('src') && p.n) ? asked.get('src') : 'all';
  let sort = SORTS.some(([k]) => k === asked.get('sort')) ? asked.get('sort') : 'pages';
  $('#owSort').value = sort;

  const shown = () => sortRows([...rows.values()].filter((r) => src === 'all' || (r.on || []).includes(src)), sort);
  const paintMarket = () => ($('#owMkt').innerHTML = marketHtml(d.market, open));
  function paintBar() {
    $('#owSrc').innerHTML = [{ id: 'all', label: 'All', n: rows.size }, ...d.pages.filter((p) => p.n)].map((p) => `<button type="button" class="chip" data-src="${p.id}" aria-pressed="${p.id === src}">${esc(p.label)} <small>${p.n}</small></button>`).join('');
  }
  function paintList() {
    const all = shown();
    $('#owCount').textContent = `${count(all.length, 'stock')}, ${src === 'all' ? 'all signal pages' : pages[src]}`;
    root.innerHTML = all.length
      ? `<div class="card ow-tbl"><table><caption class="ol-sr">Outlook by stock and time frame</caption><thead><tr><th scope="col">Stock</th>${COLS.map((c) => `<th scope="col">${c.label}<small>${c.span}</small></th>`).join('')}</tr></thead><tbody>${all.map((r) => rowHtml(r, pages, busy.has(r.t))).join('')}</tbody></table></div>`
      : '<div class="card empty">The signal pages have no stocks to show yet. Check back after their next update.</div>';
  }
  const paintRow = (t) => {
    const tr = root.querySelector(`tr[data-t="${CSS.escape(t)}"]`);
    if (tr) tr.outerHTML = rowHtml(rows.get(t), pages, busy.has(t));
  };
  const keep = () => {
    const q = new URLSearchParams();
    if (src !== 'all') q.set('src', src);
    if (sort !== 'pages') q.set('sort', sort);
    history.replaceState(history.state, '', `#/outlook${q.size ? `?${q}` : ''}`);
  };

  // The stocks in view first, a set number per visit, then on request.
  let running = false;
  async function read() {
    if (running) return;
    running = true;
    $('#owMore').hidden = true;
    const onRow = (t, row) => {
      if (t === 'SPY') {
        d.market.row = mergeRow(d.market.row, row);
        paintMarket();
      } else if (rows.has(t)) rows.set(t, mergeRow(rows.get(t), row));
    };
    const order = new Map(shown().map((r, i) => [r.t, i]));
    const batch = [...due].sort((a, b) => (order.get(a[0]) ?? (a[0] === 'SPY' ? -1 : 999)) - (order.get(b[0]) ?? (b[0] === 'SPY' ? -1 : 999))).slice(0, PER_VISIT);
    due = due.filter((x) => !batch.includes(x));
    const left = new Map(batch.map(([t, parts]) => [t, parts.length]));
    for (const [t] of batch) busy.add(t);
    if (batch.length) paintList();
    await readAhead(batch, {
      api,
      live,
      onRow,
      onStep(done, n, t) {
        left.set(t, left.get(t) - 1);
        if (left.get(t) <= 0) busy.delete(t);
        if (rows.has(t)) paintRow(t);
        $('#owStep').textContent = done < n ? `Reading the latest, ${done} of ${n}` : '';
      },
    });
    if (!live()) return;
    busy.clear();
    for (const [t] of batch) if (rows.has(t)) paintRow(t);
    // Few posts look ahead. Once every row is in, older ones are read for the
    // stocks that have too few to say much.
    const thin = due.length ? [] : [{ ...(d.market.row || {}), t: 'SPY' }, ...shown()].filter((r) => r.crowd && r.crowd.more).slice(0, DIGS);
    await readAhead(thin.map((r) => [r.t, ['crowd']]), {
      api,
      live,
      more: true,
      onRow,
      onStep(done, n, t) {
        paintRow(t);
        $('#owStep').textContent = done < n ? `Reading more social posts, ${done} of ${n}` : '';
      },
    });
    running = false;
    if (!live()) return;
    $('#owStep').textContent = '';
    if (sort !== 'pages') paintList();
    const wait = due.length;
    $('#owMore').hidden = !wait;
    $('#owMore').textContent = `Read the latest for ${Math.min(PER_VISIT, wait)} more`;
  }

  app.querySelector('#owSrc').addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-src]');
    if (!b) return;
    src = b.dataset.src;
    keep();
    paintBar();
    paintList();
    $(`[data-src="${src}"]`).focus();
  });
  $('#owSort').addEventListener('change', (ev) => {
    sort = ev.target.value;
    keep();
    paintList();
  });
  $('#owMkt').addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-open]');
    if (!b) return;
    open.add(b.dataset.open);
    paintMarket();
  });
  $('#owMore').addEventListener('click', read);
  paintMarket();
  paintBar();
  paintList();
  read();
}

// ---------- the strip for one stock ----------
// What the strip's price ranges come from, in one line.
function basis(r) {
  const kinds = HZ.map((h) => r.likely && r.likely[h.id] && r.likely[h.id][3]).filter(Boolean);
  if (!kinds.length) return '';
  return `${kinds.every((k) => k === 'swings') ? 'The price range is how far it usually moves in that time, because its options hardly trade.' : 'The price range is where options prices say it should end two times out of three.'} Arrows show which way analysts, famous investors and social point.`;
}
// `base` is the site root for pages that live outside the main app.
export async function mountStrip(box, ticker, api, { base = '' } = {}) {
  const live = () => box.isConnected;
  const frame = (r, busy) => {
    box.innerHTML = `<div class="ow-strip"><div class="ow-sh"><b>What could happen next</b><a href="${stockLink(ticker, base)}">Full outlook</a></div><div class="ow-sg">${COLS.map((c) => `<div class="ow-c${shade(r, c.id)}"><small>${c.short}</small>${cellHtml(r, c.id) || (busy ? skel(1) : '<span class="muted">No views found</span>')}</div>`).join('')}</div>${basis(r) ? `<p class="ow-sn">${basis(r)}</p>` : ''}</div>`;
  };
  frame({ t: ticker }, true);
  let r;
  try {
    r = await api(`/api/outlook/${encodeURIComponent(ticker)}/row`);
  } catch {
    if (live()) box.innerHTML = '';
    return;
  }
  if (!live()) return;
  const due = r.due || [];
  frame(r, due.length > 0);
  if (!due.length) return;
  await readAhead([[ticker, due]], {
    api,
    live,
    onRow: (t, row) => {
      r = mergeRow(r, row);
      frame(r, true);
    },
  });
  if (live()) frame(r, false);
}
