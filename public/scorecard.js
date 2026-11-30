// Congress scorecard tab (#/trades/scorecard): one row per member with their
// total return on disclosed buys, the same buys made on the disclosure dates
// (delay-adjusted), the S&P 500 over the same dates and a 1 to 5 copyability
// score. A row expands to the reasons, the last 12 months and open positions.
// Pure helpers are exported for the offline tests.
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const money = (v) => {
  if (v == null || !isFinite(v)) return '';
  const a = Math.abs(v);
  if (a >= 1e9) return `$${(v / 1e9).toFixed(1)}B`;
  if (a >= 1e6) return `$${(v / 1e6).toFixed(a >= 1e7 ? 0 : 1)}M`;
  if (a >= 1e3) return `$${(v / 1e3).toFixed(0)}K`;
  return `$${Math.round(v)}`;
};
const cap = (s) => (s ? String(s).charAt(0).toUpperCase() + String(s).slice(1).toLowerCase() : '');
const shortDate = (d) => (d ? new Date(d.slice(0, 10) + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '');
export const pctFmt = (x) => (x == null || !isFinite(x) ? '' : `${x > 0 ? '+' : ''}${x.toFixed(1)}%`);
const signCls = (x) => (x == null ? '' : x > 0 ? 'up' : x < 0 ? 'down' : '');
const pctCell = (x) => `<span class="${signCls(x)}">${pctFmt(x)}</span>`;

export const badge = (m) =>
  m.score ? `<span class="sc-badge s${m.score}" title="${esc(m.label)}"><b>${m.score}/5</b> ${esc(m.label)}</span>` : '<span class="sc-badge none">Too few trades</span>';

// Window values: '3y' or '1y'.
const W = (m, win) => (win === '1y' ? m.y1 : m.y3) || null;
const gapOf = (s) => (s && s.roi != null && s.roiD != null ? s.roiD - s.roi : null);

// [key, label, class, sort value, cell]
export const COLS = [
  ['member', 'Member', '', (m) => m.member.toLowerCase(), (m) => `<span class="gp-caret" aria-hidden="true"></span><b class="gp-name">${esc(m.member)}</b><div class="muted tr-sub">${esc([cap(m.chamber), cap(m.party)].filter(Boolean).join(' · '))}</div>`],
  ['score', 'Copyability', '', (m) => (m.score || 0) * 1e4 + ((m.y3 && m.y3.roiD) || 0), badge],
  ['roi', 'Total return', 'num', (m, w) => (W(m, w) ? W(m, w).roi ?? -1e9 : -1e9), (m, w) => pctCell(W(m, w) && W(m, w).roi)],
  ['roiD', 'Delay-adjusted', 'num', (m, w) => (W(m, w) ? W(m, w).roiD ?? -1e9 : -1e9), (m, w) => pctCell(W(m, w) && W(m, w).roiD)],
  ['spyD', 'S&P 500, same dates', 'num', (m, w) => (W(m, w) ? W(m, w).spyD ?? -1e9 : -1e9), (m, w) => `<span class="muted">${pctFmt(W(m, w) && W(m, w).spyD)}</span>`],
  ['gap', 'Delay effect', 'num', (m, w) => gapOf(W(m, w)) ?? -1e9, (m, w) => pctCell(gapOf(W(m, w)) == null ? null : Math.round(gapOf(W(m, w)) * 10) / 10).replace('%', ' pts')],
  ['openValue', 'Est. holdings', 'num', (m) => (m.y3 ? m.y3.openValue : 0), (m) => money(m.y3 && m.y3.openValue)],
  ['buys', 'Buys', 'num', (m, w) => (W(m, w) ? W(m, w).buys : 0), (m, w) => (W(m, w) ? W(m, w).buys : '')],
  ['delay', 'Avg delay', 'num', (m) => (m.y3 ? m.y3.delay : 0), (m) => (m.y3 && m.y3.delay != null ? `${Math.round(m.y3.delay)}d` : '')],
];

export const freshState = () => ({ q: '', chamber: 'all', party: 'all', beats: false, big: false, good: false, win: '3y', sort: 'score', asc: false });

// Filters from the guide: beats the S&P after the delay, $1M+ in holdings, score 4+.
export function filterMembers(list, st) {
  const q = (st.q || '').trim().toLowerCase();
  return (list || []).filter((m) => {
    const s = W(m, st.win);
    if (q && !q.split(/\s+/).every((w) => [m.member, ...(m.holdings || []).map((h) => h.ticker)].join(' ').toLowerCase().includes(w))) return false;
    if (st.chamber !== 'all' && cap(m.chamber) !== st.chamber) return false;
    if (st.party !== 'all' && cap(m.party).charAt(0) !== st.party) return false;
    if (st.beats && !(s && s.roiD != null && s.spyD != null && s.roiD > s.spyD)) return false;
    if (st.big && !(m.y3 && m.y3.openValue >= 1e6)) return false;
    if (st.good && !(m.score >= 4)) return false;
    if (st.win === '1y' && !s) return false;
    return true;
  });
}

export function sortMembers(list, key, asc, win) {
  const col = COLS.find((c) => c[0] === key) || COLS[1];
  return [...list].sort((a, b) => {
    const x = col[3](a, win);
    const y = col[3](b, win);
    const c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y));
    return asc ? c : -c;
  });
}

const winRow = (label, s) =>
  s
    ? `<tr><td>${label}</td><td class="num">${s.buys}</td><td class="num">${pctCell(s.roi)}</td><td class="num">${pctCell(s.roiD)}</td><td class="num">${pctFmt(s.spy)}</td><td class="num">${pctFmt(s.spyD)}</td><td class="num">${s.sameday || 0}</td></tr>`
    : `<tr><td>${label}</td><td colspan="6" class="muted">No scored buys</td></tr>`;

function detailHtml(m, years) {
  const holds = (m.holdings || []).length
    ? `<div class="sc-holds"><span class="small muted">Largest open positions (est.)</span><span class="gp-ticks">${m.holdings
        .map((h) => `<a class="chip mono" href="#/t/${encodeURIComponent(h.ticker)}" title="${esc(money(h.value))}">${esc(h.ticker)} <span class="muted">${esc(money(h.value))}</span></a>`)
        .join('')}</span></div>`
    : '';
  return `<div class="sc-detail">
    <ul class="sc-why">${(m.why || []).map((w) => `<li>${esc(w)}</li>`).join('')}</ul>
    <table class="gp-sub"><thead><tr><th>Buys made in</th><th class="num">Buys</th><th class="num">Total</th><th class="num">Delay-adjusted</th><th class="num">S&amp;P, trade dates</th><th class="num">S&amp;P, disclosure dates</th><th class="num">Same-day round trips</th></tr></thead>
    <tbody>${winRow(`Last ${years} years`, m.y3)}${winRow('Last 12 months', m.y1)}</tbody></table>
    ${holds}
    <a class="sc-link small" href="#/trades/congress" data-member="${esc(m.member)}">See their recent trades</a>
  </div>`;
}

export function tableHtml(list, st, open = new Set(), years = 3) {
  if (!list.length) return '<div class="empty">No members match these filters.</div>';
  const th = COLS.map(([k, l, c]) => {
    const on = st.sort === k;
    return `<th class="${c}" aria-sort="${on ? (st.asc ? 'ascending' : 'descending') : 'none'}"><button type="button" class="dv-th${on ? ' on' : ''}" data-sort="${k}">${esc(l)}${on ? (st.asc ? ' ▲' : ' ▼') : ''}</button></th>`;
  }).join('');
  const body = list
    .map((m) => {
      const o = open.has(m.key);
      return `<tbody class="gp"><tr class="gp-row${o ? ' open' : ''}" data-g="${esc(m.key)}" tabindex="0" aria-expanded="${o}">${COLS.map(([, , c, , cell]) => `<td class="${c}">${cell(m, st.win)}</td>`).join('')}</tr><tr class="gp-detail"${o ? '' : ' hidden'}><td colspan="${COLS.length}">${detailHtml(m, years)}</td></tr></tbody>`;
    })
    .join('');
  return `<table class="tr-tbl gp-tbl sc-tbl"><thead><tr>${th}</tr></thead>${body}</table>`;
}

export function coverageNote(d) {
  const c = d.coverage || {};
  const parts = [`Built from ${Number(c.trades || 0).toLocaleString('en-US')} disclosed trades by ${c.members || 0} members since ${shortDate(c.oldest)}`];
  if (!c.backfillDone) parts.push(`older trades are still being loaded a few pages at a time (back to ${shortDate(c.backfilledTo) || 'the newest pages'} so far)`);
  if (c.waiting) parts.push(`${Number(c.waiting).toLocaleString('en-US')} trades are waiting for prices`);
  return parts.join('; ') + '.';
}

// Out of sample check: does a good score a year ago pick better buys since?
export const MIN_CHECK_BUYS = 30;
export function verdict(check) {
  const b = Object.fromEntries(((check && check.buckets) || []).map((x) => [x.key, x]));
  const hi = b.high;
  const lo = b.low;
  if (!hi || !lo || hi.buys < MIN_CHECK_BUYS || lo.buys < MIN_CHECK_BUYS || hi.excess == null || lo.excess == null)
    return { ok: null, text: `Not enough trades yet to judge. This needs at least ${MIN_CHECK_BUYS} later buys from both the high and low scorers, which comes once the full history has loaded.` };
  const d = hi.excess - lo.excess;
  if (d > 0 && hi.excess > 0)
    return { ok: true, text: `So far the score has held up: buys disclosed since then by members who scored 4 or 5 beat the S&P by ${hi.excess.toFixed(1)} points, ${d.toFixed(1)} points better than members who scored 1 or 2.` };
  if (d > 0)
    return { ok: null, text: `Mixed: high scorers did ${d.toFixed(1)} points better than low scorers on later buys, but still trailed the S&P (${hi.excess.toFixed(1)} points). Copying them would not have beaten an index fund.` };
  return { ok: false, text: `The score has not held up: since then, high scorers' buys did ${Math.abs(d).toFixed(1)} points worse against the S&P than low scorers'. Treat it as a description of the past, not a signal.` };
}

export function checkHtml(check) {
  if (!check) return '';
  const v = verdict(check);
  const rows = (check.buckets || [])
    .map((b) => `<tr${b.key === 'all' ? ' class="muted"' : ''}><td>${esc(b.label)}</td><td class="num">${b.members}</td><td class="num">${b.buys}</td><td class="num">${pctCell(b.ret)}</td><td class="num">${pctFmt(b.spy)}</td><td class="num">${pctCell(b.excess).replace('%', ' pts')}</td><td class="num">${b.hitRate == null ? '' : `${b.hitRate}%`}</td></tr>`)
    .join('');
  return `<section class="card sc-check"><h3>Does the score work?</h3>
    <p class="small muted">Members were scored using only trades that were closed and public by ${esc(shortDate(check.cutoff))} (${check.scoredThen} members had a score then). Below is how their buys disclosed after that date did if bought on the disclosure date, against the S&amp;P 500 over the same dates. None of these later trades went into the score, so this is a fair test.</p>
    <p class="sc-verdict ${v.ok === true ? 'up' : v.ok === false ? 'down' : ''}">${esc(v.text)}</p>
    <div class="tbl-wrap"><table class="gp-sub"><thead><tr><th>Score a year ago</th><th class="num">Members</th><th class="num">Later buys</th><th class="num">Return from disclosure</th><th class="num">S&amp;P, same dates</th><th class="num">vs S&amp;P</th><th class="num">Beat S&amp;P</th></tr></thead><tbody>${rows}</tbody></table></div>
    <p class="small muted">Recalculated with every update. One year is a short test and a few big trades can swing it, so check how it holds over time.</p></section>`;
}

const STORE = 'mk:scorecard:v1';
const load = () => {
  try {
    return JSON.parse(sessionStorage.getItem(STORE)) || {};
  } catch {
    return {};
  }
};
const save = (st) => {
  try {
    sessionStorage.setItem(STORE, JSON.stringify(st));
  } catch {}
};

const HOW = `<details class="card sc-how"><summary>How the scorecard works</summary><div>
  <p>Members of Congress, the President and Vice President must disclose stock trades within 45 days. Their trades can only be copied once they are public, so each member gets two returns on the same buys:</p>
  <ul>
    <li><b>Total return</b>: bought at the close on the trade date and sold at the close on the date of their next disclosed sale of that stock, or valued at today's price if still held.</li>
    <li><b>Delay-adjusted return</b>: the same buys and sales made on the dates they were disclosed, which is what a follower could actually do.</li>
    <li><b>S&amp;P 500, same dates</b>: the same money put into SPY on the disclosure dates instead.</li>
  </ul>
  <p>Each buy is weighted by the middle of its reported dollar range, so these are estimates of the return on the money they put in, not an audited portfolio. A narrow gap between the two returns means the trades still worked after the delay (a delay-adjusted return above the total is fine). A wide gap, or buys and sales disclosed on the same day, means the edge was gone by the time anyone could see it.</p>
  <p><b>Copyability</b>: 5 when the delay costs 10% of the return or less, 4 up to 20%, 3 up to 35%, 2 up to 60%, 1 beyond that. One step up when the delay-adjusted return still beats the S&amp;P by at least half as much as the real trades did. Capped at 2 when a fifth or more of closed buys were disclosed together with their sale, and one step down for members who average over 45 days to disclose. Members need at least 5 scored buys.</p>
  <p class="muted small">Prices are Yahoo daily closes without dividends. Stocks with no price history (delisted or renamed) are left out. Trades come from the Capitol Trades public feed. A good record is not a reason to buy on its own, and past returns do not predict future ones.</p>
</div></details>`;

// Renders the scorecard as a section into `el` (the bottom of the trades page).
export async function renderScorecard(el, api) {
  const head = (sub = '') => `<h2 class="section" id="scorecard">Congress scorecard <small class="muted">which members you can actually copy once their trades are public${sub}</small></h2>`;
  el.innerHTML = `${head()}<div class="loading"><div class="spinner"></div>Loading the Congress scorecard…</div>`;
  let d;
  try {
    d = await api('/api/congress/board');
  } catch (e) {
    el.innerHTML = `${head()}<div class="err"><h2>Could not load the scorecard</h2><p class="muted">${esc(e.message)}</p></div>`;
    return;
  }
  if (!el.isConnected) return;
  if (d.pending || !(d.members || []).length) {
    el.innerHTML = `${head()}<div class="card empty">The scorecard is being built. Trades and prices are loaded in small batches every 15 minutes, so the first members show up shortly and the full three years fill in over a day or so.</div>${HOW}`;
    return;
  }
  const st = { ...freshState(), ...load() };
  const open = new Set();
  const years = d.years || 3;
  const app = el;
  app.innerHTML = `${head(`. Updated ${esc(new Date(d.updated).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' }))}, buys from the last ${years} years`)}
    <p class="sc-lede">Each member's disclosed buys are scored as if made on the trade date and again on the disclosure date, the first day anyone could follow them, against the S&amp;P 500 over the same dates. Tap a member for the reasons behind their score.</p>
    ${HOW}
    ${checkHtml(d.check)}
    <div class="ev-bar tr-bar" id="scBar">
      <label class="tr-search"><svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><circle cx="11" cy="11" r="6.5" stroke="currentColor" stroke-width="2" fill="none"/><path d="M16 16l4 4" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg><input id="scQ" type="search" placeholder="Member or ticker held" value="${esc(st.q)}" autocomplete="off" aria-label="Search members" /></label>
      <div class="ev-seg" role="group" data-k="win">${[['3y', `${years} years`], ['1y', '12 months']].map(([v, l]) => `<button type="button" data-v="${v}" aria-pressed="${st.win === v}">${l}</button>`).join('')}</div>
      <label class="ev-sel"><span class="small muted">Chamber</span><select data-k="chamber"><option value="all">Both</option>${['House', 'Senate'].map((c) => `<option${st.chamber === c ? ' selected' : ''}>${c}</option>`).join('')}</select></label>
      <label class="ev-sel"><span class="small muted">Party</span><select data-k="party"><option value="all">All</option>${[['D', 'Democrat'], ['R', 'Republican'], ['I', 'Independent']].map(([v, l]) => `<option value="${v}"${st.party === v ? ' selected' : ''}>${l}</option>`).join('')}</select></label>
      <label class="tr-check"><input type="checkbox" data-k="beats"${st.beats ? ' checked' : ''} /> Beats S&amp;P after delay</label>
      <label class="tr-check"><input type="checkbox" data-k="big"${st.big ? ' checked' : ''} /> Holdings $1M+</label>
      <label class="tr-check"><input type="checkbox" data-k="good"${st.good ? ' checked' : ''} /> Score 4 or 5</label>
    </div>
    <div class="tr-count small muted" id="scCount"></div>
    <div class="card tbl-wrap" id="scTable"></div>
    <p class="small muted">${esc(coverageNote(d))} Est. holdings adds up buys not yet followed by a sale, at today's prices.</p>`;
  const tableEl = app.querySelector('#scTable');
  const countEl = app.querySelector('#scCount');
  const paint = () => {
    const list = sortMembers(filterMembers(d.members, st), st.sort, st.asc, st.win);
    tableEl.innerHTML = tableHtml(list, st, open, years);
    const scored = list.filter((m) => m.score).length;
    countEl.textContent = `${list.length} of ${d.members.length} members · ${scored} with a score`;
    save(st);
  };
  paint();

  const toggle = (row) => {
    const det = row.nextElementSibling;
    const on = det.hidden;
    det.hidden = !on;
    row.classList.toggle('open', on);
    row.setAttribute('aria-expanded', String(on));
    if (on) open.add(row.dataset.g);
    else open.delete(row.dataset.g);
  };
  tableEl.addEventListener('click', (e) => {
    const s = e.target.closest('[data-sort]');
    if (s) {
      const k = s.dataset.sort;
      if (st.sort === k) st.asc = !st.asc;
      else {
        st.sort = k;
        st.asc = k === 'member';
      }
      return paint();
    }
    const link = e.target.closest('a[data-member]');
    if (link) {
      // Open the Congress trades tab filtered to this member.
      try {
        const all = JSON.parse(sessionStorage.getItem('mk:trades:v2')) || {};
        all.congress = { ...(all.congress || {}), q: link.dataset.member.toLowerCase(), type: 'all', chamber: 'all', party: 'all' };
        sessionStorage.setItem('mk:trades:v2', JSON.stringify(all));
      } catch {}
      // Already on the Congress tab: filter it in place and scroll up to it.
      const q = document.getElementById('trQ');
      if (q && /^#\/trades\/congress/.test(location.hash)) {
        e.preventDefault();
        q.value = link.dataset.member.toLowerCase();
        q.dispatchEvent(new Event('input', { bubbles: true }));
        q.scrollIntoView({ block: 'center' });
      }
      return;
    }
    if (e.target.closest('a')) return;
    const row = e.target.closest('tr.gp-row');
    if (row) toggle(row);
  });
  tableEl.addEventListener('keydown', (e) => {
    const row = e.target.closest && e.target.closest('tr.gp-row');
    if (row && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      toggle(row);
    }
  });
  const bar = app.querySelector('#scBar');
  let tmr;
  app.querySelector('#scQ').addEventListener('input', (e) => {
    clearTimeout(tmr);
    tmr = setTimeout(() => ((st.q = e.target.value), paint()), 120);
  });
  bar.addEventListener('click', (e) => {
    const b = e.target.closest('.ev-seg button');
    if (!b) return;
    st[b.parentElement.dataset.k] = b.dataset.v;
    b.parentElement.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    paint();
  });
  bar.addEventListener('change', (e) => {
    const el = e.target;
    if (!el.dataset.k) return;
    st[el.dataset.k] = el.type === 'checkbox' ? el.checked : el.value;
    paint();
  });
}
