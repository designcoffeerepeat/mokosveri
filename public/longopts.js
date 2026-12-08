// Long-term options check on the Options Research page: one ticker, a few
// weeks to a year+ out. Calls /api/longopts/TICKER and shows lean calls, lean
// puts or no trade, the reasons in plain words, and a sample contract.
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const ok = (v) => typeof v === 'number' && isFinite(v);
const money = (v, d = 2) => (ok(v) ? `$${Number(v).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d })}` : 'n/a');
const strike = (k) => money(k, k % 1 ? 2 : 0);
const expDate = (e) => new Date(e * 1000).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const cleanT = (t) => {
  const s = String(t || '').trim().toUpperCase().replace(/^\$/, '');
  return /^[A-Z][A-Z0-9.\-]{0,9}$/.test(s) ? s : null;
};

const L = { open: true, input: '', ticker: null, loading: false, error: '', data: null };
let api = null;
let bound = false;
try {
  L.open = localStorage.getItem('lo:open') !== '0';
  L.input = localStorage.getItem('lo:last') || '';
} catch {}

const TONE = { bull: ['up', 'Points up'], bear: ['down', 'Points down'], caution: ['warn', 'Careful'], neutral: ['flat', 'Neutral'] };

function sampleHtml(s, t, { ref = false, leaps = false } = {}) {
  if (!s) return '';
  const kind = s.type === 'C' ? 'call' : 'put';
  const dir = s.type === 'C' ? 'above' : 'below';
  const link = `#/options?t=${encodeURIComponent(t)}&exp=${s.exp}&k=${s.strike}&type=${s.type}&side=1`;
  const title = leaps ? 'Longer option (LEAPS, a year or more)' : ref ? `For reference: a ${kind}` : 'Sample trade';
  return `<div class="lo-sample${ref ? ' ref' : ''}">
    <div class="lo-sample-h">${title}</div>
    <p class="lo-sample-main">Buy 1 <b>${esc(t)} ${strike(s.strike)} ${kind}</b> expiring <b>${expDate(s.exp)}</b> <span class="muted">(${s.days} days)</span></p>
    <ul class="lo-facts">
      <li><span>Costs about</span><b>${money(s.cost, 0)}</b><small>${money(s.mid)} per share x 100 shares. This is also the most you can lose.</small></li>
      <li><span>Makes money at expiration if ${esc(t)} is ${dir}</span><b>${money(s.breakeven)}</b><small>${s.breakevenPct >= 0 ? '+' : ''}${s.breakevenPct}% from today. Before expiration it can be sold for a profit sooner.</small></li>
      <li><span>Delta</span><b>${Math.abs(s.delta).toFixed(2)}</b><small>Moves about ${money(Math.abs(s.delta))} for each $1 the stock moves, like owning ${Math.round(Math.abs(s.delta) * 100)} shares.</small></li>
      ${ok(s.expectedMovePct) ? `<li><span>Options expect a move of about</span><b>${s.expectedMovePct}% either way</b><small>by that date (about a 2 in 3 chance it stays inside that range).</small></li>` : ''}
    </ul>
    ${s.thin ? `<p class="lo-thin">Thinly traded: bid ${money(s.bid)}, ask ${money(s.ask)}${ok(s.spreadPct) ? ` (${s.spreadPct}% apart)` : ''}, ${s.oi} open contracts. Use a limit order near the middle price, never a market order.</p>` : ''}
    <a class="lo-model" href="${link}" data-lo="model">Model this trade in the calculator below</a>
  </div>`;
}

function checkHtml(c) {
  const [cls, word] = TONE[c.tone] || TONE.neutral;
  return `<li class="lo-check">
    <div class="lo-check-h"><b>${esc(c.label)}</b><span class="lo-pill ${cls}" title="${word}">${esc(c.value)}</span></div>
    <p>${esc(c.plain)}</p>
    ${c.detail ? `<small class="muted">${esc(c.detail)}</small>` : ''}
  </li>`;
}

function resultHtml(d) {
  const v = d.verdict;
  const cls = v.side === 'calls' ? 'up' : v.side === 'puts' ? 'down' : 'warn';
  const icon = v.side === 'calls' ? '▲' : v.side === 'puts' ? '▼' : '●';
  const t = d.ticker;
  const samples =
    v.side === 'calls'
      ? sampleHtml(d.samples.call, t) + sampleHtml(d.leaps, t, { leaps: true })
      : v.side === 'puts'
        ? sampleHtml(d.samples.put, t) + sampleHtml(d.leaps, t, { leaps: true })
        : `<p class="muted lo-refnote">No trade is suggested. In case you are curious, here is what each side would cost:</p><div class="lo-refs">${sampleHtml(d.samples.call, t, { ref: true })}${sampleHtml(d.samples.put, t, { ref: true })}</div>`;
  const when = new Date(d.at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  return `<div class="lo-res">
    <div class="lo-head"><b class="mono">${esc(t)}</b> <span class="muted">${esc(d.name)}</span> <span class="mono">${money(d.price)}</span></div>
    <div class="lo-verdict ${cls}">
      <div class="lo-v-h"><span class="lo-v-i">${icon}</span>${esc(v.headline)}</div>
      <p>${esc(v.plain)}</p>
      <p class="lo-todo"><b>What to do:</b> ${esc(v.toDo)}</p>
      ${v.cautions.length ? `<ul class="lo-cautions">${v.cautions.map((c) => `<li>${esc(c)}</li>`).join('')}</ul>` : ''}
    </div>
    ${samples}
    <h4 class="lo-why">Why: the ${d.checks.length} things we checked</h4>
    <ul class="lo-checks">${d.checks.map(checkHtml).join('')}</ul>
    <p class="lo-meta muted">Checked at ${when} (refreshed every 5 minutes). Option prices are delayed about 15 minutes${d.stale ? '. Yahoo did not answer just now, so this uses the last saved option chain' : ''}. <button type="button" class="lo-link" data-lo="refresh">Check again</button></p>
  </div>`;
}

function bodyHtml() {
  return `<p class="lo-intro">Type a stock. We check what experienced option traders look at for trades weeks to months out, then tell you in plain words whether the setup favors <b>calls</b> (a bet it goes up), <b>puts</b> (a bet it goes down), or doing nothing. <button type="button" class="lo-link" data-lo="explain">New to options? Start here</button></p>
    <form class="lo-form" id="loForm" autocomplete="off">
      <div class="ox-join"><input id="loInput" type="text" value="${esc(L.input)}" placeholder="e.g. AAPL, MSFT, NVDA" spellcheck="false" aria-label="Stock ticker" /><button type="submit"${L.loading ? ' disabled' : ''}>${L.loading ? 'Checking…' : 'Check'}</button></div>
    </form>
    ${L.loading ? `<p class="muted lo-wait">Reading ${esc(L.ticker)}'s price history and several option expirations. This can take up to 20 seconds.</p>` : ''}
    ${L.error ? `<p class="lo-err">${esc(L.error)}</p>` : ''}
    ${L.data && !L.loading ? resultHtml(L.data) : ''}
    <p class="lo-nfa">Not financial advice. This is an educational tool that reads public market data with fixed rules. It can be wrong, and an option can lose 100% of what you paid. Only trade money you can afford to lose, and consider talking to a licensed advisor.</p>`;
}

const EXPLAIN = `<h3>Long-term options, simply</h3>
  <h4>Calls and puts</h4>
  <p>A <b>call</b> is a bet that a stock goes up. A <b>put</b> is a bet that it goes down. One contract covers 100 shares, so a price of $5.00 costs $500. The most you can lose when you buy one is what you paid.</p>
  <h4>Strike and expiration</h4>
  <p>The <b>strike</b> is the price the bet is measured against. The <b>expiration</b> is the deadline. Longer deadlines cost more but give the stock time to move, and they lose value more slowly each day. That is why this tool looks a few months out. Options a year or more out are called <b>LEAPS</b>.</p>
  <h4>Delta</h4>
  <p>How much the option moves when the stock moves $1. The sample trades use about 0.65: slightly "in the money", so the option already has some real value and behaves a lot like owning 65 shares, for a fraction of the cost.</p>
  <h4>Implied volatility (the price tag)</h4>
  <p>How big a move the option price assumes. When it is low compared with how the stock really moves, options are cheap, a good time to buy. When it is high, you overpay, and the option can lose value even if you guess right.</p>
  <h4>What we check</h4>
  <ul>
    <li><b>Trend:</b> is the price above its 50 day and 200 day averages? The most used rule by long-term traders.</li>
    <li><b>Strength vs the market:</b> is it beating the S&amp;P 500? Leaders tend to keep leading.</li>
    <li><b>Option price tag:</b> cheap, normal or expensive (implied volatility vs real moves, and IV rank once we have a month of our own daily readings).</li>
    <li><b>Near vs far prices:</b> when near-term options cost more than far ones, traders expect a bumpy stretch.</li>
    <li><b>Protection vs upside demand (skew):</b> are traders paying up for crash protection or for upside?</li>
    <li><b>Puts vs calls traded:</b> what other option traders are betting on.</li>
    <li><b>Insider buying:</b> only open-market purchases with the insider's own cash (SEC Form 4 code P). Stock grants, option exercises and $0 transactions are ignored, and preset 10b5-1 plan buys are flagged.</li>
    <li><b>Earnings date:</b> option prices jump before reports and drop right after.</li>
  </ul>
  <h4>How the call is made</h4>
  <p>Trend, strength, skew, put/call trading and insider buying each add or subtract points. A clear lean needs at least 3 points and a trend that agrees. If options are expensive, a weaker lean becomes "no trade for now". No trade is a real answer: most losing option trades come from forcing a bet.</p>
  <h4>The honest catch</h4>
  <p>These are rules of thumb that experienced traders use, not a crystal ball. Data is delayed and free sources can be wrong. Treat it as a second opinion, not advice.</p>`;

function explainDialog() {
  return `<dialog class="rg-dlg" id="loExplain" aria-labelledby="loExplainT"><div class="rg-dlg-in"><button type="button" class="rg-dlg-x" data-lo="explain-close" aria-label="Close">&times;</button>${EXPLAIN.replace('<h3>', '<h3 id="loExplainT">')}<div class="rg-dlg-f"><button type="button" class="ox-btn" data-lo="explain-close">Got it</button></div></div></dialog>`;
}

export function longoptsHtml() {
  return `<section class="card rg lo" id="loBoard"><details${L.open ? ' open' : ''}><summary class="rg-sum" data-lo="toggle"><span><h3 class="rg-title">Long-term options check</h3> <span class="muted">One stock, weeks to months out: lean calls, lean puts, or sit tight</span></span></summary><div class="rg-body" id="loBody">${bodyHtml()}</div></details>${explainDialog()}</section>`;
}

function paint() {
  const el = typeof document !== 'undefined' && document.getElementById('loBody');
  if (el) el.innerHTML = bodyHtml();
}

async function check(raw) {
  const t = cleanT(raw);
  if (!t) {
    L.error = 'That does not look like a ticker symbol.';
    return paint();
  }
  L.ticker = t;
  L.input = t;
  L.loading = true;
  L.error = '';
  try {
    localStorage.setItem('lo:last', t);
  } catch {}
  paint();
  try {
    const d = await api(`/api/longopts/${encodeURIComponent(t)}`);
    if (L.ticker !== t) return;
    if (d.error) throw new Error(d.error);
    L.data = d;
  } catch (e) {
    if (L.ticker !== t) return;
    L.error = (e && e.message) || 'Could not check that ticker right now.';
    L.data = null;
  }
  L.loading = false;
  paint();
}

export function startLongOpts(apiFn) {
  api = apiFn;
  if (bound || typeof document === 'undefined') return;
  document.addEventListener('click', (e) => {
    const b = e.target.closest && e.target.closest('[data-lo]');
    if (!b || !document.getElementById('loBoard')) return;
    const act = b.dataset.lo;
    if (act === 'explain') {
      const d = document.getElementById('loExplain');
      if (d && d.showModal && !d.open) d.showModal();
    } else if (act === 'explain-close') {
      const d = document.getElementById('loExplain');
      if (d && d.open) d.close();
    } else if (act === 'refresh' && L.ticker) check(L.ticker);
    else if (act === 'model') {
      // Let the hash change load the contract into the calculator, then bring it into view.
      setTimeout(() => {
        const f = document.getElementById('oxForm');
        if (f) f.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 400);
    } else if (act === 'toggle') {
      L.open = !b.parentElement.open;
      try {
        localStorage.setItem('lo:open', L.open ? '1' : '0');
      } catch {}
    }
  });
  document.addEventListener('click', (e) => {
    if (e.target && e.target.id === 'loExplain') e.target.close();
  });
  document.addEventListener('input', (e) => {
    if (e.target && e.target.id === 'loInput') L.input = e.target.value;
  });
  document.addEventListener('submit', (e) => {
    if (!e.target || e.target.id !== 'loForm') return;
    e.preventDefault();
    const input = document.getElementById('loInput');
    check(input && input.value);
  });
  bound = true;
}
