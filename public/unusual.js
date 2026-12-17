// Unusual options orders banner, shown at the top of the home page and the
// Options Research page. Data: /api/unusual (src/unusual.js), a rolling scan of
// free Yahoo option chains, delayed about 15 minutes.
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const REFRESH_MS = 2 * 60e3;
let timer = null;
let slotEl = null;
let expanded = false;
let last = null;

export function money(v) {
  if (!(v >= 0)) return 'n/a';
  if (v >= 1e9) return `$${(v / 1e9).toFixed(1)}B`;
  if (v >= 1e6) return `$${(v / 1e6).toFixed(v >= 1e7 ? 0 : 1)}M`;
  if (v >= 1e3) return `$${Math.round(v / 1e3)}K`;
  return `$${Math.round(v)}`;
}
const int = (v) => Number(v || 0).toLocaleString('en-US');
const strike = (k) => `$${Number(k).toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
const expLabel = (s) => new Date(s * 1000).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' });
const clock = (ms) => new Date(ms).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
const kind = (a) => (a.type === 'C' ? 'call' : 'put');
const link = (a) => `#/options?t=${encodeURIComponent(a.ticker)}&exp=${a.exp}&k=${a.strike}&type=${a.type}`;

// One line, plain words: "NVDA $150 calls, Dec 19: 12,400 contracts, about $6.2M, 8x open interest"
export function headline(a) {
  return `${a.ticker} ${strike(a.strike)} ${kind(a)}s, ${expLabel(a.exp)}: ${int(a.volume)} contracts, about ${money(a.premium)} in premium, ${a.oi ? `${a.ratio}x open interest` : 'no open interest before today'}`;
}

const KIND = { sweep: 'Sweep', block: 'Block', spread: 'Spread leg', split: 'Many small fills' };
// "Likely bought (medium confidence)", or "side unclear".
export function sideText(a) {
  const r = a.read;
  if (!r || !r.side) return 'side unclear';
  const word = r.side === 'bought' ? 'bought' : 'sold';
  return `${r.confidence === 'high' ? word[0].toUpperCase() + word.slice(1) : `Likely ${word}`} (${r.confidence} confidence)`;
}
function sideTag(a) {
  const r = a.read;
  if (!r || !r.side) return '';
  return `<span class="uoa-tag ${r.side === 'bought' ? 'b' : 's'}" title="${esc((r.why || []).join('; '))}">${esc(sideText(a))}</span>`;
}
function kindTag(a) {
  if (!a.kind) return '';
  return `<span class="uoa-tag k" title="${esc(a.kind.why)}">${KIND[a.kind.kind] || esc(a.kind.kind)}${a.kind.confidence === 'high' ? '' : ' (likely)'}</span>`;
}
const whyText = (a) => [...((a.read && a.read.why) || []), a.kind && a.kind.why].filter(Boolean).join('; ');

function when(d) {
  if (!d.updated) return '';
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date());
  if (d.session && d.session !== today) return `from the ${new Date(`${d.session}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric', timeZone: 'UTC' })} session`;
  return `scanned ${clock(d.updated)}`;
}

// How each read is made, shown under the details table.
export function methodNote(d) {
  const side = 'Bought or sold: where the last trade sat in the bid and ask, and whether implied volatility rose (buyers paying up) or fell (sellers) as the new volume came in between scans.';
  const prints = d && d.prints
    ? ' With trade prints on, each print is also tick tested against the one before it, and sweeps (intermarket sweep orders, or fills on several exchanges within a second), blocks (single prints of 200+ contracts, crosses and floor trades) and spread legs (multi-leg orders) are read from the exchange condition codes.'
    : ' Sweep, block and spread leg reads need individual trade prints, which come from a free Alpaca market data account; until one is connected those reads are left out.';
  return `${side}${prints} Opening or closing: checked the next morning against the new open interest. These are inferences, labelled likely, with a confidence. Delayed about 15 minutes. Not financial advice.`;
}

export function bannerHtml(d, open = false) {
  const list = (d && d.alerts) || [];
  if (!list.length) {
    if (!d || !d.updated) return '';
    return `<div class="uoa uoa-calm"><div class="uoa-top"><span class="uoa-ico" aria-hidden="true">○</span><span><b>No unusual options orders flagged</b> <span class="uoa-meta">in ${int(d.scanned)} of ${int(d.universe)} tickers, ${esc(when(d))}. Delayed about 15 minutes.</span></span></div></div>`;
  }
  const top = list[0];
  const rest = list.slice(1);
  const chips = rest
    .slice(0, 5)
    .map((a) => `<a class="uoa-chip ${a.type === 'C' ? 'c' : 'p'}" href="${link(a)}" title="${esc(headline(a))}"><b>${esc(a.ticker)}</b> ${strike(a.strike)}${a.type} ${expLabel(a.exp)} · ${money(a.premium)}</a>`)
    .join('');
  const rows = list
    .map(
      (a) => `<tr><td><a href="${link(a)}"><b>${esc(a.ticker)}</b></a>${isFresh(a) ? ' <span class="uoa-new sm">New</span>' : ''}</td><td class="${a.type === 'C' ? 'up' : 'down'}">${kind(a)}</td><td class="num">${strike(a.strike)}</td><td>${expLabel(a.exp)}${a.dte != null ? ` <span class="muted">(${a.dte}d)</span>` : ''}</td><td class="num">${int(a.volume)}</td><td class="num">${int(a.oi)}</td><td class="num">${a.oi ? `${a.ratio}x` : 'new'}</td><td class="num">$${Number(a.price).toFixed(2)}</td><td class="num"><b>${money(a.premium)}</b></td><td class="num">${a.otmPct == null ? '' : a.otmPct > 0 ? `${a.otmPct}% OTM` : `${-a.otmPct}% ITM`}</td><td>${sideTag(a) || '<span class="muted">unclear</span>'}</td><td>${kindTag(a) || '<span class="muted">n/a</span>'}</td><td class="muted uoa-why">${esc(whyText(a))}</td><td class="muted">${clock(a.at)}</td></tr>`
    )
    .join('');
  return `<div class="uoa uoa-${esc(top.tier)}" role="alert">
    <div class="uoa-top">
      <span class="uoa-ico" aria-hidden="true">!</span>
      <div class="uoa-main">
        <div class="uoa-label">Unusual options order${list.length > 1 ? `s (${d.total || list.length})` : ''}</div>
        <a class="uoa-head" href="${link(top)}">${esc(headline(top))}</a>
        <div class="uoa-meta">${sideTag(top)}${kindTag(top)}${top.otmPct != null ? `${top.otmPct > 0 ? `${top.otmPct}% out of the money` : `${-top.otmPct}% in the money`} · ` : ''}${esc(when(d))}</div>
      </div>
      <button type="button" class="uoa-more" aria-expanded="${open}">${open ? 'Hide' : 'Details'}</button>
    </div>
    ${freshHtml(d)}
    ${chips ? `<div class="uoa-chips">${chips}</div>` : ''}
    <div class="uoa-detail"${open ? '' : ' hidden'}>
      <div class="uoa-tbl"><table><thead><tr><th>Ticker</th><th>Type</th><th class="num">Strike</th><th>Expires</th><th class="num">Volume</th><th class="num">Open int.</th><th class="num">Vol/OI</th><th class="num">Price</th><th class="num">Premium</th><th class="num">Moneyness</th><th>Likely side</th><th>Order type</th><th>Why</th><th>Seen</th></tr></thead><tbody>${rows}</tbody></table></div>
      <p class="uoa-note">Flagged when a contract trades at least ${int(d.rules?.minVolume ?? 500)} contracts, ${d.rules?.minRatio ?? 2}x its open interest and ${money(d.rules?.minPremium ?? 5e5)} in premium (volume x price x 100). Scans ${int(d.universe)} liquid tickers and names on members’ watchlists, the next three expirations past today. Same day expirations are skipped, and so are contracts more than ${d.rules?.maxItmPct ?? 15}% in the money (mostly dividend, financing or split adjusted trades, not bets on a move). Red: $5M or more. Orange: $1M or more.</p>
      ${followHtml(d.followups)}
      <p class="uoa-note">${esc(methodNote(d))}</p>
    </div>
    <p class="uoa-note uoa-short"${open ? ' hidden' : ''}>Delayed about 15 minutes. Bought or sold, sweep or block, and opening or closing are inferred and labelled with a confidence. Details shows how.</p>
  </div>`;
}

const VERDICT = { opened: 'New positions (confirmed)', closed: 'Positions closed', mixed: 'Mixed or day trades' };
function followHtml(f) {
  if (!f || !f.items || !f.items.length) return '';
  const day = new Date(`${f.day}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric', timeZone: 'UTC' });
  const rows = f.items
    .map((a) => `<tr><td><a href="${link(a)}"><b>${esc(a.ticker)}</b></a> ${strike(a.strike)}${a.type} ${expLabel(a.exp)}</td><td class="num">${int(a.volume)}</td><td class="num">${a.follow.change >= 0 ? '+' : ''}${int(a.follow.change)}</td><td class="num">${money(a.premium)}</td><td><span class="uoa-tag ${a.follow.verdict === 'opened' ? 'b' : a.follow.verdict === 'closed' ? 's' : 'k'}" title="${esc(a.follow.why)}">${VERDICT[a.follow.verdict]}</span></td><td>${a.read && a.read.side ? esc(sideText(a)) : '<span class="muted">side unclear</span>'}</td></tr>`)
    .join('');
  return `<h4 class="uoa-sub">${esc(day)} flags, checked against the next open interest</h4>
    <div class="uoa-tbl"><table><thead><tr><th>Contract</th><th class="num">Volume</th><th class="num">OI change</th><th class="num">Premium</th><th>Result</th><th>Side read that day</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}

// Flags that crossed the thresholds in the last 30 minutes.
const ago = (ms) => {
  const m = Math.max(1, Math.round((Date.now() - ms) / 60e3));
  return `${m} min ago`;
};
function freshHtml(d) {
  const f = (d && d.fresh) || [];
  if (!f.length) return '';
  const items = f
    .map((a) => `<a class="uoa-chip ${a.type === 'C' ? 'c' : 'p'}" href="${link(a)}" title="${esc(headline(a))}"><b>${esc(a.ticker)}</b> ${strike(a.strike)}${a.type} ${expLabel(a.exp)} \u00B7 ${money(a.premium)} <span class="muted">${ago(a.newAt)}</span></a>`)
    .join('');
  return `<div class="uoa-fresh"><span class="uoa-new">Just hit the radar</span>${items}</div>`;
}
const isFresh = (a) => a.newAt && Date.now() - a.newAt <= 30 * 60e3;

function paint() {
  if (!slotEl) return;
  slotEl.innerHTML = bannerHtml(last, expanded);
  slotEl.hidden = !slotEl.innerHTML;
  const btn = slotEl.querySelector('.uoa-more');
  if (btn)
    btn.addEventListener('click', () => {
      expanded = !expanded;
      paint();
    });
}

async function load(api) {
  try {
    last = await api('/api/unusual');
  } catch {
    // Keep showing the last banner; a failed refresh is not worth a warning.
  }
  paint();
}

// Show the banner in `slot` (page = 'home' or 'options') or hide it (page = null).
export function showUnusual(slot, api, page) {
  clearInterval(timer);
  timer = null;
  slotEl = slot;
  if (!page) {
    slotEl = null; // a refresh still in flight must not paint here
    slot.hidden = true;
    slot.innerHTML = '';
    return;
  }
  slot.dataset.page = page;
  if (last) paint();
  load(api);
  timer = setInterval(() => document.visibilityState === 'visible' && load(api), REFRESH_MS);
}
