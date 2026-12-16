// Top strikes lookup on the Options Research page: type a ticker and see the
// call and the put with the most open interest and the most volume, with
// strike and expiration, plus the runners up and the leader for each date.
// Calls /api/topstrikes/TICKER.
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const ok = (v) => typeof v === 'number' && isFinite(v);
const money = (v, d = 2) => (ok(v) ? `$${Number(v).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d })}` : 'n/a');
const strike = (k) => money(k, k % 1 ? 2 : 0);
const int = (v) => (ok(v) ? Math.round(v).toLocaleString('en-US') : 'n/a');
const expDate = (e) => new Date(e * 1000).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const expShort = (e) => new Date(e * 1000).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const pctText = (p) => (ok(p) ? `${p > 0 ? '+' : ''}${p}% from price` : '');
const cleanT = (t) => {
  const s = String(t || '').trim().toUpperCase().replace(/^\$/, '');
  return /^[A-Z^][A-Z0-9.\-^=]{0,9}$/.test(s) ? s : null;
};

const T = { open: true, input: '', ticker: null, loading: false, error: '', data: null };
let api = null;
let bound = false;
try {
  T.open = localStorage.getItem('ts:open') !== '0';
  T.input = localStorage.getItem('ts:last') || '';
} catch {}

const CARDS = [
  ['callOi', 'C', 'oi', 'Call with the most open interest'],
  ['callVol', 'C', 'vol', 'Call with the most volume'],
  ['putOi', 'P', 'oi', 'Put with the most open interest'],
  ['putVol', 'P', 'vol', 'Put with the most volume'],
];

const modelLink = (t, r) => `#/options?t=${encodeURIComponent(t)}&exp=${r.exp}&k=${r.strike}&type=${r.type}&side=1`;

function cardHtml(d, [id, type, key, title]) {
  const list = d[id] || [];
  const top = list[0];
  const cls = type === 'C' ? 'up' : 'down';
  if (!top) return `<div class="ts-card ${cls}"><div class="ts-card-h">${title}</div><p class="muted ts-none">No ${key === 'oi' ? 'open interest' : 'volume'} reported yet.</p></div>`;
  const kind = type === 'C' ? 'call' : 'put';
  const rest = list.slice(1);
  return `<div class="ts-card ${cls}">
    <div class="ts-card-h">${title}</div>
    <div class="ts-main"><span class="ts-k">${strike(top.strike)}</span> <span class="ts-kind">${kind}</span></div>
    <div class="ts-exp">Expires <b>${expDate(top.exp)}</b></div>
    <div class="ts-big"><b>${int(top[key])}</b> ${key === 'oi' ? 'open contracts' : 'contracts traded'}</div>
    <div class="ts-sub muted">${key === 'oi' ? `Volume ${int(top.vol)}` : `Open interest ${int(top.oi)}`} · Last ${money(top.last)}${top.pct != null ? ` · ${pctText(top.pct)}` : ''}</div>
    <a class="ts-model" href="${modelLink(d.ticker, top)}" data-ts="model">Model this contract</a>
    ${
      rest.length
        ? `<details class="ts-more"><summary>Next ${rest.length}</summary><table class="ts-mini"><tbody>${rest
            .map((r) => `<tr><td class="mono">${strike(r.strike)}</td><td>${expShort(r.exp)}</td><td class="mono">${int(r[key])}</td></tr>`)
            .join('')}</tbody></table></details>`
        : ''
    }
  </div>`;
}

const cell = (r, key) => (r ? `<span class="mono">${strike(r.strike)}</span> <small class="muted">${int(r[key])}</small>` : '<span class="muted">n/a</span>');

function byExpHtml(d) {
  if (!d.byExp || d.byExp.length < 2) return '';
  return `<details class="ts-exps"><summary>Leaders for each expiration</summary>
    <div class="tbl-wrap"><table class="ts-tbl">
      <thead><tr><th>Expiration</th><th>Call: most OI</th><th>Call: most volume</th><th>Put: most OI</th><th>Put: most volume</th></tr></thead>
      <tbody>${d.byExp.map((e) => `<tr><td>${expDate(e.exp)}</td><td>${cell(e.callOi, 'oi')}</td><td>${cell(e.callVol, 'vol')}</td><td>${cell(e.putOi, 'oi')}</td><td>${cell(e.putVol, 'vol')}</td></tr>`).join('')}</tbody>
    </table></div>
    <p class="muted ts-note">Each cell shows the strike, then its open interest or volume.</p>
  </details>`;
}

function resultHtml(d) {
  const t = d.totals || {};
  const pcOi = t.callOi > 0 ? (t.putOi / t.callOi).toFixed(2) : null;
  const pcVol = t.callVol > 0 ? (t.putVol / t.callVol).toFixed(2) : null;
  const when = new Date(d.at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  const lastExp = d.byExp && d.byExp.length ? d.byExp[d.byExp.length - 1].exp : null;
  return `<div class="ts-res">
    <div class="lo-head"><b class="mono">${esc(d.ticker)}</b> <span class="muted">${esc(d.name)}</span> <span class="mono">${money(d.price)}</span></div>
    <div class="ts-grid">${CARDS.map((c) => cardHtml(d, c)).join('')}</div>
    <p class="ts-tot">Across these dates: calls ${int(t.callOi)} open / ${int(t.callVol)} traded, puts ${int(t.putOi)} open / ${int(t.putVol)} traded.${pcOi ? ` Put/call ratio ${pcOi} by open interest` : ''}${pcVol ? `, ${pcVol} by volume.` : pcOi ? '.' : ''}</p>
    ${byExpHtml(d)}
    <p class="lo-meta muted">Checked the nearest ${d.scanned} of ${d.available} expirations${lastExp ? ` (through ${expDate(lastExp)})` : ''}${d.missed ? `; ${d.missed} did not load` : ''}, at ${when}. Volume is today's session (the last session when the market is closed). Open interest updates once a day, overnight. Quotes are delayed about 15 minutes${d.stale ? ', and Yahoo did not answer just now, so this uses the last saved chains' : ''}. <button type="button" class="lo-link" data-ts="refresh">Check again</button></p>
  </div>`;
}

function bodyHtml() {
  return `<p class="lo-intro">Type a ticker to see which call and put strikes have the most <b>open interest</b> (contracts still open) and the most <b>volume</b> (contracts traded today). Big numbers show the prices traders are crowding around.</p>
    <form class="lo-form" id="tsForm" autocomplete="off">
      <div class="ox-join"><input id="tsInput" type="text" value="${esc(T.input)}" placeholder="e.g. SPY, AAPL, TSLA" spellcheck="false" aria-label="Ticker for top strikes" /><button type="submit"${T.loading ? ' disabled' : ''}>${T.loading ? 'Looking…' : 'Look up'}</button></div>
    </form>
    ${T.loading ? `<p class="muted lo-wait">Reading ${esc(T.ticker)}'s option chains. This can take up to 20 seconds.</p>` : ''}
    ${T.error ? `<p class="lo-err">${esc(T.error)}</p>` : ''}
    ${T.data && !T.loading ? resultHtml(T.data) : ''}`;
}

export function topstrikesHtml() {
  return `<section class="card rg ts" id="tsBoard"><details${T.open ? ' open' : ''}><summary class="rg-sum" data-ts="toggle"><span><h3 class="rg-title">Top strikes</h3> <span class="muted">The call and put with the most open interest and volume</span></span></summary><div class="rg-body" id="tsBody">${bodyHtml()}</div></details></section>`;
}

function paint() {
  const el = typeof document !== 'undefined' && document.getElementById('tsBody');
  if (el) el.innerHTML = bodyHtml();
}

async function check(raw) {
  const t = cleanT(raw);
  if (!t) {
    T.error = 'That does not look like a ticker symbol.';
    return paint();
  }
  T.ticker = t;
  T.input = t;
  T.loading = true;
  T.error = '';
  try {
    localStorage.setItem('ts:last', t);
  } catch {}
  paint();
  try {
    const d = await api(`/api/topstrikes/${encodeURIComponent(t)}`);
    if (T.ticker !== t) return;
    if (d.error) throw new Error(d.error);
    T.data = d;
  } catch (e) {
    if (T.ticker !== t) return;
    T.error = (e && e.message) || 'Could not look up that ticker right now.';
    T.data = null;
  }
  T.loading = false;
  paint();
}

export function startTopStrikes(apiFn) {
  api = apiFn;
  if (bound || typeof document === 'undefined') return;
  document.addEventListener('click', (e) => {
    const b = e.target.closest && e.target.closest('[data-ts]');
    if (!b || !document.getElementById('tsBoard')) return;
    const act = b.dataset.ts;
    if (act === 'refresh' && T.ticker) check(T.ticker);
    else if (act === 'model') {
      setTimeout(() => {
        const f = document.getElementById('oxForm');
        if (f) f.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 400);
    } else if (act === 'toggle') {
      T.open = !b.parentElement.open;
      try {
        localStorage.setItem('ts:open', T.open ? '1' : '0');
      } catch {}
    }
  });
  document.addEventListener('input', (e) => {
    if (e.target && e.target.id === 'tsInput') T.input = e.target.value;
  });
  document.addEventListener('submit', (e) => {
    if (!e.target || e.target.id !== 'tsForm') return;
    e.preventDefault();
    const input = document.getElementById('tsInput');
    check(input && input.value);
  });
  bound = true;
}
