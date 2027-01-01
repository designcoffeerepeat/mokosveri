// Homepage redesign tests (src/looktests.js). Loads in <head>, before every
// other script, on the test pages only.
//
// 1. Tests 1 and 2 cover the homepage, so any other route opens on the real
//    site. Test 3 covers every page and keeps its links inside the test.
// 2. Adds the opening block of each test above the homepage's own sections. Its
//    numbers come from the same feeds the page reads, fetched once.
(() => {
  const root = document.documentElement;
  const n = root.dataset.test;
  const yolo = /\/yolo\/?$/.test(location.pathname);
  const isHome = (h) => !yolo && (!h || h === '#' || h === '#/' || /^#\/\?/.test(h));
  const mark = () => { root.dataset.page = yolo ? 'yolo' : isHome(location.hash) ? 'home' : location.hash.slice(2).split(/[/?]/)[0]; };
  if (n === '3') {
    const base = '/test-3';
    // The site's router sends #/yolo to the live page.
    const toYolo = () => /^#\/yolo\b/.test(location.hash) && (location.replace(`${base}/yolo`), true);
    toYolo();
    mark();
    window.addEventListener('hashchange', (e) => { if (toYolo()) e.stopImmediatePropagation(); else mark(); });
    // Links the pages write to / and /yolo, fixed before the click so a new tab
    // is right too. "Current" opens the live version of the page on screen.
    const fix = (e) => {
      const a = e.target.closest && e.target.closest('a[href]');
      if (!a) return;
      const to = a.getAttribute('href');
      if (a.hasAttribute('data-live')) a.href = `${yolo ? '/yolo' : '/'}${location.search}${location.hash}`;
      else if (/^\/yolo(?=$|[?#])/.test(to)) a.setAttribute('href', base + to);
      else if (/^\/(?=$|[?#])/.test(to)) a.setAttribute('href', base + to.slice(1));
    };
    for (const type of ['pointerover', 'pointerdown', 'focusin', 'click']) document.addEventListener(type, fix, true);
    // The section nav's links get the icon of the section they lead to.
    if (!yolo) document.addEventListener('DOMContentLoaded', async () => {
      const { styleFor, iconSvg } = await import('/sectionicons.js');
      const add = () => document.querySelectorAll(':is(.sbar-list, .sbar-menu, .snav-sheet) a[data-i]:not(:has(> .nic))').forEach((a) => {
        a.insertAdjacentHTML('afterbegin', iconSvg(styleFor(a.textContent).icon).replace('"sic"', '"nic"'));
      });
      for (const box of document.querySelectorAll('.sbar, .snav-sheet')) new MutationObserver(add).observe(box, { childList: true, subtree: true });
      add();
    });
  } else {
    if (!isHome(location.hash)) return location.replace(`/${location.hash}`);
    mark();
    window.addEventListener('hashchange', (e) => {
      if (isHome(location.hash)) return;
      e.stopImmediatePropagation(); // the page's own router must not draw it here
      location.replace(`/${location.hash}`);
    });
  }
  if (yolo) return;

  // The opening block and the page ask for the same feeds while loading.
  const SHARED = ['/api/buzz', '/api/breakout', '/api/events', '/api/homedefault'];
  const real = window.fetch.bind(window);
  const seen = new Map();
  window.fetch = (input, init) => {
    const method = ((init && init.method) || 'GET').toUpperCase();
    if (typeof input !== 'string' || method !== 'GET' || !SHARED.includes(input)) return real(input, init);
    const hit = seen.get(input);
    if (hit && Date.now() - hit.at < 20e3) return hit.p.then((r) => r.clone());
    const p = Promise.all([real(input, init), input === '/api/buzz' ? fonts : null]).then(([r]) => r);
    seen.set(input, { at: Date.now(), p });
    p.catch(() => seen.delete(input));
    return p.then((r) => r.clone());
  };
  // The section nav measures its links when the buzz board arrives, so that
  // waits (briefly) for the test's own fonts.
  const fonts = new Promise((ok) => {
    setTimeout(ok, 2000);
    window.addEventListener('DOMContentLoaded', () => {
      const f = ["500 14px Inter", "400 13px 'Roboto Mono'"].map((x) => document.fonts.load(x));
      Promise.allSettled(f).then(() => { ok(); window.dispatchEvent(new Event('resize')); });
    });
  });
  const get = (u) => window.fetch(u).then((r) => (r.ok ? r.json() : null)).catch(() => null);

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const num = (v, d = 2) => (v == null || !isFinite(v) ? 'n/a' : Number(v).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }));
  const pct = (v) => (v == null || !isFinite(v) ? '' : `${v > 0 ? '+' : ''}${Number(v).toFixed(2)}%`);
  const tone = (v) => (v > 0 ? 'up' : v < 0 ? 'down' : '');
  const money = (v) => (v >= 1e6 ? `$${(v / 1e6).toFixed(1)}M` : `$${Math.round(v / 1e3)}K`);
  const href = (t) => `#/t/${encodeURIComponent(t)}`;
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  const jump = (to, cls, text) => `<button type="button" class="${cls}" data-to="${to}">${text}</button>`;

  // ---------- test 1: a skyline of today's bullish scores ----------
  // Each block is a stock, as tall as its buzz score, tallest at the back.
  function skyline(rows) {
    const COLS = 4, ROWS = 3, S = 62, G = 92, X = 0.866, Y = 0.5;
    const spots = [];
    for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) spots.push({ r, c });
    spots.sort((a, b) => a.r + a.c - b.r - b.c || a.r - b.r);
    const top = Math.max(...rows.map((r) => r.score), 1);
    const blocks = rows.slice(0, spots.length).map((row, i) => {
      const { r, c } = spots[i];
      const h = 34 + (Math.max(row.score, 0) / top) * 120;
      const x = (c - r) * G * X;
      const y = (c + r) * G * Y - h;
      const w = S * X, d = S * Y;
      const p = (...pts) => pts.map(([a, b]) => `${a.toFixed(1)},${b.toFixed(1)}`).join(' ');
      return `<a href="${href(row.ticker)}" class="lt-block${i ? '' : ' lead'}" style="--i:${i}" aria-label="${esc(`${row.ticker}, buzz score ${row.score}`)}">
        <polygon class="l" points="${p([x - w, y + d], [x, y + 2 * d], [x, y + 2 * d + h], [x - w, y + d + h])}"/>
        <polygon class="r" points="${p([x + w, y + d], [x, y + 2 * d], [x, y + 2 * d + h], [x + w, y + d + h])}"/>
        <polygon class="t" points="${p([x, y], [x + w, y + d], [x, y + 2 * d], [x - w, y + d])}"/>
        <text class="tk" transform="matrix(${X} ${Y} 0 1 ${(x - w / 2).toFixed(1)} ${(y + 1.5 * d + 20).toFixed(1)})">${esc(row.ticker)}</text>
        <text class="sc" transform="matrix(${X} ${Y} ${-X} ${Y} ${x.toFixed(1)} ${(y + d).toFixed(1)})" dy="6">${row.score}</text>
      </a>`;
    });
    return `<svg viewBox="-246 -182 574 506" role="group" aria-label="Bullish buzz scores as blocks, the tallest being the highest score">${blocks.join('')}</svg>`;
  }

  // Faint characters behind the skyline, spelled from the tickers on the board.
  function glyphs(all) {
    const src = all.map((r) => `${r.ticker}${Math.round(r.price || 0)}`).join('') || 'MX';
    let out = '';
    let seed = 7; // the same scatter on every load
    for (let i = 0; i < 26 * 44; i++) {
      seed = (seed * 48271) % 2147483647;
      out += seed % 100 < 16 ? src[seed % src.length] : ' ';
    }
    return out.replace(/(.{44})/g, '$1\n');
  }

  function hero1({ buzz, breakout }) {
    const picks = (breakout && breakout.picks) || [];
    const lead = picks[0];
    const bulls = ((buzz && buzz.positive) || []).filter((r) => r.score > 0);
    const lines = picks.length ? [picks.length === 1 ? '1 stock is set up' : `${picks.length} stocks are set up`, 'to break out.'] : ['No breakouts', 'are set up now.'];
    const sub = lead
      ? `${esc(lead.name || lead.ticker)} (<a href="${href(lead.ticker)}">${esc(lead.ticker)}</a>) leads the list${lead.reliability ? ` with a reliability grade of ${esc(lead.reliability.grade)}` : ''}. ${lead.toTrigger > 0 ? `It is ${num(lead.toTrigger, 1)}% below the price it needs to clear.` : ''}`
      : 'Nothing passes the filters at the moment. The list rebuilds every hour.';
    return `<div class="lt-copy">
        <h1>${lines.map((l) => `<span><b>${l}</b><i aria-hidden="true"></i></span>`).join('')}</h1>
        <p>${sub}</p>
        <div class="lt-acts">${jump('.breakout', 'lt-go', 'See the breakouts')}${jump('.mnews', 'lt-plain', 'Read the market news')}</div>
      </div>
      ${bulls.length ? `<figure class="lt-fig"><pre aria-hidden="true">${esc(glyphs((buzz && buzz.all) || []))}</pre>${skyline(bulls)}<figcaption>Bullish buzz by score. Tap a block to open the stock.</figcaption></figure>` : ''}`;
  }

  // ---------- test 2: tiles ----------
  // The leading breakout pick, drawn like a construction drawing.
  function blueprint(p) {
    const W = 560, H = 250, L = 20, R = 540, T = 62, B = 196;
    const vals = (p.spark || []).filter((v) => v != null);
    if (vals.length < 2) return '';
    const hi = Math.max(...vals, p.trigger || 0), lo = Math.min(...vals);
    const x = (i) => L + (i / (vals.length - 1)) * (R - L - 70);
    const y = (v) => B - ((v - lo) / (hi - lo || 1)) * (B - T);
    const ex = x(vals.length - 1), ey = y(vals.at(-1));
    const ty = p.trigger ? y(p.trigger) : null;
    return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(`${p.ticker} recent price, now ${num(p.price)}${p.trigger ? `, breaks out over ${num(p.trigger)}` : ''}`)}">
      <g class="g"><path d="M${L} ${B}H${R}M${ex} 30V${H - 20}"/><circle cx="${ex}" cy="${ey}" r="46"/>${ty != null ? `<path d="M${L} ${ty}H${R}"/>` : ''}</g>
      <polyline points="${vals.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ')}"/>
      <rect x="${ex - 7}" y="${ey - 7}" width="14" height="14"/>
    </svg>`;
  }

  function nextEvent(ev) {
    const now = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date());
    return ((ev && ev.events) || [])
      .filter((e) => e.date >= now && e.impact >= 3 && e.type !== 'earnings' && !e.result)
      .sort((a, b) => a.date.localeCompare(b.date) || (a.time || '99').localeCompare(b.time || '99'))[0];
  }

  function hero2({ buzz, breakout, events, markets }) {
    const picks = (breakout && breakout.picks) || [];
    const lead = picks[0];
    const all = (buzz && buzz.all) || [];
    const up = all.filter((r) => r.score > 0).length;
    const down = all.filter((r) => r.score < 0).length;
    const ins = (buzz && buzz.insiderBuys) || [];
    const big = ins.slice().sort((a, b) => b.total_value - a.total_value)[0];
    const e = nextEvent(events);
    const day = e && new Date(`${e.date}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
    const quotes = ((((markets && markets.groups) || []).find((g) => g.id === 'markets') || {}).items || []).filter((q) => q.price != null && ['ES=F', 'NQ=F', 'VIX', 'BTC-USD'].includes(q.ticker));
    const tile = (cls, body) => `<div class="lt-tile ${cls}">${body}</div>`;
    return [
      tile('lt-ink', `<span class="lt-mark" aria-hidden="true"></span><div><h1>${picks.length ? `${plural(picks.length, 'stock', 'stocks')} set up to break out.` : 'No breakouts set up right now.'}</h1><p>Insiders, Congress, social chatter and the chart, lined up.</p></div>${jump('.breakout', 'lt-cap', 'See the breakouts')}`),
      lead ? `<a class="lt-tile lt-signal" href="${href(lead.ticker)}"><span class="lt-sig-h"><b>${esc(lead.ticker)}</b><span>${esc(lead.name || '')}</span><em>Top pick${lead.reliability ? `, grade ${esc(lead.reliability.grade)}` : ''}</em></span>${blueprint(lead)}<span class="lt-sig-f"><span>Now <b>${num(lead.price)}</b></span>${lead.trigger ? `<span>Breaks out over <b>${num(lead.trigger)}</b></span>` : ''}</span></a>` : '',
      big ? tile('lt-ins', `<h2>Largest insider buying</h2><p class="lt-big">${money(big.total_value)}</p><p><a href="${href(big.ticker)}">${esc(big.ticker)}</a> ${esc(big.issuer || '')}, ${plural(big.buyers, 'insider', 'insiders')} in ${buzz.insiderDays} days</p>`) : '',
      e ? tile('lt-ev', `<h2>Next big event</h2><p class="lt-big sm">${esc(day)}</p><p><a href="#/events">${esc(e.title)}</a></p>`) : '',
      quotes.length ? tile('lt-mk', quotes.map((q) => `<a href="${href(q.ticker)}"><span>${esc(q.name)}</span><b>${num(q.price, q.price >= 1000 ? 0 : 2)}</b><em class="${tone(q.change1d)}">${q.change1d == null ? '' : pct(q.change1d)}</em></a>`).join('')) : '',
      up + down ? tile('lt-bal', `<h2>Buzz board balance</h2><div class="lt-sq" role="img" aria-label="${up} bullish, ${down} bearish">${'<i class="up"></i>'.repeat(up)}${'<i class="down"></i>'.repeat(down)}</div><p><b class="up">${up} bullish</b><b class="down">${down} bearish</b></p>`) : '',
    ].join('');
  }

  // ---------- test 3: split panels ----------
  // The leading pick as one thin line ending in an arrow.
  function arrowLine(p) {
    const vals = (p.spark || []).filter((v) => v != null);
    if (vals.length < 2) return '';
    const hi = Math.max(...vals, p.trigger || 0), lo = Math.min(...vals);
    const pts = vals.map((v, i) => [12 + (i / (vals.length - 1)) * 540, 250 - ((v - lo) / (hi - lo || 1)) * 220]);
    const ty = p.trigger ? 250 - ((p.trigger - lo) / (hi - lo || 1)) * 220 : null;
    return `<svg viewBox="0 0 600 270" role="img" aria-label="${esc(`${p.ticker} recent price, now ${num(p.price)}${p.trigger ? `, breaks out over ${num(p.trigger)}` : ''}`)}">
      <defs><marker id="ltArrow" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="9" markerHeight="9" orient="auto"><path d="M0 0L10 5L0 10z"/></marker></defs>
      ${ty != null ? `<path class="tr" d="M12 ${ty.toFixed(1)}H588"/>` : ''}
      <polyline points="${pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ')}" marker-end="url(#ltArrow)"/>
    </svg>`;
  }

  function hero3({ buzz, breakout }) {
    const picks = (breakout && breakout.picks) || [];
    const lead = picks[0];
    return `${lead ? `<a class="lt-panel" href="${href(lead.ticker)}"><span class="lt-pan-h"><b>${esc(lead.ticker)}</b><span>${esc(lead.name || '')}</span></span>${arrowLine(lead)}<span class="lt-pan-f"><span>Now ${num(lead.price)}</span>${lead.trigger ? `<span><i></i>Breaks out over ${num(lead.trigger)}</span>` : ''}${lead.reliability ? `<span>Grade ${esc(lead.reliability.grade)}</span>` : ''}</span></a>` : ''}
      <div class="lt-say">
        <svg class="lt-glyph" viewBox="0 0 72 72" aria-hidden="true"><defs><pattern id="ltDots" width="3" height="3" patternUnits="userSpaceOnUse"><rect width="1.2" height="1.2"/></pattern></defs><path d="M36 4L4 36h14v32h18z"/><path d="M36 4l32 32H54v32H36z" fill="url(#ltDots)"/></svg>
        <div><h1>${picks.length ? `${plural(picks.length, 'stock', 'stocks')} set up<br>to break out.` : 'No breakouts<br>set up right now.'}</h1>
        <p>Found where insider buying, Congress trades, social chatter and the chart line up.</p></div>
        ${jump('.breakout', 'lt-down', '<span>See the breakouts</span><span aria-hidden="true">↓</span>')}
      </div>`;
  }

  // The strip under the header: the strongest scores on the buzz board.
  function strip(buzz) {
    const rows = [...((buzz && buzz.positive) || []).slice(0, 8).map((r) => [r, 'bullish']), ...((buzz && buzz.negative) || []).slice(0, 6).map((r) => [r, 'bearish'])];
    if (!rows.length) return null;
    const items = (hide) => `<span class="lt-run"${hide ? ' aria-hidden="true"' : ''}>${rows.map(([r, side]) => `<a href="${href(r.ticker)}"${hide ? ' tabindex="-1"' : ''}>+++ <b>${esc(r.ticker)}</b> ${side} ${Math.abs(r.score)}</a>`).join('')}</span>`;
    const el = document.createElement('nav');
    el.className = 'lt-strip';
    el.setAttribute('aria-label', 'Strongest buzz scores');
    el.innerHTML = items(false) + items(true);
    return el;
  }

  const all = async (o) => Object.fromEntries(await Promise.all(Object.entries(o).map(async ([k, p]) => [k, await p])));
  const open = async () => {
    const main = { buzz: get('/api/buzz'), breakout: get('/api/breakout') };
    const extra = n === '2' ? { events: get('/api/events'), markets: get('/api/homedefault') } : {};
    const box = document.createElement('section');
    box.className = `wrap lt-hero lt-wait`;
    box.setAttribute('aria-label', 'Today at a glance');
    document.querySelector('.top-area').after(box);
    box.addEventListener('click', (e) => {
      const to = e.target.closest('[data-to]');
      const el = to && document.querySelector(to.dataset.to);
      if (el) el.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    });
    const d = await all({ ...main, ...extra });
    box.classList.remove('lt-wait');
    if (!d.buzz && !d.breakout) return box.remove();
    box.innerHTML = { 1: hero1, 2: hero2, 3: hero3 }[n](d);
    const run = n === '3' && strip(d.buzz);
    if (run) document.querySelector('.top-area').before(run);
  };
  // Drawn the first time the homepage is on screen; the stylesheet hides it elsewhere.
  let drawn = false;
  const draw = () => { if (!drawn && isHome(location.hash)) { drawn = true; open(); } };
  document.addEventListener('DOMContentLoaded', draw);
  window.addEventListener('hashchange', draw);
})();
