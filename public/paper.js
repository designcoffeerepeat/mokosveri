// Breakout watchlist: an automatic watchlist that follows Breakout watch with a
// pretend $10,000 (src/paper.js). Shown on its own page (#/breakout-watchlist)
// and as a tab next to your own lists on the Watchlists page. Data from
// /api/paper. Pure helpers are exported for the tests.
import { quiet } from './idle.js';
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const num = (v, d = 2) => (v == null || !isFinite(v) ? 'n/a' : Number(v).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }));
const usd = (v, d = 2) => (v == null || !isFinite(v) ? 'n/a' : `$${num(v, d)}`);
// Rounded before the sign is chosen, so a tiny move never reads "-$0.00".
const signed = (v, f) => {
  if (v == null || !isFinite(v)) return 'n/a';
  const r = Math.round(v * 100) / 100;
  return `${r > 0 ? '+' : r < 0 ? '-' : ''}${f(Math.abs(r))}`;
};
const gainUsd = (v) => signed(v, (x) => usd(x));
const pct = (v) => signed(v, (x) => `${num(x)}%`);
const tone = (v) => (Math.round(v * 100) > 0 ? 'up' : Math.round(v * 100) < 0 ? 'down' : '');
const shares = (v) => num(v, v >= 100 ? 1 : 3);
const NY = { timeZone: 'America/New_York' };
const stamp = (ms) => `${new Date(ms).toLocaleString('en-US', { ...NY, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })} ET`;
const dayOf = (ms) => new Date(ms).toLocaleDateString('en-US', { ...NY, month: 'short', day: 'numeric', year: 'numeric' });
const fmtDay = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const link = (t) => `<a href="#/t/${encodeURIComponent(t)}">${esc(t)}</a>`;

export function summaryHtml(d) {
  const start = d.rules.start;
  if (!d.started) return `<div class="pp-top"><div class="pp-main"><small>Starting money</small><b>${usd(start, 0)}</b><span class="muted">Pretend money, not invested yet</span></div></div>
    <p class="muted pp-note">The first buys happen at the next hourly check while the New York market is open.</p>`;
  const gain = d.value - start;
  const p = (gain / start) * 100;
  const sp = (d.spyValue / start - 1) * 100;
  const s = d.sold;
  const cell = (label, val, sub = '') => `<div><small>${label}</small><b>${val}</b>${sub ? `<span>${sub}</span>` : ''}</div>`;
  return `<div class="pp-top">
      <div class="pp-main"><small>Worth now</small><b>${usd(d.value)}</b><span class="${tone(gain)}">${gainUsd(gain)} (${pct(p)})</span></div>
      <div class="pp-cells">
        ${cell('Same money in S&amp;P 500', usd(d.spyValue), `<span class="${tone(sp)}">${pct(sp)}</span>`)}
        ${cell('Cash left', usd(d.cash), `<span class="muted">${d.holdings.length} stock${d.holdings.length === 1 ? '' : 's'} held</span>`)}
        ${s ? cell('Finished trades', s.n, `<span class="muted">${s.n ? `${s.won} made money, ${gainUsd(s.gain)}` : 'None sold yet'}</span>`) : ''}
      </div>
    </div>`;
}

// Value over time against the same money in an S&P 500 fund. Two lines on one
// dollar scale, evenly spaced by day.
export function chartHtml(days, start, w = 640, name = 'This portfolio') {
  const pts = [{ day: null, value: start, spy: start }, ...(days || [])];
  if (pts.length < 3) return '<p class="muted small pp-note">The value over time chart appears after the second trading day.</p>';
  const h = 200;
  const L = 58;
  const R = 12;
  const T = 10;
  const B = 24;
  const all = pts.flatMap((p) => [p.value, p.spy]);
  let lo = Math.min(...all);
  let hi = Math.max(...all);
  const pad = Math.max((hi - lo) * 0.08, 10);
  lo -= pad;
  hi += pad;
  const raw = (hi - lo) / 4;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((m) => m * mag).find((x) => x >= raw);
  const x = (i) => L + (i / (pts.length - 1)) * (w - L - R);
  const y = (v) => T + ((hi - v) / (hi - lo)) * (h - T - B);
  const line = (k) => pts.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(p[k]).toFixed(1)}`).join('');
  let grid = '';
  for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) grid += `<line x1="${L}" x2="${w - R}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}" class="pp-grid"/><text x="${L - 8}" y="${(y(v) + 4).toFixed(1)}" text-anchor="end">$${num(v, 0)}</text>`;
  const n = pts.length - 1;
  const mid = Math.round(n / 2);
  const lab = (i) => (i ? fmtDay(pts[i].day) : 'Start');
  const xs = [[0, 'start'], ...(n >= 4 && w > 420 ? [[mid, 'middle']] : []), [n, 'end']].map(([i, a]) => `<text x="${x(i).toFixed(1)}" y="${h - 6}" text-anchor="${a}">${esc(lab(i))}</text>`).join('');
  return `<div class="pp-legend"><span><i class="pp-k me"></i>${esc(name)}</span><span><i class="pp-k spy"></i>Same money in S&amp;P 500</span></div>
    <div class="pp-plot"><svg viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-label="Portfolio value by day, ${usd(start, 0)} at the start and ${usd(pts[n].value)} on ${esc(lab(n))}. The same money in the S&amp;P 500 would be ${usd(pts[n].spy)}.">${grid}${xs}
      <path d="${line('spy')}" class="pp-line spy"/><path d="${line('value')}" class="pp-line me"/>
      <g class="pp-cross" hidden><line y1="${T}" y2="${h - B}"/><circle r="4" class="spy"/><circle r="4" class="me"/></g></svg><div class="pp-tip" hidden></div></div>
    <details class="pp-daily"><summary>Daily values</summary><div class="tbl-wrap"><table><thead><tr><th>Day</th><th class="num">Portfolio</th><th class="num">S&amp;P 500</th></tr></thead><tbody>${pts.slice(1).reverse().map((p) => `<tr><td>${esc(fmtDay(p.day))}</td><td class="num">${usd(p.value)}</td><td class="num">${usd(p.spy)}</td></tr>`).join('')}</tbody></table></div></details>`;
}

const STATUS = {
  on: () => '<span class="chip ins">On the list</span>',
  leaving: () => '<span class="chip pp-warn">Dropped off</span>',
  unsure: () => '<span class="chip">Not sure</span>',
};
const statusTitle = (r, misses) =>
  r.status === 'on' ? 'On Breakout watch now'
    : r.status === 'unsure' ? `Missing from Breakout watch, but ${r.why || 'a data source did not answer'}, so it is kept for now`
      : `Not on the latest Breakout watch. It is sold after ${misses} rebuilds in a row without it. ${r.why || ''}`;

export function holdingsHtml(d) {
  const wait = d.waiting && d.waiting.length ? `<p class="muted small pp-foot">On Breakout watch but not held: ${d.waiting.map(link).join(', ')}. Bought at the next check while the market is open, if there is at least ${usd(d.rules.minBuy, 0)} in cash.</p>` : '';
  if (!d.holdings.length) return `<div class="empty">${d.started ? 'All cash right now: nothing on Breakout watch is held.' : 'Nothing bought yet.'}</div>${wait}`;
  const rows = d.holdings
    .map((r) => `<tr>
      <td class="mono wl-tk">${link(r.ticker)}<div class="pp-nm">${esc(r.name || '')}</div></td>
      <td class="num">${num(r.price)}${r.stale ? '<div class="pp-sub muted">last known</div>' : `<div class="pp-sub ${tone(r.change1d)}">${r.change1d == null ? '' : `${pct(r.change1d)} today`}</div>`}</td>
      <td class="num"><b>${usd(r.value)}</b><div class="pp-sub muted">of ${usd(r.cost)}</div></td>
      <td class="num ${tone(r.gain)}">${pct(r.gainPct)}<div class="pp-sub">${gainUsd(r.gain)}</div></td>
      <td class="num">${num(r.buyPx)}<div class="pp-sub muted">${shares(r.shares)} sh</div></td>
      <td class="num" title="${esc(stamp(r.openedAt))}">${esc(dayOf(r.openedAt))}</td>
      <td title="${esc(statusTitle(r, d.rules.misses))}">${STATUS[r.status]()}${r.status === 'on' ? '' : `<div class="pp-why muted">${esc(r.why || '')}</div>`}</td></tr>`)
    .join('');
  return `<div class="tbl-wrap"><table class="wl pp-tbl"><thead><tr><th class="wl-tk">Ticker</th><th class="num">Price</th><th class="num">Worth now</th><th class="num">Gain or loss</th><th class="num">Bought at</th><th class="num">Bought</th><th>Breakout watch</th></tr></thead><tbody>${rows}</tbody></table></div>${wait}`;
}

// Profit or loss over every trade: the finished ones plus the stocks still held
// at their price now. Taken from the portfolio value, so it always matches the
// gain at the top of the page. The held part is the remainder, so the two
// parts add up to the cent as shown.
export function totals(d) {
  const c = (v) => Math.round(v * 100) / 100;
  const total = c(d.value - d.rules.start);
  const sold = c((d.sold && d.sold.gain) || 0);
  return { total, sold, held: c(total - sold), nSold: (d.sold && d.sold.n) || 0, nHeld: d.holdings.length };
}
export function totalHtml(d) {
  if (!d.started || !d.sold) return '';
  const t = totals(d);
  const n = t.nSold + t.nHeld;
  if (!n) return '';
  const row = (label, sub, v) => `<div><dt>${label} <span class="muted">${sub}</span></dt><dd class="${tone(v)}">${gainUsd(v)}</dd></div>`;
  return `<dl class="pp-total" aria-label="Profit or loss, all trades">
      ${row('Sold', `${t.nSold} finished trade${t.nSold === 1 ? '' : 's'}, locked in`, t.sold)}
      ${row('Still held', `${t.nHeld} stock${t.nHeld === 1 ? '' : 's'} at the price now, can still change`, t.held)}
      <div class="all"><dt>Total profit or loss <span class="muted">all ${n} trade${n === 1 ? '' : 's'}</span></dt><dd class="${tone(t.total)}">${gainUsd(t.total)} <small>(${pct((t.total / d.rules.start) * 100)})</small></dd></div>
    </dl>`;
}

const SIDE = { buy: 'Buy', sell: 'Sell', split: 'Split' };
// A fresh first page of the log joined to the older entries already loaded.
// They are kept only when the two pages meet, so there is never a gap.
export function joinLog(next, old) {
  if (!next.length || !old.length) return next;
  const last = next[next.length - 1].id;
  return old[0].id >= last - 1 ? [...next, ...old.filter((t) => t.id < last)] : next;
}

export const LOG_STEP = 20; // entries shown at first, and added by each Load more
export function logHtml(d, shown = LOG_STEP) {
  const log = d.log || [];
  if (!log.length) return '<div class="empty">No activity yet. Every buy and sell will be listed here, newest first.</div>';
  // Buys that are still held show their gain or loss so far.
  const open = new Map((d.holdings || []).map((h) => [`${h.ticker}:${h.openedAt}`, h]));
  const items = log.slice(0, shown).map((t) => {
    const what = t.side === 'split'
      ? `${link(t.ticker)} split: now ${shares(t.shares)} shares`
      : `${t.side === 'buy' ? 'Bought' : 'Sold'} ${shares(t.shares)} shares of ${link(t.ticker)} at ${usd(t.price)}`;
    const gain = t.side === 'sell' ? `<span class="${tone(t.gain)}">${gainUsd(t.gain)} (${pct(t.gain_pct)})</span>` : '';
    const h = t.side === 'buy' && open.get(`${t.ticker}:${t.at}`);
    const sofar = h ? `<span class="${tone(h.gain)}">${gainUsd(h.gain)} so far</span>` : '';
    const held = t.side === 'sell' && t.held_since ? ` Held since ${esc(dayOf(t.held_since))}.` : '';
    return `<li><span class="pp-side ${esc(t.side)}">${SIDE[t.side] || ''}</span><div><div>${what}</div><div class="muted small">${esc(t.reason || '')}${t.reason && !/[.!?]$/.test(t.reason) ? '.' : ''}${held}</div></div><div class="pp-amt">${t.amount == null ? '' : `<b>${t.side === 'buy' ? '-' : '+'}${usd(t.amount)}</b>`}${gain}${sofar}<time class="muted small" datetime="${new Date(t.at).toISOString()}">${esc(stamp(t.at))}</time></div></li>`;
  }).join('');
  const older = Math.max(log.length, d.logTotal || 0) - Math.min(shown, log.length);
  const more = older > 0 ? `<button type="button" class="bo-more" data-pp-more>Load more <span class="muted">${older} older</span></button>` : '';
  // The total sits above and below, so it is in view at either end of a long log.
  const total = totalHtml(d);
  return `${total}<ol class="pp-log">${items}</ol>${more}${total}`;
}

export function rulesHtml(r) {
  return `<ul>
    <li><b>Buys</b> a stock when it joins Breakout watch, using a tenth of what the portfolio is worth, or the cash left if that is less. Under ${usd(r.minBuy, 0)} in cash, the stock waits its turn.</li>
    <li><b>Sells</b> all of it once the stock has been missing from ${r.misses} list rebuilds in a row, so a one hour blip does not trigger a trade. If a data source was down, that rebuild does not count.</li>
    <li><b>Trades once an hour</b>, only while the New York market is open, at the latest price then. Changes made overnight or on weekends are traded in the next session.</li>
    <li><b>Starts from its first day live.</b> No past trades were filled in with hindsight. The stocks already on the list that day were bought at that day's prices.</li>
    <li><b>Not counted:</b> dividends (for the S&amp;P 500 line too), fees, taxes and the gap between buy and sell prices, so a real account would do a little differently. Shares can be fractions.</li>
  </ul><p class="muted small">Pretend money for tracking only. No real orders are placed. Not financial advice. Prices from Yahoo Finance, some may be delayed.</p>`;
}

// Fills `el`. opts.heading false leaves out the title (the page has its own).
export function mountPaper(el, opts = {}) {
  let d = null;
  let shown = LOG_STEP;
  let timer = null;
  const gen = (el._wlGen = (el._wlGen || 0) + 1); // shared with mountWatchTable, so switching tabs retires this
  const alive = () => el.isConnected && el._wlGen === gen;
  el.innerHTML = '<div class="card"><div class="loading"><div class="spinner"></div>Loading the portfolio…</div></div>';
  const $ = (s) => el.querySelector(s);
  const get = async (path) => {
    const r = await fetch(path);
    const j = await r.json();
    if (!r.ok) throw new Error(j.error || `Request failed (${r.status})`);
    return j;
  };

  function drawChart() {
    const box = $('.pp-chart');
    if (!box || !d.started) return;
    const open = box.querySelector('details[open]');
    box.innerHTML = chartHtml(d.days, d.rules.start, Math.max(280, Math.floor(box.clientWidth)));
    if (open) box.querySelector('details').open = true;
    const svg = box.querySelector('svg');
    if (!svg) return;
    const pts = [{ day: null, value: d.rules.start, spy: d.rules.start }, ...d.days];
    const [L, R, T, B, h] = [58, 12, 10, 24, 200];
    const tip = box.querySelector('.pp-tip');
    const cross = box.querySelector('.pp-cross');
    const ends = [...box.querySelectorAll('.pp-line')].map((p) => [...p.getAttribute('d').matchAll(/[ML]([\d.]+) ([\d.]+)/g)].map((m) => [+m[1], +m[2]]));
    const move = (e) => {
      const b = svg.getBoundingClientRect();
      const w = b.width;
      const i = Math.max(0, Math.min(pts.length - 1, Math.round(((e.clientX - b.left - L) / (w - L - R)) * (pts.length - 1))));
      const px = ends[0][i][0];
      cross.removeAttribute('hidden');
      cross.querySelector('line').setAttribute('x1', px);
      cross.querySelector('line').setAttribute('x2', px);
      cross.querySelectorAll('circle').forEach((c, k) => (c.setAttribute('cx', px), c.setAttribute('cy', ends[k][i][1])));
      tip.hidden = false;
      tip.innerHTML = `<b>${i ? esc(fmtDay(pts[i].day)) : 'Start'}</b><div><i class="pp-k me"></i>${usd(pts[i].value)}</div><div><i class="pp-k spy"></i>${usd(pts[i].spy)}</div>`;
      tip.style.left = `${Math.max(0, Math.min(w - tip.offsetWidth, px > w / 2 ? px - tip.offsetWidth - 12 : px + 12))}px`;
      tip.style.top = `${Math.max(T, (h - T - B) / 2 - tip.offsetHeight / 2)}px`;
    };
    const out = () => {
      tip.hidden = true;
      cross.setAttribute('hidden', '');
    };
    svg.addEventListener('pointermove', move);
    svg.addEventListener('pointerdown', move);
    svg.addEventListener('pointerleave', out);
  }
  function paintLive() {
    $('.pp-sum').innerHTML = summaryHtml(d);
    $('.pp-hold').innerHTML = holdingsHtml(d);
    // The log carries live gains and the total. Keep focus on its button.
    const onMore = document.activeElement && document.activeElement.matches('[data-pp-more]');
    $('.pp-logbox').innerHTML = logHtml(d, shown);
    if (onMore && $('[data-pp-more]')) $('[data-pp-more]').focus();
    $('.pp-live').innerHTML = d.started ? `<span class="live-dot${d.market === 'open' ? ' on' : ''}"></span>${d.market === 'open' ? 'Live prices' : `Market ${esc(d.market || 'closed')}`} · last check ${esc(stamp(d.checkedAt))}` : '';
  }
  function paint() {
    el.innerHTML = `<section class="card pp-card" aria-label="Breakout watchlist">
        <div class="pp-head"><div>${opts.heading === false ? '' : '<h2>Breakout watchlist</h2>'}<p class="muted small">Runs by itself. It buys what <a href="#/">Breakout watch</a> adds and sells what it drops, with a pretend ${usd(d.rules.start, 0)}.${d.started ? ` Started ${esc(dayOf(d.startedAt))}.` : ''}</p></div><span class="pp-live muted small" role="status"></span></div>
        <div class="pp-sum"></div><div class="pp-chart"></div>
      </section>
      <h2 class="section">Holdings <small class="muted">what it owns now</small></h2>
      <div class="card pp-hold"></div>
      <h2 class="section">Activity log <small class="muted">every buy and sell, newest first</small></h2>
      <div class="card pp-logbox"></div>
      <h2 class="section">How it trades</h2>
      <div class="card pp-rules">${rulesHtml(d.rules)}</div>`;
    paintLive();
    drawChart();
  }
  function schedule() {
    clearTimeout(timer);
    if (alive()) timer = setTimeout(poll, ((d && d.refreshSec) || 60) * 1000);
  }
  async function load() {
    try {
      const next = await get('/api/paper');
      if (!alive()) return;
      if (d && d.log) next.log = joinLog(next.log, d.log);
      d = next;
      paint();
      if (opts.onData) opts.onData(d);
    } catch (e) {
      if (alive() && !d) el.innerHTML = `<div class="card empty">Could not load the portfolio: ${esc(e.message)}</div>`;
    }
    schedule();
  }
  async function poll() {
    clearTimeout(timer);
    if (!alive()) return;
    if (quiet()) return schedule();
    if (!d) return load();
    try {
      const n = await get('/api/paper/live');
      if (!alive()) return;
      // A new hourly check may have traded: reload the log and chart too.
      if (n.started !== d.started || n.checkedAt !== d.checkedAt) return load();
      d = { ...d, ...n };
      paintLive();
    } catch {}
    schedule();
  }
  el.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-pp-more]');
    if (!alive() || !btn || btn.disabled) return;
    // Older entries come from the server once the loaded ones run out.
    if (shown + LOG_STEP > d.log.length && d.log.length < d.logTotal) {
      btn.disabled = true;
      btn.textContent = 'Loading…';
      try {
        const o = await get(`/api/paper/log?before=${d.log[d.log.length - 1].id}`);
        if (!alive()) return;
        const last = d.log[d.log.length - 1].id;
        d.log = [...d.log, ...o.log.filter((t) => t.id < last)];
      } catch {
        if (btn.isConnected) {
          btn.disabled = false;
          btn.textContent = 'Could not load older entries. Try again';
        }
        return;
      }
    }
    const from = shown;
    shown += LOG_STEP;
    $('.pp-logbox').innerHTML = logHtml(d, shown);
    const a = $(`.pp-log li:nth-child(${from + 1}) a`);
    if (a) a.focus({ preventScroll: true });
  });
  const gone = () => {
    if (alive()) return false;
    window.removeEventListener('resize', onSize);
    document.removeEventListener('visibilitychange', onBack);
    window.removeEventListener('mk-active', onBack);
    return true;
  };
  const onSize = () => gone() || (d && drawChart());
  const onBack = () => gone() || (document.visibilityState === 'visible' && poll());
  window.addEventListener('resize', onSize);
  document.addEventListener('visibilitychange', onBack);
  window.addEventListener('mk-active', onBack);
  load();
}

export function renderPaper(app) {
  app.innerHTML = '<section class="hero"><h1>Breakout watchlist</h1><p>What if you bought everything Breakout watch adds and sold everything it drops? This list does exactly that with a pretend $10,000 and keeps score.</p></section><div data-pp></div>';
  mountPaper(app.querySelector('[data-pp]'), { heading: false });
}
