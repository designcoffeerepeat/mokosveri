// Shared helpers for the Pro desk pages (grid, detail, chart).
export const $ = (s, el = document) => el.querySelector(s);
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export const ok = (x) => typeof x === 'number' && isFinite(x);
export const fmt = (v, d = 2) => (ok(v) ? Number(v).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }) : 'n/a');
export const fmtPct = (v, d = 1, sign = true) => (ok(v) ? `${sign && v > 0 ? '+' : ''}${Number(v).toFixed(d)}%` : 'n/a');
export const fmtMoney = (v) => {
  if (!ok(v)) return 'n/a';
  const a = Math.abs(v);
  const s = v < 0 ? '-' : '';
  if (a >= 1e12) return `${s}$${(a / 1e12).toFixed(2)}T`;
  if (a >= 1e9) return `${s}$${(a / 1e9).toFixed(2)}B`;
  if (a >= 1e6) return `${s}$${(a / 1e6).toFixed(2)}M`;
  if (a >= 1e3) return `${s}$${(a / 1e3).toFixed(0)}K`;
  return `${s}$${a.toFixed(0)}`;
};
export const fmtShares = (v) => (!ok(v) ? 'n/a' : Math.abs(v) >= 1e6 ? `${(v / 1e6).toFixed(2)}M` : Math.abs(v) >= 1e3 ? `${(v / 1e3).toFixed(1)}K` : `${Math.round(v)}`);
export const dir = (v) => (v > 0 ? 'pos' : v < 0 ? 'neg' : '');
export const shortDate = (d) => (d ? new Date(d + (d.length === 10 ? 'T12:00:00Z' : '')).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : '');
export const ago = (iso) => {
  if (!iso) return '';
  const m = Math.round((Date.now() - new Date(iso)) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h}h ago`;
  return `${Math.round(h / 24)}d ago`;
};

export const TIER = {
  bull: { label: 'Bullish / Buy Zone', short: 'Green' },
  neutral: { label: 'Neutral / Hold', short: 'Neutral' },
  bear: { label: 'Bearish / Avoid', short: 'Red' },
};

// Hover / focus explanations for pro metrics.
export const TIPS = {
  score: 'Composite Signal Score, 0 to 100: Technicals (30) + Smart money (30) + Fundamentals (20) + Sentiment (20). Each pillar starts at its midpoint and moves with the rules listed under Why. 65+ is Bullish / Buy Zone, 40 to 64 Neutral / Hold, under 40 Bearish / Avoid.',
  rsi: 'Relative Strength Index (14 days). Under 30 is oversold, over 70 is overbought.',
  rvol: 'Relative volume: today\'s volume divided by the average of the prior 10 sessions. 1.5x or more means unusual participation.',
  atr: 'Average True Range (14 days): the typical daily high to low swing, including gaps. Useful for stop distances.',
  macd: 'MACD (12, 26, 9): trend momentum. Above the signal line is bullish, below is bearish. A cross is a fresh change.',
  vwap: 'Volume Weighted Average Price: the average price paid, weighted by volume. Intraday it resets each session; on daily charts it is anchored to the first bar shown.',
  bb: 'Bollinger Bands: 20 period average plus and minus 2 standard deviations. Tight bands mean a volatility squeeze.',
  ivrank: 'IV Rank: where today\'s at the money implied volatility sits between its 1 year low (0) and high (100). Built from our own daily readings, so it needs 30 days of history.',
  iv: 'At the money implied volatility, annualized, from the nearest expiration.',
  pc: 'Put/Call ratio: put volume divided by call volume for the nearest expiration. Under 0.7 leans bullish, over 1.2 leans bearish.',
  netprem: 'Net premium: dollars spent on calls minus dollars spent on puts (volume x mid price x 100) for the nearest expiration.',
  orders: 'Large orders: contracts trading more than their open interest with $100K+ premium. Tagged Bullish or Bearish from where the last trade printed against the bid and ask; "lean" means the side could not be read. True sweep detection needs a paid exchange feed.',
  darkpool: 'Dark Pool %: share of total volume traded off exchange (dark pools and wholesalers). High readings with rising price can mean quiet accumulation.',
  inst: 'Change in shares held by the top 10 institutional holders since their prior 13F filing (filed up to 45 days after each quarter).',
  short: 'Short interest as a % of the float, reported twice a month by FINRA. Days to cover = shares short / average daily volume.',
  squeeze: 'Short squeeze risk: High when 20%+ of the float is short and either 5+ days to cover or the price trending up; Elevated at 10%+ short or 5+ days to cover.',
  insider: 'Net open market insider dollars over 90 days, leaving out sales made under 10b5-1 plans (scheduled in advance). Only SEC Form 4 code P purchases at a real price count as buying; grants (A), exercises (M), $0 and compensation rows are excluded. 10b5-1 plan trades are flagged and buys count at half weight. Plan selling means the only sales were pre-scheduled 10b5-1 sales.',
  velocity: 'Mention velocity: Reddit mentions today vs the average of the prior days we have stored (up to 7), or vs 24 hours ago until that history exists.',
  range: 'Where the price sits between the high and low of the chosen window. 0% = at the low, 100% = at the high.',
};
export const tip = (k) => (TIPS[k] ? ` data-tip="${esc(TIPS[k])}" tabindex="0"` : '');

export function spark(values, w = 120, h = 34, tier = null) {
  const v = (values || []).filter(ok);
  if (v.length < 2) return '<svg class="dk-spark"></svg>';
  const min = Math.min(...v);
  const max = Math.max(...v);
  const rng = max - min || 1;
  const pts = v.map((x, i) => `${((i / (v.length - 1)) * w).toFixed(1)},${(h - 2 - ((x - min) / rng) * (h - 4)).toFixed(1)}`).join(' ');
  const up = v[v.length - 1] >= v[0];
  const col = up ? 'var(--dk-up)' : 'var(--dk-down)';
  return `<svg class="dk-spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true"><polygon points="0,${h} ${pts} ${w},${h}" fill="${col}" opacity=".09"/><polyline points="${pts}" fill="none" stroke="${col}" stroke-width="1.5" stroke-linejoin="round" vector-effect="non-scaling-stroke"/></svg>`;
}

export function rangeBar(r, label = '') {
  if (!r) return '<div class="dk-range muted">Range n/a</div>';
  const p = Math.round((r.pos ?? 0.5) * 100);
  return `<div class="dk-range"${tip('range')}>
    <div class="dk-range-top"><span>${esc(label)}</span><span class="mono">${p}%</span></div>
    <div class="dk-range-bar"><i style="left:${p}%"></i></div>
    <div class="dk-range-ends mono"><span>${fmt(r.lo)}</span><span>${fmtPct(r.offHighPct)} off high</span><span>${fmt(r.hi)}</span></div>
  </div>`;
}

export const RANGE_OPTS = [
  [14, '14D'],
  [30, '30D'],
  [90, '90D'],
  [252, '52W'],
];

export const rsiCls = (v) => (!ok(v) ? '' : v < 30 ? 'oversold' : v > 70 ? 'overbought' : '');

// Grid storage. Signed in: one of the account's named watchlists (a list
// called "Pro desk" by default, made on first visit from this browser's saved
// tickers), so the grid follows the user across devices and shows on the
// Watchlists page too. Signed out: localStorage in this browser.
const KEY = 'desk:grid:v1';
const LIST_KEY = 'desk:list:v1';
export const DESK_LIST = 'Pro desk';
export const DEFAULT_GRID = ['NVDA', 'AAPL', 'TSLA', 'PLTR', 'MSFT', 'AMD'];
function localList() {
  try {
    const v = JSON.parse(localStorage.getItem(KEY));
    if (Array.isArray(v)) return v.filter((x) => typeof x === 'string');
  } catch {}
  return [...DEFAULT_GRID];
}
function saveLocal(list) {
  try {
    localStorage.setItem(KEY, JSON.stringify([...new Set(list)].slice(0, 40)));
  } catch {}
}
const st = { mode: 'local', lists: [], listId: null, tickers: [], note: '' };
let ready = null;
export const store = () => st;
export function initStore(force = false) {
  if (ready && !force) return ready;
  ready = (async () => {
    const { getMe, req } = await import('/session.js');
    const user = await getMe();
    if (!user) {
      Object.assign(st, { mode: 'local', lists: [], listId: null, tickers: localList(), note: '' });
      return st;
    }
    try {
      let { lists } = await req('GET', '/api/watchlist/tickers');
      let saved = null;
      try {
        saved = parseInt(localStorage.getItem(LIST_KEY), 10);
      } catch {}
      let list = lists.find((l) => l.id === saved) || lists.find((l) => l.name === DESK_LIST);
      st.note = '';
      if (!list) {
        try {
          const r = await req('POST', '/api/watchlist/import', { newName: DESK_LIST, tickers: localList() });
          ({ lists } = await req('GET', '/api/watchlist/tickers'));
          list = lists.find((l) => l.id === r.list.id);
          st.note = `Made a "${DESK_LIST}" list in your account from the tickers saved in this browser.`;
        } catch (e) {
          list = lists[0];
          st.note = `Could not make a "${DESK_LIST}" list (${e.message}), so the grid shows "${list.name}".`;
        }
      }
      Object.assign(st, { mode: 'account', lists, listId: list.id, tickers: [...list.tickers] });
      try {
        localStorage.setItem(LIST_KEY, String(list.id));
      } catch {}
    } catch (e) {
      Object.assign(st, { mode: 'local', lists: [], listId: null, tickers: localList(), note: `Could not reach your watchlists (${e.message}); showing this browser's list.` });
    }
    return st;
  })();
  return ready;
}
export async function useList(id) {
  const l = st.lists.find((x) => x.id === id);
  if (!l) return st;
  try {
    localStorage.setItem(LIST_KEY, String(id));
  } catch {}
  return initStore(true);
}
export const gridList = () => st.tickers;
export const inGrid = (t) => st.tickers.includes(t);
export async function addTicker(t) {
  await initStore();
  if (inGrid(t)) return;
  if (st.mode === 'account') {
    const { req } = await import('/session.js');
    await req('POST', '/api/watchlist', { ticker: t, list: st.listId });
    st.tickers = [...st.tickers, t];
  } else {
    st.tickers = [t, ...st.tickers];
    saveLocal(st.tickers);
  }
}
export async function removeTicker(t) {
  await initStore();
  if (st.mode === 'account') {
    const { req } = await import('/session.js');
    await req('DELETE', `/api/watchlist/${encodeURIComponent(t)}?list=${st.listId}`);
  }
  st.tickers = st.tickers.filter((x) => x !== t);
  if (st.mode === 'local') saveLocal(st.tickers);
}
export async function toggleGrid(t) {
  if (inGrid(t)) await removeTicker(t);
  else await addTicker(t);
  return inGrid(t);
}
window.addEventListener('auth-change', () => {
  ready = null;
});
// Every saved stock, the Pro desk ones first, for pages that only read them.
// Unlike initStore it never makes a list in the account.
export async function savedTickers() {
  const { getMe, req } = await import('/session.js');
  if (!(await getMe())) return localList();
  const { lists } = await req('GET', '/api/watchlist/tickers');
  let id = null;
  try {
    id = parseInt(localStorage.getItem(LIST_KEY), 10);
  } catch {}
  const desk = lists.find((l) => l.id === id) || lists.find((l) => l.name === DESK_LIST);
  return [...new Set([...(desk ? desk.tickers : localList()), ...lists.flatMap((l) => l.tickers)])];
}
export function prefs() {
  try {
    return { filter: 'all', sort: 'score', range: 30, ...(JSON.parse(localStorage.getItem('desk:prefs:v1')) || {}) };
  } catch {
    return { filter: 'all', sort: 'score', range: 30 };
  }
}
export function savePrefs(p) {
  try {
    localStorage.setItem('desk:prefs:v1', JSON.stringify(p));
  } catch {}
}

// Loads a desk report. The analysis is warmed in its own request first, so
// the heavy upstream fetches never share one Worker request with the report.
const memo = new Map();
export async function loadDesk(api, t, view = 'full', fresh = false) {
  const k = `${t}:${view}`;
  const m = memo.get(k);
  if (!fresh && m && Date.now() - m.at < 5 * 60e3) return m.data;
  await api(`/api/analyze/${encodeURIComponent(t)}?warm=1`);
  const data = await api(`/api/desk/${encodeURIComponent(t)}${view === 'card' ? '?view=card' : ''}`);
  memo.set(k, { at: Date.now(), data });
  return data;
}
export function peekDesk(t, view = 'card') {
  const m = memo.get(`${t}:${view}`);
  return m ? m.data : null;
}

export async function pool(items, n, fn) {
  let i = 0;
  const run = async () => {
    while (i < items.length) {
      const k = i++;
      try {
        await fn(items[k], k);
      } catch {}
    }
  };
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, run));
}

// Live quotes (shared /api/quotes route, 6 tickers per call).
export async function liveQuotes(api, tickers) {
  const out = new Map();
  for (let i = 0; i < tickers.length; i += 6) {
    try {
      const d = await api(`/api/quotes?t=${tickers.slice(i, i + 6).map(encodeURIComponent).join(',')}`);
      for (const q of d.items || []) if (ok(q.price)) out.set(q.ticker, q);
    } catch {}
  }
  return out;
}

export function badge(signal, big = false) {
  if (!signal) return '';
  return `<span class="dk-badge t-${signal.tier}${big ? ' big' : ''}"${tip('score')}><i class="dot"></i>${esc(TIER[signal.tier].label)}<b class="mono">${signal.score}/100</b></span>`;
}

// Ticker search with suggestions, used by the grid toolbar.
export function wireSearch(input, list, api, onPick) {
  let items = [];
  let idx = -1;
  let timer;
  const pick = (sym) => {
    list.hidden = true;
    input.value = '';
    onPick(String(sym || '').trim().toUpperCase().replace(/^\$/, ''));
  };
  input.addEventListener('input', () => {
    clearTimeout(timer);
    const q = input.value.trim();
    if (!q) {
      list.hidden = true;
      return;
    }
    timer = setTimeout(async () => {
      try {
        items = await api(`/api/search?q=${encodeURIComponent(q)}`);
      } catch {
        items = [];
      }
      idx = -1;
      if (!items.length || input.value.trim() !== q) {
        list.hidden = true;
        return;
      }
      list.innerHTML = items.map((s, i) => `<li data-i="${i}"><b class="mono">${esc(s.symbol)}</b><span>${esc(s.name)}</span></li>`).join('');
      list.hidden = false;
    }, 180);
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (idx >= 0 && items[idx]) pick(items[idx].symbol);
      else if (input.value.trim()) pick(input.value);
      return;
    }
    if (list.hidden) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      idx = (idx + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
      [...list.children].forEach((li, i) => li.classList.toggle('active', i === idx));
    } else if (e.key === 'Escape') list.hidden = true;
  });
  list.addEventListener('mousedown', (e) => {
    const li = e.target.closest('li');
    if (li) pick(items[+li.dataset.i].symbol);
  });
  input.addEventListener('blur', () => setTimeout(() => (list.hidden = true), 150));
  return pick;
}
