// Custom start and end dates for the price charts, shared by the stock page
// chart (chart.js) and the Pro desk chart (deskchart.js). The dates picked stay
// on while moving between stocks, and a reload goes back to the last preset.
// Nothing is fetched until Show is pressed.

const pad = (n) => String(n).padStart(2, '0');
export const todayIso = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

// Tidies what was typed. Dates in the wrong order are swapped and an end date
// left empty or in the future means today. Returns { from, to } or { error }.
export function checkDates(from, to, today = todayIso()) {
  if (!from) return { error: 'Pick a start date.' };
  let a = from;
  let b = to || today;
  if (a > b) [a, b] = [b, a];
  if (a > today) return { error: 'Those dates are in the future. Pick a start date in the past.' };
  if (b > today) b = today;
  if (a < '1900-01-01') return { error: 'Check the year in the start date.' };
  return { from: a, to: b };
}

const custom = { on: false, from: '', to: '' };
export const customDates = () => custom;

// The end date is left off when it is today, so the chart keeps up with new days.
export const customQuery = () => `range=custom&from=${custom.from}${custom.to && custom.to < todayIso() ? `&to=${custom.to}` : ''}`;

export const customFormHtml = () => `<form class="cd-form" hidden novalidate>
    <label><span>From</span><input type="date" name="from" min="1900-01-01" required></label>
    <label><span>To</span><input type="date" name="to" min="1900-01-01"></label>
    <button type="submit">Show</button>
    <p class="cd-err" role="alert" hidden></p>
  </form>`;

// onShow runs after good dates are picked. shown() gives the first and last
// date on screen, to fill the boxes in the first time they open.
export function wireCustomForm(form, { onShow, shown }) {
  const { from, to } = form.elements;
  const err = form.querySelector('.cd-err');
  const say = (msg) => {
    err.textContent = msg || '';
    err.hidden = !msg;
  };
  form.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const r = checkDates(from.value, to.value);
    say(r.error);
    if (r.error) return;
    from.value = r.from;
    to.value = r.to;
    Object.assign(custom, r, { on: true });
    onShow();
  });
  return {
    open() {
      const d = custom.from ? custom : shown() || {};
      from.max = to.max = todayIso();
      from.value = d.from || '';
      to.value = d.to || todayIso();
      say('');
      form.hidden = false;
    },
    close() {
      form.hidden = true;
    },
    isOpen: () => !form.hidden,
  };
}

// Daily, weekly and monthly bars are stamped at local midnight, but a chart
// carries one UTC offset, so summer bars can read an hour early and land on the
// day before. An hour's nudge puts them on their own day.
export const barDate = (t, off, intraday) => new Date((t + off + (intraday ? 0 : 3600)) * 1000);
export const shownDates = (d) => {
  if (!d || !d.bars || !d.bars.length) return null;
  const iso = (b) => barDate(b.t, d.gmtoffset || 0, d.intraday).toISOString().slice(0, 10);
  return { from: iso(d.bars[d.start || 0]), to: iso(d.bars[d.bars.length - 1]) };
};
