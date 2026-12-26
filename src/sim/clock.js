// New York market hours for the paper trading simulator: exact session times
// with holidays and early closes from the market events calendar.
import { isTradingDay, HALF_DAYS, addDays } from '../events.js';
import { nyDay } from '../botrack.js';
import { nyMinutes } from '../paper.js';

export { nyDay };
// The moment New York clocks show `min` minutes past midnight on `day`.
function nyTime(day, min) {
  const [y, m, d] = day.split('-').map(Number);
  const base = Date.UTC(y, m - 1, d) + min * 60e3;
  const edt = base + 4 * 3600e3;
  return nyMinutes(edt) === min ? edt : base + 5 * 3600e3;
}
export const closeOf = (day) => nyTime(day, HALF_DAYS[day] ? 13 * 60 : 16 * 60);
export const openOf = (day) => nyTime(day, 9 * 60 + 30);

// The session running now, or the next one.
export function sessionAt(ms) {
  let day = nyDay(ms);
  while (!isTradingDay(day) || ms >= closeOf(day)) day = addDays(day, 1);
  const open = openOf(day);
  return { day, open, close: closeOf(day), on: ms >= open };
}
// The last session that has finished.
export function lastClosed(ms) {
  let day = nyDay(ms);
  while (!isTradingDay(day) || ms < closeOf(day)) day = addDays(day, -1);
  return day;
}
