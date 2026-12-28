// Redesign preview only (/new, see src/preview.js). Loads first in <head>.
//
// 1. Keeps links inside the preview. Hash links already stay, so this covers
//    links to / and /yolo that the site's scripts write.
// 2. Sets the saved light or dark theme before the first paint, and on the
//    YOLO page, which has no theme of its own.
// 3. Tells the stylesheet when the section nav is stuck under the header.
(() => {
  const inPreview = (href) => {
    if (/^\/yolo(?=$|[?#])/.test(href)) return `/new${href}`;
    if (/^\/(?=$|[?#])/.test(href)) return `/new${href.slice(1)}`;
    return null;
  };
  const fix = (e) => {
    const a = e.target.closest && e.target.closest('a[href]');
    if (!a || a.hasAttribute('data-live')) return;
    const to = inPreview(a.getAttribute('href'));
    if (to) a.setAttribute('href', to);
  };
  // Before the click, so a new tab or a copied link is right too.
  for (const type of ['pointerover', 'pointerdown', 'focusin', 'click']) document.addEventListener(type, fix, true);

  // "See the live site" opens the live version of the page being looked at.
  document.addEventListener('click', (e) => {
    const a = e.target.closest && e.target.closest('a[data-live]');
    if (a) a.href = `${location.pathname.replace(/^\/new\/?/, '/')}${location.search}${location.hash}`;
  }, true);

  // The router sends #/yolo to the live YOLO page; send it to the new one.
  const yolo = () => /^#\/yolo\b/.test(location.hash) && (location.replace('/new/yolo'), true);
  yolo();
  window.addEventListener('hashchange', (e) => yolo() && e.stopImmediatePropagation());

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
