// Pro desk detail page (#/desk/TICKER): dense terminal style analysis built
// from one DeskReport (/api/desk/TICKER).
import { $, esc, ok, fmt, fmtPct, fmtMoney, fmtShares, dir, tip, shortDate, ago, rangeBar, RANGE_OPTS, rsiCls, inGrid, toggleGrid, initStore, store, loadDesk, liveQuotes, TIER } from './deskcommon.js';
import { mountChart } from './deskchart.js';
import { hasOutlook } from './outlooklogic.js';

const TABS = [
  ['chart', 'Chart'],
  ['next', "What's next"],
  ['smart', 'Smart money'],
  ['social', 'Sentiment'],
  ['fund', 'Fundamentals'],
  ['why', 'Why'],
];

let liveTimer = null;

export async function renderDeskDetail(app, api, t) {
  clearInterval(liveTimer);
  app.innerHTML = `<div class="desk"><div class="dk-loading big">Loading the desk for ${esc(t)}. First load of a ticker can take a few seconds.</div></div>`;
  let r;
  try {
    r = await loadDesk(api, t, 'full');
  } catch (e) {
    app.innerHTML = `<div class="desk"><div class="dk-err"><h2>Could not load ${esc(t)}</h2><p>${esc(e.message)}</p><p><a href="#/desk">Back to the grid</a></p></div></div>`;
    return;
  }
  if (!location.hash.toUpperCase().startsWith(`#/DESK/${t}`)) return;
  draw(app, api, r);
}

function draw(app, api, r) {
  const s = r.signal;
  const ahead = hasOutlook(r.type, r.ticker);
  app.innerHTML = `<div class="desk dk-detail t-${s.tier}">
    <div class="dk-sticky">
      <a class="dk-back" href="#/desk" aria-label="Back to grid">‹ Grid</a>
      <div class="dk-sid"><b class="mono">${esc(r.ticker)}</b><span>${esc(r.name)}</span><small>${esc([r.type, r.sector, r.exchange].filter(Boolean).join(' · '))}</small></div>
      <div class="dk-sp"><span class="mono dk-price" id="dkPx">${fmt(r.quote.price)}</span><span class="mono dk-chg ${dir(r.quote.change1d)}" id="dkChg">${fmtPct(r.quote.change1d, 2)}</span></div>
      <div class="dk-banner t-${s.tier}"${tip('score')}><i class="dot"></i><span>${esc(TIER[s.tier].label)}</span><b class="mono">${s.score}/100</b></div>
      <button class="dk-btn save" id="dkSave" aria-pressed="false"></button>
    </div>
    <nav class="dk-tabs" role="tablist">${TABS.filter(([k]) => k !== 'next' || ahead).map(([k, l], i) => `<button data-tab="${k}" class="${i ? '' : 'on'}" role="tab">${l}</button>`).join('')}</nav>
    <div class="dk-panels" data-active="chart">
      ${ahead ? '<section class="dk-panel" data-tab="next" aria-label="What could happen next"></section>' : ''}
      <section class="dk-panel" data-tab="chart">
        <h2>Chart and technicals</h2>
        <div id="dkChart"></div>
        <div class="dk-sub-grid">
          <div class="dk-box" id="dkRange"></div>
          <div class="dk-box">${momentumHtml(r)}</div>
        </div>
      </section>
      <section class="dk-panel" data-tab="why" id="dkWhy">${whyHtml(r)}</section>
      <section class="dk-panel" data-tab="smart">
        <h2>Smart money and institutional flow <span class="dk-tag">Pro desk</span></h2>
        ${insiderHtml(r)}
        ${optionsHtml(r)}
        ${instHtml(r)}
        ${shortHtml(r)}
      </section>
      <section class="dk-panel" data-tab="social">
        <h2>Social chatter and news sentiment</h2>
        ${socialHtml(r)}
      </section>
      <section class="dk-panel" data-tab="fund">
        <h2>Fundamentals and Wall Street consensus</h2>
        ${fundHtml(r)}
      </section>
    </div>
    <p class="dk-note">Report built ${ago(r.asOf)}${r.stale ? ', refreshing in the background' : ''}. Sources: ${Object.entries(r.sources).map(([k, v]) => `<span class="${v ? 'pos' : 'neg'}">${esc(k)}</span>`).join(' · ')}. <a href="#/t/${encodeURIComponent(r.ticker)}">Classic analysis page</a>. Research only, not financial advice.</p>
  </div>`;

  // Save toggle.
  const save = $('#dkSave', app);
  const paint = () => {
    const on = inGrid(r.ticker);
    save.textContent = on ? '✓ Saved' : '+ Save to grid';
    const l = store().mode === 'account' ? store().lists.find((x) => x.id === store().listId) : null;
    save.title = l ? `Your "${l.name}" watchlist` : 'Saved in this browser';
    save.classList.toggle('on', on);
    save.setAttribute('aria-pressed', String(on));
  };
  initStore().then(paint);
  save.addEventListener('click', async () => {
    save.disabled = true;
    try {
      await toggleGrid(r.ticker);
    } catch (e) {
      save.title = e.message;
    }
    save.disabled = false;
    paint();
  });

  // Tabs (only change the layout on narrow screens).
  const panels = $('.dk-panels', app);
  $('.dk-tabs', app).addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    app.querySelectorAll('.dk-tabs button').forEach((x) => x.classList.toggle('on', x === b));
    panels.dataset.active = b.dataset.tab;
    if (matchMedia('(min-width: 1000px)').matches) {
      const sec = app.querySelector(`.dk-panel[data-tab="${b.dataset.tab}"]`);
      if (sec) window.scrollTo({ top: sec.getBoundingClientRect().top + scrollY - 130, behavior: 'smooth' });
    }
  });

  mountChart($('#dkChart', app), api, r.ticker, r);
  mountRange($('#dkRange', app), api, r);
  if (ahead) import('/outlookpage.js').then((o) => o.mountStrip($('.dk-panel[data-tab="next"]', app), r.ticker, api));

  // Live price in the header.
  const live = async () => {
    const px = $('#dkPx', app);
    if (!px) return clearInterval(liveTimer);
    const q = (await liveQuotes(api, [r.ticker])).get(r.ticker);
    if (!q) return;
    px.textContent = fmt(q.price);
    const c = $('#dkChg', app);
    if (ok(q.change1d)) {
      c.textContent = fmtPct(q.change1d, 2);
      c.className = `mono dk-chg ${dir(q.change1d)}`;
    }
  };
  live();
  liveTimer = setInterval(live, 60e3);
}

// ---------- range ----------
function mountRange(el, api, r) {
  let days = 30;
  let bars = null;
  const stat = (n) => {
    if (bars && bars.length) {
      const w = bars.slice(-n);
      const hi = Math.max(...w.map((b) => b.h));
      const lo = Math.min(...w.map((b) => b.l));
      const p = ok(r.quote.price) ? r.quote.price : w[w.length - 1].c;
      return { days: n, hi, lo, pos: hi > lo ? Math.min(1, Math.max(0, (p - lo) / (hi - lo))) : 0.5, offHighPct: (p / hi - 1) * 100 };
    }
    return r.ranges[n] || r.ranges[String(n)] || null;
  };
  const paint = () => {
    const s = stat(days);
    el.innerHTML = `<h3>X-day high / low range</h3>
      <div class="dk-range-ctl">
        <div class="dk-seg sm">${RANGE_OPTS.map(([d, l]) => `<button data-d="${d}" class="${d === days ? 'on' : ''}">${l}</button>`).join('')}</div>
        <label class="dk-sel">Days <input type="number" min="5" max="252" value="${days}" id="dkDays" class="mono" /></label>
      </div>
      ${
        s
          ? `<div class="dk-kv"><div><span>High</span><b class="mono">${fmt(s.hi)}</b></div><div><span>Low</span><b class="mono">${fmt(s.lo)}</b></div><div><span>% off high</span><b class="mono ${dir(s.offHighPct)}">${fmtPct(s.offHighPct)}</b></div><div><span>Above low</span><b class="mono">${fmtPct(s.lo ? (r.quote.price / s.lo - 1) * 100 : null)}</b></div></div>${rangeBar(s, `${days} day range`)}`
          : '<p class="muted">Range unavailable.</p>'
      }`;
  };
  el.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-d]');
    if (!b) return;
    days = +b.dataset.d;
    paint();
  });
  el.addEventListener('change', (e) => {
    if (e.target.id !== 'dkDays') return;
    const n = Math.round(+e.target.value);
    if (n >= 5 && n <= 252) {
      days = n;
      paint();
    }
  });
  paint();
  api(`/api/chart/${encodeURIComponent(r.ticker)}?range=1y`)
    .then((d) => {
      bars = (d.bars || []).filter((b) => ok(b.h) && ok(b.l));
      paint();
    })
    .catch(() => {});
}

// ---------- momentum ----------
function gauge(v) {
  const val = ok(v) ? Math.max(0, Math.min(100, v)) : 50;
  const a = Math.PI * (1 - val / 100);
  const cx = 60;
  const cy = 56;
  const R = 46;
  const nx = cx + R * Math.cos(a);
  const ny = cy - R * Math.sin(a);
  const arc = (from, to, cls) => {
    const a1 = Math.PI * (1 - from / 100);
    const a2 = Math.PI * (1 - to / 100);
    return `<path class="${cls}" d="M${cx + R * Math.cos(a1)},${cy - R * Math.sin(a1)} A${R},${R} 0 0 1 ${cx + R * Math.cos(a2)},${cy - R * Math.sin(a2)}"/>`;
  };
  return `<svg class="dk-gauge" viewBox="0 0 120 66" aria-hidden="true">${arc(0, 30, 'g-os')}${arc(30, 70, 'g-mid')}${arc(70, 100, 'g-ob')}<line x1="${cx}" y1="${cy}" x2="${nx.toFixed(1)}" y2="${ny.toFixed(1)}" class="g-needle"/><circle cx="${cx}" cy="${cy}" r="3" class="g-hub"/></svg>`;
}

function momentumHtml(r) {
  const t = r.technicals || {};
  const macdState = !ok(t.macdHist) ? 'n/a' : t.macdCross === 'bullish' ? 'Bullish cross' : t.macdCross === 'bearish' ? 'Bearish cross' : t.macdHist > 0 ? 'Above signal' : 'Below signal';
  return `<h3>Momentum and volatility</h3>
    <div class="dk-mom">
      <div class="dk-mom-g"${tip('rsi')}>${gauge(t.rsi14)}<div class="mono ${rsiCls(t.rsi14)}">RSI ${ok(t.rsi14) ? t.rsi14.toFixed(1) : 'n/a'}</div><small>${ok(t.rsi14) ? (t.rsi14 < 30 ? 'Oversold' : t.rsi14 > 70 ? 'Overbought' : 'Normal') : ''}</small></div>
      <div class="dk-kv col">
        <div${tip('macd')}><span>MACD</span><b class="mono ${dir(t.macdHist)}">${esc(macdState)}</b><small class="mono">hist ${fmt(t.macdHist, 3)}</small></div>
        <div${tip('rvol')}><span>RVOL (10d)</span><b class="mono ${ok(t.rvol10) && t.rvol10 >= 1.5 ? 'hot' : ''}">${ok(t.rvol10) ? `${t.rvol10.toFixed(2)}x` : 'n/a'}</b><small class="mono">${fmtShares(t.lastVol)} vs ${fmtShares(t.avgVol10)}</small></div>
        <div${tip('atr')}><span>ATR (14)</span><b class="mono">${fmt(t.atr14)}</b><small class="mono">${ok(t.atrPct) ? `${t.atrPct.toFixed(2)}% of price` : ''}</small></div>
        <div><span>50D / 200D</span><b class="mono">${fmt(t.sma50)} / ${fmt(t.sma200)}</b><small class="mono">${ok(t.relStrength3m) ? `${fmtPct(t.relStrength3m)} vs S&P 3M` : ''}</small></div>
      </div>
    </div>`;
}

// ---------- why ----------
function whyHtml(r) {
  const s = r.signal;
  return `<details class="dk-why" open>
    <summary><h2>Why ${esc(TIER[s.tier].short)}? <span class="mono">${s.score}/100</span></h2></summary>
    <div class="dk-why-sum mono">${s.pillars.map((p) => `${esc(p.label)} <b class="${dir(p.delta)}">${p.points}</b>/${p.max}`).join('  ·  ')}</div>
    ${s.pillars
      .map(
        (p) => `<div class="dk-pillar">
      <div class="dk-pillar-h"><span>${esc(p.label)}</span><b class="mono">${p.points}<small>/${p.max}</small></b></div>
      <div class="dk-pbar"><i style="width:${(p.points / p.max) * 100}%"></i><em style="left:50%"></em></div>
      <ul>${p.items.map((it) => `<li><span class="mono pts ${dir(it.pts)}">${it.pts > 0 ? '+' : ''}${it.pts || '0'}</span>${esc(it.text)}</li>`).join('')}</ul>
    </div>`
      )
      .join('')}
    <p class="dk-fine">Each pillar starts at its midpoint (the tick) and moves by the points shown, held between 0 and its max. Missing data leaves a pillar at neutral. 65+ Bullish / Buy Zone, 40 to 64 Neutral / Hold, under 40 Bearish / Avoid. Data coverage ${Math.round(s.coverage * 100)}%.</p>
  </details>`;
}

// ---------- smart money ----------
function insiderHtml(r) {
  const ins = r.insider;
  if (!ins.applicable) return `<div class="dk-box"><h3>Insider buying and selling (Form 4)</h3><p class="muted">Not applicable to ${esc(r.type)}s.</p></div>`;
  const n = ins.net;
  const cls = n.direction === 'Buying' ? 'pos' : /Selling|selling/.test(n.direction) ? 'neg' : '';
  const rows = ins.rows
    .slice(0, 12)
    .map(
      (x) => `<tr><td class="mono">${shortDate(x.date)}</td><td>${esc(x.owner)}<small>${esc(x.title)}</small></td><td><span class="dk-pill ${x.code === 'P' ? 'pos' : 'neg'}">${x.code === 'P' ? 'Buy' : 'Sell'}</span>${x.plan10b5 ? '<span class="dk-pill plan" title="Traded under a pre-scheduled 10b5-1 plan">10b5-1</span>' : ''}</td><td class="num mono">${fmtShares(x.shares)}</td><td class="num mono">${fmt(x.price)}</td><td class="num mono">${fmtMoney(x.value)}</td></tr>`
    )
    .join('');
  return `<div class="dk-box">
    <h3>Insider buying and selling (SEC Form 4)</h3>
    <div class="dk-kv"><div${tip('insider')}><span>Net 90d</span><b class="mono ${cls}">${esc(n.direction)}</b><small class="mono">${fmtMoney(n.discretionaryNet)} ex 10b5-1, ${fmtMoney(n.netValue)} all</small></div><div><span>Bought</span><b class="mono pos">${fmtMoney(n.buyValue)}</b><small>${n.buyers} buyer${n.buyers === 1 ? '' : 's'}</small></div><div><span>Sold</span><b class="mono neg">${fmtMoney(n.sellValue)}</b><small>${n.sellers} seller${n.sellers === 1 ? '' : 's'}${n.planSellValue ? `, ${fmtMoney(n.planSellValue)} 10b5-1` : ''}</small></div></div>
    ${rows ? `<div class="dk-tbl"><table><thead><tr><th>Date</th><th>Insider</th><th>Type</th><th class="num">Shares</th><th class="num">Price</th><th class="num">Value</th></tr></thead><tbody>${rows}</tbody></table></div>` : '<p class="muted">No open market insider trades in the last 90 days.</p>'}
    <p class="dk-fine">${esc(ins.rule)}</p>
  </div>`;
}

function optionsHtml(r) {
  const o = r.options;
  if (!o || !o.available) return `<div class="dk-box"><h3>Unusual options flow</h3><p class="muted">${esc((o && o.note) || 'No options data.')}</p></div>`;
  const cs = ok(o.callPremiumShare) ? Math.round(o.callPremiumShare * 100) : 50;
  const orders = (o.orders || [])
    .map((x) => `<tr><td><span class="dk-pill ${/^Bullish/.test(x.tag) ? 'pos' : 'neg'}">${esc(x.tag)}</span></td><td class="mono">${x.type === 'C' ? 'Call' : 'Put'} ${fmt(x.strike)}</td><td class="mono">${shortDate(x.exp)}</td><td class="num mono">${fmtShares(x.volume)}<small>OI ${fmtShares(x.oi)}</small></td><td class="num mono">${fmtMoney(x.premium)}</td></tr>`)
    .join('');
  return `<div class="dk-box">
    <h3>Unusual options flow <small class="muted">exp ${shortDate(o.expiration)}${o.stale ? ', delayed' : ''}</small></h3>
    <div class="dk-kv">
      <div${tip('pc')}><span>Put/Call</span><b class="mono ${ok(o.putCallRatio) ? (o.putCallRatio < 0.7 ? 'pos' : o.putCallRatio > 1.2 ? 'neg' : '') : ''}">${fmt(o.putCallRatio)}</b><small class="mono">${fmtShares(o.putVolume)} / ${fmtShares(o.callVolume)}</small></div>
      <div${tip('netprem')}><span>Net premium</span><b class="mono ${dir(o.netPremium)}">${fmtMoney(o.netPremium)}</b><small>${cs}% calls</small></div>
      <div${tip('iv')}><span>ATM IV</span><b class="mono">${ok(o.atmIv) ? `${o.atmIv.toFixed(1)}%` : 'n/a'}</b></div>
      <div${tip('ivrank')}><span>IV Rank</span><b class="mono">${ok(o.ivRank) ? o.ivRank : 'n/a'}</b><small>${ok(o.ivRank) ? `${o.readings} readings` : `building (${o.readings || 0}/30)`}</small></div>
    </div>
    <div class="dk-split" title="Call vs put premium"><i class="c" style="width:${cs}%">Calls ${fmtMoney(o.callPremium)}</i><i class="p" style="width:${100 - cs}%">Puts ${fmtMoney(o.putPremium)}</i></div>
    <h4${tip('orders')}>Notable large orders</h4>
    ${orders ? `<div class="dk-tbl"><table><thead><tr><th>Read</th><th>Contract</th><th>Expiry</th><th class="num">Volume</th><th class="num">Premium</th></tr></thead><tbody>${orders}</tbody></table></div>` : '<p class="muted">No large orders above open interest right now.</p>'}
  </div>`;
}

function instHtml(r) {
  const i = r.institutions;
  const dp = r.darkPool;
  const holder = (h) => `<li><span>${esc(h.name)}</span><b class="mono ${dir(h.pctChange)}">${fmtPct(h.pctChange)}</b></li>`;
  return `<div class="dk-box">
    <h3>Institutional and dark pool activity</h3>
    ${
      i
        ? `<div class="dk-kv"><div><span>Inst. owned</span><b class="mono">${ok(i.instOwnPct) ? `${i.instOwnPct}%` : 'n/a'}</b><small>${ok(i.institutions) ? `${Number(i.institutions).toLocaleString()} funds` : ''}</small></div><div${tip('inst')}><span>13F change (QoQ)</span><b class="mono ${dir(i.changePct)}">${fmtPct(i.changePct)}</b><small>top ${i.holders} holders</small></div><div${tip('darkpool')}><span>Dark pool %</span><b class="mono">${dp && ok(dp.offExchangePct) ? `${dp.offExchangePct}%` : 'n/a'}</b><small>${dp && dp.sample ? '<span class="dk-sample">Sample data</span>' : dp && ok(dp.avg20Pct) ? `20d avg ${dp.avg20Pct}%` : ''}</small></div></div>
      <div class="dk-two"><div><h4>Top buyers</h4><ul class="dk-list">${i.buyers.map(holder).join('') || '<li class="muted">None reported</li>'}</ul></div><div><h4>Top sellers</h4><ul class="dk-list">${i.sellers.map(holder).join('') || '<li class="muted">None reported</li>'}</ul></div></div>
      <p class="dk-fine">${esc(i.source)}${i.reportDate ? `, as of ${shortDate(i.reportDate)}` : ''}. ${dp ? esc(dp.note) : ''}</p>`
        : `<p class="muted">No 13F holder data for this ticker.</p>${dp ? `<div class="dk-kv"><div${tip('darkpool')}><span>Dark pool %</span><b class="mono">${dp.offExchangePct}%</b><small><span class="dk-sample">Sample data</span></small></div></div>` : ''}`
    }
  </div>`;
}

function shortHtml(r) {
  const s = r.short;
  if (!s || !ok(s.shortPctFloat)) return '<div class="dk-box"><h3>Short interest</h3><p class="muted">No short interest data.</p></div>';
  const lvl = s.squeeze.level;
  return `<div class="dk-box">
    <h3>Short interest</h3>
    <div class="dk-kv"><div${tip('short')}><span>Short % float</span><b class="mono">${s.shortPctFloat}%</b><small>${ok(s.shortChangePct) ? `${fmtPct(s.shortChangePct)} vs prior` : ''}</small></div><div><span>Days to cover</span><b class="mono">${fmt(s.daysToCover, 1)}</b><small>${s.asOf ? `as of ${shortDate(s.asOf)}` : ''}</small></div><div${tip('squeeze')}><span>Squeeze risk</span><b class="dk-risk r-${esc(lvl.toLowerCase())}">${esc(lvl)}</b><small>${esc(s.squeeze.why)}</small></div></div>
  </div>`;
}

// ---------- sentiment ----------
function socialHtml(r) {
  const s = r.social;
  const a = s.aggregate;
  const src = s.sources
    .map((x) => {
      if (!x.available) return `<li><span>${esc(x.name)}</span><small class="muted">${esc(x.note || 'n/a')}</small></li>`;
      if (x.id === 'stocktwits') return `<li><span>${esc(x.name)}</span><b class="mono"><span class="pos">${x.bull}</span> / <span class="neg">${x.bear}</span></b><small>bull / bear of ${x.messages} recent posts${ok(x.perHour) ? `, ${x.perHour}/hr` : ''}</small></li>`;
      if (x.id === 'reddit') return `<li><span>${esc(x.name)}</span><b class="mono">${x.mentions}</b><small>mentions, rank #${x.rank}${x.mentions24hAgo ? `, ${x.mentions24hAgo} a day ago` : ''}</small></li>`;
      if (x.id === 'news') return `<li><span>${esc(x.name)}</span><b class="mono"><span class="pos">${x.pos}</span> / <span class="neg">${x.neg}</span></b><small>positive / negative of ${x.count} headlines</small></li>`;
      return '';
    })
    .join('');
  const news = (r.news || [])
    .map((n) => {
      const tone = n.tone > 0.15 ? ['pos', 'Bullish'] : n.tone < -0.15 ? ['neg', 'Bearish'] : ['', 'Neutral'];
      return `<li><span class="dk-pill ${tone[0]}">${tone[1]}</span>${n.catalyst ? `<span class="dk-pill cat">${esc(n.catalyst)}</span>` : ''}<a href="${esc(n.link)}" target="_blank" rel="noopener">${esc(n.title)}</a><small>${esc(n.publisher || '')} · ${ago(n.time)}</small></li>`;
    })
    .join('');
  return `<div class="dk-box">
    <h3>Aggregate sentiment</h3>
    ${
      a
        ? `<div class="dk-stack"><i class="pos" style="width:${a.bullPct}%">${a.bullPct}% Bullish</i><i class="neu" style="width:${a.neutralPct}%">${a.neutralPct}%</i><i class="neg" style="width:${a.bearPct}%">${a.bearPct}% Bearish</i></div><p class="dk-fine">${a.samples} tagged posts and headlines. Trend: <b>${esc(s.trend)}</b>${s.trending ? ', trending on StockTwits' : ''}.</p>`
        : '<p class="muted">Not enough chatter to read.</p>'
    }
    <div class="dk-kv"><div${tip('velocity')}><span>Mention velocity</span><b class="mono ${dir(s.velocity)}">${ok(s.velocity) ? fmtPct(s.velocity, 0) : 'n/a'}</b><small>${s.velocityBasis ? `vs ${esc(s.velocityBasis)}` : 'needs Reddit mentions'}</small></div><div><span>Mentions today</span><b class="mono">${ok(s.mentions) ? s.mentions : 'n/a'}</b><small>Reddit</small></div></div>
    <ul class="dk-list src">${src}</ul>
  </div>
  <div class="dk-box"><h3>Top catalysts and headlines</h3>${news ? `<ul class="dk-news">${news}</ul>` : '<p class="muted">No recent headlines.</p>'}<p class="dk-fine">Tone from Workers AI, keyword rules as backup.</p></div>`;
}

// ---------- fundamentals ----------
function fundHtml(r) {
  const f = r.fundamentals;
  if (!f) return `<div class="dk-box"><p class="muted">Fundamentals apply to individual stocks, not ${esc(r.type)}s.</p></div>`;
  const val = f.metrics
    .map((m) => {
      const unit = m.unit === '%' ? '%' : 'x';
      const better = !ok(m.value) || !ok(m.peer) ? '' : m.unit === '%' ? (m.value >= m.peer ? 'pos' : 'neg') : m.value <= m.peer ? 'pos' : 'neg';
      const max = Math.max(Math.abs(m.value || 0), Math.abs(m.peer || 0)) || 1;
      return `<tr><td>${esc(m.label)}</td><td class="num mono ${better}">${ok(m.value) ? `${m.value}${unit}` : 'n/a'}</td><td class="num mono">${ok(m.peer) ? `${m.peer}${unit}` : 'n/a'}</td><td class="bars"><i class="me" style="width:${(Math.abs(m.value || 0) / max) * 100}%"></i><i class="pe" style="width:${(Math.abs(m.peer || 0) / max) * 100}%"></i></td></tr>`;
    })
    .join('');
  const a = f.analyst;
  let dist = '';
  if (a && a.trend) {
    const b = (a.trend.strongBuy || 0) + (a.trend.buy || 0);
    const h = a.trend.hold || 0;
    const s = (a.trend.sell || 0) + (a.trend.strongSell || 0);
    const tot = b + h + s || 1;
    dist = `<div class="dk-stack"><i class="pos" style="width:${(b / tot) * 100}%">Buy ${b}</i><i class="neu" style="width:${(h / tot) * 100}%">Hold ${h}</i><i class="neg" style="width:${(s / tot) * 100}%">Sell ${s}</i></div>`;
  }
  const acts = a ? (a.actions || []).slice(0, 6).map((x) => `<li><span class="mono">${shortDate(x.date)}</span><span>${esc(x.firm)}</span><span class="dk-pill ${x.action === 'up' ? 'pos' : x.action === 'down' ? 'neg' : ''}">${esc(x.action === 'up' ? 'Upgrade' : x.action === 'down' ? 'Downgrade' : x.action === 'init' ? 'Initiated' : 'Maintained')}</span><small>${esc(x.toGrade || '')}${ok(x.target) ? ` · PT ${fmt(x.target, 0)}` : ''}</small></li>`).join('') : '';
  const e = f.earnings;
  const hist = e.history.map((h) => `<div class="dk-eps ${h.beat == null ? '' : h.beat ? 'pos' : 'neg'}"><b>${h.beat == null ? 'n/a' : h.beat ? 'Beat' : 'Miss'}</b><span class="mono">${fmt(h.actual)} vs ${fmt(h.estimate)}</span><small class="mono">${ok(h.surprisePct) ? fmtPct(h.surprisePct) : ''} · ${esc(h.quarter ? h.quarter.slice(0, 7) : '')}</small></div>`).join('');
  const rev = e.revisions.map((x) => `<tr><td>${esc(x.period)}</td><td class="num mono">${fmt(x.eps)}</td><td class="num mono ${dir(x.change30)}">${fmtPct(x.change30)}</td><td class="num mono ${dir(x.change90)}">${fmtPct(x.change90)}</td><td class="num mono"><span class="pos">${x.up30 ?? 0}</span>/<span class="neg">${x.down30 ?? 0}</span></td></tr>`).join('');
  return `<div class="dk-box">
    <h3>Valuation vs peers</h3>
    <div class="dk-tbl"><table class="dk-val"><thead><tr><th>Metric</th><th class="num">${esc(r.ticker)}</th><th class="num">Peer avg</th><th></th></tr></thead><tbody>${val}</tbody></table></div>
    <p class="dk-fine">${f.peers.length ? `Peers: ${f.peers.map((p) => esc(p.ticker)).join(', ')} (Yahoo similar companies).` : 'No peer set found.'}</p>
  </div>
  <div class="dk-box">
    <h3>Analyst consensus</h3>
    ${
      a
        ? `${dist}<div class="dk-kv"><div><span>Avg target</span><b class="mono">${fmt(a.targetMean)}</b><small class="mono ${dir(a.upsidePct)}">${fmtPct(a.upsidePct)} ${a.upsidePct >= 0 ? 'upside' : 'downside'}</small></div><div><span>Range</span><b class="mono">${fmt(a.targetLow, 0)} to ${fmt(a.targetHigh, 0)}</b></div><div><span>Rating</span><b class="mono">${fmt(a.recMean, 1)}</b><small>${esc(a.recKey || '')} · ${a.numAnalysts || 0} analysts</small></div></div>${acts ? `<h4>Recent rating changes</h4><ul class="dk-list acts">${acts}</ul>` : ''}`
        : '<p class="muted">No analyst coverage.</p>'
    }
  </div>
  <div class="dk-box">
    <h3>Earnings catalyst</h3>
    <div class="dk-kv"><div><span>Next earnings</span><b class="mono">${e.next ? shortDate(e.next) : 'n/a'}</b><small>${ok(e.daysTo) ? `${e.daysTo === 0 ? 'today' : `${e.daysTo} day${e.daysTo === 1 ? '' : 's'} away`}` : ''}${e.session === 'bmo' ? ', before the open' : e.session === 'amc' ? ', after the close' : e.session === 'dmh' ? ', during market hours' : ''}</small></div><div><span>Beat rate</span><b class="mono">${e.quarters ? `${e.beats}/${e.quarters}` : 'n/a'}</b><small>last ${e.quarters} quarters</small></div></div>
    ${hist ? `<div class="dk-eps-row">${hist}</div>` : ''}
    ${rev ? `<h4>Estimate revisions</h4><div class="dk-tbl"><table><thead><tr><th>Period</th><th class="num">EPS est</th><th class="num">30d</th><th class="num">90d</th><th class="num">Up/Down</th></tr></thead><tbody>${rev}</tbody></table></div>` : ''}
  </div>`;
}

