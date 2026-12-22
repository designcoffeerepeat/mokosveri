// YOLO or not page (/yolo). Loads the Pro desk report and the market mood,
// then shows one light from yololight.js. Ticker lives in ?t= so links share.
import { yoloVerdict, marketMood, lightFor } from './yololight.js';
import { hasOutlook } from './outlooklogic.js';

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const ok = (x) => typeof x === 'number' && isFinite(x);
const out = $('#yResult');

async function api(path) {
  const r = await fetch(path);
  const d = await r.json().catch(() => ({ error: 'Bad response' }));
  if (!r.ok || d.error) throw new Error(d.error || `Request failed (${r.status})`);
  return d;
}

let sentP = null;
const sentiment = () => (sentP ||= api('/api/sentiment').catch(() => null));
let watchP = null;
const breakoutWatch = () => (watchP ||= api('/api/breakout').catch(() => null));

const QUIPS = ['Reading the charts', 'Checking what insiders bought', 'Peeking at options bets', 'Asking the analysts', 'Scrolling the chatter', 'Adding it all up'];
let quipTimer = null;
function loading(label) {
  clearInterval(quipTimer);
  let i = 0;
  out.innerHTML = `<div class="y-loading"><div class="y-dots"><i></i><i></i><i></i></div><p><b>${esc(label)}</b><span id="yQuip">${QUIPS[0]}</span></p></div>`;
  quipTimer = setInterval(() => {
    const q = $('#yQuip');
    if (q) q.textContent = QUIPS[++i % QUIPS.length];
  }, 1800);
  out.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

const lamp = (on) => `<div class="y-lamp" role="img" aria-label="${on} light">${['red', 'yellow', 'green'].map((c) => `<span class="${c}${c === on ? ' on' : ''}"></span>`).join('')}</div>`;

function list(title, n, cls, items, empty) {
  return `<div class="y-col ${cls}"><h3><b>${n}</b>${esc(title)}</h3>${items.length ? `<ul>${items.map((x) => `<li>${esc(x.text)}</li>`).join('')}</ul>` : `<p class="y-empty">${esc(empty)}</p>`}</div>`;
}

function marketStrip(m) {
  if (!m) return '<div class="y-mkt"><p>The market mood check did not load this time, so the light is based on the stock alone.</p></div>';
  return `<div class="y-mkt m-${m.light}"><span class="y-mkt-tag">Market mood</span><strong>${esc(m.mood)}</strong><p>${esc(m.line)}${m.reasons.length ? ' ' + esc(m.reasons[0].text) : ''}</p></div>`;
}

function renderVerdict(v, ahead) {
  const chg = ok(v.change1d) ? `<span class="${v.change1d >= 0 ? 'up' : 'down'}">${v.change1d >= 0 ? '+' : ''}${v.change1d.toFixed(2)}% today</span>` : '';
  const price = ok(v.price) ? `$${v.price.toFixed(2)}` : '';
  out.innerHTML = `<div class="y-card l-${v.light}">
    <div class="y-verdict">
      ${lamp(v.light)}
      <div class="y-word">
        <p class="y-tk"><a href="/#/t/${encodeURIComponent(v.ticker)}" title="Open the ${esc(v.ticker)} stock page">${esc(v.ticker)}</a> <small>${esc(v.name)}</small> <a class="y-go" href="/#/t/${encodeURIComponent(v.ticker)}">Stock details &rarr;</a></p>
        ${v.breakout || v.onWatch || v.farBets ? `<p class="y-badges">${v.breakout ? `<span class="y-badge b-${v.breakout.kind}">${esc(v.breakout.label)}</span>` : ''}${v.farBets ? `<span class="y-badge b-${v.farBets.kind}">${esc(v.farBets.label)}</span>` : ''}${v.onWatch ? '<span class="y-badge b-watch">On the Breakout watch list</span>' : ''}</p>` : ''}
        <h2>${esc(v.word)}</h2>
        <p class="y-sub">${esc(v.sub)}</p>
        <p class="y-px">${price} ${chg}</p>
      </div>
    </div>
    <div class="y-meter" aria-label="Score ${v.score} out of 100">
      <div class="y-track"><span style="left:${v.score}%"><b>${v.score}</b></span></div>
      <div class="y-scale"><em>0 Nope</em><em>40</em><em>65</em><em>100 YOLO</em></div>
    </div>
    ${v.notes.map((n) => `<p class="y-note">${esc(n)}</p>`).join('')}
    <div class="y-cols">
      ${v.light === 'red' ? list('Not so good', '01', 'bad', v.bads, 'Nothing really stands out on the bad side.') + list('Good stuff', '02', 'good', v.goods, 'Nothing really stands out on the good side.') : list('Good stuff', '01', 'good', v.goods, 'Nothing really stands out on the good side.') + list('Not so good', '02', 'bad', v.bads, 'Nothing really stands out on the bad side.')}
      ${list('Heads up', '03', 'heads', v.heads, 'No special warnings right now.')}
    </div>
    ${ahead ? '<div class="y-next" id="yNext"></div>' : ''}
    ${marketStrip(v.market)}
    <p class="y-fine">Not financial advice. A simple read of public data that can be wrong or late. <a href="/#/desk/${encodeURIComponent(v.ticker)}">See the full numbers</a>.</p>
  </div>`;
  // The light is about now; this is the look ahead.
  if (ahead) import('./outlookpage.js').then((o) => $('#yNext') && o.mountStrip($('#yNext'), v.ticker, api, { base: '/' }));
}

let seq = 0;
async function check(raw) {
  const t = String(raw || '').trim().toUpperCase().replace(/^\$/, '');
  if (!t) return;
  if (!/^[A-Z0-9.^=-]{1,12}$/.test(t)) {
    out.innerHTML = '<div class="y-err"><h2>Hmm.</h2><p>That does not look like a stock ticker. Try something like AAPL or SPY.</p></div>';
    return;
  }
  const my = ++seq;
  setUrl(t);
  $('#yInput').value = t;
  loading(`Checking ${t}`);
  try {
    const sent = sentiment();
    const watch = breakoutWatch();
    await api(`/api/analyze/${encodeURIComponent(t)}?warm=1`);
    const far = api(`/api/farflow/${encodeURIComponent(t)}`).catch(() => null);
    const report = await api(`/api/desk/${encodeURIComponent(t)}`);
    const v = yoloVerdict(report, await sent, await watch, await far);
    if (my !== seq) return;
    clearInterval(quipTimer);
    if (!v) throw new Error('Not enough data to make a call.');
    renderVerdict(v, hasOutlook(report.type, v.ticker));
  } catch (e) {
    if (my !== seq) return;
    clearInterval(quipTimer);
    out.innerHTML = `<div class="y-err"><h2>Hmm.</h2><p>We could not check ${esc(t)}: ${esc(e.message)}</p></div>`;
  }
}

function setUrl(t) {
  const u = new URL(location.href);
  u.searchParams.set('t', t);
  history.replaceState(null, '', u);
}

$('#yForm').addEventListener('submit', (e) => {
  e.preventDefault();
  check($('#yInput').value);
});
$('#yChips').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  check(b.dataset.t);
});

// ---------- popular chips and the all stocks grid ----------
// Colors use each stock's stored desk score (no new reports are built) with
// the same market nudge as the full verdict.
const CHIPS = 24;
const PAGE = 48;
const WORD = { green: 'YOLO', yellow: 'Maybe', red: 'Nope' };
let stocks = [];
let mood = null;
let shown = PAGE;
let color = 'all';

const lit = (x) => lightFor(x.score, mood);
const tipOf = (x, l) => (l.light ? `${x.ticker}: ${WORD[l.light]} (score ${l.score})` : `${x.ticker}: not checked yet, tap for a fresh read`);

function drawChips() {
  const top = stocks.slice(0, CHIPS);
  $('#yChips').innerHTML = `<span>Or tap one:</span>${top
    .map((x) => {
      const l = lit(x);
      return `<button data-t="${esc(x.ticker)}" class="c-${l.light || 'none'}" title="${esc(tipOf(x, l))}">${esc(x.ticker)}</button>`;
    })
    .join('')}`;
}

function drawGrid() {
  const q = $('#yFilter').value.trim().toUpperCase();
  let rows = stocks.map((x) => ({ x, l: lit(x) }));
  if (color !== 'all') rows = rows.filter((r) => r.l.light === color);
  if (q) rows = rows.filter((r) => r.x.ticker.includes(q) || r.x.name.toUpperCase().includes(q));
  const page = rows.slice(0, shown);
  $('#yGrid').innerHTML = page.length
    ? page
        .map(({ x, l }) => {
          const chg = ok(x.change1d) ? `<em class="${x.change1d >= 0 ? 'up' : 'down'}">${x.change1d >= 0 ? '+' : ''}${x.change1d.toFixed(1)}%</em>` : '';
          return `<div class="y-cell"><button class="y-tile c-${l.light || 'none'}" data-t="${esc(x.ticker)}" title="${esc(tipOf(x, l))}">
            <b>${esc(x.ticker)}${x.newHigh ? '<span class="y-hi" title="At its highest price of the last 3 months">New high</span>' : ''}</b><small>${esc(x.name || ' ')}</small>
            <span class="y-tile-foot"><strong>${l.light ? WORD[l.light] : 'Tap to check'}</strong>${l.light ? `<i>${l.score}</i>` : ''}${chg}</span>
          </button><a class="y-tile-go" href="/#/t/${encodeURIComponent(x.ticker)}" title="Open the ${esc(x.ticker)} stock page" aria-label="${esc(x.ticker)} stock details">&#8599;</a></div>`;
        })
        .join('')
    : `<p class="y-empty">No stocks match${q ? ` "${esc(q)}"` : ''}.${q ? ` <button class="y-link" data-t="${esc(q)}">Check ${esc(q)} anyway</button>` : ''}</p>`;
  const left = rows.length - shown;
  $('#yMore').hidden = left <= 0;
  $('#yMore').textContent = left > 0 ? `Load more (${left} left)` : '';
}

async function loadStocks() {
  try {
    const [list, sent] = await Promise.all([api('/api/yolo/list'), sentiment()]);
    stocks = list.items || [];
    mood = marketMood(sent);
    drawChips();
    if ($('#yModal').open) drawGrid();
  } catch {
    // Keep the starter chips if the list does not load.
  }
}

const modal = $('#yModal');
$('#yAllBtn').addEventListener('click', () => {
  shown = PAGE;
  drawGrid();
  modal.showModal();
  if (!stocks.length) $('#yGrid').innerHTML = '<p class="y-empty">Loading the list</p>';
});
$('#yModalClose').addEventListener('click', () => modal.close());
modal.addEventListener('click', (e) => {
  if (e.target === modal) return modal.close();
  const b = e.target.closest('[data-t]');
  if (b) {
    modal.close();
    check(b.dataset.t);
  }
});
$('#yMore').addEventListener('click', () => {
  shown += PAGE;
  drawGrid();
});
$('#yFilter').addEventListener('input', () => {
  shown = PAGE;
  drawGrid();
});
$('#ySeg').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  color = b.dataset.c;
  $('#ySeg').querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
  shown = PAGE;
  drawGrid();
});
loadStocks();

// ---------- back test of past green lights ----------
const TRACK_PAGE = 25;
let trackShown = TRACK_PAGE;
let track = null;
const pctCell = (v) => (ok(v) ? `<span class="${v >= 0 ? 'up' : 'down'}">${v >= 0 ? '+' : ''}${v.toFixed(1)}%</span>` : '<span class="wait">Waiting</span>');
const vsCell = (r, s) => (ok(r) && ok(s) ? `${pctCell(r)}<small>${r > s ? 'beat' : 'trailed'} S&amp;P ${s >= 0 ? '+' : ''}${s.toFixed(1)}%</small>` : ok(r) ? pctCell(r) : '<span class="wait">Waiting</span>');
const fmtDay = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

function statBox(label, h) {
  if (!h || !h.n) return `<div class="y-stat"><b>${esc(label)}</b><strong>Waiting</strong><span>No results yet</span></div>`;
  return `<div class="y-stat"><b>${esc(label)}</b><strong>${h.excess >= 0 ? '+' : ''}${h.excess.toFixed(1)}%</strong><span>vs the S&amp;P on average. ${h.beat} of ${h.n} beat it, ${h.up} went up.</span></div>`;
}

function drawTrack() {
  const el = $('#yTrackBody');
  const t = track;
  if (!t || !t.rows || !t.rows.length) {
    el.innerHTML = '<p class="y-empty">Nothing saved yet. The first list is saved after the next weekday close (4 PM New York time), and results start showing 5 trading days later.</p>';
    return;
  }
  const scored = t.h5 && t.h5.n ? t.h5.n : 0;
  const early = scored < (t.minSample || 30);
  const rows = t.rows.slice(0, trackShown);
  el.innerHTML = `<div class="y-stats">
      <div class="y-stat"><b>Listed so far</b><strong>${t.picks}</strong><span>since ${esc(fmtDay(t.since))}</span></div>
      ${statBox('After 5 trading days', t.h5)}
      ${statBox('After 20 trading days', t.h20)}
    </div>
    ${early ? `<p class="y-note">Too early to call: only ${scored} result${scored === 1 ? '' : 's'} so far. We will trust the numbers once at least ${t.minSample || 30} are in.</p>` : ''}
    <div class="y-table-wrap"><table class="y-table">
      <thead><tr><th>Listed</th><th>Stock</th><th>Score</th><th>Price then</th><th>Since listed</th><th>After 5 days</th><th>After 20 days</th><th>Now</th></tr></thead>
      <tbody>${rows
        .map(
          (r) => `<tr>
        <td>${esc(fmtDay(r.listed))}</td>
        <td><button class="y-link" data-t="${esc(r.ticker)}">${esc(r.ticker)}</button> <a class="y-row-go" href="/#/t/${encodeURIComponent(r.ticker)}" title="Open the ${esc(r.ticker)} stock page">Details</a><small>${esc(r.name || '')}</small></td>
        <td>${ok(r.score) ? r.score : ''}</td>
        <td>${ok(r.entry) ? `$${r.entry.toFixed(2)}` : ''}</td>
        <td>${pctCell(r.sinceListed)}</td>
        <td>${vsCell(r.r5, r.s5)}</td>
        <td>${vsCell(r.r20, r.s20)}</td>
        <td>${r.stillGreen ? '<span class="y-pill-s g">Still green</span>' : `<span class="y-pill-s">Green ${r.days} day${r.days === 1 ? '' : 's'}</span>`}</td>
      </tr>`,
        )
        .join('')}</tbody>
    </table></div>
    ${t.rows.length > trackShown ? `<button class="y-more" id="yTrackMore" type="button">Load more (${t.rows.length - trackShown} left)</button>` : ''}`;
}

$('#yTrackBody').addEventListener('click', (e) => {
  if (e.target.id === 'yTrackMore') {
    trackShown += TRACK_PAGE;
    return drawTrack();
  }
  const b = e.target.closest('[data-t]');
  if (b) {
    window.scrollTo({ top: 0, behavior: 'smooth' });
    check(b.dataset.t);
  }
});
api('/api/yolo/track')
  .then((t) => {
    track = t;
    drawTrack();
  })
  .catch(() => ($('#yTrackBody').innerHTML = '<p class="y-empty">The record did not load this time. Try again later.</p>'));

const start = new URL(location.href).searchParams.get('t');
if (start && start !== 'market') check(start);
