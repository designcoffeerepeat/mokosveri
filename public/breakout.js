// Breakout watch: panels at the top of the home page (six, then Show more), each a stock whose
// insider, Congress, social and news signals line up while the price has not
// run yet, each with a reliability grade and the evidence behind it, plus a
// track record of past picks against SPY. Data from /api/breakout. Pure helpers are exported for the tests.
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const num = (v, d = 2) => (v == null || !isFinite(v) ? 'n/a' : Number(v).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }));
const pct = (v, d = 1) => (v == null || !isFinite(v) ? 'n/a' : `${v > 0 ? '+' : ''}${Number(v).toFixed(d)}%`);
const tone = (v) => (v > 0 ? 'up' : v < 0 ? 'down' : '');
const ago = (iso) => {
  const m = Math.round((Date.now() - new Date(iso)) / 60000);
  if (!isFinite(m)) return '';
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  return `${Math.round(m / 60)} hr ago`;
};

const PARTS = [
  ['insider', 'Insiders', 35],
  ['chart', 'Chart', 25],
  ['congress', 'Congress', 15],
  ['social', 'Social', 15],
  ['news', 'News', 10],
];

// Three month price line with a dashed line at the breakout level.
export function sparkWithTrigger(values, trigger, w = 260, h = 56) {
  const v = (values || []).filter((x) => x != null && isFinite(x));
  if (v.length < 2) return '';
  const lo = Math.min(...v, trigger || Infinity);
  const hi = Math.max(...v, trigger || -Infinity);
  const rng = hi - lo || 1;
  const y = (x) => (h - 3 - ((x - lo) / rng) * (h - 6)).toFixed(1);
  const pts = v.map((x, i) => `${((i / (v.length - 1)) * w).toFixed(1)},${y(x)}`).join(' ');
  const line = trigger ? `<line x1="0" x2="${w}" y1="${y(trigger)}" y2="${y(trigger)}" class="bo-trig"/>` : '';
  return `<svg class="bo-spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true">${line}<polyline points="${pts}" fill="none" stroke="var(--up)" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke"/></svg>`;
}

const GRADE_CLASS = { A: 'ga', B: 'gb', C: 'gc', D: 'gd' };
const mark = (ok) => (ok === true ? '<b class="bo-ok" aria-label="for">✓</b>' : ok === false ? '<b class="bo-no" aria-label="against">✗</b>' : '<b class="bo-na" aria-label="unclear">?</b>');
const fmtDay = (d) => (d ? new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }) : '');

// Since it first made the list: the stock against SPY over the same stretch.
export function onListLine(o) {
  if (!o) return '';
  if (o.days <= 1 || o.ret == null) return '<div class="bo-onlist muted">New to the list today</div>';
  const vs = o.spy != null ? `, SPY ${pct(o.spy)}` : '';
  return `<div class="bo-onlist">On the list ${o.days} trading day${o.days === 1 ? '' : 's'} (since ${esc(fmtDay(o.since))}): <span class="${tone(o.ret)}">${pct(o.ret)}</span>${esc(vs)}</div>`;
}

// Reliability grade badge and its evidence list (shared with Under the radar).
export const gradeBadge = (rel) =>
  rel ? `<div class="bo-grade ${GRADE_CLASS[rel.grade] || ''}" title="Reliability grade from the checks below"><b>${esc(rel.grade)}</b><small>${esc(rel.label)}</small></div>` : '';
export const evidenceHtml = (rel) =>
  rel && rel.checks && rel.checks.length
    ? `<div class="bo-ev"><div class="bo-ev-h">Is the breakout real?</div><ul>${rel.checks.map((c) => `<li>${mark(c.ok)}<span>${esc(c.text)}</span></li>`).join('')}</ul></div>`
    : '';

export function pickCard(p, i) {
  const bars = PARTS.filter(([k]) => p.breakdown && p.breakdown[k] > 0)
    .map(([k, label, max]) => `<span class="bo-part" title="${esc(label)}: ${p.breakdown[k]} of ${max}"><i style="width:${Math.round((p.breakdown[k] / max) * 100)}%"></i>${esc(label)}</span>`)
    .join('');
  const tags = (p.tags || []).map((t) => `<span class="chip ins">${esc(t)}</span>`).join('');
  const cats = (p.catalysts || []).length ? `<div class="bo-cat muted">In the news: ${esc(p.catalysts.join(', '))}</div>` : '';
  const rel = p.reliability;
  const grade = gradeBadge(rel);
  const checks = evidenceHtml(rel);
  return `<a class="bo-card card" href="#/t/${encodeURIComponent(p.ticker)}">
    <div class="bo-top">
      <span class="bo-rank">${i + 1}</span>
      <div class="bo-id"><div class="bo-tk">${esc(p.ticker)}</div><div class="bo-nm">${esc(p.name || '')}</div></div>
      <div class="bo-badges">
        ${grade}
        <div class="bo-score" title="Setup score out of 100: how much is lining up"><b>${p.score}</b><small>${esc(p.label)}</small></div>
      </div>
    </div>
    <div class="bo-px"><span class="mono">${num(p.price)}</span><span class="${tone(p.change1d)} mono">${pct(p.change1d)}</span><span class="muted">today</span></div>
    ${sparkWithTrigger(p.spark, p.trigger)}
    <div class="bo-stats">
      <div><small>1 month</small><span class="${tone(p.ret1m)}">${pct(p.ret1m)}</span></div>
      <div><small>3 months</small><span class="${tone(p.ret3m)}">${pct(p.ret3m)}</span></div>
      <div><small>Breaks out over</small><span>${num(p.trigger)}${p.toTrigger != null && p.toTrigger > 0 ? ` <em class="muted">${pct(p.toTrigger)}</em>` : ''}</span></div>
    </div>
    ${onListLine(p.onList)}
    <div class="chips bo-tags">${tags}</div>
    <ul class="bo-why">${(p.reasons || []).slice(0, 3).map((r) => `<li>${esc(r)}</li>`).join('')}</ul>
    ${cats}
    ${checks}
    <div class="bo-parts">${bars}</div>
  </a>`;
}

const when = (iso) => {
  const d = new Date(iso);
  if (isNaN(d)) return '';
  return d.toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
};

export function breakoutHtml(d, shown = 6) {
  const picks = (d && d.picks) || [];
  const rules = (d && d.rules) || {};
  const left = d && d.leftOff ? d.leftOff.weak + d.leftOff.lowScore : 0;
  const count = picks.length ? `${picks.length} stock${picks.length === 1 ? '' : 's'} qualify right now` : 'Nothing qualifies right now';
  const upd = d && d.updated ? ` Last rebuilt ${esc(when(d.updated))} (${ago(d.updated)}); it rebuilds every hour, including nights and weekends, so the list can change during the day.` : '';
  const head = `<div class="bo-head"><h2>Breakout watch</h2><p class="muted">Stocks where insider buying, Congress trades, social chatter and the chart line up, and that have not run ${rules.maxRunPct || 20}% or more in the last 1 to 3 months. ${count}: each needs a setup score of ${rules.minScore || 30} or more and a reliability grade above D, sorted by grade.${left ? ` ${left} other candidate${left === 1 ? ' was' : 's were'} left off for a weak grade or score.` : ''}${upd} Dashed line: the 3 month high to clear.</p></div>`;
  const track = '<div class="bo-track" data-bo-track></div>';
  const winners = '<div class="lw-below"><a class="lw-link" href="#/outlook?src=breakout">See what could happen next to these stocks</a><a class="lw-link" href="#/winners">See the lasting winners: names that stay on this list for days and weeks</a><a class="lw-link" href="#/breakout-watchlist">See the Breakout watchlist: a pretend $10,000 that buys and sells this list</a></div>';
  if (!picks.length) return `${head}<div class="card empty">No stock passes the filters right now. The list rebuilds every hour.</div>${winners}${track}`;
  const more = picks.length > shown ? `<button type="button" class="bo-more" data-bo-more>Show ${picks.length - shown} more</button>` : '';
  return `${head}<div class="bo-grid">${picks.slice(0, shown).map(pickCard).join('')}</div>${more}${winners}${track}`;
}

const avgLine = (h, label) => {
  if (!h || !h.n) return `<div class="bo-tr-cell"><small>${label}</small><span class="muted">No results yet</span></div>`;
  return `<div class="bo-tr-cell"><small>${label} (${h.n} pick${h.n === 1 ? '' : 's'})</small><span><b class="${tone(h.excess)}">${pct(h.excess)}</b> vs SPY on average</span><span class="muted">Picks ${pct(h.avg)}, SPY ${pct(h.spy)}. Beat SPY ${h.beat} of ${h.n} times, median ${pct(h.medianExcess)}</span></div>`;
};

// Track record of past picks (from /api/breakout/track).
export function trackHtml(t) {
  const title = '<h3>Track record</h3>';
  if (!t || !t.picks) {
    return `${title}<p class="muted">Logging started with this version. Every stock that makes the list is recorded with its price and SPY's, then checked 5 and 20 trading days later. Results appear here after the first week; until about ${(t && t.minSample) || 30} picks have played out, treat the grades as untested.</p>`;
  }
  const n = Math.max(t.h5 ? t.h5.n : 0, t.h20 ? t.h20.n : 0);
  const min = t.minSample || 30;
  const verdict = n < min
    ? `<p class="bo-tr-note">Too early to call: ${n} pick${n === 1 ? ' has' : 's have'} a result so far. Under ${min}, a few lucky or unlucky names swing the averages, so do not read much into them yet.</p>`
    : t.h20 && t.h20.n >= min
      ? `<p class="bo-tr-note">${t.h20.excess > 0 && t.h20.beat / t.h20.n > 0.5 ? 'So far the list has beaten SPY over 20 trading days.' : 'So far the list has not beaten SPY over 20 trading days. Weigh the picks accordingly.'}</p>`
      : '';
  const g = t.byGrade || {};
  const gs = g.strong && g.weak ? (g.strong.h20.n && g.weak.h20.n ? ['h20', '20 days'] : ['h5', '5 days']) : null;
  const grades = gs && g.strong[gs[0]].n && g.weak[gs[0]].n
    ? `<p class="muted bo-tr-g">Does the grade mean anything? After ${gs[1]}: A and B picks ${pct(g.strong[gs[0]].excess)} vs SPY (${g.strong[gs[0]].n}), C and D picks ${pct(g.weak[gs[0]].excess)} (${g.weak[gs[0]].n}).${Math.min(g.strong[gs[0]].n, g.weak[gs[0]].n) < min ? ' Both groups are still small.' : ''}</p>`
    : '';
  const broke = t.brokeOut && t.brokeOut.n ? `<div class="bo-tr-cell"><small>Actually broke out (${t.brokeOut.n})</small><span><b>${t.brokeOut.yes} of ${t.brokeOut.n}</b> closed above their line within 20 days</span></div>` : '';
  const rows = (t.recent || []).map((r) => `<tr><td class="mono">${esc(r.ticker)}</td><td>${esc(fmtDay(r.day))}</td><td>${esc(r.grade || '')}</td><td class="mono ${tone(r.r5 - r.s5)}">${pct(r.r5)} <span class="muted">/ ${pct(r.s5)}</span></td><td class="mono ${r.r20 == null ? '' : tone(r.r20 - r.s20)}">${r.r20 == null ? '<span class="muted">pending</span>' : `${pct(r.r20)} <span class="muted">/ ${pct(r.s20)}</span>`}</td></tr>`).join('');
  const table = rows ? `<div class="bo-tr-wrap"><table class="bo-tr-table"><thead><tr><th>Pick</th><th>Picked</th><th>Grade</th><th>5 days / SPY</th><th>20 days / SPY</th></tr></thead><tbody>${rows}</tbody></table></div>` : '';
  return `${title}<p class="muted">${t.picks} pick${t.picks === 1 ? '' : 's'} logged since ${esc(fmtDay(t.since))}, ${t.active} on the list now, ${t.waiting} waiting for their first 5 day result. Each is measured from the price when it first made the list.</p>
    ${verdict}<div class="bo-tr-grid">${avgLine(t.h5, 'After 5 trading days')}${avgLine(t.h20, 'After 20 trading days')}${broke}</div>${grades}${table}`;
}

export async function mountBreakout(el) {
  el.innerHTML = `<div class="bo-head"><h2>Breakout watch</h2><p class="muted">Scanning insider filings, Congress trades, social buzz and charts…</p></div><div class="bo-grid">${'<div class="bo-card card bo-ghost"></div>'.repeat(6)}</div>`;
  let d;
  try {
    const r = await fetch('/api/breakout');
    d = await r.json();
    if (!r.ok) throw new Error(d.error || `Request failed (${r.status})`);
  } catch (e) {
    el.innerHTML = `<div class="bo-head"><h2>Breakout watch</h2></div><div class="card empty">Could not load breakout picks: ${esc(e.message)}</div>`;
    return;
  }
  let shown = 6;
  const paint = () => {
    el.innerHTML = breakoutHtml(d, shown);
    const btn = el.querySelector('[data-bo-more]');
    if (btn) btn.addEventListener('click', () => {
      shown += 6;
      const trackEl = el.querySelector('[data-bo-track]');
      const keep = trackEl ? trackEl.innerHTML : '';
      paint();
      const t2 = el.querySelector('[data-bo-track]');
      if (t2) t2.innerHTML = keep;
    });
  };
  paint();
  const tEl = () => el.querySelector('[data-bo-track]');
  try {
    const r = await fetch('/api/breakout/track');
    const t = await r.json();
    if (tEl()) tEl().innerHTML = trackHtml(r.ok ? t : null);
  } catch {
    if (tEl()) tEl().innerHTML = trackHtml(null);
  }
}
