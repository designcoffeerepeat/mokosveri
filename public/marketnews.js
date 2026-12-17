// Market news: home page section below the breakout watch. The stories most
// likely to drive the market today and this week, in three columns (hard
// news, analyst calls, social chatter), with this week's scheduled catalysts
// on top. Data from /api/marketnews and /api/events. Pure helpers are
// exported for the tests.
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const SHOW = 6;

export function ago(iso, now = Date.now()) {
  const m = Math.round((now - Date.parse(iso)) / 60000);
  if (!isFinite(m)) return '';
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  if (m < 48 * 60) return `${Math.round(m / 60)} hr ago`;
  return `${Math.round(m / 1440)} days ago`;
}

const THEME_LABEL = {
  fed: 'Fed and rates', inflation: 'Inflation', jobs: 'Jobs', tariffs: 'Trade and tariffs', growth: 'Economy', yields: 'Bonds and the dollar', earnings: 'Earnings',
  ai: 'AI and chips', energy: 'Oil and energy', geo: 'Geopolitics', fiscal: 'Washington', deals: 'Deals', crypto: 'Crypto', analyst: 'Analyst call',
};

// Only http(s) links leave the site.
const safeUrl = (u) => (/^https?:\/\//i.test(String(u || '')) ? String(u) : null);
const toneTag = (t) => (t > 0 ? '<span class="mn-tone up" title="Headline reads positive">▲</span>' : t < 0 ? '<span class="mn-tone down" title="Headline reads negative">▼</span>' : '');
const tickerChips = (ts) => (ts || []).map((t) => `<a class="mn-tk" href="#/t/${encodeURIComponent(t)}">${esc(t)}</a>`).join('');

export function itemHtml(it, i, now = Date.now()) {
  const url = safeUrl(it.link);
  const title = url ? `<a class="mn-title" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(it.title)}</a>` : `<span class="mn-title">${esc(it.title)}</span>`;
  const who = it.kind === 'social' ? [it.platform, it.user ? `@${it.user}` : null].filter(Boolean).join(' ') : it.publisher;
  const reach = it.kind === 'social'
    ? [it.likes ? `${it.likes.toLocaleString('en-US')} ${it.platform && /Reddit/.test(it.platform) ? 'upvotes' : 'likes'}` : null, it.comments ? `${it.comments.toLocaleString('en-US')} comments` : null].filter(Boolean).join(', ')
    : it.sources > 1 ? `${it.sources} outlets` : '';
  const meta = [who ? `<b>${esc(who)}</b>` : '', it.time ? esc(ago(it.time, now)) : '', reach ? esc(reach) : ''].filter(Boolean).join('<i>·</i>');
  const themes = (it.themes || []).filter((t) => t !== 'analyst' || it.kind !== 'analyst').slice(0, 2).map((t) => `<span class="mn-theme">${esc(THEME_LABEL[t] || t)}</span>`).join('');
  return `<li class="mn-item${i >= SHOW ? ' mn-extra' : ''}" data-themes="${esc((it.themes || []).join(' '))}">
    <div class="mn-line">${toneTag(it.tone)}${title}</div>
    <div class="mn-meta">${meta}</div>
    ${themes || (it.tickers || []).length ? `<div class="mn-tags">${themes}${tickerChips(it.tickers)}</div>` : ''}
  </li>`;
}

function column(id, title, sub, items, extra = '', now = Date.now()) {
  const list = items.length ? `<ul class="mn-list">${items.map((it, i) => itemHtml(it, i, now)).join('')}</ul>` : '<div class="empty small">Nothing from these sources right now.</div>';
  const more = items.length > SHOW ? `<button type="button" class="btn-ghost sm mn-more" aria-expanded="false" data-more="Show all ${items.length}" data-less="Show fewer">Show all ${items.length}</button>` : '';
  return `<div class="mn-col card" data-col="${id}"><div class="mn-col-head"><h3>${esc(title)}</h3><small class="muted">${esc(sub)}</small></div>${extra}${list}${more}</div>`;
}

// ---------- this week's catalysts (from the market events calendar) ----------
const DAY = 864e5;
const ymd = (d) => d.toISOString().slice(0, 10);
const todayET = (now) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(now));

// Weekdays from today through Friday. On a weekend, the coming Monday to Friday.
export function weekDays(now = Date.now()) {
  let d = new Date(todayET(now) + 'T12:00:00Z');
  while (d.getUTCDay() === 0 || d.getUTCDay() === 6) d = new Date(d.getTime() + DAY);
  const out = [];
  while (d.getUTCDay() >= 1 && d.getUTCDay() <= 5) {
    out.push(ymd(d));
    d = new Date(d.getTime() + DAY);
  }
  return out;
}

// High impact events by day: rated 2 or 3, earnings only for the biggest names.
export function weekCatalysts(events, now = Date.now()) {
  const days = weekDays(now);
  return days.map((date) => {
    const list = (events || []).filter((e) => e.date === date && (e.type === 'earnings' ? e.impact >= 3 : e.impact >= 2));
    const earn = list.filter((e) => e.type === 'earnings');
    const other = list.filter((e) => e.type !== 'earnings').sort((a, b) => b.impact - a.impact || (a.time || '99').localeCompare(b.time || '99'));
    return { date, events: other, earnings: earn.filter((e) => (e.tickers || [])[0]).map((e) => ({ t: e.tickers[0], session: e.session || null })) };
  });
}

const fmtTime = (t) => {
  const m = String(t || '').match(/^(\d\d):(\d\d)$/);
  if (!m) return '';
  const h = +m[1];
  return `${h % 12 || 12}:${m[2]} ${h < 12 ? 'am' : 'pm'}`;
};
const dayName = (s) => new Date(s + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });

export function catalystsHtml(week, now = Date.now()) {
  if (!week.length) return '';
  const today = todayET(now);
  const cells = week
    .map((d) => {
      const evs = d.events.slice(0, 4).map((e) => `<li class="imp${e.impact}"><span class="mono">${esc(fmtTime(e.time) || '')}</span>${esc(e.title)}${e.result && e.result.label ? ` <em class="muted">${esc(e.result.label)}</em>` : ''}</li>`).join('');
      const earn = d.earnings.length ? `<li class="imp3 mn-earn"><span class="mono">Earnings</span>${d.earnings.map(({ t, session }) => `<a class="mn-tk" href="#/t/${encodeURIComponent(t)}"${session ? ` title="${esc(session)}"` : ''}>${esc(t)}${session === 'Before the open' ? ' <small class="muted">pre</small>' : session === 'After the close' ? ' <small class="muted">post</small>' : ''}</a>`).join('')}</li>` : '';
      const body = evs || earn ? `<ul>${evs}${earn}</ul>` : '<p class="muted small">No major events scheduled</p>';
      return `<div class="mn-day${d.date === today ? ' today' : ''}"><div class="mn-day-h">${d.date === today ? 'Today' : esc(dayName(d.date))}</div>${body}</div>`;
    })
    .join('');
  return `<div class="mn-week card"><div class="mn-col-head"><h3>Scheduled this week</h3><a class="small" href="#/events">Full calendar →</a></div><div class="mn-days">${cells}</div></div>`;
}

export function themesHtml(themes) {
  if (!(themes || []).length) return '';
  return `<div class="mn-themes" role="group" aria-label="Filter stories by theme"><span class="muted small">Driving the tape:</span><button type="button" class="mn-chip on" data-theme="">All</button>${themes.map((t) => `<button type="button" class="mn-chip" data-theme="${esc(t.id)}">${esc(t.label)} <b>${t.count}</b></button>`).join('')}</div>`;
}

function socialExtra(d) {
  const spikes = (d.spikes || []).slice(0, 6);
  const trend = (d.trending || []).slice(0, 8);
  const sp = spikes.length ? `<div class="mn-strip"><small class="muted">Reddit mention spikes</small>${spikes.map((s) => `<a class="mn-tk" href="#/t/${encodeURIComponent(s.ticker)}" title="${esc(`${s.mentions} mentions in 24 hours, ${s.before} the day before`)}">${esc(s.ticker)}${s.change != null ? ` <em class="${s.change >= 0 ? 'up' : 'down'}">${s.change >= 0 ? '+' : ''}${s.change}%</em>` : ''}</a>`).join('')}</div>` : '';
  const tr = trend.length ? `<div class="mn-strip"><small class="muted">Trending on StockTwits</small>${trend.map((t) => `<a class="mn-tk" href="#/t/${encodeURIComponent(t.ticker)}" title="${esc(t.name || '')}">${esc(t.ticker)}</a>`).join('')}</div>` : '';
  return sp + tr;
}

export function marketNewsHtml(d, week = [], now = Date.now()) {
  const down = Object.values((d && d.feeds) || {}).filter((f) => !f.ok).map((f) => f.label);
  const head = `<div class="bo-head mn-head"><h2>What is moving the market</h2><p class="muted">The news most likely to drive stocks today and this week: wire and business news, Wall Street analyst calls, and what traders are posting. Stories carried by several outlets and about the Fed, inflation, jobs and trade rank highest.${d && d.updated ? ` Updated ${esc(ago(d.updated, now))}.` : ''}</p></div>`;
  const brief = d && d.brief ? `<div class="mn-brief card"><small class="muted">AI summary of the headlines below. Check the stories before acting.</small><p>${esc(d.brief)}</p></div>` : '';
  const cols = `<div class="mn-grid">${column('news', 'Headlines', 'Reuters, Bloomberg, AP, WSJ, CNBC, MarketWatch, Yahoo', (d && d.news) || [], '', now)}${column('analyst', 'Analyst calls', 'Upgrades, downgrades, targets and strategist views', (d && d.analyst) || [], '', now)}${column('social', 'Social chatter', 'StockTwits, Bluesky and Reddit mentions', (d && d.social) || [], socialExtra(d || {}), now)}</div>`;
  const note = down.length ? `<p class="muted small mn-note">Not loading right now: ${esc(down.join(', '))}.</p>` : '';
  return `${head}${brief}${catalystsHtml(week, now)}${themesHtml(d && d.themes)}${cols}${note}`;
}

function bind(el) {
  el.querySelectorAll('.mn-more').forEach((btn) =>
    btn.addEventListener('click', () => {
      const col = btn.closest('.mn-col');
      const open = col.classList.toggle('open');
      btn.setAttribute('aria-expanded', String(open));
      btn.textContent = open ? btn.dataset.less : btn.dataset.more;
    })
  );
  el.querySelectorAll('.mn-chip').forEach((chip) =>
    chip.addEventListener('click', () => {
      const t = chip.dataset.theme;
      el.querySelectorAll('.mn-chip').forEach((c) => c.classList.toggle('on', c === chip));
      el.classList.toggle('filtered', !!t);
      el.querySelectorAll('.mn-item').forEach((li) => li.classList.toggle('hit', !!t && li.dataset.themes.split(' ').includes(t)));
    })
  );
}

export async function mountMarketNews(el) {
  el.innerHTML = `<div class="bo-head mn-head"><h2>What is moving the market</h2><p class="muted">Reading the newswires, analyst notes and social feeds…</p></div><div class="mn-grid">${'<div class="mn-col card bo-ghost"></div>'.repeat(3)}</div>`;
  const evP = fetch('/api/events')
    .then((r) => (r.ok ? r.json() : null))
    .then((e) => weekCatalysts((e && e.events) || []))
    .catch(() => []);
  try {
    const r = await fetch('/api/marketnews');
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || `Request failed (${r.status})`);
    el.innerHTML = marketNewsHtml(d, []);
    bind(el);
    const week = await evP;
    if (week.length) {
      const html = catalystsHtml(week);
      const at = el.querySelector('.mn-themes') || el.querySelector('.mn-grid');
      if (at && html) at.insertAdjacentHTML('beforebegin', html);
    }
  } catch (e) {
    el.innerHTML = `<div class="bo-head mn-head"><h2>What is moving the market</h2></div><div class="card empty">Could not load market news: ${esc(e.message)}</div>`;
  }
}
