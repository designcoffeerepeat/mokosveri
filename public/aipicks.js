// AI picks page (#/ai-picks): the stocks ChatGPT, Claude, Gemini and Grok each
// bought with $100k in a Reddit experiment, grouped into near, medium and long
// term strategies with live prices, scores and insider buying (Form 4 code P
// only). Data from /api/aipicks (src/aipicks.js). Pure helpers are exported
// for the tests.
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const tone = (v) => (v > 0 ? 'up' : v < 0 ? 'down' : '');
export const pct = (v, d = 1) => (v == null || !isFinite(v) ? '<span class="muted">n/a</span>' : `<span class="${tone(v)}">${v > 0 ? '+' : ''}${Number(v).toFixed(d)}%</span>`);
const px = (v) => (v == null ? 'n/a' : `$${Number(v).toFixed(2)}`);
export const usd = (v) => {
  if (v == null) return '';
  const a = Math.abs(v);
  if (a >= 1e9) return `$${(v / 1e9).toFixed(1)}B`;
  if (a >= 1e6) return `$${(v / 1e6).toFixed(1)}M`;
  if (a >= 1e3) return `$${(v / 1e3).toFixed(a >= 1e4 ? 0 : 1)}K`;
  return `$${Math.round(v)}`;
};
const fmtDay = (d) => (d ? new Date(`${String(d).slice(0, 10)}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : '');
const MODEL_CLASS = { chatgpt: 'ap-m-gpt', claude: 'ap-m-claude', gemini: 'ap-m-gemini', grok: 'ap-m-grok' };

const alloc = (b) => (b.amount != null ? `${usd(b.amount)}${b.pct != null ? ` (${b.pct.toFixed(0)}%)` : ''}` : b.pct != null ? `${b.pct.toFixed(b.pct < 10 ? 1 : 0)}%` : '');

export function modelChip(b) {
  const a = alloc(b);
  return `<span class="ap-chip ${MODEL_CLASS[b.modelId] || ''}">${esc(b.model)}${a ? ` <b>${esc(a)}</b>` : ''}</span>`;
}

// Insider line under the Form 4 rule: only code P open market buys count.
export function insiderLine(ins, days) {
  if (!ins || !ins.buys) return `<span class="muted">No open market insider buys in ${days} days</span>`;
  const plan = ins.plan10b5 ? ' <span class="chip" title="At least one buy was made under a Rule 10b5-1 trading plan, set up in advance">10b5-1 plan</span>' : '';
  return `<span class="up">${ins.buys} insider buy${ins.buys === 1 ? '' : 's'}</span> by ${ins.buyers} insider${ins.buyers === 1 ? '' : 's'}, ${esc(usd(ins.value))} total, last ${esc(fmtDay(ins.last))}${plan}`;
}

const spark = (v) => {
  const s = (v || []).filter((x) => x != null);
  if (s.length < 2) return '';
  const w = 120, h = 32, min = Math.min(...s), max = Math.max(...s), r = max - min || 1;
  const pts = s.map((x, i) => `${((i / (s.length - 1)) * w).toFixed(1)},${(h - 2 - ((x - min) / r) * (h - 4)).toFixed(1)}`).join(' ');
  return `<svg class="ap-spark ${tone(s[s.length - 1] - s[0])}" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true"><polyline points="${pts}"/></svg>`;
};

export function pickCard(p, days) {
  const l = p.live || {};
  const score = l.score != null ? `<span class="ap-score" title="Mokosveri score out of 100${l.verdict ? `: ${esc(l.verdict)}` : ''}"><b>${Math.round(l.score)}</b><small>${esc(l.verdict || 'score')}</small></span>` : '';
  const why = p.by.filter((b) => b.why).map((b) => `<li><b>${esc(b.model)}:</b> ${esc(b.why)}</li>`).join('');
  return `<article class="card ap-card">
    <a class="ap-head" href="#/t/${encodeURIComponent(p.ticker)}">
      <span class="ap-id"><b class="mono">${esc(p.ticker)}</b><span class="muted small">${esc(p.name || '')}</span></span>
      ${p.count >= 2 ? `<span class="ap-cons" title="Picked by ${p.count} of the AIs">${p.count} AIs</span>` : ''}
      ${score}
    </a>
    <div class="ap-chips">${p.by.map(modelChip).join('')}</div>
    <div class="ap-px"><span class="mono">${l.pending ? '<span class="muted">Loading price…</span>' : `${px(l.price)} ${pct(l.change1d)} today`}</span>${spark(l.spark)}</div>
    <dl class="ap-kv small">
      <div><dt>1 month</dt><dd>${pct(l.ret1m)}</dd></div>
      <div><dt>3 months</dt><dd>${pct(l.ret3m)}</dd></div>
      <div><dt>1 year</dt><dd>${pct(l.ret1y)}</dd></div>
      <div><dt>vs 200 day</dt><dd>${pct(l.vs200)}</dd></div>
    </dl>
    <p class="ap-ins small">${insiderLine(p.insider, days)}</p>
    ${why ? `<details class="ap-why" open><summary>Why the AI picked it</summary><ul>${why}</ul></details>` : ''}
  </article>`;
}

export function modelTable(m) {
  const total = m.picks.reduce((s, p) => s + (p.pct || 0), 0);
  return `<div class="card ap-model">
    <h3><span class="ap-chip ${MODEL_CLASS[m.id] || ''}">${esc(m.name)}</span> <small class="muted">${m.picks.length} position${m.picks.length === 1 ? '' : 's'}${total ? `, ${total.toFixed(0)}% invested` : ''}</small></h3>
    ${
      m.picks.length
        ? `<div class="tbl-wrap"><table class="tbl ap-tbl"><thead><tr><th>Ticker</th><th>Allocation</th><th>Horizon</th></tr></thead><tbody>${m.picks
            .map((p) => `<tr><td><a href="#/t/${encodeURIComponent(p.ticker)}"><b class="mono">${esc(p.ticker)}</b></a></td><td class="mono">${esc(alloc(p)) || 'n/a'}</td><td>${esc({ near: 'Near', medium: 'Medium', long: 'Long' }[p.horizon] || 'Medium')}</td></tr>`)
            .join('')}</tbody></table></div>`
        : '<p class="muted small">No picks loaded yet.</p>'
    }
  </div>`;
}

export function aiPicksHtml(d) {
  const all = d.groups.flatMap((g) => g.picks);
  if (!all.length) {
    return `<div class="card ap-empty"><h2>Picks coming soon</h2><p class="muted">The picks from the post have not been added yet. Check back shortly.</p></div>`;
  }
  const byT = new Map(all.map((p) => [p.ticker, p]));
  const cons = (d.consensus || []).map((t) => byT.get(t)).filter(Boolean);
  const consHtml = cons.length
    ? `<section class="ap-sec"><h2 class="section">Where the AIs agree <small class="muted">picked by two or more</small></h2><div class="ap-agree">${cons
        .map((p) => `<a class="card ap-agree-i" href="#/t/${encodeURIComponent(p.ticker)}"><b class="mono">${esc(p.ticker)}</b><span class="muted small">${esc(p.by.map((b) => b.model).join(', '))}</span>${pct((p.live || {}).change1d)}</a>`)
        .join('')}</div></section>`
    : '';
  const groups = d.groups
    .map(
      (g) => `<section class="ap-sec" id="ap-${g.id}">
    <h2 class="section">${esc(g.label)} <small class="muted">${esc(g.span)}</small></h2>
    <p class="ap-note">${esc(g.note)}</p>
    ${g.picks.length ? `<div class="ap-grid">${g.picks.map((p) => pickCard(p, d.insiderDays)).join('')}</div>` : '<p class="muted small">None of the AIs picked anything for this horizon.</p>'}
  </section>`,
    )
    .join('');
  const jump = `<nav class="rd-filter ap-jump">${d.groups.map((g) => `<a class="chip" href="#ap-${g.id}" data-ap-jump="${g.id}">${esc(g.label)} <b>${g.picks.length}</b></a>`).join('')}</nav>`;
  return `${jump}${consHtml}${groups}
    <section class="ap-sec"><h2 class="section">Each AI's portfolio</h2><div class="ap-models">${d.models.map(modelTable).join('')}</div></section>`;
}

const METHOD = `<section class="card lw-method ap-method">
  <h2>How this page works</h2>
  <ul>
    <li>The picks, allocations and reasoning come from the Reddit post linked above. Credit goes to its author and to the AI that chose each stock.</li>
    <li>Each stock sits in the horizon that matches the AI's own reasoning: catalyst trades are near term, growth themes medium term, compounders and anchors long term. When AIs disagree, the stock goes where most of them put it.</li>
    <li>Prices, returns and the score are this site's live data, the same as on each ticker page.</li>
    <li>Insider buying counts only SEC Form 4 code P open market purchases at a real price. Grants, option exercises and $0 transactions are left out, and 10b5-1 plan buys are flagged.</li>
  </ul>
  <p class="small"><b>Not financial advice.</b> These are an internet experiment's picks, not recommendations. AI models can be confidently wrong, and past returns do not predict future ones.</p>
</section>`;

export async function renderAiPicks(app, api) {
  app.innerHTML = `<section class="hero"><h1>AI picks</h1><p>Four AIs, $100,000 each. These are the exact stocks ChatGPT, Claude, Gemini and Grok bought, grouped into near, medium and long term strategies, with live prices and insider buying.</p><p class="small ap-src" data-ap-src></p></section><div data-ap-body><div class="loading"><div class="spinner"></div>Loading the picks…</div></div>${METHOD}`;
  const body = app.querySelector('[data-ap-body]');
  const load = async (retry) => {
    try {
      const d = await api('/api/aipicks');
      const p = d.post || {};
      app.querySelector('[data-ap-src]').innerHTML = `Source: <a href="${esc(p.url)}" target="_blank" rel="noopener">“${esc(p.title)}”</a> on ${esc(p.subreddit)}${p.posted ? `, ${esc(fmtDay(p.posted))}` : ''}.`;
      body.innerHTML = aiPicksHtml(d);
      body.querySelectorAll('[data-ap-jump]').forEach((a) =>
        a.addEventListener('click', (e) => {
          e.preventDefault();
          const el = document.getElementById(`ap-${a.dataset.apJump}`);
          if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }),
      );
      // Some prices load on a second call when many are uncached.
      if (d.pending && retry < 3 && /^#\/ai-picks\b/.test(location.hash)) setTimeout(() => load(retry + 1), 4000);
    } catch (e) {
      body.innerHTML = `<div class="err"><h2>Could not load the AI picks</h2><p class="muted">${esc(e.message)}</p></div>`;
    }
  };
  load(0);
}
