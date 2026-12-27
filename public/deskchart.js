// Pro desk price chart: candles or area, 1D to 10Y or custom dates, with 50 and 200 day
// averages, VWAP and Bollinger Bands. Plain SVG, data from /api/chart.
import { esc, ok, fmt, fmtShares, tip } from './deskcommon.js';
import { barDate, customDates, customFormHtml, customQuery, shownDates, wireCustomForm } from './chartrange.js';

const TF = [
  ['1d', '1D'],
  ['5d', '1W'],
  ['1mo', '1M'],
  ['3mo', '3M'],
  ['1y', '1Y'],
  ['10y', '10Y'],
];

export function smaSeries(vals, n) {
  const out = new Array(vals.length).fill(null);
  let s = 0;
  for (let i = 0; i < vals.length; i++) {
    s += vals[i];
    if (i >= n) s -= vals[i - n];
    if (i >= n - 1) out[i] = s / n;
  }
  return out;
}

export function bollinger(vals, n = 20, k = 2) {
  const mid = smaSeries(vals, n);
  const up = new Array(vals.length).fill(null);
  const lo = new Array(vals.length).fill(null);
  for (let i = n - 1; i < vals.length; i++) {
    let v = 0;
    for (let j = i - n + 1; j <= i; j++) v += (vals[j] - mid[i]) ** 2;
    const sd = Math.sqrt(v / n);
    up[i] = mid[i] + k * sd;
    lo[i] = mid[i] - k * sd;
  }
  return { mid, up, lo };
}

// VWAP. Intraday: resets each session day (regular hours only). Daily: anchored
// to the first shown bar.
export function vwapSeries(bars, start, intraday, gmtoffset = 0) {
  const out = new Array(bars.length).fill(null);
  let pv = 0;
  let vv = 0;
  let day = null;
  for (let i = start; i < bars.length; i++) {
    const b = bars[i];
    if (intraday) {
      const d = Math.floor((b.t + gmtoffset) / 86400);
      if (d !== day) {
        day = d;
        pv = 0;
        vv = 0;
      }
      if (b.s) continue;
    }
    const tp = (b.h + b.l + b.c) / 3;
    pv += tp * (b.v || 0);
    vv += b.v || 0;
    out[i] = vv ? pv / vv : null;
  }
  return out;
}

export function mountChart(el, api, ticker, report) {
  const picked = customDates();
  let seq = 0;
  const st = { tf: '3mo', mode: 'candle', ma: true, vwap: false, bb: false, data: null };
  el.innerHTML = `<div class="dk-chart-bar">
      <div class="dk-seg sm" data-g="tf">${TF.map(([k, l]) => `<button data-v="${k}" class="${!picked.on && k === st.tf ? 'on' : ''}">${l}</button>`).join('')}<button data-v="custom" class="${picked.on ? 'on' : ''}">Custom</button></div>
      <div class="dk-seg sm" data-g="mode"><button data-v="candle" class="on">Candles</button><button data-v="area">Area</button></div>
      <div class="dk-toggles">
        <label><input type="checkbox" data-o="ma" checked /> <span class="sw ma50"></span>50D <span class="sw ma200"></span>200D</label>
        <label${tip('vwap')}><input type="checkbox" data-o="vwap" /> <span class="sw vwap"></span>VWAP</label>
        <label${tip('bb')}><input type="checkbox" data-o="bb" /> <span class="sw bb"></span>Bollinger</label>
      </div>
    </div>
    ${customFormHtml()}
    <div class="dk-readout mono" aria-live="off"></div>
    <div class="dk-chart-svg"><div class="dk-loading">Loading chart</div></div>`;
  const box = el.querySelector('.dk-chart-svg');
  const readout = el.querySelector('.dk-readout');

  const tfBtns = [...el.querySelectorAll('[data-g="tf"] button')];
  const mark = () => tfBtns.forEach((b) => b.classList.toggle('on', b.dataset.v === (picked.on ? 'custom' : st.tf)));
  const form = wireCustomForm(el.querySelector('.cd-form'), {
    shown: () => shownDates(st.data),
    onShow: () => {
      mark();
      load();
    },
  });

  const load = async () => {
    const my = ++seq;
    box.innerHTML = '<div class="dk-loading">Loading chart</div>';
    try {
      const d = await api(`/api/chart/${encodeURIComponent(ticker)}?${picked.on ? customQuery() : `range=${st.tf}`}`);
      if (my !== seq) return;
      st.data = d;
      draw();
    } catch (e) {
      if (my !== seq) return;
      st.data = null;
      readout.textContent = '';
      box.innerHTML = `<div class="dk-loading">${picked.on ? '' : 'Chart unavailable: '}${esc(e.message)}</div>`;
    }
  };

  const draw = () => {
    const d = st.data;
    if (!d || !d.bars || !d.bars.length) return;
    const bars = d.bars;
    const start = Math.max(0, d.start || 0);
    const closes = bars.map((b) => b.c);
    const view = bars.slice(start);
    const N = view.length;
    const W = Math.max(320, box.clientWidth || 700);
    const H = 300;
    const VH = 56;
    const padR = 58;
    const plotW = W - padR;
    const series = [];
    const intraday = !!d.intraday;
    if (st.ma) {
      if (intraday) {
        // Today's averages do not belong on old dates.
        const t = (!d.past && report.technicals) || {};
        if (ok(t.sma50)) series.push({ cls: 'ma50', flat: t.sma50, label: '50D' });
        if (ok(t.sma200)) series.push({ cls: 'ma200', flat: t.sma200, label: '200D' });
      } else {
        // 50 and 200 days are 10 and 40 weeks, and 200 days is about 10 months.
        const [n50, n200] = { '1wk': [10, 40], '1mo': [0, 10] }[d.interval] || [50, 200];
        if (n50) series.push({ cls: 'ma50', vals: smaSeries(closes, n50).slice(start) });
        series.push({ cls: 'ma200', vals: smaSeries(closes, n200).slice(start) });
      }
    }
    if (st.bb) {
      const b = bollinger(closes);
      series.push({ cls: 'bb', vals: b.up.slice(start) }, { cls: 'bb mid', vals: b.mid.slice(start) }, { cls: 'bb', vals: b.lo.slice(start) });
    }
    if (st.vwap) series.push({ cls: 'vwap', vals: vwapSeries(bars, start, intraday, d.gmtoffset).slice(start) });

    let hi = Math.max(...view.map((b) => (st.mode === 'candle' ? b.h : b.c)));
    let lo = Math.min(...view.map((b) => (st.mode === 'candle' ? b.l : b.c)));
    for (const s of series) {
      const vs = s.flat != null ? [s.flat] : s.vals.filter(ok);
      // Keep far away flat lines (a 200 day average well below an intraday
      // range) from squashing the candles: clamp them to the edge instead.
      if (s.flat != null && (s.flat > hi * 1.15 || s.flat < lo * 0.85)) continue;
      if (vs.length) {
        hi = Math.max(hi, ...vs);
        lo = Math.min(lo, ...vs);
      }
    }
    const pad = (hi - lo) * 0.06 || hi * 0.01;
    hi += pad;
    lo -= pad;
    const y = (v) => ((hi - v) / (hi - lo)) * H;
    const step = plotW / N;
    const x = (i) => i * step + step / 2;
    const maxV = Math.max(1, ...view.map((b) => b.v || 0));
    const up = (b) => b.c >= b.o;
    let g = '';
    // Grid lines and price labels.
    for (let k = 0; k <= 4; k++) {
      const v = lo + ((hi - lo) * k) / 4;
      g += `<line class="gl" x1="0" x2="${plotW}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}"/><text class="ax" x="${plotW + 6}" y="${Math.min(H - 2, Math.max(10, y(v) + 4)).toFixed(1)}">${fmt(v)}</text>`;
    }
    // Volume.
    g += view.map((b, i) => `<rect class="vol ${up(b) ? 'u' : 'd'}" x="${(x(i) - step * 0.35).toFixed(1)}" y="${(H + VH - ((b.v || 0) / maxV) * (VH - 6)).toFixed(1)}" width="${Math.max(1, step * 0.7).toFixed(1)}" height="${(((b.v || 0) / maxV) * (VH - 6)).toFixed(1)}"/>`).join('');
    if (st.mode === 'candle') {
      g += view
        .map((b, i) => {
          const cx = x(i).toFixed(1);
          const top = y(Math.max(b.o, b.c));
          const bh = Math.max(1, Math.abs(y(b.o) - y(b.c)));
          return `<g class="cdl ${up(b) ? 'u' : 'd'}${b.s ? ' ext' : ''}"><line x1="${cx}" x2="${cx}" y1="${y(b.h).toFixed(1)}" y2="${y(b.l).toFixed(1)}"/><rect x="${(x(i) - Math.max(0.5, step * 0.32)).toFixed(1)}" y="${top.toFixed(1)}" width="${Math.max(1, step * 0.64).toFixed(1)}" height="${bh.toFixed(1)}"/></g>`;
        })
        .join('');
    } else {
      const pts = view.map((b, i) => `${x(i).toFixed(1)},${y(b.c).toFixed(1)}`).join(' ');
      const upAll = view[N - 1].c >= (intraday && d.prevClose ? d.prevClose : view[0].c);
      g += `<polygon class="area ${upAll ? 'u' : 'd'}" points="${x(0).toFixed(1)},${H} ${pts} ${x(N - 1).toFixed(1)},${H}"/><polyline class="line ${upAll ? 'u' : 'd'}" points="${pts}"/>`;
    }
    for (const s of series) {
      if (s.flat != null) {
        const yy = Math.min(H, Math.max(0, y(s.flat)));
        g += `<line class="ov ${s.cls}" x1="0" x2="${plotW}" y1="${yy.toFixed(1)}" y2="${yy.toFixed(1)}" stroke-dasharray="4 3"/><text class="ovl ${s.cls}" x="4" y="${(yy - 4).toFixed(1)}">${s.label} ${fmt(s.flat)}</text>`;
        continue;
      }
      let dpath = '';
      let pen = false;
      s.vals.forEach((v, i) => {
        if (!ok(v)) {
          pen = false;
          return;
        }
        dpath += `${pen ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`;
        pen = true;
      });
      if (dpath) g += `<path class="ov ${s.cls}" d="${dpath}"/>`;
    }
    if (intraday && d.prevClose && st.tf === '1d') g += `<line class="prev" x1="0" x2="${plotW}" y1="${y(d.prevClose).toFixed(1)}" y2="${y(d.prevClose).toFixed(1)}"/>`;
    g += `<line class="xh" x1="0" x2="0" y1="0" y2="${H + VH}" visibility="hidden"/>`;
    box.innerHTML = `<svg viewBox="0 0 ${W} ${H + VH}" width="100%" height="${H + VH}" preserveAspectRatio="none" role="img" aria-label="${esc(ticker)} price chart">${g}</svg>`;

    const svg = box.querySelector('svg');
    const xh = svg.querySelector('.xh');
    const label = (b) => {
      const dt = barDate(b.t, d.gmtoffset || 0, intraday);
      const ds = intraday ? dt.toISOString().slice(d.past ? 0 : 5, 16).replace('T', ' ') : `${{ '1wk': 'Week of ', '1mo': 'Month of ' }[d.interval] || ''}${dt.toISOString().slice(0, d.interval === '1mo' ? 7 : 10)}`;
      return `${ds}  O ${fmt(b.o)}  H ${fmt(b.h)}  L ${fmt(b.l)}  C ${fmt(b.c)}  Vol ${fmtShares(b.v)}${b.s ? `  (${b.s === 'pre' ? 'pre-market' : 'after hours'})` : ''}`;
    };
    readout.textContent = label(view[N - 1]);
    svg.addEventListener('mousemove', (e) => {
      const r = svg.getBoundingClientRect();
      const px = ((e.clientX - r.left) / r.width) * W;
      const i = Math.max(0, Math.min(N - 1, Math.floor(px / step)));
      xh.setAttribute('x1', x(i));
      xh.setAttribute('x2', x(i));
      xh.setAttribute('visibility', 'visible');
      readout.textContent = label(view[i]);
    });
    svg.addEventListener('mouseleave', () => {
      xh.setAttribute('visibility', 'hidden');
      readout.textContent = label(view[N - 1]);
    });
  };

  el.addEventListener('click', (e) => {
    const b = e.target.closest('.dk-seg button');
    if (!b) return;
    const g = b.parentElement.dataset.g;
    if (g === 'tf') {
      if (b.dataset.v === 'custom') return form.isOpen() ? form.close() : form.open();
      picked.on = false;
      form.close();
      st.tf = b.dataset.v;
      mark();
      return load();
    }
    b.parentElement.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
    st[g] = b.dataset.v;
    draw();
  });
  el.addEventListener('change', (e) => {
    const o = e.target.dataset.o;
    if (!o) return;
    st[o] = e.target.checked;
    draw();
  });
  let rt;
  const ro = new ResizeObserver(() => {
    clearTimeout(rt);
    rt = setTimeout(draw, 120);
  });
  ro.observe(box);
  if (picked.on) form.open();
  load();
}
