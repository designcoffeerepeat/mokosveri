// "What if I had invested?" card under each watchlist: the same amount put
// into every stock on its own Added date, and what each would be worth now.
// Price change only (dividends are not counted). Uses the row fields the
// watchlist table already has: addedAt, addedPrice, price.
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export const DEFAULT_AMOUNT = 1000;
export const MAX_AMOUNT = 1e9;
const KEY = 'wlWhatIfAmount'; // one amount for every list, kept in this browser
const FIRST = 10; // rows before "Show all"
const YEAR = 365 * 864e5;

// "$2,500" -> 2500. null when it is not an amount from $1 to $1 billion.
export function parseAmount(raw) {
  const s = String(raw ?? '').replace(/[$,\s]/g, '');
  if (!/^(\d+\.?\d*|\.\d+)$/.test(s)) return null;
  const n = Number(s);
  return n >= 1 && n <= MAX_AMOUNT ? n : null;
}

const ok = (v) => typeof v === 'number' && isFinite(v) && v > 0;

// Why a row has no value, in plain words.
function whyNot(r, now) {
  if (r.pending) return 'Loading price';
  if (!ok(r.price)) return 'No current price';
  if (r.addedAt && now - r.addedAt > YEAR) return 'Added over a year ago, before our price history starts';
  return 'No price for the Added date';
}

// Rows best first, then the ones that could not be worked out. The total
// covers only rows with both prices, and says how many were left out.
export function whatIf(items, amount, now = Date.now()) {
  const rows = items.map((r) => {
    const base = { ticker: r.ticker, addedAt: r.addedAt || null, then: r.addedPrice ?? null, price: r.price ?? null };
    if (!ok(r.addedPrice) || !ok(r.price)) return { ...base, value: null, gain: null, pct: null, note: whyNot(r, now) };
    const value = (amount * r.price) / r.addedPrice;
    return { ...base, value, gain: value - amount, pct: (r.price / r.addedPrice - 1) * 100, note: null };
  });
  const good = rows.filter((r) => r.value != null).sort((a, b) => b.pct - a.pct);
  const left = rows.filter((r) => r.value == null);
  const invested = amount * good.length;
  const value = good.reduce((s, r) => s + r.value, 0);
  return { rows: [...good, ...left], total: { count: good.length, skipped: left.length, invested, value, gain: value - invested, pct: invested ? (value / invested - 1) * 100 : null } };
}

const num = (v, d) => v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
export const money = (v) => `$${num(v, Math.abs(v) >= 1e5 || Number.isInteger(v) ? 0 : 2)}`;
// Rounded before the sign is chosen, so a tiny move never reads "-$0.00".
const signed = (v, f) => {
  const r = Math.round(v * 100) / 100;
  return `${r > 0 ? '+' : r < 0 ? '-' : ''}${f(Math.abs(r))}`;
};
const gainText = (v) => signed(v, (x) => `$${num(x, x >= 1e5 ? 0 : 2)}`);
const pctText = (v) => signed(v, (x) => `${num(x, 2)}%`);
const cls = (v) => (Math.round(v * 100) > 0 ? 'up' : Math.round(v * 100) < 0 ? 'down' : '');
const day = (ms) => (ms ? new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : 'n/a');

export function whatIfHtml(items, amount, all = false, now = Date.now()) {
  const { rows, total: t } = whatIf(items, amount, now);
  const shown = all ? rows : rows.slice(0, FIRST);
  const head = t.count
    ? `<div class="wi-total"><span class="wi-big">${money(t.value)}</span><span class="wi-chg ${cls(t.gain)}">${gainText(t.gain)} (${pctText(t.pct)})</span></div>
       <p class="wi-sum muted small">What ${money(amount)} in each of ${t.count} ${t.count === 1 ? 'ticker' : 'tickers'} (${money(t.invested)} in all) would be worth now.${t.skipped ? ` ${t.skipped} left out, no price for the Added date or no current price.` : ''}</p>`
    : '<p class="wi-sum muted small">No prices to compare yet.</p>';
  return `${head}
    <div class="tbl-wrap"><table class="wi"><thead><tr><th>Ticker</th><th class="wi-wide">Added</th><th class="num wi-wide">Price then</th><th class="num wi-wide">Price now</th><th class="num">Worth now</th><th class="num">Gain or loss</th></tr></thead>
    <tbody>${shown
      .map((r) => {
        const tk = `<td class="mono"><a href="#/t/${encodeURIComponent(r.ticker)}">${esc(r.ticker)}</a><div class="wi-sub">${esc(day(r.addedAt))}</div></td><td class="wi-wide">${esc(day(r.addedAt))}</td>`;
        if (r.value == null) return `<tr>${tk}<td class="wi-note muted small" colspan="4">${esc(r.note)}</td></tr>`;
        return `<tr>${tk}<td class="num wi-wide">${num(r.then, 2)}</td><td class="num wi-wide">${num(r.price, 2)}</td><td class="num"><b>$${num(r.value, r.value >= 1e5 ? 0 : 2)}</b></td><td class="num ${cls(r.gain)}">${pctText(r.pct)}<div class="wi-gain">${gainText(r.gain)}</div></td></tr>`;
      })
      .join('')}</tbody></table></div>
    ${rows.length > FIRST ? `<button type="button" class="btn-ghost sm wi-all">${all ? 'Show fewer' : `Show all ${rows.length}`}</button>` : ''}`;
}

// Fills `el` and returns { update(items) }, called on every load and live
// price tick. Only the results are redrawn, so typing is never interrupted.
export function mountWhatIf(el) {
  let items = [];
  let all = false;
  let amount = DEFAULT_AMOUNT;
  try {
    amount = parseAmount(localStorage.getItem(KEY)) || DEFAULT_AMOUNT;
  } catch {}
  el.innerHTML = `<div class="wi-head"><div><h2>What if I had invested?</h2><p class="muted small">The same amount in each stock, on the day you added it.</p></div>
      <label class="wi-amt"><span class="small">Amount per stock</span><span class="wi-box"><span aria-hidden="true">$</span><input type="text" inputmode="decimal" autocomplete="off" maxlength="16" value="${num(amount, Number.isInteger(amount) ? 0 : 2)}" /></span></label></div>
    <div class="wi-err small" role="alert"></div>
    <div class="wi-out"></div>
    <p class="wi-foot muted small">Uses the price saved when you added each ticker, or the daily close for that date (the close before it for weekends and holidays), adjusted for stock splits. Dividends, fees and taxes are not counted.</p>`;
  const input = el.querySelector('input');
  const out = el.querySelector('.wi-out');
  const paint = () => {
    el.hidden = !items.length;
    if (items.length) out.innerHTML = whatIfHtml(items, amount, all);
  };
  input.addEventListener('input', () => {
    const n = parseAmount(input.value);
    el.querySelector('.wi-err').textContent = n == null && input.value.trim() ? 'Enter an amount from $1 to $1,000,000,000.' : '';
    if (n == null) return;
    amount = n;
    try {
      localStorage.setItem(KEY, String(n));
    } catch {}
    paint();
  });
  // Leaving the box tidies it: commas in, or back to the last good amount.
  input.addEventListener('change', () => {
    input.value = num(amount, Number.isInteger(amount) ? 0 : 2);
    el.querySelector('.wi-err').textContent = '';
  });
  out.addEventListener('click', (e) => {
    if (!e.target.closest('.wi-all')) return;
    all = !all;
    paint();
    out.querySelector('.wi-all').focus();
  });
  paint();
  return {
    update(next) {
      items = next;
      paint();
    },
  };
}
