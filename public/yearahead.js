// Year-ahead outlook (#/year-ahead, or #/year-ahead/2027 for one edition): what
// the big banks and fund managers expect, where they disagree, what to ignore
// and a short list of ideas. One file per year in public/year-ahead/, listed in
// index.json, written and checked by hand once a year (scripts/yearahead.mjs).
// The site never asks an AI anything here. Every figure on the page opens its
// source. Prices for the scoreboard come from /api/chart.
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const fmtDay = (d) => (d ? new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : '');
const shortDay = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const int = (v) => Math.round(v).toLocaleString('en-US');
const pct = (v, d = 1) => (v == null || !isFinite(v) ? 'n/a' : `${v > 0 ? '+' : ''}${v.toFixed(d)}%`);
const trim = (v, d) => String(+v.toFixed(d));

// near: how close to the middle a desk must be to count as agreeing.
export const METRICS = {
  'spx-target': { fmt: int, near: (m) => m * 0.05, bound: 'within 5% of the middle figure', term: 'S&P 500' },
  'spx-eps-growth': { fmt: (v) => `${trim(v, 1)}%`, near: () => 2, bound: 'within 2 points of the middle figure', term: 'Profit growth' },
  'fed-funds': { fmt: (v) => `${v.toFixed(2)}%`, near: () => 0.25, bound: 'within a quarter point of the middle figure', term: 'Fed rate' },
  us10y: { fmt: (v) => `${v.toFixed(2)}%`, near: () => 0.25, bound: 'within a quarter point of the middle figure', term: '10-year yield' },
};
const FMT = { ...Object.fromEntries(Object.entries(METRICS).map(([k, v]) => [k, v.fmt])), 'spx-eps': (v) => `$${int(v)}`, positioning: (v) => `${trim(v, 2)}%` };
const round = (v) => +v.toFixed(4);

// A range counts as its midpoint.
export const midOf = (c) => (c.value != null ? c.value : c.low != null && c.high != null ? round((c.low + c.high) / 2) : null);
export function statsOf(claims) {
  const x = claims.map(midOf).filter((v) => v != null).sort((a, b) => a - b);
  if (x.length < 3) return null;
  const h = x.length >> 1;
  return { n: x.length, median: round(x.length % 2 ? x[h] : (x[h - 1] + x[h]) / 2), low: x[0], high: x.at(-1) };
}
export function agreementOf(metric, claims) {
  const s = statsOf(claims);
  if (!s) return 'too-few';
  const near = METRICS[metric].near(s.median) + 1e-9;
  const share = claims.filter((c) => Math.abs(midOf(c) - s.median) <= near).length / s.n;
  return share >= 0.75 ? 'tight' : share >= 0.5 ? 'mixed' : 'split';
}
const WORD = { tight: 'Most agree', mixed: 'Mixed', split: 'Split', 'too-few': 'Too few figures' };

export function claimText(c) {
  const f = FMT[c.metric];
  if (!f) return null;
  return c.value != null ? f(c.value) : c.low != null ? `${f(c.low)} to ${f(c.high)}` : null;
}

export function book(d) {
  const by = (list) => new Map(list.map((x) => [x.id, x]));
  const [desks, sources, claims] = [by(d.desks), by(d.sources), by(d.claims)];
  const newer = new Map(d.claims.filter((c) => c.supersedes).map((c) => [c.supersedes, c]));
  const name = (c) => {
    const k = desks.get(c.deskId);
    // Name the desk only when the firm has more than one here.
    return d.desks.filter((x) => x.firm === k.firm && x.kind !== 'survey').length > 1 || k.kind === 'survey' ? `${k.firm} ${k.desk}` : k.firm;
  };
  return { d, desks, sources, claims, newer, name };
}

const claimBtn = (b, id, text) => `<button type="button" class="ya-c" data-claim="${esc(id)}">${esc(text)}</button>`;
const term = (t, text) => `<button type="button" class="ya-term" data-term="${esc(t)}">${esc(text || t)}</button>`;
// Prose with {{claim-id}} where a figure goes, so no figure is ever typed.
const prose = (b, s) => esc(s).replace(/\{\{(.*?)\}\}/g, (m, id) => claimBtn(b, id, claimText(b.claims.get(id)) || b.name(b.claims.get(id))));
const deskBtns = (b, ids, figures) => ids.map((id) => {
  const c = b.claims.get(id);
  const v = figures && claimText(c);
  return `<li>${claimBtn(b, id, b.name(c))}${v ? ` <b>${esc(v)}</b>` : ''}</li>`;
}).join('');

// One dot per desk. Desks at nearly the same figure stack up.
export function dotsHtml(b, m) {
  const s = m.stats;
  const cs = m.claimIds.map((id) => b.claims.get(id)).sort((x, y) => midOf(x) - midOf(y));
  const span = s.high - s.low || 1;
  const cols = 28;
  const height = {};
  const dots = cs.map((c) => {
    const col = Math.round(((midOf(c) - s.low) / span) * cols);
    const row = (height[col] = (height[col] || 0) + 1) - 1;
    return `<i style="left:${((col / cols) * 100).toFixed(2)}%;bottom:${row * 11}px" title="${esc(`${b.name(c)}: ${claimText(c)}`)}"></i>`;
  }).join('');
  const f = METRICS[m.metric].fmt;
  const tall = Math.max(...Object.values(height));
  return `<div class="ya-dots" style="--rows:${tall}" role="img" aria-label="${s.n} desks from ${f(s.low)} to ${f(s.high)}, middle ${f(s.median)}"><span class="ya-mid" style="left:${((Math.round(((s.median - s.low) / span) * cols) / cols) * 100).toFixed(2)}%"></span>${dots}</div><div class="ya-ends"><span>${f(s.low)}</span><span>${f(s.high)}</span></div>`;
}

export function tileHtml(b, m) {
  const M = METRICS[m.metric];
  const t = term(M.term, m.label);
  if (!m.stats) return `<div class="card ya-tile"><h3>${t}</h3><p class="muted">Fewer than three desks gave a figure we can compare.</p></div>`;
  return `<div class="card ya-tile"><h3>${t}</h3><div class="ya-big">${M.fmt(m.stats.median)}</div><div class="ya-tag">${WORD[m.agreement]}</div>
    <p>${esc(m.plain)}</p>${dotsHtml(b, m)}
    <button type="button" class="ya-all" data-metric="${esc(m.metric)}">See all ${m.stats.n} desks</button></div>`;
}

export const REASON = { crowded: 'Crowded', 'one-sided': 'Nobody disagrees', vague: 'Too vague', 'no-catalyst': 'No date to watch' };
const window2 = (a, z) => `${shortDay(a)} to ${fmtDay(z)}`;

export function ideaHtml(b, x) {
  const main = x.instruments[0];
  return `<details class="card ya-idea" data-idea="${esc(x.id)}"><summary>
      <span class="ya-rank">${x.rank}</span>
      <span class="ya-it"><b>${esc(x.title)}</b><span>${esc(x.plain)}</span>
        <span class="ya-meta"><span class="ya-act ${x.direction === 'sell' ? 'sell' : 'buy'}">${x.direction === 'sell' ? 'Sell' : 'Buy'} ${esc(main.ticker)}</span><span>${window2(x.timeframe.from, x.timeframe.to)}</span><span>${x.evidence.supportingFirms} firms for</span><span>${x.againstClaimIds.length} desks against</span></span></span>
      <span class="ya-more" aria-hidden="true"></span></summary>
    <div class="ya-body">
      <div><h4>Why</h4><p>${prose(b, x.thesis)}</p><ul class="ya-desks">${deskBtns(b, x.supportClaimIds)}</ul></div>
      <div><h4>The case against</h4><p>${prose(b, x.bearCase)}</p><ul class="ya-desks">${deskBtns(b, x.againstClaimIds)}</ul></div>
      <dl class="ya-kv">
        <div><dt>What could move it</dt><dd>${esc(x.catalyst.event)}<small>${window2(x.catalyst.from, x.catalyst.to)}</small></dd></div>
        <div><dt>Wrong if</dt><dd>${esc(x.wrongIf.text)}<small>${x.wrongIf.basis === 'claim' ? 'A level a desk gave' : 'Our own level, from recent lows. No desk gave one.'}</small></dd></div>
        <div><dt>How to follow it</dt><dd><a href="#/t/${encodeURIComponent(main.ticker)}">${esc(main.ticker)}</a> ${esc(main.name)}</dd></div>
        <div><dt>Is it crowded?</dt><dd>${x.crowding.sameViewDesks} of ${x.crowding.desksWithAView} desks with a view agree. ${prose(b, x.crowding.ourAngle)}</dd></div>
      </dl></div></details>`;
}

const splitHtml = (b, x) => `<div class="card ya-split"><h3>${esc(x.question)}</h3><p>${prose(b, x.plain)}</p>
  <div class="ya-sides">${x.sides.map((s) => `<div><h4>${esc(s.label)}</h4><ul class="ya-desks">${deskBtns(b, s.claimIds, true)}</ul></div>`).join('')}</div>
  <p class="ya-when"><b>Next clue:</b> ${esc(x.settledBy.event)}, ${fmtDay(x.settledBy.date)}</p></div>`;

const noiseHtml = (b, x) => `<li><div class="ya-nh"><b>${esc(x.theme)}</b><span class="ya-tag">${REASON[x.reason]}</span></div><p>${prose(b, x.plain)}</p><ul class="ya-desks">${deskBtns(b, x.claimIds)}</ul></li>`;

// ---------- scoreboard ----------
const closeOn = (bars, day) => (bars || []).filter((x) => new Date(x.t * 1000).toISOString().slice(0, 10) <= day).at(-1);
const EPS = 1e-9;
// bars: { ticker: daily bars }. Nothing is scored until the old year has closed.
// The start is that last close, read from the prices unless the edition fixes it.
export function scoreOf(d, bars, today) {
  const end = `${d.year}-12-31`;
  const day = today < end ? today : end;
  const at = (t, on) => (closeOn(bars[t], on) || {}).c;
  const start = (today > d.cutoff && (d.startLevel.final ? d.startLevel.value : at('^GSPC', d.cutoff))) || null;
  const live = start != null;
  const now = at('^GSPC', day);
  const claims = new Map(d.claims.map((c) => [c.id, c]));
  const targets = d.calls.filter((c) => c.check === 'auto' && c.rule === 'distance').map((c) => {
    const target = midOf(claims.get(c.from));
    return { from: c.from, target, move: (target / (start ?? d.startLevel.value) - 1) * 100, gap: live && now ? (target / now - 1) * 100 : null };
  }).sort((a, b) => b.target - a.target);
  const ideas = d.ideas.map((x) => {
    const t = x.instruments[0].ticker;
    const change = (k) => {
      const [a, z] = [at(k, d.cutoff), at(k, x.timeframe.to < day ? x.timeframe.to : day)];
      return live && a && z ? (z / a - 1) * 100 : null;
    };
    const ret = change(t);
    const vs = x.benchmark ? change(x.benchmark) : 0;
    const [n, over] = x.wrongIf.series.split('/');
    const den = over && new Map((bars[over] || []).map((q) => [q.t, q.c]));
    const hit = live && (bars[n] || []).find((q) => {
      const on = new Date(q.t * 1000).toISOString().slice(0, 10);
      const v = den ? q.c / den.get(q.t) : q.c;
      return on > d.cutoff && on <= x.timeframe.to && (x.wrongIf.rule === 'below' ? v < x.wrongIf.value - EPS : v > x.wrongIf.value + EPS);
    });
    return { id: x.id, title: x.title, ticker: t, benchmark: x.benchmark, ret, edge: ret == null || vs == null ? null : ret - vs, wrongOn: hit ? new Date(hit.t * 1000).toISOString().slice(0, 10) : null, done: live && today > x.timeframe.to };
  });
  return { live, start, over: today > end, now: now ?? null, targets, ideas };
}

export function scoreHtml(b, s) {
  const { d } = b;
  const intro = s.live
    ? `Forecasts are as we last checked them on ${fmtDay(d.checkedAt)}, and scoring starts from the last close of ${d.year - 1}: ${int(s.start)} for the S&P 500. ${s.now ? `It ${s.over ? `ended ${d.year}` : 'is now'} at ${int(s.now)}.` : ''}`
    : `Scoring starts from the last close of ${d.year - 1}. Until then, this shows how far each target is from ${int(d.startLevel.value)}, the close on ${fmtDay(d.startLevel.date)}.`;
  const status = (x) => (x.ret == null ? 'Not started' : x.wrongOn ? `Proved wrong on ${shortDay(x.wrongOn)}` : x.done ? (x.edge > 0 ? 'Worked' : 'Did not work') : x.edge > 0 ? 'Ahead' : 'Behind');
  return `<div class="card ya-score"><p>${intro}</p>
    <h3>The ideas</h3><div class="tbl-wrap"><table><thead><tr><th>Idea</th><th>Since the start</th><th>Compared with</th><th>So far</th></tr></thead><tbody>${s.ideas.map((x) => `<tr><td><a href="#/t/${esc(x.ticker)}" class="mono">${esc(x.ticker)}</a> ${esc(x.title)}</td><td class="mono">${x.ret == null ? 'n/a' : pct(x.ret)}</td><td>${x.benchmark ? `${x.edge == null ? '' : `${pct(x.edge)} against `}${esc(x.benchmark)}` : 'Its starting price'}</td><td>${status(x)}</td></tr>`).join('')}</tbody></table></div>
    <h3>S&amp;P 500 targets</h3><div class="tbl-wrap"><table><thead><tr><th>Desk</th><th>Target</th><th>From the start</th>${s.live ? `<th>${s.over ? 'Missed by' : 'From today'}</th>` : ''}</tr></thead><tbody>${s.targets.map((x) => `<tr><td>${claimBtn(b, x.from, b.name(b.claims.get(x.from)))}</td><td class="mono">${int(x.target)}</td><td class="mono">${pct(x.move)}</td>${s.live ? `<td class="mono">${pct(x.gap)}</td>` : ''}</tr>`).join('')}</tbody></table></div>
    <p class="muted small">Profit growth, the Fed rate and the 10-year yield are checked by hand at the end of the year. Fund prices leave out dividends and interest, which matters most for the bond idea.</p></div>`;
}

// ---------- the panel every figure opens ----------
const GRADE = { A: 'The firm said it itself', B: 'Reported by a news organization' };
export function claimPanel(b, id) {
  const c = b.claims.get(id);
  const s = b.sources.get(c.sourceId);
  const old = c.supersedes && b.claims.get(c.supersedes);
  const next = b.newer.get(id);
  const v = claimText(c);
  const k = b.desks.get(c.deskId);
  return `<h3 id="yaPanelT">${esc(k.firm)}</h3><p class="muted">${esc(k.desk)}, ${esc(k.kind)}</p>${v ? `<div class="ya-big">${esc(v)}</div>` : ''}
    <p>${esc(c.says)}</p>
    ${old ? `<p><b>Before:</b> ${esc(claimText(old))}, ${fmtDay(old.madeAt)}</p>` : ''}${next ? `<p><b>Replaced:</b> now ${esc(claimText(next))}</p>` : ''}
    <dl class="ya-kv"><div><dt>Date</dt><dd>${fmtDay(c.madeAt)}</dd></div><div><dt>Source</dt><dd>${GRADE[s.grade]}</dd></div></dl>
    <a class="ya-src" href="${esc(s.url)}" target="_blank" rel="noopener noreferrer">${esc(s.title)}<small>${esc(s.publisher)}</small></a>
    <p class="muted small">In our own words. The exact wording is at the link.</p>`;
}
export function metricPanel(b, metric) {
  const m = b.d.consensus.find((x) => x.metric === metric);
  const M = METRICS[metric];
  const cs = m.claimIds.map((id) => b.claims.get(id)).sort((x, y) => midOf(y) - midOf(x));
  return `<h3 id="yaPanelT">${esc(m.label)}</h3><p>${esc(m.plain)}</p><p><b>${WORD[m.agreement]}.</b> ${cs.filter((c) => Math.abs(midOf(c) - m.stats.median) <= M.near(m.stats.median) + EPS).length} of ${m.stats.n} desks are ${M.bound}, ${M.fmt(m.stats.median)}.</p>
    <ul class="ya-list">${cs.map((c) => `<li>${claimBtn(b, c.id, b.name(c))}<b>${esc(claimText(c))}</b></li>`).join('')}</ul>`;
}
export function termPanel(b, t) {
  const g = b.d.glossary.find((x) => x.term === t);
  return `<h3 id="yaPanelT">${esc(t)}</h3><p>${esc(g ? g.plain : '')}</p>`;
}

export function pageHtml(d, editions) {
  const b = book(d);
  const live = d.claims.filter((c) => !b.newer.has(c.id));
  const used = new Set(live.map((c) => c.deskId));
  const desks = d.desks.filter((k) => used.has(k.id) && !['survey', 'news'].includes(k.kind));
  const own = live.filter((c) => b.sources.get(c.sourceId).grade === 'A').length;
  const years = editions.length > 1 ? `<label class="ya-year">Edition <select data-ya-year>${editions.map((x) => `<option${x.year === d.year ? ' selected' : ''}>${x.year}</option>`).join('')}</select></label>` : '';
  const srcs = d.sources.filter((s) => d.claims.some((c) => c.sourceId === s.id)).sort((x, y) => x.grade.localeCompare(y.grade) || x.publisher.localeCompare(y.publisher));
  return `<section class="hero"><h1>${d.year} year-ahead outlook</h1><p>What the big banks and fund managers expect from ${d.year}, where they disagree, and which ideas hold up when you check them.</p>
      <p class="ya-facts"><span>${desks.length} desks at ${new Set(desks.map((k) => k.firm)).size} firms</span><span>Checked ${fmtDay(d.checkedAt)}</span><span>${Math.round((own / live.length) * 100)}% straight from the firms</span>${years}</p></section>
    ${d.status === 'draft' ? `<div class="ya-draft"><b>Draft.</b> This edition is still being reviewed and may change.</div>` : ''}
    <div class="ya-warn"><b>Forecasts miss, often by a lot.</b> ${prose(b, d.trackRecord.plain)} ${claimBtn(b, d.trackRecord.claimId, 'See the source')}</div>
    <h2 class="section">Consensus <small class="muted">what most desks expect. The big number is the ${term('Middle figure', 'middle figure')}, and each dot is one ${term('Desk', 'desk')}</small></h2>
    <div class="ya-tiles">${d.consensus.map((m) => tileHtml(b, m)).join('')}</div>
    <div class="card ya-sect"><h3>Favorite parts of the market</h3><ul>${d.sectors.map((s) => `<li><b>${esc(s.name)}</b><span>${s.claimIds.length} desks</span><ul class="ya-desks">${deskBtns(b, s.claimIds)}</ul></li>`).join('')}</ul></div>
    <h2 class="section">Shortlist <small class="muted">${d.ideas.length} idea${d.ideas.length === 1 ? '' : 's'} passed all five tests. That means well supported, not sure to work</small></h2>
    <div class="ya-ideas">${d.ideas.map((x) => ideaHtml(b, x)).join('')}</div>
    <h2 class="section">Where they disagree <small class="muted">the questions that will decide the year</small></h2>
    <div class="ya-splits">${d.dispersion.map((x) => splitHtml(b, x)).join('')}</div>
    <h2 class="section">What to ignore <small class="muted">popular themes that did not make the list</small></h2>
    <div class="card"><ul class="ya-noise">${d.noise.map((x) => noiseHtml(b, x)).join('')}</ul></div>
    <h2 class="section">Scoreboard <small class="muted">who turns out to be right</small></h2>
    <div data-ya-score></div>
    <h2 class="section">Sources <small class="muted">${srcs.length} reports and articles</small></h2>
    <div class="card"><ul class="ya-srcs">${srcs.map((s) => `<li><a href="${esc(s.url)}" target="_blank" rel="noopener noreferrer">${esc(s.title)}</a><span class="muted">${esc(s.publisher)}, ${fmtDay(s.publishedAt)}. ${GRADE[s.grade]}.</span></li>`).join('')}</ul></div>
    <h2 class="section">How this page works</h2>
    <div class="card ya-how"><p>Once a year we read the public outlooks of banks and fund managers. Each figure is matched to the sentence it came from by a program, then read a second time. If a firm changes its mind, only its newest figure counts. Blogs and roundup sites are never used for a figure.</p>
      <p><b>An idea makes the shortlist only if it passes five tests:</b></p><ol><li>At least three different firms support it.</li><li>At least one named desk argues against it.</li><li>Something with a date could move it.</li><li>You can follow it with one ticker, and there is a price that would prove it wrong.</li><li>It is not ${term('Crowded', 'crowded')}: no more than two in three desks with a view agree.</li></ol>
      <p class="muted small">We read what firms publish for free, so their full client reports may say more. Research only, not financial advice.</p></div>
    <dialog class="ya-panel" aria-labelledby="yaPanelT"><button type="button" class="ya-x" data-ya-close aria-label="Close">&times;</button><div data-ya-panel></div></dialog>`;
}

export async function renderYearAhead(app, api) {
  app.innerHTML = '<div class="loading"><div class="spinner"></div>Loading the outlook…</div>';
  const mine = () => /^#\/year-ahead\b/.test(location.hash);
  let d;
  let editions;
  try {
    ({ editions } = await api('/year-ahead/index.json'));
    const asked = +(location.hash.match(/^#\/year-ahead\/(\d{4})/) || [])[1];
    const pick = editions.find((x) => x.year === asked) || editions[0];
    d = await api(`/year-ahead/${pick.year}.json`);
  } catch (e) {
    if (mine()) app.innerHTML = `<div class="err"><h2>Could not load the outlook</h2><p class="muted">${esc(e.message)}</p></div>`;
    return;
  }
  if (!mine()) return;
  app.innerHTML = pageHtml(d, editions);
  const b = book(d);
  const dlg = app.querySelector('.ya-panel');
  const panel = app.querySelector('[data-ya-panel]');
  // One listener on this edition's own nodes, so nothing piles up between visits.
  [...app.children].forEach((n) => n.addEventListener('click', (ev) => {
    const t = ev.target.closest('[data-claim], [data-metric], [data-term], [data-ya-close]');
    if (!t) { if (ev.target === dlg) dlg.close(); return; }
    ev.preventDefault();
    if (t.dataset.yaClose != null) return dlg.close();
    panel.innerHTML = t.dataset.claim ? claimPanel(b, t.dataset.claim) : t.dataset.metric ? metricPanel(b, t.dataset.metric) : termPanel(b, t.dataset.term);
    if (!dlg.open) dlg.showModal();
    dlg.scrollTop = 0;
  }));
  const sel = app.querySelector('[data-ya-year]');
  if (sel) sel.addEventListener('change', () => { location.hash = `#/year-ahead/${sel.value}`; });
  const box = app.querySelector('[data-ya-score]');
  const today = new Date().toISOString().slice(0, 10);
  const paint = (bars) => { if (box.isConnected) box.innerHTML = scoreHtml(b, scoreOf(d, bars, today)); };
  paint({});
  if (today <= d.cutoff) return;
  const need = [...new Set(['^GSPC', ...d.ideas.flatMap((x) => [x.instruments[0].ticker, x.benchmark, ...x.wrongIf.series.split('/')])].filter(Boolean))];
  const bars = {};
  const to = today < `${d.year}-12-31` ? '' : `&to=${d.year}-12-31`;
  await Promise.all(need.map((t) => api(`/api/chart/${encodeURIComponent(t)}?range=custom&from=${d.year - 1}-11-01${to}`).then((c) => { bars[t] = c.bars; }).catch(() => {})));
  paint(bars);
}
