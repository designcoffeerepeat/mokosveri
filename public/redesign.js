// The site's look, loaded first in <head> on every page (styles in redesign.css).
//
// 1. Sets the saved light or dark theme before the first paint, and on the
//    YOLO page, which has no theme button of its own.
// 2. Tells the stylesheet when the section nav is stuck under the header.
(() => {
  const root = document.documentElement;
  try {
    const t = localStorage.getItem('theme');
    if (t) root.dataset.theme = t;
  } catch {}
  // One attribute for "dark now", so the stylesheet states each color once.
  const mq = matchMedia('(prefers-color-scheme: dark)');
  const mark = () => {
    const mode = (root.dataset.theme || (mq.matches ? 'dark' : 'light')) === 'dark' ? 'dark' : 'light';
    if (root.dataset.mode !== mode) root.dataset.mode = mode;
  };
  mark();
  new MutationObserver(mark).observe(root, { attributes: true, attributeFilter: ['data-theme'] });
  mq.addEventListener('change', mark);

  // The section nav is a box of its own until it sticks under the header.
  const stick = () => {
    const bar = document.querySelector('.sbar');
    if (bar && !bar.hidden) bar.classList.toggle('stuck', scrollY > 0 && bar.getBoundingClientRect().top <= parseFloat(getComputedStyle(bar).top) + 0.5);
  };
  for (const type of ['scroll', 'resize', 'hashchange']) window.addEventListener(type, () => requestAnimationFrame(stick), { passive: true });
})();
