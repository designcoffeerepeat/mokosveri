// AI strategies page (#/ai-picks): the rules ChatGPT, Claude, Gemini and Grok
// wrote to beat the S&P 500 with $100k (from a Reddit experiment), each run
// on live prices to name the exact stocks and funds it would hold today,
// grouped into near, medium and long term. Insider buying counts Form 4 code P
// only. A sixth rule comes from the Aurora-R1 open-source trading model
// article. Data from /api/aipicks (src/aipicks.js). Pure helpers are exported for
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
const MODEL_CLASS = { chatgpt: 'ap-m-gpt', claude: 'ap-m-claude', gemini: 'ap-m-gemini', grok: 'ap-m-grok', rsi: 'ap-m-rsi', aurora: 'ap-m-aurora' };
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

const LINE = { chatgpt: '#10a37f', claude: '#d97757', gemini: '#4285f4', grok: 'var(--ink)', rsi: '#a855f7', aurora: '#e0a100', spy: 'var(--muted)' };

// "What changed" line: today's buys and sells, else the most recent change.
export function changesHtml(s) {
  const c = s.changes;
  if (!c) return '';
  const fmt = (x) => [x.buys.length ? `bought ${x.buys.map(esc).join(', ')}` : '', x.sells.length ? `sold ${x.sells.map(esc).join(', ')}` : ''].filter(Boolean).join(', ');
  if (c.today) return `<p class="ap-chg on"><b>Changed today:</b> ${fmt(c.today)}.</p>`;
  if (c.last) return `<p class="ap-chg"><b>No changes today.</b> <span class="muted">Last change ${esc(fmtDay(c.last.day))}: ${fmt(c.last)}.</span></p>`;
  return '<p class="ap-chg"><b>No changes since the start.</b></p>';
}

export function trackHtml(s, spy) {
  const t = s.track;
  if (!t) return '';
  const vs = spy && spy.ret != null ? t.ret - spy.ret : null;
  return `<dl class="ap-track">
    <div><dt>$100,000 is now</dt><dd>${esc(money(100000 * (1 + t.ret / 100)))} <small>${pct(t.ret)}</small></dd></div>
    <div><dt>vs S&amp;P 500</dt><dd>${vs == null ? 'n/a' : `<span class="${tone(vs)}">${vs > 0 ? '+' : ''}${vs.toFixed(1)} pts</span>`}</dd></div>
    <div><dt>Today</dt><dd>${pct(t.today, 2)}</dd></div>
    <div><dt>Worst drop</dt><dd>${pct(t.maxDD)}</dd></div>
  </dl>`;
}

const money = (v) => (v == null || !isFinite(v) ? 'n/a' : `$${Math.round(v).toLocaleString('en-US')}`);
const signedMoney = (v) => (v == null || !isFinite(v) ? 'n/a' : `${v >= 0 ? '+' : '-'}$${Math.abs(Math.round(v)).toLocaleString('en-US')}`);
// Short axis label: $96K, $104.5K, $1.2M.
const axisMoney = (v) => (Math.abs(v) >= 1e6 ? `$${(v / 1e6).toFixed(2)}M` : `$${(v / 1e3).toFixed(Math.abs(v) < 1e5 && v % 1000 ? 1 : 0)}K`);
const EXTRA_NOTE = 'Not one of the four AIs';

// The two periods the page can show: the experiment since its start, and a
// one-year backtest of the same rules (computed, not what anyone traded).
export function periodOf(d, period) {
  if (period === 'year' && d.backtest) {
    const b = d.backtest;
    return { id: 'year', start: b.start, end: b.end, days: b.days, spy: b.spy, spyStats: b.spyStats, nav: (id) => (b.strategies[id] || {}).nav || [], stats: (id) => b.strategies[id] || null };
  }
  const tr = d.track;
  if (!tr) return null;
  const byId = new Map(d.strategies.map((s) => [s.id, s]));
  return { id: 'exp', start: tr.start, end: tr.end, days: tr.days, spy: tr.spy, spyStats: tr.spyStats, nav: (id) => (byId.get(id)?.track?.nav) || [], stats: (id) => byId.get(id)?.track || null };
}

// Account balance chart: each strategy's $100,000 over time next to the same
// money in the S&P 500. The four AIs are solid; the extra rules are faint.
export function balanceChart(d, per, budget = 100000) {
  if (!per || !per.days || per.days.length < 2) return '';
  const four = new Set(d.four || ['chatgpt', 'claude', 'gemini', 'grok']);
  const k = budget / 100;
  const series = [...d.strategies.map((s) => ({ id: s.id, label: s.model, extra: !four.has(s.id), v: per.nav(s.id).map((x) => x * k) })), { id: 'spy', label: 'S&P 500', v: per.spy.map((x) => x * k) }];
  const all = series.flatMap((x) => x.v).filter((x) => x != null && isFinite(x));
  if (!all.length) return '';
  const lo = Math.min(...all, budget), hi = Math.max(...all, budget), pad = (hi - lo) * 0.06 || budget * 0.02;
  const min = lo - pad, max = hi + pad, rng = max - min;
  const W = 640, H = 240, n = per.days.length;
  const x = (i) => ((i / (n - 1)) * W).toFixed(1);
  const y = (v) => (H - ((v - min) / rng) * H).toFixed(1);
  // Three gridlines at round dollar amounts, labeled at the left.
  const step = [1e3, 2e3, 2.5e3, 5e3, 1e4, 2e4, 2.5e4, 5e4, 1e5].find((s) => rng / s <= 4) || 1e5;
  const ticks = [];
  for (let v = Math.ceil(min / step) * step; v <= max; v += step) ticks.push(v);
  const grid = ticks.map((v) => `<line class="${v === budget ? 'ap-base' : 'ap-grid'}" x1="0" x2="${W}" y1="${y(v)}" y2="${y(v)}"/>`).join('');
  const labels = ticks.map((v) => `<span style="top:${((H - ((v - min) / rng) * H) / H) * 100}%">${esc(axisMoney(v))}</span>`).join('');
  const order = [...series.filter((s) => s.extra), ...series.filter((s) => !s.extra)];
  const lines = order.map((s) => `<polyline class="ap-l ap-l-${s.id}${s.extra ? ' ap-l-extra' : ''}" style="stroke:${LINE[s.id]}" points="${s.v.map((v, i) => `${x(i)},${y(v)}`).join(' ')}"><title>${esc(s.label)}: ${esc(money(s.v[s.v.length - 1]))}</title></polyline>`).join('');
  // In the backtest, mark where the experiment began.
  const ei = per.id === 'year' && d.track ? per.days.indexOf(d.track.start) : -1;
  const mark = ei > 0 ? `<line class="ap-mark" x1="${x(ei)}" x2="${x(ei)}" y1="0" y2="${H}"/>` : '';
  const markLab = ei > 0 ? `<span class="ap-mark-l small muted${ei / (n - 1) > 0.5 ? ' flip' : ''}" style="left:${(ei / (n - 1)) * 100}%">Experiment starts ${esc(fmtDay(d.track.start))}</span>` : '';
  const yr = (iso) => (per.id === 'year' ? ` ${esc(String(iso).slice(0, 4))}` : '');
  return `<div class="ap-cwrap"><div class="ap-ylab small muted" aria-hidden="true">${labels}</div><div class="ap-plot">${markLab}<svg class="ap-chart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Value of $100,000 in each strategy from ${esc(fmtDay(per.start))} to ${esc(fmtDay(per.end))}">${grid}${mark}${lines}</svg></div></div>
    <div class="ap-axis small muted"><span>${esc(fmtDay(per.start))}${yr(per.start)}</span><span>${esc(fmtDay(per.end))}${yr(per.end)}</span></div>`;
}

// One balance tile: $100,000 became $X.
export function balanceTile(id, label, st, budget, extra = false) {
  if (!st || st.ret == null) return '';
  const now = budget * (1 + st.ret / 100);
  const todayUsd = st.today == null ? null : (now / (1 + st.today / 100)) * (st.today / 100);
  return `<div class="ap-bal${extra ? ' extra' : ''}${id === 'spy' ? ' bench' : ''}">
    <span class="ap-bal-n"><span class="ap-key" style="background:${LINE[id]}"></span>${esc(label)}</span>
    <b class="mono">${esc(money(now))}</b>
    <span class="mono small"><span class="${tone(st.ret)}">${esc(signedMoney(now - budget))}</span> · ${pct(st.ret)}</span>
    <span class="small muted">Today ${todayUsd == null ? 'n/a' : `<span class="${tone(todayUsd)}">${esc(signedMoney(todayUsd))}</span>`} · worst drop ${pct(st.maxDD)}</span>
  </div>`;
}

export function moneyHtml(d, period = 'exp') {
  const per = periodOf(d, period);
  if (!per) return '';
  const budget = d.budget || (d.post && d.post.budget) || 100000;
  const four = new Set(d.four || ['chatgpt', 'claude', 'gemini', 'grok']);
  const rank = (list) => list.filter((s) => per.stats(s.id)).sort((a, b) => per.stats(b.id).ret - per.stats(a.id).ret);
  const mains = rank(d.strategies.filter((s) => four.has(s.id)));
  const extras = rank(d.strategies.filter((s) => !four.has(s.id)));
  const tabs = `<div class="rd-filter ap-per" role="tablist">
      <button type="button" class="chip${per.id === 'exp' ? ' on' : ''}" data-ap-per="exp" role="tab" aria-selected="${per.id === 'exp'}">Since ${esc(fmtDay(d.track && d.track.start))} (the experiment)</button>
      ${d.backtest ? `<button type="button" class="chip${per.id === 'year' ? ' on' : ''}" data-ap-per="year" role="tab" aria-selected="${per.id === 'year'}">Past year (backtest)</button>` : ''}
    </div>`;
  const note =
    per.id === 'year'
      ? `<p class="ap-note">Backtest: what each rule would have done with $100,000 starting ${esc(fmtDay(per.start))} ${esc(String(per.start).slice(0, 4))}, computed on past closing prices. Nobody traded this; it shows how the rules behave over a longer stretch.</p>`
      : `<p class="ap-note">Each rule replayed day by day with its own pretend $100,000 from the experiment's start, on closing prices and without trading costs. These are this page's replays, not the Reddit agents' own balances.</p>`;
  return `<h2 class="section">What $100,000 became <small class="muted">updated after each close</small></h2>
    ${tabs}${note}
    <div class="card ap-board">
      <div class="ap-bals">${mains.map((s) => balanceTile(s.id, s.model, per.stats(s.id), budget)).join('')}${balanceTile('spy', 'S&P 500 (SPY)', per.spyStats, budget)}</div>
      ${balanceChart(d, per, budget)}
      ${extras.length ? `<p class="small muted ap-extra-h">${esc(EXTRA_NOTE)} (faint lines above):</p><div class="ap-bals ap-bals-x">${extras.map((s) => balanceTile(s.id, s.model, per.stats(s.id), budget, true)).join('')}</div>` : ''}
    </div>`;
}

export function strategyCard(s, budget, spy) {
  const watch = s.watch && s.watch.length ? `<div class="ap-watch"><span class="muted small">${s.id === 'gemini' ? 'Sold or next in line' : 'Next in line'}:</span> ${s.watch.map((w) => `<a class="chip" href="#/t/${encodeURIComponent(w.ticker)}" title="${esc(w.why)}">${esc(w.ticker)} ${pct(w.change1d)}</a>`).join(' ')}</div>` : '';
  return `<article class="card ap-strat" id="ap-s-${esc(s.id)}">
    <header class="ap-sh">
      <span class="ap-chip ${MODEL_CLASS[s.id] || ''}">${esc(s.model)}</span>
      <h3>${esc(s.name)}</h3>
      <span class="muted small ap-hold">${esc(s.hold)}</span>
    </header>
    <ol class="ap-rules">${s.rules.map((r) => `<li>${esc(r)}</li>`).join('')}</ol>
    <p class="ap-status${s.regime === 'index' ? ' warn' : ''}"><b>Today:</b> ${esc(s.status)}</p>
    ${changesHtml(s)}
    ${trackHtml(s, spy)}
    ${holdingsTable(s, budget)}
    ${watch}
    <p class="ap-result small"><b>${esc(s.resultLabel || 'In the experiment')}:</b> ${esc(s.result)}${s.source && /^https:\/\//.test(s.source.url) ? ` <a href="${esc(s.source.url)}" target="_blank" rel="noopener">Read the article</a>` : ''}</p>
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
  const jump = `<nav class="rd-filter ap-jump">${d.track ? '<a class="chip" href="#ap-track" data-ap-jump="ap-track">$100,000 over time</a>' : ''}${d.horizons.map((h) => `<a class="chip" href="#ap-${h.id}" data-ap-jump="ap-${h.id}">${esc(h.label)}</a>`).join('')}</nav>`;
  const groups = d.horizons
    .map((h) => {
      const list = d.strategies.filter((s) => s.horizon === h.id);
      return `<section class="ap-sec" id="ap-${h.id}">
      <h2 class="section">${esc(h.label)} <small class="muted">${esc(h.span)}</small></h2>
      <p class="ap-note">${esc(h.note)}</p>
      ${list.map((s) => strategyCard(s, budget, d.track && d.track.spyStats)).join('')}
    </section>`;
    })
    .join('');
  const pend = d.pending ? `<div class="notice">Still loading ${d.pending} price histor${d.pending === 1 ? 'y' : 'ies'}; picks may change in a moment.</div>` : '';
  return `${jump}${mkt}${pend}${d.track ? `<section class="ap-sec" id="ap-track" data-ap-money>${moneyHtml(d, 'exp')}</section>` : ''}${ov}${groups}`;
}

const METHOD = (d) => `<section class="card lw-method ap-method">
  <h2>How this page works</h2>
  <ul>
    <li>The rules come from a Reddit experiment (r/TheRaceTo10Million) where each AI was asked for fixed rules to beat the S&amp;P 500 by year end starting with $100,000, and each rule traded on its own. The post shows the actual holdings only in images, so these are the stocks and funds each rule picks <b>today</b>, computed from live prices. They are not the post's own positions.</li>
    <li>The Aurora-R1 rule is not from the Reddit post. It is the pullback strategy that NexusTrade's open-source Aurora-R1 model wrote for one stock in its <a href="https://nexustrade.io/blog/aurora-r1-open-source-trading-ai-20261210" target="_blank" rel="noopener">Dec 10, 2026 article</a> (buy below the 20 day average while above the 50 day, 5 days between buys, 8% stop). The model itself needs a GPU server, so this page runs its rule, not the model, spread over five slots of 20% across the same large caps.</li>
    <li>Where the post leaves a detail open (which 25 stocks Claude holds, how many drugmakers Gemini keeps, the RSI buyer's settings), this page uses the plain reading noted in each rule.</li>
    <li>"S&amp;P 500 stocks" here means ${d ? d.universe.stocks : 56} of its largest companies; a full 500-name scan does not fit the site's free hosting. Sector rotation uses the ${d ? d.universe.funds : 11} SPDR sector funds and the drugmaker rule ${d ? d.universe.drugmakers : 10} large US drugmakers.</li>
    <li>Insider buys count only SEC Form 4 code P open market purchases at a real price in the last ${d ? d.insiderDays : 90} days. Grants, option exercises and $0 transactions are left out, and 10b5-1 plan buys are flagged.</li>
    <li>"What $100,000 became" gives each rule its own pretend $100,000. "Since Oct 15" replays the rules from the experiment's start. "Past year (backtest)" replays them over the last 252 trading days, before and after the experiment, on past prices only: a test of the rules, not a record of trades.</li>
    <li>The page rebuilds itself every trading day after the 4 PM New York close, and again during the day when someone visits (prices at most a few hours old).</li>
    <li>The track record replays each rule day by day from the experiment's start: Grok rebuys every 21 trading days, the RSI buyer holds each position until RSI tops 55 or 10 days pass, Aurora-R1 holds each position until it falls 8% below its entry, and the others follow their rule each day. "Changed today" compares today's holdings with the last trading day's.</li>
  </ul>
  <p class="small"><b>Not financial advice.</b> These are an internet experiment's rules and one model's example, not recommendations. Every one of them lost money at some point in a single month, and Grok's fell 30%.</p>
</section>`;

export async function renderAiPicks(app, api) {
  app.innerHTML = `<section class="hero"><h1>AI strategies</h1><p>Four AIs were each given $100,000 and asked for fixed rules to beat the S&amp;P 500, and the open-source Aurora-R1 model wrote a pullback rule of its own. Here is each rule, run on today's prices, with the exact stocks and funds it would buy, grouped into near, medium and long term.</p><a class="lw-link" href="#/outlook?src=strategies">See what could happen next to these stocks</a></section><div data-ap-body><div class="loading"><div class="spinner"></div>Running the rules on today's prices…</div></div><div data-ap-method>${METHOD(null)}</div>`;
  const body = app.querySelector('[data-ap-body]');
  const load = async (retry) => {
    try {
      const d = await api('/api/aipicks');
      if (!/^#\/ai-picks\b/.test(location.hash)) return;
      body.innerHTML = aiPicksHtml(d);
      app.querySelector('[data-ap-method]').innerHTML = METHOD(d);
      const box = body.querySelector('[data-ap-money]');
      if (box) {
        let per = 'exp';
        try {
          if (localStorage.getItem('apPeriod') === 'year' && d.backtest) per = 'year';
        } catch {}
        const draw = () => {
          box.innerHTML = moneyHtml(d, per);
          box.querySelectorAll('[data-ap-per]').forEach((b) =>
            b.addEventListener('click', () => {
              per = b.dataset.apPer;
              try {
                localStorage.setItem('apPeriod', per);
              } catch {}
              draw();
            }),
          );
        };
        draw();
      }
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
