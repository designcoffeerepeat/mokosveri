// The chart read in words: the section under the price chart, and the one line
// the summary and the AI lens use. Shared by the page and the Worker, so no
// imports and no browser globals. The numbers come from src/analysis/chartread.js.

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const money = (v) => Number(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: v < 1 ? 4 : 2 });
const day = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const weeks = (n) => `${n} week${n === 1 ? '' : 's'}`;

// What each shape is, in plain words.
const SHAPE = {
  hs: ['Three peaks with the middle one highest. Buyers failed to make a new high on the last try.', 'Three lows with the middle one deepest. Sellers failed to make a new low on the last try.'],
  double: ['Two peaks at about the same price, weeks apart, and the low between them has now given way.', 'Two lows at about the same price, weeks apart, and the high between them has now been cleared.'],
  triple: ['Three peaks at about the same price, and the lows between them have now given way.', 'Three lows at about the same price, and the highs between them have now been cleared.'],
  rect: 'Price has been moving sideways between a flat floor and a flat ceiling.',
  asc: 'A flat ceiling with rising lows. Buyers keep paying more while sellers hold one price, which usually favors a break upward.',
  desc: 'A flat floor with falling highs. Sellers keep accepting less while buyers hold one price, which usually favors a break downward.',
  sym: 'Lower highs and higher lows squeezing together. It more often continues the earlier trend than reverses it.',
  wedgeUp: 'Highs and lows both rising but closing in on each other. Each push up gains less, which usually resolves downward.',
  wedgeDown: 'Highs and lows both falling but closing in on each other. Each push down loses less, which usually resolves upward.',
  flag: ['A sharp drop, then a short, quiet drift. The pause usually resolves in the direction of the drop.', 'A sharp rise, then a short, quiet drift. The pause usually resolves in the direction of the rise.'],
  pennant: ['A sharp drop, then a short, quiet squeeze. The pause usually resolves in the direction of the drop.', 'A sharp rise, then a short, quiet squeeze. The pause usually resolves in the direction of the rise.'],
};
const shapeOf = (p) => (Array.isArray(SHAPE[p.id]) ? SHAPE[p.id][p.dir > 0 ? 1 : 0] : SHAPE[p.id]) || '';

const broke = (p) => `broke ${p.dir > 0 ? 'up' : 'down'} through ${money(p.level)} on ${day(p.brokeOn)}`;
function volumeWords(p) {
  if (p.volume == null) return '';
  const x = `${p.volume.toFixed(1)}x normal volume`;
  if (p.dir > 0) return p.volumeOk ? ` on ${x}, which backs it up` : ` on only ${x}. An upside break without a jump in volume is suspect`;
  return ` on ${x}`;
}

// One line for the summary's watch list. Finished patterns only: a shape still
// forming is shown in its own section but is too early to lead with.
export function leadLine(r) {
  const p = r && r.patterns && r.patterns[0];
  if (!p || p.status !== 'confirmed') return null;
  const v = p.dir > 0 && p.volumeOk === false ? ', without the volume to back it' : '';
  return `${p.name} ${broke(p)}${v}${p.target ? `, measured target ${money(p.target)}` : ''}.`;
}

export function trendLine(r) {
  const t = r.trend;
  if (t.oneWay) return `${t.dir > 0 ? 'Up' : 'Down'}, in one long move with no real pause yet.`;
  if (t.dir > 0) return 'Up, with rising highs and rising lows.';
  if (t.dir < 0) return 'Down, with falling highs and falling lows.';
  return 'Sideways. Highs and lows do not agree on a direction.';
}

function trendMore(r) {
  const t = r.trend;
  const out = [];
  if (t.dir && t.back != null && t.back >= 0.1) {
    const p = Math.round(Math.min(t.back, 1) * 100);
    const what = t.dir > 0 ? `The current dip has given back ${p}% of the last main rise` : `The current bounce has won back ${p}% of the last main fall`;
    out.push(`${what}. ${t.back <= 0.67 ? 'Up to about two thirds is a normal pause.' : 'More than two thirds is deeper than a normal pause.'}`);
  }
  if (t.oneWay) return out.join(' ');
  if (t.dir > 0 && t.low) out.push(r.close < t.low ? `Price is under the last main low at ${money(t.low)}, so the uptrend is in doubt.` : `A close under the last main low at ${money(t.low)} would put the uptrend in doubt.`);
  if (t.dir < 0 && t.high) out.push(r.close > t.high ? `Price is over the last main high at ${money(t.high)}, so the downtrend is in doubt.` : `A close over the last main high at ${money(t.high)} would put the downtrend in doubt.`);
  return out.join(' ');
}

function patternHtml(p, r) {
  let status;
  if (p.status === 'confirmed') {
    status = `It ${broke(p)}${volumeWords(p)}.${p.target ? ` The height of the pattern points to about <b>${money(p.target)}</b>.` : ''}${p.fail ? ` A close back ${p.dir > 0 ? 'under' : 'over'} ${money(p.fail)} would cancel it.` : ''}`;
  } else if (p.upper) {
    status = `Not broken yet. It takes a close about ${r.needPct}% above ${money(p.upper)}, on higher volume, or the same distance below ${money(p.lower)}.`;
  } else {
    status = `Not finished yet. It takes a close about ${r.needPct}% ${p.dir > 0 ? 'above' : 'below'} ${money(p.level)}${p.dir > 0 ? ', on higher volume' : ''}.${p.wouldTarget ? ` The target would then be about ${money(p.wouldTarget)}.` : ''}`;
  }
  return `<b>${esc(p.name)}</b> <span class="muted">${p.status === 'confirmed' ? 'finished' : 'still forming'}, ${weeks(p.weeks)}</span><p>${esc(shapeOf(p))} ${status}</p>`;
}

const GAPS = {
  breakaway: (g) => `Breakaway gap ${g.gapDir > 0 ? 'up' : 'down'} out of a quiet range on heavy volume. This kind often starts a move and may not fill soon.`,
  runaway: (g) => `Runaway gap ${g.gapDir > 0 ? 'up' : 'down'} in the middle of a fast move. This kind often shows up around the halfway point.`,
  exhaustion: (g) => `Exhaustion gap: a jump ${g.gapDir > 0 ? 'up' : 'down'} late in a fast move that was filled within days. The move may be running out.`,
};

const level = (z, word) => `<b>${money(z.price)}</b> ${word}, turned price ${z.touches} times${z.both ? ' and has been both a floor and a ceiling' : ''}`;

export function chartReadHtml(r) {
  const head = '<h2 class="section">Chart read <small class="muted">trend, patterns and key levels from daily closes</small></h2>';
  if (!r) return `${head}<div class="card"><div class="empty">Not enough trading history for a chart read. It needs about six months of daily prices.</div></div>`;
  const rows = [];
  const row = (k, v) => rows.push(`<div class="cr-row"><dt>${k}</dt><dd>${v}</dd></div>`);
  const more = trendMore(r);
  row('Main trend', `<b>${esc(trendLine(r))}</b>${more ? `<p>${esc(more)}</p>` : ''}`);
  const ps = r.patterns || [];
  if (ps.length) ps.forEach((p, i) => row(i ? 'Also' : 'Pattern', patternHtml(p, r)));
  else row('Pattern', 'No clear pattern right now.');
  if (r.gap) row('Gap', `${esc(GAPS[r.gap.kind](r.gap))} <span class="muted">${day(r.gap.date)}, ${money(r.gap.from)} to ${money(r.gap.to)}</span>`);
  if (r.trendline) {
    const t = r.trendline;
    const up = r.trend.dir > 0;
    const s = { holding: 'and holding', testing: 'and price is just across it, not yet by enough to count as a break', broken: `and it has been broken, an early warning that the ${up ? 'rise' : 'fall'} is losing pace` }[t.state];
    row('Trendline', `${up ? 'Rising line under the lows' : 'Falling line over the highs'}, now at <b>${money(t.price)}</b>, touched ${t.touches} times ${s}.`);
  }
  const lv = [r.support && level(r.support, 'below'), r.resistance && level(r.resistance, 'above')].filter(Boolean);
  if (lv.length) row(lv.length > 1 ? 'Support and resistance' : r.support ? 'Support' : 'Resistance', `${lv.join('.<br>')}.`);
  if (r.stop)
    row('Protective stop', r.stop.hit
      ? `Price has closed under <b>${money(r.stop.price)}</b>, the stop for anyone long, which sat 5% below the ${day(r.stop.date)} low.`
      : `<b>${money(r.stop.price)}</b> for anyone long, 5% below the ${day(r.stop.date)} low of ${money(r.stop.base)}. It moves up as higher lows form, never down.`);
  return `${head}<div class="card cr"><dl style="margin:0">${rows.join('')}</dl>
    <p class="cr-foot">Methods after Edwards and Magee, "Technical Analysis of Stock Trends", with our own cut offs. Read through the ${day(r.asOf)} close. <b>Not part of the score:</b> tested on 140 stocks over nine years, stocks beat the S&amp;P 500 in the month after an upside break on volume 49% of the time, the same as on any other day. Use it for levels, targets and stops, not as a forecast.</p></div>`;
}
