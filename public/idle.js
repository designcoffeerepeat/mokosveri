// Live prices only poll while someone is looking. A tab that is hidden, or
// open with no mouse, key, touch or scroll for IDLE_MS, counts as quiet and the
// polls skip their fetch. The next interaction fires 'mk-active' on window so
// they refresh at once. A tab left open all day used to call the Worker every
// 15 seconds, which is most of the site's daily request count.
const IDLE_MS = 10 * 60e3;
let last = Date.now();
let idle = false;
const wake = () => {
  last = Date.now();
  if (idle) {
    idle = false;
    if (typeof window !== 'undefined') window.dispatchEvent(new Event('mk-active'));
  }
};
// Guarded so the tests can import the modules that use this outside a browser.
if (typeof window !== 'undefined') for (const ev of ['pointermove', 'pointerdown', 'keydown', 'wheel', 'touchstart', 'scroll', 'focus']) window.addEventListener(ev, wake, { passive: true, capture: true });

export function isIdle() {
  if (!idle && Date.now() - last > IDLE_MS) idle = true;
  return idle;
}
export const quiet = () => (typeof document !== 'undefined' && document.visibilityState === 'hidden') || isIdle();
