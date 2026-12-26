// Classical chart reading from daily bars, after the methods in Robert D.
// Edwards and John Magee, "Technical Analysis of Stock Trends": the Dow trend,
// reversal and continuation patterns, gaps, trendlines, support and resistance,
// measured targets and protective stops. The rules here are our own wording and
// our own numeric cut offs; the book leaves many of them to judgement.
//
// Rules carried through the whole file:
// - Only finished sessions and closing prices decide a breakout, and the close
//   has to clear the line by 3% (more for a jumpy stock).
// - An upside breakout needs volume behind it. A downside one does not.
// - A pattern needs something to reverse, enough size and enough time.
// - When nothing is clear, nothing is reported.
//
// Pure and cheap: no fetches, one pass over the year of bars the analysis has
// already loaded. Every detector is written once, for tops, in log prices, and
// run a second time on the chart turned upside down to find the bottoms.

const MIN_BARS = 120;
const BREAK_PCT = 0.03; // how far a close must clear a line to count
const UP_VOLUME = 1.3; // breakout volume vs the 20 days before it
const FRESH = 30; // sessions a finished breakout stays in the read
const SCALES = [2, 3.2, 5]; // swing sizes to look at, in average daily ranges

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);

// ---------- groundwork ----------

// The chart in log prices; flip turns it upside down, so a bottom reads as a top.
function space(bars, flip) {
  const g = flip ? -1 : 1;
  return {
    g,
    n: bars.length,
    hi: bars.map((b) => g * Math.log(flip ? b.l : b.h)),
    lo: bars.map((b) => g * Math.log(flip ? b.h : b.l)),
    c: bars.map((b) => g * Math.log(b.c)),
    v: bars.map((b) => (b.closeOnly ? null : b.v)),
    px: (y) => Math.exp(g * y),
  };
}

// Average daily range as a fraction of price, over the last 60 sessions.
function dailyRange(bars) {
  let s = 0;
  let k = 0;
  for (let i = Math.max(1, bars.length - 60); i < bars.length; i++) {
    const b = bars[i];
    const p = bars[i - 1].c;
    s += Math.max(b.h, p) / Math.min(b.l, p) - 1;
    k++;
  }
  return clamp(s / k, 0.004, 0.15);
}

// Swing highs and lows that were each followed by a move of at least thr the
// other way. The latest, unconfirmed extreme is returned apart.
export function swings(hi, lo, thr) {
  const out = [];
  let dir = 0;
  let hI = 0;
  let lI = 0;
  for (let i = 1; i < hi.length; i++) {
    if (dir >= 0 && hi[i] > hi[hI]) hI = i;
    if (dir <= 0 && lo[i] < lo[lI]) lI = i;
    if (dir >= 0 && hi[hI] - lo[i] >= thr && i > hI) {
      out.push({ k: 'H', i: hI, y: hi[hI], at: i });
      dir = -1;
      lI = i;
    } else if (dir <= 0 && hi[i] - lo[lI] >= thr && i > lI) {
      out.push({ k: 'L', i: lI, y: lo[lI], at: i });
      dir = 1;
      hI = i;
    }
  }
  const last = dir > 0 ? { k: 'H', i: hI, y: hi[hI] } : dir < 0 ? { k: 'L', i: lI, y: lo[lI] } : null;
  return { piv: out, last };
}

const line = (a, b) => {
  const m = (b.y - a.y) / (b.i - a.i);
  return { m, at: (i) => a.y + m * (i - a.i) };
};
function fit(pts) {
  const mx = mean(pts.map((p) => p.i));
  const my = mean(pts.map((p) => p.y));
  let a = 0;
  let b = 0;
  for (const p of pts) {
    a += (p.i - mx) * (p.y - my);
    b += (p.i - mx) ** 2;
  }
  const m = b ? a / b : 0;
  return { m, at: (i) => my + m * (i - mx) };
}
const minOf = (a, from, to) => {
  let x = Infinity;
  for (let i = Math.max(0, from); i <= to; i++) if (a[i] < x) x = a[i];
  return x;
};
const maxOf = (a, from, to) => {
  let x = -Infinity;
  for (let i = Math.max(0, from); i <= to; i++) if (a[i] > x) x = a[i];
  return x;
};
// Volume on day i against the 20 known days before it.
function volRatio(v, i) {
  const prev = v.slice(Math.max(0, i - 20), i).filter((x) => x > 0);
  const a = mean(prev);
  return prev.length >= 10 && v[i] > 0 ? v[i] / a : null;
}

// Follows closes after a pattern is complete. The line is broken by the first
// close under it by `need`. Null means it has not broken yet; dead means it
// failed (a close back across the line), reached its target or went stale.
function breakDown(S, from, at, need, targetY) {
  for (let i = from; i < S.n; i++) {
    if (S.c[i] > at(i) - need) continue;
    let vr = volRatio(S.v, i) ?? 0;
    for (let j = i - 1; j >= from && j >= i - 3 && S.c[j] < at(j); j--) vr = Math.max(vr, volRatio(S.v, j) ?? 0);
    if (S.n - 1 - i > FRESH) return { dead: true };
    for (let j = i + 1; j < S.n; j++) {
      if (S.c[j] > at(j) + need) return { dead: true };
      if (targetY != null && S.lo[j] <= targetY) return { dead: true };
    }
    if (targetY != null && S.lo[i] <= targetY) return { dead: true };
    if (S.c[S.n - 1] > at(S.n - 1)) return { dead: true }; // back across the line now
    return { i, vol: vr || null };
  }
  return null;
}

// The measured move: the height of the pattern in price points, taken from the
// line that broke. Left out when it asks for more than half the price: on a
// chart that wild the arithmetic stops meaning much.
function measured(S, neckY, extremeY) {
  const neck = S.px(neckY);
  const t = neck + (neck - S.px(extremeY));
  return Math.abs(t / neck - 1) <= 0.5 ? t : null;
}
const toY = (S, p) => (p > 0 ? S.g * Math.log(p) : null);

// ---------- reversal patterns ----------

function headShoulders(S, P, A, need) {
  const p = P.piv;
  for (let e = p.length - 1; e >= Math.max(4, p.length - 4); e--) {
    if (p[e].k !== 'H') continue;
    const [h1, l1, h2, l2, h3] = p.slice(e - 4, e + 1);
    const neck = line(l1, l2);
    const ht = h2.y - neck.at(h2.i);
    if (ht < Math.max(3.5 * A, 0.06)) continue;
    const s1 = h1.y - neck.at(h1.i);
    const s3 = h3.y - neck.at(h3.i);
    if (Math.min(s1, s3) < 0.25 * ht || Math.max(s1, s3) > 0.85 * ht) continue;
    if (Math.abs(h1.y - h3.y) > 0.35 * ht || Math.abs(l1.y - l2.y) > 0.35 * ht) continue;
    const w1 = h2.i - h1.i;
    const w2 = h3.i - h2.i;
    if (w1 + w2 < 20 || w1 + w2 > 180 || w1 > 3 * w2 || w2 > 3 * w1) continue;
    if (minOf(S.lo, h1.i - 80, h1.i) > neck.at(h1.i) - 0.5 * ht) continue; // nothing to reverse
    if (maxOf(S.c, h3.i + 1, S.n - 1) > h3.y) continue;
    const target = measured(S, neck.at(S.n - 1), neck.at(S.n - 1) + ht);
    const br = breakDown(S, h3.i + 1, neck.at, need, toY(S, target));
    if (br && br.dead) continue;
    // While it forms, only worth a mention once price is back near the neckline.
    if (!br && (S.c[S.n - 1] - neck.at(S.n - 1) > 0.4 * ht || S.n - 1 - h3.i > 40)) continue;
    return { id: 'hs', br, from: h1.i, ht, level: neck.at, target, fail: neck.at(S.n - 1), lines: [[l1.i, S.n - 1, neck.at]], marks: [h1, h2, h3] };
  }
  return null;
}

// Two or three highs at about the same price. The book's warning is taken at
// its word: until the valley between them breaks, it is not a double top, so
// nothing is said before that.
function multiTop(S, P, A, need) {
  const p = P.piv;
  for (let e = p.length - 1; e >= Math.max(2, p.length - 4); e--) {
    if (p[e].k !== 'H') continue;
    for (const count of [3, 2]) {
      const k = e - 2 * (count - 1);
      if (k < 0) continue;
      const seq = p.slice(k, e + 1);
      const tops = seq.filter((x) => x.k === 'H');
      const lows = seq.filter((x) => x.k === 'L');
      const hiY = Math.max(...tops.map((x) => x.y));
      const loY = Math.min(...tops.map((x) => x.y));
      if (hiY - loY > clamp(0.8 * A, 0.015, 0.04)) continue;
      const neckY = Math.min(...lows.map((x) => x.y));
      const ht = loY - neckY;
      if (ht < Math.max(5 * A, 0.08)) continue;
      const gaps = tops.slice(1).map((x, j) => x.i - tops[j].i);
      if (Math.min(...gaps) < (count === 2 ? 22 : 12)) continue;
      if (minOf(S.lo, tops[0].i - 80, tops[0].i) > neckY - 0.3 * ht) continue;
      const at = () => neckY;
      const target = measured(S, neckY, hiY);
      const br = breakDown(S, tops[count - 1].i + 1, at, need, toY(S, target));
      if (!br || br.dead) continue;
      return { id: count === 3 ? 'triple' : 'double', br, from: tops[0].i, ht, level: at, target, fail: neckY, lines: [[tops[0].i, S.n - 1, at]], marks: tops };
    }
  }
  return null;
}

// ---------- areas between two lines: triangles, rectangles, wedges ----------

function area(S, P, A, need) {
  const p = P.piv;
  const M = 0.7 * A;
  for (let e = p.length; e >= Math.max(5, p.length - 1); e--) {
    for (let k = Math.min(8, e); k >= 5; k--) {
      const seq = p.slice(e - k, e);
      const H = seq.filter((x) => x.k === 'H');
      const L = seq.filter((x) => x.k === 'L');
      const a = seq[0].i;
      const z = seq[k - 1].i;
      const span = z - a;
      if (span < 15 || span > 130) continue;
      const up = fit(H);
      const dn = fit(L);
      if (H.some((x) => Math.abs(x.y - up.at(x.i)) > M) || L.some((x) => Math.abs(x.y - dn.at(x.i)) > M)) continue;
      // Height where both sides first exist, not at a corner no price touched.
      const a2 = seq[1].i;
      const w0 = up.at(a2) - dn.at(a2);
      const w1 = up.at(z) - dn.at(z);
      if (w0 < Math.max(3 * A, 0.05) || w1 <= 0) continue;
      let clean = true;
      for (let i = a; i <= z && clean; i++) if (S.c[i] > up.at(i) + M || S.c[i] < dn.at(i) - M) clean = false;
      if (!clean) continue;
      const su = (up.m * span) / w0;
      const sl = (dn.m * span) / w0;
      const flat = (x) => Math.abs(x) <= 0.13;
      const narrow = w1 / w0;
      let id = null;
      if (flat(su) && flat(sl) && narrow > 0.75) id = 'rect';
      else if (flat(su) && sl > 0.25 && narrow < 0.75) id = 'asc';
      else if (flat(sl) && su < -0.25 && narrow < 0.75) id = 'desc';
      else if (su < -0.18 && sl > 0.18 && narrow < 0.7) id = 'sym';
      else if (su > 0.18 && sl > 0.18 && narrow < 0.65) id = 'wedgeUp';
      else if (su < -0.18 && sl < -0.18 && narrow < 0.65) id = 'wedgeDown';
      if (!id) continue;
      const apex = narrow < 1 ? a2 + (w0 / (w0 - w1)) * (z - a2) : Infinity;
      return { id, a, z, up, dn, w0, apex, need };
    }
  }
  return null;
}

// Turns an area into a finding: which side broke, or still inside.
function areaFinding(S, F, R, A) {
  // Down side on the chart as is, up side on the flipped chart.
  const side = (X, lineOf, height0) => {
    const at = (i) => X.g * lineOf.at(i);
    const lastY = at(Math.min(S.n - 1, Math.floor(R.apex)));
    const target = measured(X, lastY, lastY + height0);
    return { at, target, br: breakDown(X, R.z + 1, at, R.need, toY(X, target)) };
  };
  const down = side(S, R.dn, R.w0);
  const upS = side(F, R.up, R.w0);
  const live = (x) => x.br && !x.br.dead;
  if ((down.br && down.br.dead) || (upS.br && upS.br.dead)) return null;
  if (live(down) && live(upS)) return null;
  const hit = live(down) ? { X: S, d: down, dir: -1 } : live(upS) ? { X: F, d: upS, dir: 1 } : null;
  const until = Math.floor(Math.min(S.n - 1, R.apex, hit ? hit.d.br.i + 5 : Infinity));
  const drawn = [[R.a, until, R.up.at], [R.a, until, R.dn.at]];
  if (hit) {
    if ((hit.d.br.i - R.a) / (R.apex - R.a) > 0.9) return null; // broke too near the point to carry
    return { id: R.id, dir: hit.dir, br: hit.d.br, from: R.a, ht: R.w0, levelPx: hit.X.px(hit.d.at(hit.d.br.i)), target: hit.d.target, failPx: hit.X.px(hit.d.at(S.n - 1)), lines: drawn };
  }
  const x = S.n - 1;
  if (x - R.z > 30 || (x - R.a) / (R.apex - R.a) > 0.85) return null;
  if (S.c[x] > R.up.at(x) + A || S.c[x] < R.dn.at(x) - A) return null;
  return { id: R.id, dir: 0, br: null, from: R.a, ht: R.w0, upPx: S.px(R.up.at(x)), dnPx: S.px(R.dn.at(x)), lines: drawn };
}

// ---------- flags and pennants ----------
// Written for a mast that points down, like every other detector here.
function flag(S, A) {
  const n = S.n;
  for (let t = n - 6; t >= n - 1 - 22; t--) {
    if (S.lo[t] > minOf(S.lo, t - 15, n - 1) && S.lo[t] > minOf(S.lo, t - 15, t + 5)) continue;
    let s = t;
    for (let i = Math.max(0, t - 12); i < t; i++) if (S.hi[i] > S.hi[s]) s = i;
    const pole = S.hi[s] - S.lo[t];
    if (t - s < 2 || pole < Math.max(6 * A, 0.1)) continue;
    // The pause: at least 5 sessions, giving back under half of the mast.
    let end = n - 1;
    let br = null;
    for (let i = t + 6; i < n; i++) {
      const pts = [];
      for (let j = t + 1; j < i; j++) pts.push({ i: j, y: S.lo[j] });
      const f = fit(pts);
      if (S.c[i] < f.at(i) - 0.5 * A && S.c[i] < Math.min(...S.c.slice(t + 1, i))) {
        br = { i, vol: volRatio(S.v, i) };
        end = i - 1;
        break;
      }
    }
    if (end - t < 5 || end - t > 20) continue;
    if (maxOf(S.hi, t + 1, end) > S.lo[t] + 0.5 * pole) continue;
    if (minOf(S.c, t + 1, end) < S.lo[t]) continue;
    const vPole = mean(S.v.slice(s + 1, t + 1).filter((x) => x > 0));
    const vRest = mean(S.v.slice(t + 1, end + 1).filter((x) => x > 0));
    if (!(vRest < 0.8 * vPole)) continue; // volume has to dry up in the pause
    const range = (a, k) => Array.from({ length: end - t }, (_, j) => ({ i: t + 1 + j, y: a[t + 1 + j] })).filter(k || (() => true));
    const top = fit(range(S.hi));
    const bot = fit(range(S.lo));
    const w0 = top.at(t + 1) - bot.at(t + 1);
    const w1 = top.at(end) - bot.at(end);
    if (w0 <= 0 || w1 <= 0 || bot.m < -0.15 * A) continue; // must drift against the mast or sideways
    const start = br ? bot.at(br.i) : bot.at(n - 1);
    const target = measured(S, start, start + pole);
    if (br) {
      const ty = toY(S, target);
      if (n - 1 - br.i > 15 || maxOf(S.c, br.i, n - 1) > top.at(end) || (ty != null && minOf(S.lo, br.i, n - 1) <= ty)) continue;
    }
    return { id: w1 < 0.6 * w0 ? 'pennant' : 'flag', br, from: s, ht: pole, level: () => start, target, fail: maxOf(S.hi, t + 1, end), lines: [[t + 1, end, top.at], [t + 1, end, bot.at]] };
  }
  return null;
}

// ---------- trend ----------

// The Dow reading: rising highs and rising lows are an uptrend, falling highs
// and falling lows a downtrend, anything else has no trend. Swings are taken
// from closes, large enough to stand for a proper reaction.
function dowTrend(bars, A) {
  const c = bars.map((b) => Math.log(b.c));
  const thr = clamp(4.5 * A, 0.06, 0.3);
  const { piv, last } = swings(c, c, thr);
  const all = last ? [...piv, last] : piv;
  const H = all.filter((p) => p.k === 'H');
  const L = all.filter((p) => p.k === 'L');
  const now = c[c.length - 1];
  const out = { dir: 0, key: null, high: null, low: null, back: null };
  const [h0, h1] = H.slice(-2);
  const [l0, l1] = L.slice(-2);
  if (H.length >= 2 && L.length >= 2) {
    if (h1.y > h0.y && l1.y > l0.y) out.dir = 1;
    else if (h1.y < h0.y && l1.y < l0.y) out.dir = -1;
  } else if (piv.length <= 2) {
    // One long swing with no reaction big enough to count.
    const d = now - c[0];
    if (Math.abs(d) > 1.5 * thr) out.dir = Math.sign(d);
    out.oneWay = out.dir !== 0;
  }
  const lastH = H[H.length - 1];
  const lastL = L[L.length - 1];
  if (lastH) out.high = Math.exp(lastH.y);
  if (lastL) out.low = Math.exp(lastL.y);
  // How much of the last main swing the current reaction has given back.
  if (out.dir === 1 && lastH) {
    const base = [...L].reverse().find((p) => p.i < lastH.i);
    const lo = base ? base.y : minOf(c, 0, lastH.i);
    if (lastH.y - lo > 0) out.back = clamp((lastH.y - now) / (lastH.y - lo), 0, 2);
  } else if (out.dir === -1 && lastL) {
    const base = [...H].reverse().find((p) => p.i < lastL.i);
    const hi = base ? base.y : maxOf(c, 0, lastL.i);
    if (hi - lastL.y > 0) out.back = clamp((now - lastL.y) / (hi - lastL.y), 0, 2);
  }
  return out;
}

// The best line under rising lows (or, flipped, over falling highs): three or
// more touches and no close through it until, at most, the last few sessions.
// Written for falling highs.
function trendline(S, P, A, need) {
  const H = P.piv.filter((p) => p.k === 'H').slice(-10);
  const x = S.n - 1;
  let best = null;
  for (let a = 0; a < H.length; a++)
    for (let b = a + 1; b < H.length; b++) {
      if (H[b].i - H[a].i < 15) continue;
      const ln = line(H[a], H[b]);
      if (ln.m >= -0.02 * A) continue;
      const touch = H.filter((p) => p.i >= H[a].i && Math.abs(p.y - ln.at(p.i)) <= 0.5 * A);
      const lastT = touch[touch.length - 1];
      if (touch.length < 3 || lastT.i - H[a].i < 40) continue;
      let cross = -1;
      let bad = false;
      for (let i = H[a].i; i <= x; i++) {
        const over = S.c[i] - ln.at(i);
        if (over > 0.5 * A && cross < 0) cross = i;
        if (cross >= 0 && x - cross > 10) {
          bad = true;
          break;
        }
      }
      if (bad || (x - lastT.i > 60 && cross < 0)) continue;
      const over = S.c[x] - ln.at(x);
      if (over < -10 * A) continue; // too far away to matter
      const q = touch.length * 20 + (lastT.i - H[a].i) / 5 + H[a].i / 50;
      if (!best || q > best.q) best = { q, touches: touch.length, from: H[a].i, at: ln.at, broken: over > need, testing: over > 0 && over <= need };
    }
  return best;
}

// ---------- support and resistance ----------
function levels(bars, P, A) {
  const tol = clamp(0.9 * A, 0.01, 0.04);
  const pts = P.piv.map((p) => ({ y: p.y, k: p.k, i: p.i })).sort((a, b) => a.y - b.y);
  const zones = [];
  let cur = [];
  const flush = () => {
    if (cur.length >= 2 && Math.max(...cur.map((p) => p.i)) - Math.min(...cur.map((p) => p.i)) >= 10) {
      const h = cur.filter((p) => p.k === 'H').length;
      zones.push({ price: Math.exp(mean(cur.map((p) => p.y))), touches: cur.length, both: h > 0 && h < cur.length });
    }
    cur = [];
  };
  for (const p of pts) {
    if (cur.length && p.y - cur[0].y > 1.5 * tol) flush();
    cur.push(p);
  }
  flush();
  const px = bars[bars.length - 1].c;
  const near = (z) => Math.abs(z.price / px - 1) <= 0.25;
  const support = zones.filter((z) => z.price < px * (1 - 0.25 * A) && near(z)).pop() || null;
  const resistance = zones.find((z) => z.price > px * (1 + 0.25 * A) && near(z)) || null;
  return { support, resistance };
}

// ---------- gaps ----------
// The latest price gap that means something. Ordinary gaps inside a trading
// range are left out, as are the small ones a dividend leaves.
function gapRead(bars, S, F, A) {
  const n = bars.length;
  for (let i = n - 1; i >= Math.max(31, n - 15); i--) {
    const b = bars[i];
    const p = bars[i - 1];
    if (b.closeOnly || p.closeOnly || b.gap) continue;
    const dir = b.l > p.h ? 1 : b.h < p.l ? -1 : 0;
    if (!dir) continue;
    const edge = dir > 0 ? p.h : p.l;
    const far = dir > 0 ? b.l : b.h;
    const size = Math.abs(far / edge - 1);
    if (size < Math.max(0.6 * A, 0.01)) continue;
    let filled = -1;
    for (let j = i + 1; j < n && filled < 0; j++) if (dir > 0 ? bars[j].l <= edge : bars[j].h >= edge) filled = j;
    const X = dir > 0 ? S : F; // rising reads as rising
    const vol = volRatio(S.v, i);
    const leaves = X.c[i] > maxOf(X.hi, i - 30, i - 1);
    const tight = maxOf(X.hi, i - 25, i - 1) - minOf(X.lo, i - 25, i - 1) < 8 * A;
    const run = X.c[i - 1] - X.c[Math.max(0, i - 16)];
    let kind = null;
    if (filled > 0 && filled - i <= 5 && run > 5 * A) kind = 'exhaustion';
    else if (filled > 0) continue;
    else if (leaves && tight && vol >= 1.5) kind = 'breakaway';
    else if (leaves && run > 5 * A) kind = 'runaway';
    if (!kind) continue;
    return { kind, dir: kind === 'exhaustion' ? -dir : dir, gapDir: dir, i, edge, far, vol };
  }
  return null;
}

// ---------- protective stop ----------
// A stop kept a little under the last reaction low that has proven itself: the
// price moved at least three full sessions clear of it and went on to a new
// high. It only ever moves up. Written for longs on the chart as is.
const STOP_GAP = 0.05;
function basingStop(S, P) {
  let best = null;
  const p = P.piv;
  for (let k = 1; k < p.length; k++) {
    if (p[k].k !== 'L') continue;
    const low = p[k];
    let clear = 0;
    let high = false;
    for (let i = low.i + 1; i < S.n; i++) {
      if (S.lo[i] > S.hi[low.i]) clear++;
      if (S.hi[i] > p[k - 1].y) high = true;
    }
    if (clear >= 3 && high && (!best || low.y > best.y)) best = low;
  }
  if (!best) return null;
  const base = S.px(best.y);
  return { base, price: base * (1 - S.g * STOP_GAP), i: best.i };
}

// ---------- putting it together ----------

const NAMES = {
  hs: ['Head and shoulders top', 'Head and shoulders bottom'],
  double: ['Double top', 'Double bottom'],
  triple: ['Triple top', 'Triple bottom'],
  rect: ['Rectangle', 'Rectangle'],
  asc: ['Ascending triangle', 'Ascending triangle'],
  desc: ['Descending triangle', 'Descending triangle'],
  sym: ['Symmetrical triangle', 'Symmetrical triangle'],
  wedgeUp: ['Rising wedge', 'Rising wedge'],
  wedgeDown: ['Falling wedge', 'Falling wedge'],
  flag: ['Bear flag', 'Bull flag'],
  pennant: ['Bear pennant', 'Bull pennant'],
};
const family = (p) => (p.id === 'triple' ? 'double' : p.id) + p.dir;
const REVERSAL = new Set(['hs', 'double', 'triple']);

// Leaves out a session that is still trading: a breakout is judged on a close.
// Coins trade around the clock, so their day ends at midnight UTC.
export function finishedBars(bars, now = Date.now(), coin = false) {
  const n = bars.length;
  if (!n) return bars;
  const ny = (ms) => {
    const p = new Intl.DateTimeFormat('en-CA', { timeZone: coin ? 'UTC' : 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(ms));
    const v = Object.fromEntries(p.map((x) => [x.type, x.value]));
    return { day: `${v.year}-${v.month}-${v.day}`, h: Number(v.hour) };
  };
  const a = ny(bars[n - 1].t * 1000);
  const b = ny(now);
  return a.day === b.day && (coin || b.h < 16) ? bars.slice(0, -1) : bars;
}

export function chartRead(input, opts = {}) {
  const bars = (input || []).filter((b) => b && b.c > 0 && b.h > 0 && b.l > 0).slice(-252);
  if (bars.length < MIN_BARS) return null;
  const n = bars.length;
  const A = dailyRange(bars);
  const need = clamp(A, BREAK_PCT, 0.08);
  const S = space(bars, false);
  const F = space(bars, true);
  const PS = SCALES.map((k) => swings(S.hi, S.lo, k * A));
  const mirror = (P) => ({ piv: P.piv.map((p) => ({ ...p, k: p.k === 'H' ? 'L' : 'H', y: -p.y })) });
  const PF = PS.map(mirror);

  const found = [];
  const add = (X, dir, r) => {
    if (!r) return;
    found.push({ id: r.id, dir, br: r.br, from: r.from, ht: r.ht, levelPx: X.px(r.level(r.br ? r.br.i : n - 1)), target: r.target, failPx: X.px(r.fail), lines: r.lines.map(([a, b, at]) => [a, b, (i) => X.g * at(i)]), marks: r.marks });
  };
  for (let k = SCALES.length - 1; k >= 0; k--) {
    add(S, -1, headShoulders(S, PS[k], A, need));
    add(F, 1, headShoulders(F, PF[k], A, need));
    add(S, -1, multiTop(S, PS[k], A, need));
    add(F, 1, multiTop(F, PF[k], A, need));
    const R = area(S, PS[k], A, need);
    const f = R && areaFinding(S, F, R, A);
    if (f) found.push(f);
  }
  add(S, -1, flag(S, A));
  add(F, 1, flag(F, A));

  const day = (i) => new Date(bars[i].t * 1000).toISOString().slice(0, 10);
  const round = (x) => (x == null ? null : +x.toPrecision(6));
  const trend = dowTrend(bars, A);
  const patterns = found
    .map((f) => ({
      id: f.id,
      name: NAMES[f.id][f.dir > 0 ? 1 : 0],
      kind: REVERSAL.has(f.id) ? 'reversal' : f.id.startsWith('wedge') ? 'wedge' : 'continuation',
      status: f.br ? 'confirmed' : 'forming',
      dir: f.dir,
      level: round(f.levelPx),
      upper: round(f.upPx),
      lower: round(f.dnPx),
      target: f.br ? round(f.target) : null,
      wouldTarget: f.br ? null : round(f.target),
      fail: round(f.failPx),
      brokeOn: f.br ? day(f.br.i) : null,
      age: f.br ? n - 1 - f.br.i : null,
      volume: f.br && f.br.vol ? +f.br.vol.toFixed(1) : null,
      // The book asks for volume on the way up and does not need it on the way down.
      volumeOk: f.br && f.br.vol ? f.dir < 0 || f.br.vol >= UP_VOLUME : null,
      from: day(f.from),
      weeks: Math.max(1, Math.round(((f.br ? f.br.i : n - 1) - f.from) / 5)),
      lines: f.lines.map(([a, b, at]) => [bars[a].t, round(Math.exp(at(a))), bars[b].t, round(Math.exp(at(b)))]),
    }))
    // Finished patterns first, newest first; larger swings win ties.
    .sort((a, b) => (a.status === b.status ? (a.age ?? 0) - (b.age ?? 0) : a.status === 'confirmed' ? -1 : 1))
    // One of each; a double and a triple top at the same highs are one pattern.
    .filter((p, i, all) => all.findIndex((q) => family(q) === family(p)) === i);
  // Two finished patterns that point opposite ways say nothing clear: keep the newer.
  const lead = patterns[0] || null;
  const kept = patterns.filter((p) => p === lead || !lead || p.dir === 0 || lead.dir === 0 || p.dir === lead.dir).slice(0, 2);

  // Trendline that goes with the main trend.
  const tl = trend.dir > 0 ? trendline(F, PF[1], A, need) : trend.dir < 0 ? trendline(S, PS[1], A, need) : null;
  const tg = trend.dir > 0 ? -1 : 1;
  const tlOut = tl
    ? { touches: tl.touches, price: round(Math.exp(tg * tl.at(n - 1))), state: tl.broken ? 'broken' : tl.testing ? 'testing' : 'holding', line: [bars[tl.from].t, round(Math.exp(tg * tl.at(tl.from))), bars[n - 1].t, round(Math.exp(tg * tl.at(n - 1)))] }
    : null;

  const lv = levels(bars, PS[1], A);
  const g = gapRead(bars, S, F, A);
  let stop = null;
  if (trend.dir >= 0) {
    const s = basingStop(S, PS[1]);
    // Without an uptrend, a stop that has already gone is old news.
    if (s && (trend.dir > 0 || bars[n - 1].c >= s.price)) stop = { price: round(s.price), base: round(s.base), date: day(s.i), hit: bars[n - 1].c < s.price };
  }
  const out = {
    asOf: day(n - 1),
    close: bars[n - 1].c,
    dailyRangePct: +(A * 100).toFixed(1),
    needPct: +(need * 100).toFixed(1),
    trend: { dir: trend.dir, oneWay: !!trend.oneWay, high: round(trend.high), low: round(trend.low), back: trend.back == null ? null : +trend.back.toFixed(2) },
    patterns: kept,
    trendline: tlOut,
    support: lv.support && { ...lv.support, price: round(lv.support.price) },
    resistance: lv.resistance && { ...lv.resistance, price: round(lv.resistance.price) },
    gap: g && { kind: g.kind, dir: g.dir, gapDir: g.gapDir, date: day(g.i), from: round(Math.min(g.edge, g.far)), to: round(Math.max(g.edge, g.far)), volume: g.vol ? +g.vol.toFixed(1) : null },
    stop,
  };
  return opts.debug ? { ...out, found } : out;
}
