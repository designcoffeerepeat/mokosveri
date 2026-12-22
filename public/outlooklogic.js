// Shared by the outlook section on a stock's page, the outlook page and the
// short strip on Pro desk and YOLO: the time frames, the wording, and how the
// groups of voices are compared. Pure functions only, so the tests can run
// them.

export const HZ = [
  { id: 'weeks', label: 'Next few weeks', short: 'Weeks', span: 'up to 6 weeks out' },
  { id: 'near', label: 'Near term', short: 'Near term', span: '6 weeks to 6 months out' },
  { id: 'long', label: 'Long term', short: 'Long term', span: '6 months and beyond' },
];

// Stocks and funds only: a coin or a future has no analysts and no such options.
export const hasOutlook = (type, ticker) => (type === 'Stock' || type === 'ETF') && !/^[A-Z0-9]+-(USD|EUR|GBP|USDT)$/.test(ticker);
// Only the voices are compared. The likely range is what traders pay for, not
// someone's opinion, so it is shown next to them and never counted.
export const GROUPS = [
  { id: 'analysts', label: 'Analysts' },
  { id: 'people', label: 'Famous investors' },
  { id: 'crowd', label: 'Social' },
];
// Weeks and months out, analysts publish profit estimates, not prices.
export const SHORT_TERM = { analysts: "analysts' profit estimates" };

export const isNum = (v) => typeof v === 'number' && isFinite(v);
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

// Prices without needless cents: $1,135, $135, $13.40, $0.85. Next to a bigger
// price, `beside`, both are written the same way: "$83 to $199".
export function money(v, beside = v) {
  if (!isNum(v)) return 'n/a';
  const d = Math.max(Math.abs(v), Math.abs(beside) || 0) >= 100 ? 0 : 2;
  return `${v < 0 ? '-' : ''}$${Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d })}`;
}
export const span = (lo, hi, by = 'to') => `${money(lo, hi)} ${by} ${money(hi)}`;
export const pct = (v, d = 0) => {
  if (!isNum(v)) return 'n/a';
  const s = v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }).replace(/^-(0(?:\.0+)?)$/, '$1');
  return `${Number(s.replace(/,/g, '')) > 0 ? '+' : ''}${s}%`;
};
export const share = (v) => (isNum(v) ? `${Math.round(v * 100)}%` : 'n/a');
// A likely range that reaches below a tenth of today's price runs to "near $0".
// That far down the exact figure means nothing.
export const nearZero = (v, price) => v < price * 0.1;
export const rangeText = (lo, hi, price, by = 'to') => (nearZero(lo, price) ? `${by === 'and' ? 'almost nothing' : 'Near $0'} ${by} ${money(hi)}` : span(lo, hi, by));
export const moveText = (lo, hi, price) => `${nearZero(lo, price) ? '-90% or worse' : pct((lo / price - 1) * 100)} to ${pct((hi / price - 1) * 100)}`;
export const count = (n, one, many = `${one}s`) => `${Number(n).toLocaleString('en-US')} ${n === 1 ? one : many}`;

const noon = (d) => new Date(`${d}T12:00:00Z`);
// "Jan 22", with the year once it is not this one or the next few months.
export function day(d, today = new Date().toISOString().slice(0, 10)) {
  if (!d) return '';
  const far = Math.abs(noon(d) - noon(today)) > 200 * 864e5;
  return noon(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(far ? { year: 'numeric' } : {}), timeZone: 'UTC' });
}

export const list = (a) => (a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`);
// The first few names and how many more there are.
export const few = (a, n = 3) => (a.length <= n ? list(a) : `${a.slice(0, n).join(', ')} and ${a.length - n} more`);

export const arrow = (v) => (v === 1 ? '\u25b2' : v === -1 ? '\u25bc' : v === 0 ? '\u25c6' : '');
export const word = (v) => (v === 1 ? 'up' : v === -1 ? 'down' : v === 0 ? 'neither way' : '');
export const tone = (v) => (v === 1 ? 'up' : v === -1 ? 'down' : v === 0 ? 'flat' : 'none');

// Profit forecasts: "profit of $1.52 a share, +71% from a year earlier", or the
// two numbers when a percentage would mean nothing, and where it stood a month ago.
export const perShare = (v) => (v < 0 ? `a loss of ${money(-v)} a share` : `profit of ${money(v)} a share`);
const plainEps = (v) => (v < 0 ? `a loss of ${money(-v)}` : money(v));
export const versus = (r, than) => (isNum(r.epsGrowth) ? `, ${pct(r.epsGrowth)} from ${than}` : isNum(r.epsBefore) ? `, against ${plainEps(r.epsBefore)} ${than}` : '');
export const monthAgo = (r) => (!isNum(r.eps30) || !isNum(r.eps) ? '' : Math.abs(r.eps - r.eps30) < 0.005 ? 'The estimate has not moved in a month.' : `A month ago the estimate was ${plainEps(r.eps30)}.`);
const ESTIMATES = { rising: 'Profit estimates rising', falling: 'Profit estimates falling', mixed: 'Profit estimates mixed', steady: 'Profit estimates steady' };
export const estimates = (w) => ESTIMATES[w] || 'Earnings report due';
// How many raised and cut, and why that can still be "mixed".
export function revised(r) {
  const [up, down] = [r.up30 || 0, r.down30 || 0];
  if (!up && !down) return '';
  const gone = isNum(r.eps30) && isNum(r.eps) ? r.eps - r.eps30 : 0;
  const but = Math.abs(gone) >= 0.005 && up !== down && gone > 0 !== up > down ? `, though the average went ${gone > 0 ? 'up' : 'down'}` : '';
  return `${count(up, 'estimate')} raised and ${down} cut in 30 days${but}.`;
}

// How the groups line up in one time frame. `leans` has 1 (up), 0 (neither way),
// -1 (down) or null (no view) for each group. `about` renames a group inside
// the sentence, for analysts whose short term view is on profits.
export function agree(leans, about = {}) {
  const by = { up: [], down: [], split: [], none: [] };
  for (const g of GROUPS) {
    const v = leans[g.id];
    by[v === 1 ? 'up' : v === -1 ? 'down' : v === 0 ? 'split' : 'none'].push(g);
  }
  const { up, down, split, none } = by;
  const names = (a) => cap(list(a.map((g) => (about[g.id] || g.label).toLowerCase())));
  const one = (a) => a.length === 1 && a[0].id === 'crowd';
  const said = [];
  if (up.length) said.push(`${names(up)} ${one(up) ? 'points' : 'point'} up`);
  if (down.length) said.push(`${names(down)} ${one(down) ? 'points' : 'point'} down`);
  if (split.length) said.push(`${names(split)} ${one(split) ? 'points' : 'point'} neither way`);
  const only = (a) => a[0].label.toLowerCase();
  const side = (a, w) => (a.length === 3 ? `All three point ${w}` : a.length === 2 ? (split.length ? `Mostly ${w}` : `Both point ${w}`) : split.length ? `Leaning ${w}` : `${cap(w)}, ${only(a)} only`);
  let t = 'none';
  let head = 'No dated views yet';
  if (up.length && down.length) [t, head] = ['split', 'They disagree'];
  else if (up.length) [t, head] = ['up', side(up, 'up')];
  else if (down.length) [t, head] = ['down', side(down, 'down')];
  else if (split.length) [t, head] = ['split', split.length > 1 ? 'No clear side' : `No clear side, ${only(split)} only`];
  // `score` is for sorting: how many more groups point up than down.
  return { tone: t, head, text: said.length ? `${said.join('. ')}.` : '', n: 3 - none.length, score: up.length - down.length };
}

// The crowd's side in one time frame: its posts when there are enough of them,
// otherwise a StockTwits poll with a clear majority. `poll` is {up, down}.
export function crowdLean(posts, poll) {
  if (isNum(posts)) return posts;
  if (!poll) return null;
  return poll.up >= poll.down + 10 ? 1 : poll.down >= poll.up + 10 ? -1 : 0;
}

// Each group's side per time frame from the four full parts of a stock.
export function leansOf({ analysts, people, crowd } = {}) {
  const out = {};
  for (const { id } of HZ) {
    const poll = ((crowd && crowd.polls) || []).find((p) => p.h === id && p.lean);
    out[id] = {
      analysts: (analysts && analysts[id] && analysts[id].lean) ?? null,
      people: (people && people.votes && people.votes[id].lean) ?? null,
      crowd: crowdLean(crowd && crowd[id] ? crowd[id].lean : null, poll ? poll.lean : null),
    };
  }
  return out;
}

// One vote per person over all time frames: their newest clear call.
export function callers(views) {
  const seen = new Set();
  const out = { up: [], down: [], fence: [] };
  for (const v of views || []) {
    if (v.kind !== 'said' || v.dir == null || seen.has(v.who)) continue;
    seen.add(v.who);
    (v.dir > 0 ? out.up : v.dir < 0 ? out.down : out.fence).push(v.name);
  }
  return out;
}

// A few plain sentences from whatever has loaded so far.
export function gist({ ticker, likely, analysts, people, crowd }, today) {
  const s = [];
  const odds = Object.values((likely && likely.odds) || {}).filter((o) => o && isNum(o.lo) && o.end);
  if (odds.length) {
    const [a, z] = [odds[0], odds[odds.length - 1]];
    const within = (o) => `between ${rangeText(o.lo, o.hi, likely.price, 'and')} on ${day(o.end, today)}`;
    const both = `${within(a)}${z !== a ? `, and ${within(z)}` : ''}`;
    const usual = [a, z].filter((o) => o.basis === 'swings').length;
    s.push(usual === 2 ? `Going by how much it usually moves, ${ticker} has about a 2 in 3 chance of being ${both}.` : `Options prices${usual ? ' and its usual swings' : ''} give ${ticker} about a 2 in 3 chance of being ${both}.`);
  }
  const t = analysts && analysts.long;
  if (t && isNum(t.target)) {
    const off = Math.round(Math.abs(t.upside));
    s.push(`${t.count === 1 ? "The one analyst's" : "Analysts' average"} target is ${money(t.target)} in about a year, ${off < 2 ? 'close to where it is now' : `${off}% ${t.upside > 0 ? 'above' : 'below'} today`}.`);
  }
  if (people && people.views) {
    const c = callers(people.views);
    const says = (a, w) => (a.length ? `${few(a)} ${a.length > 1 ? 'point' : 'points'} ${w}` : '');
    const said = [says(c.up, 'up'), says(c.down, 'down')].filter(Boolean).join(' while ');
    if (said) s.push(`Of the famous investors in the news, ${said}.`);
  }
  if (crowd) {
    const all = [...HZ.map((h) => h.id), 'none'].map((h) => crowd[h]).filter(Boolean);
    const up = all.reduce((n, x) => n + x.up, 0);
    const down = all.reduce((n, x) => n + x.down, 0);
    if (up + down >= 4) s.push(`On social, ${count(up, 'post that looks', 'posts that look')} ahead ${up === 1 ? 'expects' : 'expect'} a rise and ${down} a fall.`);
  }
  return s.join(' ');
}

// A bet in words. The words carry the number, so a bare "59%" is never left
// for the reader to work out.
export function betText(b, today) {
  const by = day(b.end, today);
  const p = share(b.p);
  if (b.kind === 'above') return `Even odds sit at ${money(b.mid)} for ${by}: ${b.rows.map(([k, q]) => `${share(q)} chance above ${money(k)}`).join(', ')}.`;
  if (b.kind === 'touch') return `By ${by}, ${list([b.up ? `${share(b.up[1])} chance it touches ${money(b.up[0])}` : '', b.down ? `${share(b.down[1])} chance it drops to ${money(b.down[0])}` : ''].filter(Boolean))}.`;
  if (b.kind === 'yes') return `${p} say yes. That means a price ${b.below ? 'below' : 'above'} about ${money(b.level)} by ${by}.`;
  if (b.kind === 'number') return `The answer nearest even odds is ${b.mid} (${p}), settled by ${by}.`;
  return `${p} say yes, settled by ${by}.`;
}

// ---------- the chart of likely prices ----------
// The range at any day from now, through the points the options give. Width
// grows with the square root of time, which is how prices spread out.
export function coneAt(price, odds, days) {
  const knots = [[0, 0, 0, 0]];
  for (const o of odds) if (o && isNum(o.lo) && o.lo > 0 && o.days > knots[knots.length - 1][0]) knots.push([o.days, Math.log(o.lo / price), Math.log(o.mid / price), Math.log(o.hi / price)]);
  if (knots.length < 2 || !(price > 0) || days < 0) return null;
  const last = knots[knots.length - 1];
  if (days > last[0]) return null;
  const i = knots.findIndex((k) => k[0] >= days);
  if (i <= 0) return { lo: price, mid: price, hi: price };
  const [a, b] = [knots[i - 1], knots[i]];
  const root = (Math.sqrt(days) - Math.sqrt(a[0])) / (Math.sqrt(b[0]) - Math.sqrt(a[0]));
  const line = (days - a[0]) / (b[0] - a[0]);
  const at = (n, f) => price * Math.exp(a[n] + (b[n] - a[n]) * f);
  return { lo: at(1, root), mid: at(2, line), hi: at(3, root) };
}

// Round numbers for an axis: about `n` of them between lo and hi.
export function ticks(lo, hi, n = 5) {
  const raw = (hi - lo) / Math.max(1, n);
  if (!(raw > 0)) return [];
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((m) => m >= raw * 0.95) || raw;
  const out = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-6; v += step) out.push(Math.round(v * 1e6) / 1e6);
  return out;
}

// Keeps labels in one column from sitting on top of each other: takes their
// wanted positions and returns ones at least `gap` apart inside [min, max].
export function spread(ys, gap, min, max) {
  const order = ys.map((y, i) => [y, i]).sort((a, b) => a[0] - b[0]);
  const at = order.map(([y]) => Math.min(max, Math.max(min, y)));
  for (let i = 1; i < at.length; i++) at[i] = Math.max(at[i], at[i - 1] + gap);
  if (at.length && at[at.length - 1] > max) {
    at[at.length - 1] = max;
    for (let i = at.length - 2; i >= 0; i--) at[i] = Math.min(at[i], at[i + 1] - gap);
  }
  const out = [];
  order.forEach(([, i], k) => (out[i] = at[k]));
  return out;
}

// ---------- one stock's compact row ----------
// The outlook page and the strips work from a small row per stock:
//   likely[h]   [low, high, chance up, basis, end date]
//   analysts    weeks and near [side, report date, profit growth, profit a
//               share, trend], long [side, target, upside, analysts]
//   people[h]   [side, up names, down names, on the fence]
//   crowd[h]    [side, posts up, posts down, middle price], side null when there
//               are too few; poll [h, up, down, votes]; more: older posts are
//               worth reading
//   bets[h]     [side, market]
// where h is a time frame or "none" for views without one.
export function rowLeans(r) {
  const out = {};
  const poll = (r.crowd && r.crowd.poll) || null;
  for (const { id } of HZ) {
    const at = (g) => (r[g] && r[g][id] ? r[g][id][0] : null);
    out[id] = { analysts: at('analysts'), people: at('people'), crowd: crowdLean(at('crowd'), poll && poll[0] === id ? { up: poll[1], down: poll[2] } : null) };
  }
  return out;
}

// "2 up, 1 down", or "both up" when they agree.
const split = (up, down) => (up && down ? `${up} up, ${down} down` : `${up + down === 1 ? '' : up + down === 2 ? 'both ' : 'all '}${up ? 'up' : 'down'}`);

// What the row says about one time frame, as short marks with a side.
export function marksOf(r, h, today) {
  const out = [];
  const a = r.analysts && r.analysts[h];
  if (a && h === 'long') out.push({ g: 'analysts', v: a[0], text: `${money(a[1])} target, ${pct(a[2])}`, title: `The average 12 month target of ${count(a[3], 'analyst')}` });
  else if (a) out.push({ g: 'analysts', v: a[0], text: estimates(a[4]), title: `For the report around ${day(a[1], today)}${isNum(a[2]) ? `, ${pct(a[2])} from a year earlier` : ''}` });
  const p = r.people && r.people[h];
  if (p) {
    if (p[1].length) out.push({ g: 'people', v: 1, text: few(p[1], 2), title: `Famous investors pointing up: ${list(p[1])}` });
    if (p[2].length) out.push({ g: 'people', v: -1, text: few(p[2], 2), title: `Famous investors pointing down: ${list(p[2])}` });
    if (!p[1].length && !p[2].length && p[3].length) out.push({ g: 'people', v: 0, text: few(p[3], 2), title: `On the fence: ${list(p[3])}` });
  }
  const c = r.crowd && r.crowd[h];
  const poll = r.crowd && r.crowd.poll;
  if (c && c[0] != null) out.push({ g: 'crowd', v: c[0], text: `Social ${c[1]} to ${c[2]}`, title: `StockTwits posts that look ahead: ${c[1]} up, ${c[2]} down${isNum(c[3]) ? `, middle price named ${money(c[3])}` : ''}` });
  else if (poll && poll[0] === h) {
    const v = crowdLean(null, { up: poll[1], down: poll[2] });
    out.push({ g: 'crowd', v, text: v === -1 ? `Poll ${poll[2]}% down` : `Poll ${poll[1]}% up`, title: `StockTwits poll, ${count(poll[3], 'vote')}: ${poll[1]}% up, ${poll[2]}% down` });
  } else if (c) out.push({ g: 'crowd', v: null, text: `Only ${count(c[1] + c[2], 'social post')}, ${split(c[1], c[2])}`, title: 'Too few StockTwits posts look ahead to call it either way' });
  const b = r.bets && r.bets[h];
  if (b && b[0]) out.push({ g: 'bets', v: b[0], text: b[1] === 'Polymarket' ? 'Real money bets' : 'Play money bets', title: `What people are betting on at ${b[1]}` });
  return out;
}

// For sorting: how far the groups lean one way over all time frames, and how
// often they pull against each other. A view without a date counts half.
export function rowScore(r) {
  const by = rowLeans(r);
  let up = 0;
  let clash = 0;
  let views = 0;
  for (const { id } of HZ) {
    const a = agree(by[id]);
    up += a.score;
    views += a.n;
    if (a.head === 'They disagree') clash++;
  }
  const poll = r.crowd && r.crowd.poll && r.crowd.poll[0] === 'none' ? { up: r.crowd.poll[1], down: r.crowd.poll[2] } : null;
  for (const g of ['people', 'crowd']) {
    const own = r[g] && r[g].none ? r[g].none[0] : null;
    const v = g === 'crowd' ? crowdLean(own, poll) : own;
    if (v != null) {
      up += v / 2;
      views += 0.5;
    }
  }
  return { up, clash, views, upside: r.analysts && r.analysts.long && isNum(r.analysts.long[2]) ? r.analysts.long[2] : null };
}

// A newly read part laid over what the page already had for that stock.
export const mergeRow = (old, fresh) => ({ ...old, ...fresh, n: (old && old.n) || fresh.n, at: { ...((old && old.at) || {}), ...(fresh.at || {}) } });
