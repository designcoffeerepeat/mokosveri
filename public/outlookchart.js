// The outlook chart: the price so far, then the range it is likely to stay in
// for the next year, with analyst targets and the prices other people named
// drawn next to it on the same scale. Plain SVG.
import { coneAt, count, day, esc, isNum, money as cash, moveText, nearZero, spread, ticks } from './outlooklogic.js';

const DAY = 864e5;
const NS = 'http://www.w3.org/2000/svg';
const f1 = (v) => v.toFixed(1);
const iso = (ms) => new Date(ms).toISOString().slice(0, 10);

// `data` is { price, now, odds: [weeks, near, long], bars: [{t, c}],
// marks: [{ group, label, note, days, mid, lo, hi, side }], report }.
// Marks with `side` belong a year out and sit in the margin right of the range.
export function drawCone(box, data) {
  const { price, now, bars = [], marks = [], report = null } = data;
  const odds = (data.odds || []).filter((o) => o && isNum(o.lo) && o.days > 0);
  const W = box.clientWidth;
  if (!(W > 0) || !(price > 0) || (!odds.length && !marks.length)) return;
  const small = W < 560;
  const H = small ? 280 : 380;
  const side = marks.filter((m) => m.side);
  const gutter = side.length ? 14 + (side.length - 1) * 13 : 0;
  const pad = { t: 26, b: 26, l: 46, r: (small ? 52 : 146) + gutter };
  const ahead = odds.length ? odds[odds.length - 1].days : 365;
  const behind = Math.round(ahead * 0.55);
  const t0 = now - behind * DAY;
  const past = bars.filter((b) => b.t * 1000 >= t0 && b.t * 1000 <= now && b.c > 0).map((b) => [b.t * 1000, b.c]);
  past.push([now, price]);

  // The likely range as a band of points, tighter near today where it bends.
  const fan = [];
  if (odds.length) for (let i = 0; i <= 48; i++) fan.push([ahead * (i / 48) ** 1.6, null]);
  for (const p of fan) p[1] = coneAt(price, odds, Math.min(p[0], ahead));

  const ys = [...past.map((p) => p[1]), ...fan.flatMap((p) => [p[1].lo, p[1].hi]), ...marks.flatMap((m) => [m.mid, m.lo, m.hi])].filter((v) => isNum(v) && v > 0);
  let lo = Math.min(...ys);
  let hi = Math.max(...ys);
  const room = (hi - lo || hi * 0.1) * 0.06;
  lo = Math.max(0, lo - room);
  hi += room;
  // Every price in the picture is written the same way, with or without cents.
  const money = (v) => cash(v, hi);
  const low = (v) => (nearZero(v, price) ? 'near $0' : money(v));
  const X = (ms) => pad.l + ((ms - t0) / (behind * DAY + ahead * DAY)) * (W - pad.l - pad.r);
  const Y = (v) => pad.t + (1 - (v - lo) / (hi - lo)) * (H - pad.t - pad.b);
  const xNow = X(now);
  const xEnd = X(now + ahead * DAY);
  const out = [];

  for (const v of ticks(lo, hi, small ? 4 : 5)) {
    const y = Y(v);
    if (y < pad.t - 2 || y > H - pad.b + 1) continue;
    out.push(`<line x1="${pad.l}" x2="${f1(xEnd)}" y1="${f1(y)}" y2="${f1(y)}" class="olc-grid"/><text x="${pad.l - 7}" y="${f1(y + 3.5)}" text-anchor="end" class="olc-ax">${esc(money(v))}</text>`);
  }
  // Month starts along the bottom, spaced so the labels never touch.
  const months = [];
  const d = new Date(t0);
  for (let m = 1; m < 60; m++) {
    const ms = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + m, 1, 12);
    if (ms > now + ahead * DAY) break;
    months.push(ms);
  }
  const every = Math.max(1, Math.ceil(months.length / Math.max(2, Math.floor((xEnd - pad.l) / 62))));
  months.forEach((ms, i) => {
    if (i % every) return;
    const dt = new Date(ms);
    const label = dt.toLocaleDateString('en-US', { month: 'short', ...(dt.getUTCMonth() < every ? { year: 'numeric' } : {}), timeZone: 'UTC' });
    const x = X(ms);
    if (x > pad.l + 12 && x < xEnd + 4) out.push(`<text x="${f1(x)}" y="${H - 8}" text-anchor="middle" class="olc-ax">${label}</text>`);
  });

  if (fan.length) {
    const top = fan.map(([n, c]) => `${f1(X(now + n * DAY))},${f1(Y(c.hi))}`);
    const bottom = fan.map(([n, c]) => `${f1(X(now + n * DAY))},${f1(Y(c.lo))}`);
    out.push(`<path d="M${top.join('L')}L${[...bottom].reverse().join('L')}Z" class="olc-band"/>`);
    out.push(`<path d="M${top.join('L')}" class="olc-edge"/><path d="M${bottom.join('L')}" class="olc-edge"/>`);
    out.push(`<path d="M${fan.map(([n, c]) => `${f1(X(now + n * DAY))},${f1(Y(c.mid))}`).join('L')}" class="olc-mid"/>`);
  }
  out.push(`<path d="M${past.map(([t, c]) => `${f1(X(t))},${f1(Y(c))}`).join('L')}" class="olc-past"/>`);
  out.push(`<line x1="${f1(xNow)}" x2="${f1(xNow)}" y1="${pad.t - 6}" y2="${H - pad.b}" class="olc-now"/><text x="${f1(xNow - 5)}" y="${pad.t - 11}" text-anchor="end" class="olc-lab">Today</text>`);

  // The next earnings report, when it falls inside the picture.
  if (report && report.days > 0 && report.days < ahead) {
    const x = X(now + report.days * DAY);
    out.push(`<line x1="${f1(x)}" x2="${f1(x)}" y1="${pad.t - 6}" y2="${H - pad.b}" class="olc-date"/><text x="${f1(x + 5)}" y="${pad.t - 11}" class="olc-ax">${small ? 'Report' : 'Earnings report'}</text>`);
  }

  // Other people's prices: a dot, and a line from the lowest to the highest.
  let slot = 0;
  for (const m of marks) {
    m.x = m.side ? xEnd + 14 + slot++ * 13 : X(now + Math.min(m.days, ahead) * DAY);
    if (isNum(m.lo) && isNum(m.hi) && m.hi > m.lo) out.push(`<line x1="${f1(m.x)}" x2="${f1(m.x)}" y1="${f1(Y(m.lo))}" y2="${f1(Y(m.hi))}" class="olc-whisk ${m.group}"/>`);
    out.push(`<circle cx="${f1(m.x)}" cy="${f1(Y(m.mid))}" r="5" class="olc-dot ${m.group}"/>`);
  }
  out.push(`<circle cx="${f1(xNow)}" cy="${f1(Y(price))}" r="4.5" class="olc-dot now"/>`);

  // Names at the right end, kept apart from each other.
  const ends = [];
  if (fan.length) {
    const e = fan[fan.length - 1][1];
    ends.push({ v: e.hi, name: 'likely high', group: 'range' }, { v: e.lo, text: low(e.lo), name: 'likely low', group: 'range' });
  }
  for (const m of side) {
    ends.push({ v: m.mid, name: m.short, group: m.group, strong: true });
    if (m.group === 'analysts' && isNum(m.hi) && m.hi > m.mid) ends.push({ v: m.hi, name: 'highest target', group: m.group });
    if (m.group === 'analysts' && isNum(m.lo) && m.lo < m.mid) ends.push({ v: m.lo, name: 'lowest target', group: m.group });
  }
  const at = spread(ends.map((e) => Y(e.v)), 15, pad.t, H - pad.b);
  const xl = xEnd + gutter + 12;
  ends.forEach((e, i) => {
    out.push(`<circle cx="${f1(xl)}" cy="${f1(at[i])}" r="3" class="olc-key ${e.group}"/><text x="${f1(xl + 7)}" y="${f1(at[i] + 4)}" class="olc-lab${e.strong ? ' strong' : ''}">${esc(e.text || money(e.v))}${small ? '' : ` <tspan class="olc-ax">${esc(e.name)}</tspan>`}</text>`);
  });

  const last = fan.length ? fan[fan.length - 1][1] : null;
  box.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${esc(`Price chart with the likely range ahead.${last ? ` In about ${Math.round(ahead / 30.4)} months the range is ${low(last.lo)} to ${money(last.hi)}.` : ''}`)}">${out.join('')}<g class="olc-hover"></g><rect x="${pad.l}" y="0" width="${Math.max(0, W - pad.l)}" height="${H}" fill="transparent" class="olc-hit"/></svg><div class="olc-tip" hidden></div>`;

  // The crosshair reads out the price on a past day, or the range on a day ahead.
  const svg = box.querySelector('svg');
  const hover = box.querySelector('.olc-hover');
  const tip = box.querySelector('.olc-tip');
  const make = (tag, attrs) => {
    const el = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    return el;
  };
  const show = (title, rows, x) => {
    tip.replaceChildren();
    const h = document.createElement('div');
    h.className = 'olc-tip-h';
    h.textContent = title;
    tip.append(h);
    for (const [text, group] of rows) {
      const r = document.createElement('div');
      if (group) {
        const k = document.createElement('i');
        k.className = `ol-dot ${group}`;
        r.append(k);
      }
      r.append(text);
      tip.append(r);
    }
    tip.hidden = false;
    const w = tip.offsetWidth;
    tip.style.left = `${Math.max(4, Math.min(W - w - 4, x + 14 + w > W ? x - w - 14 : x + 14))}px`;
  };
  const markRow = (m) => [`${m.label}: ${money(m.mid)}${isNum(m.lo) && isNum(m.hi) && m.hi > m.lo ? `, from ${money(m.lo)} to ${money(m.hi)}` : ''}${m.note ? ` (${m.note})` : ''}`, m.group];
  const move = (ev) => {
    const box0 = svg.getBoundingClientRect();
    const x = Math.max(pad.l, Math.min(W, (ev.clientX - box0.left) * (W / box0.width)));
    hover.replaceChildren();
    if (x > xEnd + 5) {
      if (!side.length) return leave();
      return show('In about a year', side.map(markRow), xEnd);
    }
    const near = marks.filter((m) => !m.side && Math.abs(m.x - x) < 9).map(markRow);
    const ms = t0 + ((x - pad.l) / (xEnd - pad.l)) * (behind + ahead) * DAY;
    if (ms <= now) {
      let b = past[0];
      for (const p of past) if (Math.abs(p[0] - ms) < Math.abs(b[0] - ms)) b = p;
      hover.append(make('line', { x1: X(b[0]), x2: X(b[0]), y1: pad.t, y2: H - pad.b, class: 'olc-cross' }), make('circle', { cx: X(b[0]), cy: Y(b[1]), r: 4.5, class: 'olc-dot now' }));
      return show(day(iso(b[0])), [[`Price ${money(b[1])}`], ...near], X(b[0]));
    }
    const n = (ms - now) / DAY;
    const c = coneAt(price, odds, n);
    if (!c) return near.length ? show(day(iso(ms)), near, x) : leave();
    hover.append(make('line', { x1: x, x2: x, y1: pad.t, y2: H - pad.b, class: 'olc-cross' }));
    for (const v of [c.hi, c.lo]) hover.append(make('circle', { cx: x, cy: Y(v), r: 4, class: 'olc-dot range' }));
    show(`By ${day(iso(ms))}`, [[`Likely ${low(c.lo)} to ${money(c.hi)}`], [`${moveText(c.lo, c.hi, price)} from today`], ...near], x);
  };
  const leave = () => {
    hover.replaceChildren();
    tip.hidden = true;
  };
  const hit = box.querySelector('.olc-hit');
  hit.addEventListener('pointermove', move);
  hit.addEventListener('pointerdown', move);
  hit.addEventListener('pointerleave', leave);
}

// The prices other people named, ready for the chart: analysts' 12 month
// targets, the middle of what posts named, and investors who gave a number.
export function marksFrom({ analysts, crowd, people, likely }) {
  const out = [];
  const a = analysts && analysts.long;
  if (a && isNum(a.target)) out.push({ group: 'analysts', side: true, label: "Analysts' 12 month targets", short: 'average target', note: count(a.count, 'analyst'), mid: a.target, lo: a.low, hi: a.high });
  for (const h of ['weeks', 'near', 'long']) {
    const c = crowd && crowd[h];
    if (!c || !isNum(c.target)) continue;
    const o = likely && likely.odds ? likely.odds[h] : null;
    const days = o && o.days ? o.days : { weeks: 30, near: 120, long: 365 }[h];
    out.push({ group: 'crowd', side: h === 'long', days, label: 'Named on social', short: 'named on social', note: `${count(c.targets, 'price')}`, mid: c.target, lo: c.low, hi: c.high });
  }
  const seen = new Set();
  for (const v of (people && !people.market && people.views) || []) {
    if (!isNum(v.target) || !v.h || seen.has(v.who) || seen.size >= 2) continue;
    seen.add(v.who);
    const days = v.end ? Math.round((Date.parse(`${v.end}T12:00:00Z`) - Date.now()) / DAY) : 365;
    if (days < 1) continue;
    out.push({ group: 'people', side: days > 300, days, label: v.name, short: v.name, note: v.pub || '', mid: v.target });
  }
  return out;
}
