// "What could happen next" on a stock's page: the likely price range, and what
// analysts, famous investors and social expect, over the next few weeks, the
// near term and the long term. Five requests, so whatever is ready shows first.
import { HZ, SHORT_TERM, agree, arrow, betText, count, crowdLean, day, esc, estimates, few, gist, isNum, leansOf, money, monthAgo, moveText, pct, perShare, rangeText, revised, share, span, tone, versus } from './outlooklogic.js';
import { drawCone, marksFrom } from './outlookchart.js';

const PARTS = ['likely', 'analysts', 'people', 'crowd', 'bets'];
const ROWS = [
  { id: 'likely', label: 'Likely price range', note: 'two times out of three' },
  { id: 'analysts', label: 'Analysts', note: 'Wall Street targets and estimates', dot: true },
  { id: 'people', label: 'Famous investors', note: 'their calls in the news', dot: true },
  { id: 'crowd', label: 'Social', note: 'posts that look ahead', dot: true },
  { id: 'sum', label: 'Put together', note: 'the three groups compared' },
];
const today = () => new Date().toISOString().slice(0, 10);
const on = (d) => esc(day(d, today()));
const daysTo = (d) => Math.round((Date.parse(`${d}T12:00:00Z`) - Date.parse(`${today()}T12:00:00Z`)) / 864e5);
const inDays = (n) => (n <= 0 ? 'today' : n === 1 ? 'tomorrow' : n < 60 ? `in ${n} days` : `in ${Math.round(n / 30.4)} months`);
const ago = (ms) => {
  const m = Math.round((Date.now() - ms) / 6e4);
  return m < 2 ? 'just now' : m < 60 ? `${m} min ago` : m < 2880 ? `${Math.round(m / 60)} hr ago` : `${Math.round(m / 1440)} days ago`;
};
const safe = (u) => (/^https:\/\//i.test(u || '') ? u : null);
const link = (u, html, cls = '') => (safe(u) ? `<a href="${esc(u)}" target="_blank" rel="noopener"${cls ? ` class="${cls}"` : ''}>${html}</a>` : html);
export const skel = (n) => `<div class="ol-skel" aria-hidden="true">${'<div class="skel"></div>'.repeat(n)}</div>`;

const head = (v, html) => `<div class="ol-v ${tone(v)}">${v == null ? '' : `<span class="ol-ar" aria-hidden="true">${arrow(v)}</span>`}<span>${html}</span></div>`;
const sub = (html, cls = '') => (html ? `<div class="ol-s${cls ? ` ${cls}` : ''}">${html}</div>` : '');
const quiet = (text) => `<div class="ol-no">${text}</div>`;
// The words that gave a view its time frame, as they were written.
const quoted = (w, before = '', after = '') => (w && w !== 'price target' ? `${before}"${esc(w.replace(/[\s.,;:!?]+$/, ''))}"${after}` : '');

// ---------- the at a glance grid ----------
function likelyCell(h, d, scale) {
  const o = d.odds && d.odds[h];
  if (!o || !isNum(o.lo)) return quiet(d.problem ? 'Options prices are not loading right now.' : 'Not enough trading history for a fair range.');
  const at = (v) => `${(((v - scale[0]) / (scale[1] - scale[0])) * 100).toFixed(1)}%`;
  const bar = `<div class="ol-bar" aria-hidden="true"><i style="left:${at(o.lo)};right:${(100 - parseFloat(at(o.hi))).toFixed(1)}%"></i><b style="left:${at(d.price)}"></b></div>`;
  const chance = isNum(o.up) ? `${share(o.up)} chance it ends above today's ${money(d.price)}.` : '';
  const why = { stretched: `Stretched out from its ${on(o.from)} options, the furthest ones with fair prices.`, swings: 'Its options hardly trade, so this only shows how far it usually moves.' }[o.basis] || '';
  return `<div class="ol-v"><span>${rangeText(o.lo, o.hi, d.price)}</span></div>${bar}${sub(`By ${on(o.end)}, ${moveText(o.lo, o.hi, d.price)}. ${chance}`)}${sub(why, 'muted')}`;
}

function analystsCell(h, d) {
  const a = d[h];
  if (h === 'long') {
    if (!a) return quiet('No analyst has a price target on it.');
    const off = Math.abs(a.upside) < 1 ? 'about where it trades now' : `${pct(a.upside)} from today`;
    return `${head(a.lean, `${money(a.target)} target`)}${sub(`${off}. ${a.count === 1 ? 'From one analyst.' : `Average of ${a.count} analysts, from ${span(a.low, a.high)}.`}`)}`;
  }
  if (!a) return quiet('No forecast this soon. Targets look a year out, and no earnings report falls in this window.');
  const r = a.reports[0];
  return `${head(a.lean, estimates(a.word))}${sub(`For the report ${r.estimate ? 'around' : 'on'} ${on(r.date)} they expect ${perShare(r.eps)}${versus(r, 'a year earlier')}. ${revised(r)}`)}`;
}

const SIDE = { 1: 'up', '-1': 'down', 0: 'on the fence' };
const whoSays = (v) => esc([v.up.length ? `Up: ${few(v.up)}.` : '', v.down.length ? `Down: ${few(v.down)}.` : '', v.fence.length ? `On the fence: ${few(v.fence)}.` : ''].filter(Boolean).join(' '));
function peopleCell(h, d) {
  const v = d.votes[h];
  const n = v.up.length + v.down.length + v.fence.length;
  if (!n) return quiet('No call found that names this time frame.');
  if (n === 1) {
    const x = d.views.find((y) => y.h === h && y.kind === 'said' && y.dir != null);
    return `${head(v.lean, `${esc([...v.up, ...v.down, ...v.fence][0])} ${SIDE[x ? x.dir : v.lean]}`)}${x ? sub(`${quoted(x.words, '', ', ')}${link(x.link, `${esc(x.pub || 'story')}, ${on(x.date)}`)}`) : ''}`;
  }
  const parts = [v.up.length ? `${v.up.length} up` : '', v.down.length ? `${v.down.length} down` : '', v.fence.length ? `${v.fence.length} on the fence` : ''].filter(Boolean);
  return `${head(v.lean, parts.join(', '))}${sub(whoSays(v))}`;
}

const named = (c) => (!c.targets ? '' : isNum(c.target) ? `Middle price named: ${money(c.target)}.` : c.targets === 1 ? `One names ${money(c.high)}.` : c.low === c.high ? `Both name ${money(c.high)}.` : `Prices named: ${span(c.low, c.high, 'and')}.`);
const pollLine = (p) => `StockTwits poll: ${Math.round(p.lean.up)}% up, ${Math.round(p.lean.down)}% down, ${count(p.votes, 'vote')}.`;
function crowdCell(h, d, lean) {
  const c = d[h];
  const n = c.up + c.down;
  const poll = (d.polls || []).find((p) => p.h === h && p.lean);
  const vote = poll ? pollLine(poll) : '';
  if (!n && !poll) return quiet('No posts found that name this time frame.');
  if (!n) return `${head(lean, `Poll leans ${lean === 1 ? 'up' : lean === -1 ? 'down' : 'neither way'}`)}${sub(vote)}`;
  if (c.lean == null) return `${poll ? head(lean, `Poll leans ${lean === 1 ? 'up' : lean === -1 ? 'down' : 'neither way'}`) : head(null, 'Too few to call')}${sub(`${vote} Only ${count(n, 'post')}: ${c.up} up, ${c.down} down. ${named(c)}`)}`;
  return `${head(c.lean, `${c.up} up, ${c.down} down`)}${sub(`Posts that name this time frame. ${named(c)} ${vote}`)}`;
}

function sumCell(h, leans) {
  const a = agree(leans, h === 'long' ? {} : SHORT_TERM);
  return `<div class="ol-sum ${a.tone}">${a.head}</div>${sub(a.text)}`;
}

// ---------- the odds table ----------
function oddsHtml(d) {
  const o = d.odds || {};
  const cols = HZ.filter((h) => o[h.id] && (isNum(o[h.id].lo) || o[h.id].history));
  if (!cols.length) return '';
  const row = (label, cell) => `<tr><th scope="row">${label}</th>${cols.map((h) => `<td>${cell(o[h.id])}</td>`).join('')}</tr>`;
  const two = (v, small) => `${v}${small ? `<small>${small}</small>` : ''}`;
  const any = cols.some((h) => isNum(o[h.id].up));
  const hist = cols.some((h) => o[h.id].history);
  const by = (x) => (x && isNum(x.up) ? '' : 'n/a');
  return `<h3 class="ol-h">The odds</h3><div class="ol-odds"><table>
    <thead><tr><td></td>${cols.map((h) => `<th scope="col">${h.short}<small>${o[h.id].end ? `by ${on(o[h.id].end)}` : ''}</small></th>`).join('')}</tr></thead><tbody>
    ${any ? row('Ends higher than today', (x) => by(x) || share(x.up)) + row('Ends up a lot', (x) => by(x) || two(share(x.upBig), `${Math.round(x.step * 100)}% or more`)) + row('Ends down a lot', (x) => by(x) || two(share(x.downBig), `${Math.round(x.step * 100)}% or more`)) : ''}
    ${hist ? row('How often it rose before', (x) => (x.history ? two(share(x.history.up), `middle result ${pct(x.history.mid * 100)}`) : 'n/a')) : ''}
    </tbody></table></div>
    <p class="ol-fine">${any ? 'The odds are what traders are paying for in options right now. They lean a little cautious, because many people buy options as insurance. ' : ''}${hist ? `The last row is its own record since ${esc(new Date(`${d.since}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' }))} over the same length of time. It is what happened, not a forecast.` : ''}</p>`;
}

// ---------- the detail cards ----------
const chip = (html, cls = '') => `<span class="chip${cls ? ` ${cls}` : ''}">${html}</span>`;
const SHORT = Object.fromEntries(HZ.map((h) => [h.id, h.short]));
const frame = (h, words) => chip(h ? `${SHORT[h]}${quoted(words, ': ')}` : 'no date given', h ? '' : 'dim');
const mark = (v) => `<span class="ol-mark ${tone(v)}" aria-hidden="true">${arrow(v) || '\u2022'}</span><span class="ol-sr">${v === 1 ? 'Points up. ' : v === -1 ? 'Points down. ' : v === 0 ? 'On the fence. ' : ''}</span>`;
// A list that shows its first few rows and opens the rest on request.
export const more = (key, items, n, open, unit) => {
  if (!items.length) return '';
  const all = open.has(key) || items.length <= n + 1;
  return `<ul class="ol-list">${items.slice(0, all ? items.length : n).join('')}</ul>${all ? '' : `<button type="button" class="ol-more" data-open="${key}">Show ${items.length - n} more ${unit}</button>`}`;
};
const block = (title, body, note = '') => (body ? `<h4 class="ol-h4">${title}${note ? ` <small>${note}</small>` : ''}</h4>${body}` : '');

const sales = (v, than) => (!isNum(v) ? '' : Math.abs(v) < 0.5 ? ` Sales are expected to be the same as ${than}.` : ` Sales are expected to ${v > 0 ? 'grow' : 'shrink'} ${Math.abs(Math.round(v))}% from ${than}.`);
function analystsCard(d, open) {
  const a = d.long;
  const out = [];
  if (a) {
    const total = a.buy + a.hold + a.sell;
    const w = (n) => `${((n / total) * 100).toFixed(1)}%`;
    out.push(`<p class="ol-p">The average 12 month target is <b>${money(a.target)}</b>, ${Math.abs(a.upside) < 1 ? 'about where it trades now' : `<b class="${a.upside > 0 ? 'up' : 'down'}">${pct(a.upside)}</b> from today`}. The lowest is ${money(a.low, a.high)} and the highest ${money(a.high)}.${a.raised || a.cut ? ` In the last 90 days ${count(a.raised, 'target was', 'targets were')} raised and ${a.cut} cut.` : ''}</p>`);
    if (total) out.push(`<div class="ol-rate" role="img" aria-label="${a.buy} say buy, ${a.hold} hold, ${a.sell} sell"><i class="b" style="width:${w(a.buy)}"></i><i class="h" style="width:${w(a.hold)}"></i><i class="s" style="width:${w(a.sell)}"></i></div><div class="ol-ratek"><span>${a.buy} buy</span><span>${a.hold} hold</span><span>${a.sell} sell</span></div>`);
  }
  const reports = HZ.flatMap((h) => ((d[h.id] && d[h.id].reports) || []).map((r) => ({ ...r, h: h.id })));
  const rep = reports.map((r) => `<li>${mark(r.lean)}<div><b>${r.estimate ? 'Around' : 'On'} ${on(r.date)}</b> ${frame(r.h)}<div class="ol-s">They expect ${perShare(r.eps)}${versus(r, 'a year earlier')}. ${monthAgo(r)}${sales(r.revGrowth, 'a year earlier')}</div></div></li>`);
  if (a && a.nextYear) rep.push(`<li>${mark(null)}<div><b>Next full business year</b> ${chip('Long term')}<div class="ol-s">They expect ${perShare(a.nextYear.eps)}${versus(a.nextYear, 'this year')}.${sales(a.nextYear.revGrowth, 'this year')}</div></div></li>`);
  out.push(block('What they expect from earnings', more('rep', rep, 4, open, 'reports')));
  const calls = ((a && a.calls) || []).filter((c) => c.target).map((c) => {
    const dir = c.prior && c.target !== c.prior ? (c.target > c.prior ? 1 : -1) : /up/i.test(c.action || '') ? 1 : /down/i.test(c.action || '') ? -1 : null;
    return `<li>${mark(dir)}<div><b>${esc(c.firm)}</b> ${c.grade ? chip(esc(c.grade)) : ''}<div class="ol-s">Target ${money(c.target)}${c.prior && c.prior !== c.target ? `, was ${money(c.prior)}` : ''}. ${on(c.date)}.</div></div></li>`;
  });
  out.push(block('Newest targets', more('calls', calls, 3, open, 'targets')));
  const html = out.join('');
  return html || quiet('No analyst targets or estimates for this stock.');
}

const ACT = { bought: 'bought', sold: 'sold', left: 'got out of it', short: 'bet against it', owns: 'owns it' };
const CHANGE = { new: 'new position', held: 'about the same as before', sold: 'sold out' };
// One headline: who, which way, the words that date it, and where it ran.
export const viewItem = (v) => `<li>${mark(v.kind === 'said' ? v.dir : null)}<div><b>${esc(v.name)}</b>${v.kind === 'did' ? ` ${ACT[v.act] || ''}` : ''} ${v.kind === 'said' ? frame(v.h, v.words) : ''}<div class="ol-q">${link(v.link, esc(v.title))}</div><div class="ol-s muted">${esc([v.pub, day(v.date, today())].filter(Boolean).join(', '))}${v.also ? `, and ${count(v.also, 'similar story', 'similar stories')}` : ''}</div></div></li>`;
export const pollItem = (p) => `<li class="ol-poll"><div><div class="ol-q">${link(p.link, esc(p.q))}</div>${p.choices.slice(0, 4).map(([t, v]) => `<div class="ol-choice${p.pick === t ? ' on' : ''}"><i style="width:${Math.max(1, Math.min(100, v)).toFixed(0)}%"></i><span>${esc(t)}</span><b>${Math.round(v)}%</b></div>`).join('')}<div class="ol-s muted">${count(p.votes, 'vote')}, asked ${on(p.date)}</div></div></li>`;
function peopleCard(d, open) {
  const out = [];
  const said = d.views.filter((v) => v.kind === 'said' && v.dir != null);
  const did = d.views.filter((v) => v.kind === 'did');
  out.push(said.length ? block(d.market ? 'What they say about the market' : 'What they say', more('said', said.map(viewItem), 4, open, 'calls')) : `<p class="ol-p muted">No clear call from ${d.people ? `the ${d.people} well-known investors` : 'a well-known investor'} this page follows in the last few months.</p>`);
  out.push(block('What they did', more('did', did.map(viewItem), 3, open, 'trades'), 'trades already made, not forecasts'));
  const now = d.holds.filter((x) => x.change !== 'sold');
  const holds = d.holds.map((x) => {
    const what = x.kind === 'put' ? 'Put options, which gain if it falls. Often a hedge.' : x.kind === 'call' ? 'Call options, which gain if it rises.' : x.change === 'sold' ? 'Sold out' : `${isNum(x.weight) ? `${x.weight < 0.1 ? 'Under 0.1' : x.weight.toFixed(1)}% of its stocks` : 'Held it'}`;
    const chg = CHANGE[x.change] || (x.pct != null ? `${x.change === 'trimmed' ? 'cut' : 'added'} ${Math.abs(x.pct)}%` : '');
    return `<li>${mark(null)}<div><b>${esc(x.fund)}</b>${x.by ? ` <span class="muted">${esc(x.by)}</span>` : ''}<div class="ol-s">${what}${chg && x.change !== 'sold' && x.kind === 'long' ? `, ${chg}` : ''}${x.change === 'sold' ? ' since the filing before' : ''}. ${link(x.url, `As of ${on(x.period)}`)}.</div></div></li>`;
  });
  if (!d.market) {
    out.push(
      holds.length
        ? block('What big funds held', more('holds', holds, 4, open, 'funds'), `${now.length} of ${d.funds} followed here, a past position and not a forecast`)
        : d.funds
          ? block('What big funds held', `<p class="ol-p muted">None of the ${d.funds} funds followed here listed it in their latest filing.</p>`)
          : ''
    );
  }
  return out.join('');
}

function crowdCard(d, open) {
  const out = [];
  const posts = [];
  // The best post of each time frame first, then the seconds, and so on.
  for (let i = 0; i < 4; i++) for (const h of ['weeks', 'near', 'long', 'none']) if (d[h] && d[h].posts[i]) posts.push({ ...d[h].posts[i], h: h === 'none' ? null : h });
  const item = (p) => `<li>${mark(p.dir)}<div>${frame(p.h, p.words)}${p.target ? ` ${chip(`names ${money(p.target)}`)}` : ''}<div class="ol-q">${esc(p.text)}</div><div class="ol-s muted">${link(p.link, `@${esc(p.user)}`)}, ${on(p.date)}</div></div></li>`;
  out.push(posts.length ? block('Posts that look ahead', more('posts', posts.map(item), 4, open, 'posts'), d.read ? `${count(d.read, 'post')} read since ${on(d.from)}` : '') : `<p class="ol-p muted">${d.read ? `${count(d.read, 'recent post')} read, and none says clearly where the price goes and by when.` : 'No recent posts about it.'}</p>`);
  const polls = (d.polls || []).map(pollItem);
  out.push(block('StockTwits polls', more('polls', polls, 1, open, 'polls')));
  out.push('<p class="ol-fine">From StockTwits, where most people own what they post about, so it leans hopeful. X and Reddit do not let a free site read posts.</p>');
  return out.join('');
}

function aheadCard(bets, likely, open) {
  const out = [];
  if (bets && bets.d && bets.d.bets) {
    const rows = bets.d.bets.map((b) => `<li>${mark(b.side)}<div>${chip(b.src === 'Polymarket' ? 'Polymarket, real money' : `Manifold, play money${b.people ? `, ${b.people} people` : ''}`)} ${chip(SHORT[b.h])}<div class="ol-q">${link(b.link, esc(b.title))}</div><div class="ol-s">${esc(betText(b, today()))}</div></div></li>`);
    out.push(rows.length ? block('What people are betting on', more('bets', rows, 3, open, 'bets')) : '<p class="ol-p muted">No open bets on it at Polymarket or Manifold.</p>');
  } else if (bets && bets.error) out.push(`<p class="ol-p muted">Betting markets are not answering right now.</p>`);
  else if (!bets) out.push(skel(3));
  const d = likely && likely.d && likely.d.dates;
  if (d) {
    const rows = [...(d.weeks || []), ...(d.near || [])].map((x) => `<li class="ol-day${x.own ? ' own' : ''}"><b>${on(x.date)}</b><div>${esc(x.label)}${x.when ? `, ${esc(x.when)}` : ''}<span class="muted">, ${inDays(daysTo(x.date))}${x.estimate ? ', date not confirmed' : ''}</span></div></li>`);
    out.push(block('Dates that could move it', more('dates', rows, 5, open, 'dates')));
  }
  return out.join('');
}

export const HOW = `<details class="ol-how card"><summary>How to read this, and what it can miss</summary><div>
  <p><b>Likely price range.</b> Worked out from today's options prices. Two times out of three the price should end inside the range on that date, and one time out of three outside it. It says how far, not which way: the chance of ending higher is close to even for almost every stock. When a company's options hardly trade, the range is how far the stock usually moves instead.</p>
  <p><b>Analysts.</b> Their price targets look 12 months out, so they only count for the long term. Sooner than that, the one thing they forecast is the next earnings reports, so the arrows show whether they have been raising or cutting those numbers. If more of them cut than raised but the average still rose, that is called mixed.</p>
  <p><b>Famous investors.</b> Real headlines from the last few months, linked, with the outlet and the date. An arrow appears only when the headline says up or down in plain words, and it counts for a time frame only when the headline names one. Trades and fund filings are shown apart, because they say what someone did, not what they expect. Filings come up to 45 days after a quarter ends.</p>
  <p><b>Social.</b> Only StockTwits posts that name a price or a time to come. How much people talk about a stock is not counted here.</p>
  <p>All of these voices are often wrong, and a headline can miss what someone meant. Use this next to your own reading. It is not financial advice.</p></div></details>`;

// ---------- putting it on the page ----------
export function mountOutlook(box, ticker, api) {
  const st = {};
  const open = new Set();
  let bars = null;
  box.innerHTML = `
    <div class="card plain ol-gist"><div class="lbl">The short version</div><div id="olGist">${skel(3)}</div></div>
    <div class="card ol-grid" id="olGrid">
      <div class="ol-labels" aria-hidden="true"><div></div>${ROWS.map((r) => `<div data-c="${r.id}"><b>${r.dot ? `<i class="ol-dot ${r.id}"></i>` : ''}${r.label}</b><small>${r.note}</small></div>`).join('')}</div>
      ${HZ.map((h) => `<section class="ol-col" aria-label="${h.label}"><h3>${h.label}<small>${h.span}</small></h3>${ROWS.map((r) => `<div class="ol-cell" data-c="${r.id}" data-h="${h.id}"><div class="ol-k">${r.dot ? `<i class="ol-dot ${r.id}"></i>` : ''}${r.label}</div><div class="ol-b">${skel(2)}</div></div>`).join('')}</section>`).join('')}
      <div class="ol-undated" id="olNone" hidden></div>
    </div>
    <div class="card ol-ahead"><div class="ol-chartbox"><h3 class="ol-h">Where the price could go</h3><div class="ol-legend" id="olLegend"></div><div class="ol-chart" id="olChart"><div class="ol-wait">${skel(5)}</div></div></div><div id="olOdds">${skel(5)}</div></div>
    <div class="ol-cards">${[['analysts', 'crowd'], ['people', 'ahead']].map((side) => `<div>${side.map((c) => `<section class="card ol-card" data-card="${c}"><h3 class="ol-h">${c === 'ahead' ? 'Bets and dates ahead' : `<i class="ol-dot ${c}"></i>${ROWS.find((r) => r.id === c).label}`}</h3><div class="ol-cardb">${skel(4)}</div></section>`).join('')}</div>`).join('')}</div>
    ${HOW}
    <p class="ol-fine"><a href="#/outlook">See this for every stock on your signal pages</a></p>`;
  const $ = (s) => box.querySelector(s);
  const live = () => box.isConnected;
  const data = (p) => (st[p] && st[p].d) || null;
  const setCell = (h, c, html) => {
    $(`.ol-cell[data-c="${c}"][data-h="${h}"] .ol-b`).innerHTML = html;
  };
  const failed = (part) => `<div class="ol-no">Could not load. <button type="button" class="ol-more" data-retry="${part}">Try again</button></div>`;

  function paintGrid(part) {
    const d = data(part);
    const gone = !!(d && d.na);
    $('#olGrid').classList.toggle(`no-${part}`, gone);
    if (gone) return;
    if (part === 'likely' && d) {
      const seen = HZ.map((h) => d.odds && d.odds[h.id]).filter((o) => o && isNum(o.lo));
      const lo = Math.min(d.price, ...seen.map((o) => o.lo));
      const hi = Math.max(d.price, ...seen.map((o) => o.hi));
      const pad = (hi - lo) * 0.04 || 1;
      HZ.forEach((h) => setCell(h.id, part, likelyCell(h.id, d, [lo - pad, hi + pad])));
      return;
    }
    const leans = part === 'crowd' && d ? leansOf({ crowd: d }) : null;
    HZ.forEach((h) => setCell(h.id, part, !d ? (h.id === 'weeks' ? failed(part) : quiet('Could not load.')) : part === 'analysts' ? analystsCell(h.id, d) : part === 'people' ? peopleCell(h.id, d) : crowdCell(h.id, d, leans[h.id].crowd)));
  }

  function paintTogether() {
    const groups = ['analysts', 'people', 'crowd'];
    const [analysts, people, crowd] = groups.map((g) => (data(g) && !data(g).na ? data(g) : null));
    const text = gist({ ticker, likely: data('likely'), analysts, people, crowd }, today());
    if (text) $('#olGist').innerHTML = `<p class="plain-p">${esc(text)}</p>`;
    else if (PARTS.every((p) => st[p])) $('#olGist').innerHTML = '<p class="ol-p muted">There is not enough out there about this one yet to say what comes next.</p>';
    if (!groups.every((g) => st[g])) return;
    const leans = leansOf({ analysts, people, crowd });
    HZ.forEach((h) => setCell(h.id, 'sum', sumCell(h.id, leans[h.id])));
    $('#olGrid').classList.toggle('no-sum', !analysts && !people && !crowd);
    // Calls that say up or down but not by when.
    const v = people && people.votes.none;
    const c = crowd && crowd.none;
    const bits = [];
    if (v && v.lean != null) bits.push(`<div><b class="ol-ar ${tone(v.lean)}" aria-hidden="true">${arrow(v.lean)}</b> <b>Famous investors.</b> ${whoSays(v)}</div>`);
    const poll = crowd && crowd.polls && crowd.polls.find((p) => !p.h && p.lean);
    if ((c && c.up + c.down) || poll) {
      const side = crowdLean(c ? c.lean : null, poll ? poll.lean : null);
      bits.push(`<div><b class="ol-ar ${tone(side)}" aria-hidden="true">${arrow(side)}</b> <b>Social.</b> ${c && c.up + c.down ? `${c.up} up, ${c.down} down. ${named(c)}` : ''} ${poll ? pollLine(poll) : ''}</div>`);
    }
    const none = $('#olNone');
    none.hidden = !bits.length;
    none.innerHTML = bits.length ? `<div class="ol-undated-h">No time frame given<small>they say which way, not by when</small></div><div>${bits.join('')}</div>` : '';
  }

  function paintChart() {
    const likely = data('likely');
    const el = $('#olChart');
    if (!likely) {
      if (st.likely) {
        el.innerHTML = `<p class="ol-p">${failed('likely')}</p>`;
        $('#olOdds').innerHTML = '';
      }
      return;
    }
    const analysts = data('analysts');
    const crowd = data('crowd');
    const people = data('people');
    const marks = marksFrom({ analysts: analysts && !analysts.na ? analysts : null, crowd: crowd && !crowd.na ? crowd : null, people: people && !people.na ? people : null, likely });
    const odds = HZ.map((h) => likely.odds && likely.odds[h.id]);
    const own = [...((likely.dates && likely.dates.weeks) || []), ...((likely.dates && likely.dates.near) || [])].find((x) => x.label === 'Earnings report');
    const has = odds.some((o) => o && isNum(o.lo));
    if (!has && !marks.length) {
      el.innerHTML = `<p class="ol-p muted">${likely.problem ? `Options prices are not loading right now: ${esc(likely.problem)}` : 'It is too new, or trades too little, for a likely range.'}</p>`;
      $('#olLegend').innerHTML = '';
    } else {
      drawCone(el, { price: likely.price, now: Date.now(), odds, bars: bars || [], marks, report: own ? { days: daysTo(own.date) } : null });
      const keys = [`<span><i class="ln"></i>Price so far</span>`, has ? '<span><i class="bd"></i>Likely range, 2 in 3 odds</span>' : '', marks.some((m) => m.group === 'analysts') ? '<span><i class="ol-dot analysts"></i>Analysts</span>' : '', marks.some((m) => m.group === 'people') ? '<span><i class="ol-dot people"></i>Famous investors</span>' : '', marks.some((m) => m.group === 'crowd') ? '<span><i class="ol-dot crowd"></i>Social</span>' : ''];
      $('#olLegend').innerHTML = keys.join('');
    }
    $('#olOdds').innerHTML = oddsHtml(likely);
  }

  function paintCard(card) {
    const el = box.querySelector(`[data-card="${card}"]`);
    if (!el) return;
    const body = el.querySelector('.ol-cardb');
    if (card === 'ahead') {
      const b = data('bets') && data('bets').na ? { d: { bets: [] } } : st.bets;
      body.innerHTML = aheadCard(b, st.likely, open);
      return;
    }
    const d = data(card);
    if (d && d.na) return el.remove();
    if (!d) body.innerHTML = `<p class="ol-p">${failed(card)}</p><p class="ol-fine">${esc((st[card] && st[card].error) || '')}</p>`;
    else body.innerHTML = `${{ analysts: analystsCard, people: peopleCard, crowd: crowdCard }[card](d, open)}<p class="ol-fine ol-at">${d.stale ? 'Refreshing now. ' : ''}Read ${ago(d.at)}.</p>`;
  }

  function paint(part) {
    if (part !== 'bets') paintGrid(part);
    paintTogether();
    if (part !== 'bets') paintChart();
    paintCard(part === 'likely' || part === 'bets' ? 'ahead' : part);
  }

  // An older copy shows at once while the server builds a new one, so ask
  // again a little later.
  const WAITS = [4000, 9000, 25000];
  let digs = 0;
  async function load(part, tries = 0, older = false) {
    try {
      const d = await api(`/api/outlook/${encodeURIComponent(ticker)}/${part}${older ? '?more=1' : ''}`);
      if (!live()) return;
      const same = !older && st[part] && st[part].d && st[part].d.at === d.at && !!st[part].d.stale === !!d.stale;
      st[part] = { d };
      if (!same) paint(part);
      if (d.stale && tries < WAITS.length) setTimeout(() => live() && load(part, tries + 1), WAITS[tries]);
      // Few posts look ahead, so a thin sample is taken further back.
      else if (d.more && digs++ < 2) load(part, tries, true);
    } catch (e) {
      if (!live() || data(part)) return;
      st[part] = { error: e.message };
      paint(part);
    }
  }

  box.addEventListener('click', (ev) => {
    const o = ev.target.closest('[data-open]');
    const r = ev.target.closest('[data-retry]');
    if (o) {
      const card = o.closest('[data-card]');
      open.add(o.dataset.open);
      paintCard(card.dataset.card);
      card.tabIndex = -1;
      card.focus({ preventScroll: true });
    } else if (r) {
      delete st[r.dataset.retry];
      r.disabled = true;
      load(r.dataset.retry);
    }
  });
  PARTS.forEach((p) => load(p));
  api(`/api/chart/${encodeURIComponent(ticker)}?range=1y`)
    .then((c) => {
      bars = (c && c.bars) || [];
      if (live() && data('likely')) paintChart();
    })
    .catch(() => {});
  let w = 0;
  const ro = new ResizeObserver(() => {
    if (!live()) return ro.disconnect();
    const now = $('#olChart').clientWidth;
    if (Math.abs(now - w) > 2) {
      w = now;
      if (data('likely')) paintChart();
    }
  });
  ro.observe(box);
}
