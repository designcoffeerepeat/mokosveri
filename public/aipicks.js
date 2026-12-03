// AI strategies page (#/ai-picks): the rules ChatGPT, Claude, Gemini and Grok
// wrote to beat the S&P 500 with $100k (from a Reddit experiment), each run
// on live prices to name the exact stocks and funds it would hold today,
// grouped into near, medium and long term. Insider buying counts Form 4 code P
// only. Data from /api/aipicks (src/aipicks.js). Pure helpers are exported for
// the tests.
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
const fmtDay = (d) => (d ? new Date(`${String(d).slice(0, 10)}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }) : '');
const MODEL_CLASS = { chatgpt: 'ap-m-gpt', claude: 'ap-m-claude', gemini: 'ap-m-gemini', grok: 'ap-m-grok', rsi: 'ap-m-rsi' };
const dollars = (w, budget = 100000) => (w ? `$${Math.round((w / 100) * budget).toLocaleString('en-US')}` : '');

// Insider cell under the Form 4 rule: only code P open market buys count.
export function insiderCell(ins) {
  if (!ins || !ins.buys) return '<span class="muted">None</span>';
  const plan = ins.plan10b5 ? ' <span class="chip" title="At least one buy was under a Rule 10b5-1 plan set up in advance">10b5-1</span>' : '';
  return `<span class="up" title="${ins.buys} open market buy${ins.buys === 1 ? '' : 's'} by ${ins.buyers} insider${ins.buyers === 1 ? '' : 's'}, last ${esc(fmtDay(ins.last))}">${ins.buys} buy${ins.buys === 1 ? '' : 's'}, ${esc(usd(ins.value))}</span>${plan}`;
}

const tk = (h) => `<a href="#/t/${encodeURIComponent(h.ticker)}"><b class="mono">${esc(h.ticker)}</b>${h.name ? ` <span class="muted small ap-nm">${esc(h.name)}</span>` : ''}</a>`;

export function holdingsTable(s, budget) {
  const rows = s.holdings.map(
    (h) => `<tr><td>${tk(h)}</td><td class="mono">${h.weight}%<small class="muted"> ${dollars(h.weight, budget)}</small></td><td class="mono">${px(h.price)}</td><td class="mono">${pct(h.change1d)}</td><td class="mono hide-sm">${pct(h.ret1m)}</td><td class="small ap-why">${esc(h.why)}</td><td class="small hide-sm">${insiderCell(h.insider)}</td></tr>`,
  );
  if (s.cash > 0.05) rows.push(`<tr class="ap-cash"><td><b class="mono">${esc(s.cashTicker || 'Cash')}</b> <span class="muted small">${s.cashTicker ? 'Treasury bills' : 'Cash'}</span></td><td class="mono">${Number(s.cash).toFixed(s.cash % 1 ? 1 : 0)}%<small class="muted"> ${dollars(s.cash, budget)}</small></td><td colspan="5" class="small muted">Waiting for the rule to find a buy</td></tr>`);
  if (!rows.length) return '<p class="muted small">Not enough price history yet.</p>';
  return `<div class="tbl-wrap"><table class="tbl ap-tbl"><thead><tr><th>Buy</th><th>Weight</th><th>Price</th><th>Today</th><th class="hide-sm">1 month</th><th>Why the rule picks it</th><th class="hide-sm">Insider buys</th></tr></thead><tbody>${rows.join('')}</tbody></table></div>`;
}

export function strategyCard(s, budget) {
  const watch = s.watch && s.watch.length ? `<div class="ap-watch"><span class="muted small">${s.id === 'gemini' ? 'Sold or next in line' : 'Next in line'}:</span> ${s.watch.map((w) => `<a class="chip" href="#/t/${encodeURIComponent(w.ticker)}" title="${esc(w.why)}">${esc(w.ticker)} ${pct(w.change1d)}</a>`).join(' ')}</div>` : '';
  return `<article class="card ap-strat" id="ap-s-${esc(s.id)}">
    <header class="ap-sh">
      <span class="ap-chip ${MODEL_CLASS[s.id] || ''}">${esc(s.model)}</span>
      <h3>${esc(s.name)}</h3>
      <span class="muted small ap-hold">${esc(s.hold)}</span>
    </header>
    <ol class="ap-rules">${s.rules.map((r) => `<li>${esc(r)}</li>`).join('')}</ol>
    <p class="ap-status${s.regime === 'index' ? ' warn' : ''}"><b>Today:</b> ${esc(s.status)}</p>
    ${holdingsTable(s, budget)}
    ${watch}
    <p class="ap-result small"><b>In the experiment:</b> ${esc(s.result)}</p>
  </article>`;
}

export function aiPicksHtml(d) {
  const budget = (d.post && d.post.budget) || 100000;
  const m = d.market;
  const mkt = m
    ? `<div class="card ap-mkt"><div><small>S&amp;P 500 (SPY)</small><b class="mono">${px(m.price)}</b></div><div><small>vs 200 day average</small><b class="mono">${pct(m.vs200)}</b></div><div><small>1 month</small><b class="mono">${pct(m.ret1m)}</b></div><div><small>Worst drop, past year</small><b class="mono">${pct(m.drawdown1y)}</b></div></div>`
    : '';
  const ov = d.overlap && d.overlap.length
    ? `<section class="ap-sec"><h2 class="section">Picked by more than one rule today</h2><div class="ap-agree">${d.overlap.map((o) => `<a class="card ap-agree-i" href="#/t/${encodeURIComponent(o.ticker)}"><b class="mono">${esc(o.ticker)}</b><span class="muted small">${esc(o.by.join(', '))}</span></a>`).join('')}</div></section>`
    : '';
  const jump = `<nav class="rd-filter ap-jump">${d.horizons.map((h) => `<a class="chip" href="#ap-${h.id}" data-ap-jump="ap-${h.id}">${esc(h.label)}</a>`).join('')}</nav>`;
  const groups = d.horizons
    .map((h) => {
      const list = d.strategies.filter((s) => s.horizon === h.id);
      return `<section class="ap-sec" id="ap-${h.id}">
      <h2 class="section">${esc(h.label)} <small class="muted">${esc(h.span)}</small></h2>
      <p class="ap-note">${esc(h.note)}</p>
      ${list.map((s) => strategyCard(s, budget)).join('')}
    </section>`;
    })
    .join('');
  const pend = d.pending ? `<div class="notice">Still loading ${d.pending} price histor${d.pending === 1 ? 'y' : 'ies'}; picks may change in a moment.</div>` : '';
  return `${jump}${mkt}${pend}${ov}${groups}`;
}

const METHOD = (d) => `<section class="card lw-method ap-method">
  <h2>How this page works</h2>
  <ul>
    <li>The rules come from the Reddit post above, where each AI was asked for fixed rules to beat the S&amp;P 500 by year end starting with $100,000, and each rule traded on its own. The post shows the actual holdings only in images, so these are the stocks and funds each rule picks <b>today</b>, computed from live prices. They are not the post's own positions.</li>
    <li>Where the post leaves a detail open (which 25 stocks Claude holds, how many drugmakers Gemini keeps, the RSI buyer's settings), this page uses the plain reading noted in each rule.</li>
    <li>"S&amp;P 500 stocks" here means ${d ? d.universe.stocks : 56} of its largest companies; a full 500-name scan does not fit the site's free hosting. Sector rotation uses the ${d ? d.universe.funds : 11} SPDR sector funds and the drugmaker rule ${d ? d.universe.drugmakers : 10} large US drugmakers.</li>
    <li>Insider buys count only SEC Form 4 code P open market purchases at a real price in the last ${d ? d.insiderDays : 90} days. Grants, option exercises and $0 transactions are left out, and 10b5-1 plan buys are flagged.</li>
    <li>Prices are daily closes, refreshed every few hours.</li>
  </ul>
  <p class="small"><b>Not financial advice.</b> These are an internet experiment's rules, not recommendations. Every one of them lost money at some point in a single month, and Grok's fell 30%.</p>
</section>`;

export async function renderAiPicks(app, api) {
  app.innerHTML = `<section class="hero"><h1>AI strategies</h1><p>Four AIs were each given $100,000 and asked for fixed rules to beat the S&amp;P 500. Here is each rule, run on today's prices, with the exact stocks and funds it would buy, grouped into near, medium and long term.</p><p class="small ap-src" data-ap-src></p></section><div data-ap-body><div class="loading"><div class="spinner"></div>Running the rules on today's prices…</div></div><div data-ap-method>${METHOD(null)}</div>`;
  const body = app.querySelector('[data-ap-body]');
  const load = async (retry) => {
    try {
      const d = await api('/api/aipicks');
      if (!/^#\/ai-picks\b/.test(location.hash)) return;
      const p = d.post || {};
      app.querySelector('[data-ap-src]').innerHTML = `From <a href="${esc(p.url)}" target="_blank" rel="noopener">“${esc(p.title)}”</a> on ${esc(p.subreddit)}, started ${esc(p.started)}.`;
      body.innerHTML = aiPicksHtml(d);
      app.querySelector('[data-ap-method]').innerHTML = METHOD(d);
      body.querySelectorAll('[data-ap-jump]').forEach((a) =>
        a.addEventListener('click', (e) => {
          e.preventDefault();
          const el = document.getElementById(a.dataset.apJump);
          if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }),
      );
      // Price histories load in batches; ask again until they are all in.
      if (d.pending && retry < 8) setTimeout(() => load(retry + 1), 2500);
    } catch (e) {
      body.innerHTML = `<div class="err"><h2>Could not load the AI strategies</h2><p class="muted">${esc(e.message)}</p></div>`;
    }
  };
  load(0);
}
