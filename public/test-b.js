// Homepage test B: the homepage rebuilt as a dashboard, after the "17 Screens
// NeoBrutalism Admin Dashboard" Figma kit. Same live data as the homepage, in
// the kit's screens: overview tiles and bar chart, stock levels (breakouts),
// system log (news), transactions (insider buys, Congress trades).
// Styles: test-b.css. Test page only, not linked from the live site.
import { mountHomeLists } from './homelists.js';
import { gradeBadge, evidenceHtml, sparkWithTrigger, trackHtml } from './breakout.js';
import { ago, weekCatalysts } from './marketnews.js';
import { groupCongress, money } from './trades.js';
import { showVix, vixState, LEVEL } from './vixsignal.js';
import { showBigAlert } from './bigalert.js';
import { iconSvg } from './sectionicons.js';

const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const num = (v, d = 2) => (v == null || !isFinite(v) ? 'n/a' : Number(v).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }));
const pct = (v, d = 1) => (v == null || !isFinite(v) ? 'n/a' : `${v > 0 ? '+' : ''}${Number(v).toFixed(d)}%`);
const tone = (v) => (v > 0 ? 'up' : v < 0 ? 'down' : '');
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const tickerUrl = (t) => `#/t/${encodeURIComponent(t)}`;
const webUrl = (u) => (/^https?:\/\//i.test(String(u || '')) ? String(u) : null);
const day = (d) => (d ? new Date(`${String(d).slice(0, 10)}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }) : '');

async function api(path) {
  const r = await fetch(path);
  const d = await r.json().catch(() => ({ error: 'Bad response' }));
  if (!r.ok) throw new Error(d.error || `Request failed (${r.status})`);
  return d;
}

const head = (title, link = '') => `<div class="tb-h"><h2>${title}</h2>${link}</div>`;
const wait = '<div class="tb-card tb-wait">Loading</div>';
const failed = (what, e) => `<div class="tb-card tb-wait">Could not load ${what}: ${esc(e.message)}</div>`;
// The first `n` rows, then a button for the rest.
const listHtml = (rows, n) =>
  `<div class="tb-list">${rows.map((r, i) => (i < n ? r : r.replace(/^<(\w+) class="/, '<$1 class="tb-extra '))).join('')}</div>${rows.length > n ? `<button type="button" class="tb-btn" data-more aria-expanded="false">Show all ${rows.length}</button>` : ''}`;

$('#app').innerHTML = `
  <section class="tb-hello" id="top">
    <h1 id="hello">Market<br />today</h1>
    <p id="helloSub">Loading what is happening today.</p>
  </section>
  <div id="vixSlot" role="status" hidden></div>
  <div class="tb-kpis" id="kpis">${'<div class="tb-kpi tb-wait"></div>'.repeat(4)}</div>
  <div id="uoaSlot" hidden></div>
  <div class="tb-two">
    <div class="tb-col">
      <section id="chart" aria-label="Biggest insider buys">${wait}</section>
      <section id="setups">${head('Breakout watch')}${wait}</section>
    </div>
    <section id="log">${head('What is moving the market')}${wait}</section>
  </div>
  <section id="buzz">${head('What the market is buzzing about')}${wait}</section>
  <div class="tb-two even">
    <div class="tb-col">
      <section id="insiders">${head('Insider buying')}${wait}</section>
      <section id="how">${head('Good to know')}
        <details class="tb-card tb-more"><summary>Breakout track record</summary><div class="bo-track" id="track">Loading</div></details>
        <details class="tb-card tb-more"><summary>How the score works</summary>
          <p>Every ticker gets a score from <b>-100</b> (strongly bearish) to <b>+100</b> (strongly bullish), a weighted blend of:</p>
          <ul><li>Insiders, 23%: open market buys with their own cash (Form 4 code P). Never grants, awards or option exercises.</li><li>Technicals, 22%</li><li>Analysts, 14%</li><li>Latest news, 12%</li><li>Short interest, 10%</li><li>Congress trades, 10%</li><li>Social buzz, 9%</li></ul>
          <p>The board uses a faster subset of signals. Open a ticker for the full model.</p></details>
      </section>
    </div>
    <div class="tb-col">
      <section id="congress">${head('Congress trades')}${wait}</section>
      <section id="lists">${head('Watchlists')}<div class="home-side" id="side"></div></section>
    </div>
  </div>`;

// ---------- overview ----------
const facts = { vix: undefined, buzz: undefined, setups: undefined };
let market = null;

function drawOverview() {
  const b = facts.buzz;
  const s = facts.setups;
  const names = { open: 'Market<br />is open', 'pre-market': 'Pre-<br />market', 'after hours': 'After<br />hours', overnight: 'Overnight<br />session', closed: 'Market<br />is closed' };
  $('#hello').innerHTML = names[market] || 'Market<br />today';
  $('#helloSub').textContent = new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' }) + (s ? `. ${plural(s.length, 'breakout setup')} on the list.` : '.');

  const v = facts.vix === undefined ? null : vixState(facts.vix);
  const ins = b && (b.insiderBuys || []);
  const up = b && b.all.filter((r) => r.score >= 15).length;
  const down = b && b.all.filter((r) => r.score <= -15).length;
  const tile = (color, icon, label, value, sub, href) => `<a class="tb-kpi ${color}" href="${href}">${iconSvg(icon)}<span class="tb-k">${label}</span><b>${value}</b><small>${sub}</small></a>`;
  const dash = (x) => (x === null ? 'n/a' : '...');
  $('#kpis').innerHTML = [
    tile(v && v.state === 'buy' ? 'go' : 'lav', 'gauge', 'VIX', v && v.value ? v.value.toFixed(2) : v ? 'n/a' : '...', !v ? 'Fear gauge' : v.state === 'buy' ? 'Buy signal is on' : v.state === 'none' ? 'No fresh reading' : `No buy signal under ${LEVEL}`, '#/t/VIX'),
    tile('sky', 'person', 'Insider buying', ins ? money(ins.reduce((t, r) => t + (r.total_value || 0), 0)) : dash(b), ins ? `${plural(ins.length, 'company', 'companies')}, last ${b.insiderDays} days` : 'Own cash only', '#/trades/insiders'),
    tile('peach', 'rocket', 'Breakouts', s ? s.length : dash(s), s && s[0] ? `Top pick: ${esc(s[0].ticker)}` : 'On the list now', '#/breakout-watchlist'),
    tile('white', 'people', 'Buzz board', b ? `${up} / ${down}` : dash(b), 'Bullish / bearish', '#/outlook?src=buzz'),
  ].join('');
}

function chartHtml(rows, days) {
  const top = [...rows].sort((a, b) => b.total_value - a.total_value).slice(0, 7);
  if (!top.length) return '';
  const max = top[0].total_value;
  const total = top.reduce((t, r) => t + r.total_value, 0);
  return `<div class="tb-card tb-chart"><div class="tb-chart-h"><div><h2>Biggest insider buys</h2><p>Top ${top.length}, own cash, last ${days} days</p></div><b>${money(total)}</b></div>
    <div class="tb-bars">${top.map((r) => `<a href="${tickerUrl(r.ticker)}" title="${esc(`${r.issuer || r.ticker}: ${money(r.total_value)} by ${plural(r.buyers, 'insider')}`)}"><small>${money(r.total_value)}</small><i style="height:${Math.max(3, (r.total_value / max) * 150).toFixed(0)}px"></i><span data-ticker="${esc(r.ticker)}">${esc(r.ticker)}</span></a>`).join('')}</div></div>`;
}

// ---------- breakouts, as stock levels ----------
function setupCard(p) {
  // How much of its breakout line the price has reached, over the last 25%.
  const near = p.toTrigger == null ? null : Math.max(3, Math.min(100, 100 - (Math.max(0, p.toTrigger) / 25) * 100));
  return `<article class="tb-card tb-setup">
    <div class="tb-row"><div class="tb-id"><a class="tb-tk" href="${tickerUrl(p.ticker)}">${esc(p.ticker)}</a><span>${esc(p.name || '')}</span></div>${gradeBadge(p.reliability)}</div>
    <div class="tb-row"><span class="tb-px">${num(p.price)} <em class="${tone(p.change1d)}">${pct(p.change1d)}</em></span><span class="tb-mono">Setup ${p.score}/100</span></div>
    ${sparkWithTrigger(p.spark, p.trigger)}
    ${near == null ? '' : `<div class="tb-level" aria-hidden="true"><i style="width:${near.toFixed(0)}%"></i></div>
    <div class="tb-row tb-mono"><span>Breaks out over ${num(p.trigger)}</span><span>${p.toTrigger > 0 ? `${p.toTrigger.toFixed(1)}% to go` : 'Above the line'}</span></div>`}
    <details><summary>Why it is here</summary><ul class="tb-why">${(p.reasons || []).map((r) => `<li>${esc(r)}</li>`).join('')}</ul>${evidenceHtml(p.reliability)}</details>
  </article>`;
}

// ---------- news, as a log ----------
function logHtml(d, week) {
  const kinds = { news: 'News', analyst: 'Analyst', social: 'Social' };
  const all = [...(d.news || []).slice(0, 12), ...(d.analyst || []).slice(0, 5), ...(d.social || []).slice(0, 8)].sort((a, b) => Date.parse(b.time) - Date.parse(a.time));
  // Social posts arrive by the minute and would bury the news, so they only
  // show under their own filter or in the full log.
  const today = new Date().toDateString();
  const stamp = (t) => {
    const x = new Date(t);
    if (isNaN(x)) return '';
    return x.toDateString() === today ? x.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) : x.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  };
  const rows = all.map((n) => {
    const url = webUrl(n.link);
    const mood = n.tone > 0 ? '<em class="tb-tag go">Positive</em>' : n.tone < 0 ? '<em class="tb-tag stop">Negative</em>' : '';
    const who = n.kind === 'social' ? `${n.platform || ''}${n.user ? ` @${n.user}` : ''}` : n.publisher;
    return `<li class="tb-entry" data-kind="${esc(n.kind)}"><time datetime="${esc(n.time)}">${esc(stamp(n.time))}</time><div class="tb-card"><div class="tb-row"><span class="tb-tag">${kinds[n.kind] || 'News'}</span>${mood}</div>
      <p>${url ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(n.title)}</a>` : esc(n.title)}</p>
      <div class="tb-row tb-mono"><span>${esc(who || '')}</span><span>${esc(ago(n.time))}</span></div>${(n.tickers || []).length ? `<div class="tb-ticks">${n.tickers.slice(0, 5).map((t) => `<a href="${tickerUrl(t)}">${esc(t)}</a>`).join('')}</div>` : ''}</div></li>`;
  });
  const next = week.flatMap((w) => [...w.events.map((e) => ({ date: w.date, title: e.title })), ...(w.earnings.length ? [{ date: w.date, title: `Earnings: ${w.earnings.map((e) => e.t).join(', ')}` }] : [])]);
  const plan = `<div class="tb-card tb-plan"><h3>Scheduled this week</h3>${next.length ? `<ul>${next.slice(0, 6).map((e) => `<li><b>${esc(day(e.date))}</b> ${esc(e.title)}</li>`).join('')}</ul>` : '<p>No major events left this week.</p>'}</div>`;
  const chips = ['', 'news', 'analyst', 'social'].map((k) => `<button type="button" data-kind="${k}" aria-pressed="${!k}">${k ? kinds[k] : 'All'}</button>`).join('');
  const down = Object.values(d.feeds || {}).filter((f) => !f.ok).map((f) => f.label);
  return `${head('What is moving the market', '<a href="#/events">Calendar</a>')}${d.brief ? `<div class="tb-card tb-plan"><h3>AI summary of the headlines</h3><p>${esc(d.brief)}</p></div>` : ''}${plan}<div class="tb-chips" role="group" aria-label="Filter the log">${chips}</div><ol class="tb-log">${rows.join('')}</ol><button type="button" class="tb-btn" data-log-more>Show the full log</button>${down.length ? `<p class="tb-note">Not loading right now: ${esc(down.join(', '))}.</p>` : ''}`;
}

// ---------- buzz board ----------
const buzzRow = (r) => `<a class="tb-item" href="${tickerUrl(r.ticker)}"><span class="tb-ico lav" data-ticker="${esc(r.ticker)}">${esc(r.ticker)}</span><span class="tb-mid"><b>${esc(r.name || r.ticker)}</b><small>${esc((r.reasons || []).slice(0, 2).join(', '))}</small></span><span class="tb-end"><b>${num(r.price)}</b><small class="${tone(r.change1d)}">${pct(r.change1d)}</small></span><span class="tb-score ${r.score >= 15 ? 'go' : r.score <= -15 ? 'stop' : ''}">${r.score > 0 ? '+' : ''}${r.score}</span></a>`;
function buzzHtml(b) {
  const tabs = [['positive', 'Bullish'], ['negative', 'Bearish'], ['mostTalked', 'Most talked about']];
  return `${head('What the market is buzzing about', `<span class="tb-mono">Updated ${esc(ago(b.updated))}</span>`)}
    <div class="tb-chips" role="group" aria-label="Pick a board">${tabs.map(([k, l], i) => `<button type="button" data-board="${k}" aria-pressed="${!i}">${l}</button>`).join('')}</div>
    ${tabs.map(([k], i) => `<div class="tb-list tb-board" data-board="${k}"${i ? ' hidden' : ''}>${(b[k] || []).map(buzzRow).join('') || '<div class="tb-card tb-wait">Nothing here right now.</div>'}</div>`).join('')}`;
}

// ---------- insiders and Congress, as transactions ----------
const insiderRow = (r) => `<a class="tb-item" href="${tickerUrl(r.ticker)}"><span class="tb-ico sky" data-ticker="${esc(r.ticker)}">${esc(r.ticker)}</span><span class="tb-mid"><b>${esc(r.issuer || r.ticker)}</b><small>${esc(day(r.last_date))}, ${plural(r.buyers, 'insider')}</small></span><span class="tb-end"><b>${money(r.total_value)}</b><span>${r.csuite ? '<em class="tb-tag go">C-suite</em>' : ''}${r.plan_buys ? '<em class="tb-tag" title="Made under a pre-scheduled trading plan">10b5-1</em>' : ''}</span></span></a>`;
const congressRow = (g) => `<details class="tb-item tb-fold"><summary><span class="tb-ico peach">${esc((g.party || '?')[0].toUpperCase())}</span><span class="tb-mid"><b>${esc(g.member)}</b><small>${esc(day(g.latest))}, ${esc(g.chamber ? g.chamber[0].toUpperCase() + g.chamber.slice(1) : '')}. ${esc(g.tickers.slice(0, 3).join(', '))}${g.tickers.length > 3 ? ` +${g.tickers.length - 3}` : ''}</small></span><span class="tb-end">${g.buys ? `<em class="tb-tag go">${plural(g.buys, 'buy')}</em>` : ''}${g.sells ? `<em class="tb-tag stop">${plural(g.sells, 'sell')}</em>` : ''}</span></summary>
  <ul>${g.items.slice(0, 8).map((t) => `<li><a href="${tickerUrl(t.ticker)}">${esc(t.ticker)}</a><span>${t.type === 'buy' ? 'Buy' : 'Sell'} ${esc(t.amount)}</span><span>${esc(day(t.txDate))}</span></li>`).join('')}</ul>${g.n > 8 ? `<a class="tb-all" href="#/trades/congress">All ${g.n} trades</a>` : ''}</details>`;

const congressHtml = (rows) => {
  const groups = groupCongress(rows);
  return `${head('Congress trades', '<a href="#/trades/congress">View all</a>')}<p class="tb-note">Stock Act disclosures, newest first. Tap a member for their trades.${rows && rows.some((r) => r.older) ? ' Few disclosed in the last 90 days, so older ones are included.' : ''}</p>${groups.length ? listHtml(groups.slice(0, 40).map(congressRow), 7) : '<div class="tb-card tb-wait">The Congress feed is unavailable right now.</div>'}`;
};

// ---------- load ----------
let members = 0; // in the Congress list on screen
drawOverview();
api('/api/quotes?t=VIX')
  .then((d) => {
    facts.vix = (d.items || []).find((i) => i.ticker === 'VIX') || null;
    market = d.market || null;
  })
  .catch(() => (facts.vix = null))
  .finally(drawOverview);

api('/api/breakout')
  .then((d) => {
    facts.setups = d.picks || [];
    $('#setups').innerHTML = `${head('Breakout watch', '<a href="#/winners">Lasting winners</a>')}<p class="tb-note">Signals line up and the price has not run yet. The bar fills as a stock nears its 3 month high.</p><div class="tb-setups">${facts.setups.map(setupCard).join('') || '<div class="tb-card tb-wait">No stock passes the filters right now.</div>'}</div>`;
  })
  .catch((e) => {
    facts.setups = null;
    $('#setups').innerHTML = head('Breakout watch') + failed('breakouts', e);
  })
  .finally(drawOverview);

api('/api/buzz')
  .then((b) => {
    facts.buzz = b;
    const ins = b.insiderBuys || [];
    $('#chart').innerHTML = chartHtml(ins, b.insiderDays);
    $('#buzz').innerHTML = buzzHtml(b);
    $('#insiders').innerHTML = `${head('Insider buying', '<a href="#/trades/insiders">View all</a>')}<p class="tb-note">Open market purchases with their own cash (Form 4 code P). No grants, bonuses or option exercises.</p>${ins.length ? listHtml(ins.map(insiderRow), 7) : '<div class="tb-card tb-wait">No insider buys to show right now.</div>'}`;
    const n = groupCongress(b.congress).length;
    if (n > members || !members) {
      members = n;
      $('#congress').innerHTML = congressHtml(b.congress);
    }
  })
  .catch((e) => {
    facts.buzz = null;
    $('#chart').innerHTML = '';
    $('#buzz').innerHTML = head('What the market is buzzing about') + failed('the buzz board', e);
    $('#insiders').innerHTML = head('Insider buying') + failed('insider buys', e);
    if (!$('#congress .tb-item')) $('#congress').innerHTML = head('Congress trades') + failed('Congress trades', e);
  })
  .finally(drawOverview);

// The longer Congress list, used only when it covers more members than the
// buzz board's shorter one (same rule as the live homepage).
api('/api/congress')
  .then((d) => {
    const n = groupCongress(d.trades).length;
    if (n <= members) return;
    members = n;
    $('#congress').innerHTML = congressHtml(d.trades);
  })
  .catch(() => {});

const weekP = api('/api/events').then((e) => weekCatalysts(e.events || [])).catch(() => []);
api('/api/marketnews')
  .then(async (d) => ($('#log').innerHTML = logHtml(d, await weekP)))
  .catch((e) => ($('#log').innerHTML = head('What is moving the market') + failed('market news', e)));

api('/api/breakout/track')
  .then((t) => ($('#track').innerHTML = trackHtml(t).replace('<h3>Track record</h3>', '')))
  .catch(() => ($('#track').textContent = 'Could not load the track record.'));

mountHomeLists($('#side'));
showVix($('#vixSlot'), api, true);
showBigAlert($('#uoaSlot'), api, true);

// ---------- clicks ----------
const press = (btn) => btn.parentElement.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b === btn)));
$('#app').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.more !== undefined) {
    const open = b.previousElementSibling.classList.toggle('open');
    b.setAttribute('aria-expanded', String(open));
    b.textContent = open ? 'Show fewer' : `Show all ${b.previousElementSibling.children.length}`;
  } else if (b.dataset.logMore !== undefined) {
    const open = $('.tb-log').classList.toggle('open');
    b.textContent = open ? 'Show fewer' : 'Show the full log';
  } else if (b.dataset.board) {
    press(b);
    document.querySelectorAll('.tb-board').forEach((el) => (el.hidden = el.dataset.board !== b.dataset.board));
  } else if (b.dataset.kind !== undefined) {
    press(b);
    $('.tb-log').dataset.only = b.dataset.kind;
  }
});

// Rail and bottom bar: jump to a section without touching the address.
const jumps = [...document.querySelectorAll('[data-go]')];
jumps.forEach((a) =>
  a.addEventListener('click', (e) => {
    e.preventDefault();
    const el = document.getElementById(a.dataset.go);
    const y = a.dataset.go === 'top' ? 0 : el.getBoundingClientRect().top + scrollY - $('header.top').offsetHeight - 16;
    scrollTo({ top: y, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  })
);
const ids = [...new Set(jumps.map((a) => a.dataset.go))];
const mark = () => {
  // Nearest section above the fold line; side by side ones go to the first.
  let cur = 'top';
  let best = -Infinity;
  for (const id of ids) {
    const y = document.getElementById(id).getBoundingClientRect().top;
    if (y <= 180 && y > best) [cur, best] = [id, y];
  }
  jumps.forEach((a) => (a.dataset.go === cur ? a.setAttribute('aria-current', 'true') : a.removeAttribute('aria-current')));
};
addEventListener('scroll', mark, { passive: true });
mark();

// ---------- search ----------
const input = $('#searchInput');
const sug = $('#suggest');
let timer;
const go = (t) => {
  const s = String(t || '').trim().toUpperCase().replace(/^\$/, '');
  if (s) location.hash = tickerUrl(s);
};
$('#fab').addEventListener('click', () => input.focus());
$('#searchForm').addEventListener('submit', (e) => {
  e.preventDefault();
  go(input.value);
});
input.addEventListener('input', () => {
  clearTimeout(timer);
  const q = input.value.trim();
  if (!q) return (sug.hidden = true);
  timer = setTimeout(async () => {
    const items = await api(`/api/search?q=${encodeURIComponent(q)}`).catch(() => []);
    if (input.value.trim() !== q) return;
    sug.innerHTML = items.map((s) => `<li data-t="${esc(s.symbol)}"><b>${esc(s.symbol)}</b><span>${esc(s.name)}</span></li>`).join('');
    sug.hidden = !items.length;
  }, 180);
});
sug.addEventListener('mousedown', (e) => {
  const li = e.target.closest('li');
  if (li) go(li.dataset.t);
});
input.addEventListener('blur', () => setTimeout(() => (sug.hidden = true), 150));
