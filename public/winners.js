// Lasting winners page (#/winners): stocks that keep making the Breakout watch
// or Under the radar list day after day, ranked by staying power. Data from
// /api/winners?list=breakout|radar (src/winners.js). Pure helpers are exported
// for the tests.
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const pct = (v, d = 1) => (v == null || !isFinite(v) ? 'n/a' : `${v > 0 ? '+' : ''}${Number(v).toFixed(d)}%`);
const tone = (v) => (v > 0 ? 'up' : v < 0 ? 'down' : '');
const fmtDay = (d) => (d ? new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }) : '');
const GRADE_CLASS = { A: 'ga', B: 'gb', C: 'gc', D: 'gd' };
const TIER_NOTE = {
  Core: 'On at least 3 of every 4 days lately, with a streak of 10 or more',
  Steady: 'On at least half the days lately, or a streak of 5 or more',
  Emerging: 'Keeps coming back, but not yet on most days',
};
const LISTS = [
  ['breakout', 'Breakout watch'],
  ['radar', 'Under the radar'],
];

// The last 20 list days as small squares, oldest on the left.
export function stripHtml(strip) {
  if (!strip || !strip.length) return '';
  const on = strip.filter(Boolean).length;
  return `<span class="lw-strip" role="img" aria-label="On the list ${on} of the last ${strip.length} days">${strip.map((x) => `<i class="${x ? 'on' : ''}"></i>`).join('')}</span>`;
}

export function trendHtml(t) {
  if (t == null) return '<span class="muted">n/a</span>';
  if (Math.abs(t) < 2) return '<span class="muted" title="Score steady over its last 10 days on the list">Steady</span>';
  return `<span class="${tone(t)}" title="Score change over its last 10 days on the list">${t > 0 ? 'Rising' : 'Fading'} ${t > 0 ? '+' : ''}${Math.round(t)}</span>`;
}

export function winnerCard(w, i, win) {
  const grade = w.grade ? `<span class="lw-grade ${GRADE_CLASS[w.grade] || ''}" title="Latest reliability grade">${esc(w.grade)}</span>` : '';
  const streak = w.streak ? `${w.streak} day${w.streak === 1 ? '' : 's'} in a row` : 'Off today, back recently';
  // Always two lines (value, then "since" date) so every card is the same height.
  const ret = w.ret != null ? `<span class="${tone(w.ret)}">${pct(w.ret)}</span><small class="lw-since muted">since ${esc(fmtDay(w.retFrom))}</small>` : '<span class="muted">n/a</span><small class="lw-since muted">&nbsp;</small>';
  return `<a class="lw-card card" href="#/t/${encodeURIComponent(w.ticker)}">
    <div class="lw-top">
      <span class="lw-rank">${i + 1}</span>
      <div class="lw-id"><b>${esc(w.ticker)}</b><span class="muted">${w.name ? esc(w.name) : '&nbsp;'}</span></div>
      <div class="bo-badges">
        ${grade}
        <div class="lw-sp" title="Staying power out of 100"><b>${w.staying}</b><small>Staying power</small></div>
      </div>
    </div>
    <div class="lw-meter"><i style="width:${Math.max(0, Math.min(100, w.staying))}%"></i></div>
    <div class="lw-tier"><span class="chip lw-t-${esc(w.tier.toLowerCase())}" title="${esc(TIER_NOTE[w.tier] || '')}">${esc(w.tier)}</span><span>${esc(streak)}</span></div>
    ${stripHtml(w.strip)}
    <dl class="lw-kv">
      <div><dt>Last ${win.d5} days</dt><dd>${w.h5} of ${win.d5}</dd></div>
      <div><dt>Last ${win.d20} days</dt><dd>${w.h20} of ${win.d20}</dd></div>
      <div><dt>Last ${win.d60} days</dt><dd>${w.h60} of ${win.d60}</dd></div>
      <div><dt>Score now</dt><dd>${w.score ?? 'n/a'}</dd></div>
      <div><dt>Score trend</dt><dd>${trendHtml(w.trend)}</dd></div>
      <div><dt>Price</dt><dd>${ret}</dd></div>
    </dl>
  </a>`;
}

export function fellOffTable(rows) {
  if (!rows || !rows.length) return '';
  const tr = rows
    .map((r) => `<tr><td><a href="#/t/${encodeURIComponent(r.ticker)}" class="mono">${esc(r.ticker)}</a></td><td class="muted lw-nm">${esc(r.name || '')}</td><td>${r.bestStreak} days</td><td>${r.h20}</td><td>${esc(fmtDay(r.lastSeen))}</td><td class="mono ${tone(r.ret)}">${pct(r.ret)}</td></tr>`)
    .join('');
  return `<h2 class="section">Recently fell off <small class="muted">had a good run, not on the list in the last few days</small></h2>
    <div class="lw-tablewrap"><table class="lw-table"><thead><tr><th>Stock</th><th></th><th>Longest run</th><th>Days of last 20</th><th>Last on list</th><th>Price over the run</th></tr></thead><tbody>${tr}</tbody></table></div>`;
}

export function winnersHtml(d, listName) {
  const win = d.windows || { d5: 0, d20: 0, d60: 0 };
  const need = (d.rules && d.rules.need) || 5;
  const hist = d.days
    ? `${d.days} list day${d.days === 1 ? '' : 's'} on record, ${esc(fmtDay(d.since))} to ${esc(fmtDay(d.latest))}.${d.days < 20 ? ' The history is still short, so the bar to get in is lower for now and the rankings will settle as more days are logged.' : ''}`
    : 'No list days on record yet. The list is logged every weekday it is built, so this fills in from the next build.';
  const intro = `<p class="muted small">${hist} To be ranked, a stock must have been on the ${esc(listName)} list on at least ${need} of the last ${win.d20 || 20} list days and still be on it (seen in the last ${(d.rules && d.rules.activeWithin) || 3} days).</p>`;
  const cards = d.winners && d.winners.length
    ? `<div class="lw-grid">${d.winners.map((w, i) => winnerCard(w, i, win)).join('')}</div>`
    : '<div class="card empty">No stock has stayed on this list long enough yet. Check back after a few more trading days.</div>';
  return `${intro}${cards}${fellOffTable(d.fellOff)}`;
}

const METHOD = `<section class="card lw-method"><h2>How staying power works</h2>
  <p>The Breakout watch and Under the radar lists are rebuilt every hour, so names come and go. This page keeps a record of every weekday each stock was on a list and ranks the ones that keep qualifying. A stock that makes the cut day after day has evidence that holds up, not just one good day of chatter or a single filing.</p>
  <ul>
    <li><b>Days of the last 20 (35 points):</b> how often it made the list over roughly the last month of trading.</li>
    <li><b>Days of the last 60 (20 points):</b> the same over about three months, so long runners rank above new arrivals.</li>
    <li><b>Current streak (25 points):</b> days in a row on the list, full marks at 15.</li>
    <li><b>Score strength (20 points):</b> its average setup score over its last 10 days on the list, from 30 (the cutoff) to 70.</li>
  </ul>
  <p><b>Core</b>: on at least 3 of every 4 days lately with a streak of 10 or more. <b>Steady</b>: on at least half the days, or a streak of 5 or more. <b>Emerging</b>: keeps coming back but not yet on most days. The squares show the last 20 list days, oldest on the left. Score trend compares its latest scores with those from 10 list days ago. Price is the change since the first day in the window it was on the list.</p>
  <p class="muted small">Days before December 2, 2026 were rebuilt from the older list log, which only kept the first and last day of each run, so short gaps inside a run count as days on the list. Staying on a list is not a promise the stock goes up. Research tool only, not financial advice.</p>
</section>`;

export async function renderWinners(app, api) {
  const qs = location.hash.match(/[?&]list=(\w+)/);
  let list = qs && qs[1] === 'radar' ? 'radar' : 'breakout';
  const hero = `<section class="hero"><h1>Lasting winners</h1><p>The stocks that keep making the cut. The daily lists change every hour; these are the names that have stayed on them for days and weeks, ranked by staying power.</p></section>`;
  app.innerHTML = `${hero}<div class="rd-filter lw-tabs" role="tablist">${LISTS.map(([k, l]) => `<button type="button" class="chip${k === list ? ' on' : ''}" data-lw-list="${k}" role="tab" aria-selected="${k === list}">${l}</button>`).join('')}</div><div data-lw-body></div>${METHOD}`;
  const body = app.querySelector('[data-lw-body]');
  const load = async () => {
    body.innerHTML = '<div class="loading"><div class="spinner"></div>Reading the list history…</div>';
    try {
      const d = await api(`/api/winners?list=${list}`);
      body.innerHTML = winnersHtml(d, LISTS.find(([k]) => k === list)[1]);
    } catch (e) {
      body.innerHTML = `<div class="err"><h2>Could not load lasting winners</h2><p class="muted">${esc(e.message)}</p></div>`;
    }
  };
  app.querySelectorAll('[data-lw-list]').forEach((b) =>
    b.addEventListener('click', () => {
      if (b.dataset.lwList === list) return;
      list = b.dataset.lwList;
      app.querySelectorAll('[data-lw-list]').forEach((x) => {
        x.classList.toggle('on', x === b);
        x.setAttribute('aria-selected', String(x === b));
      });
      history.replaceState(null, '', `#/winners${list === 'radar' ? '?list=radar' : ''}`);
      load();
    }),
  );
  load();
}
