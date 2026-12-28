// Shared by the two homepage test looks (test-a.html and test-b.html). Neither
// is linked from the live site. Loads in <head>, before every other script.
//
// 1. The test pages cover the homepage only, so any other route (#/t/NVDA,
//    #/options...) opens on the real site instead.
// 2. Both looks are light only, whatever theme the live site is set to.
// 3. Test A: moves the small print out of a section title, which is a folder
//    tab there, to the top of the box under it.
(() => {
  const isHome = (h) => !h || h === '#' || h === '#/' || /^#\/\?/.test(h);
  if (!isHome(location.hash)) return location.replace(`/${location.hash}`);
  window.addEventListener('hashchange', (e) => {
    if (isHome(location.hash)) return;
    e.stopImmediatePropagation(); // the page's own router must not draw it here
    location.replace(`/${location.hash}`);
  });

  const root = document.documentElement;
  const light = () => root.dataset.theme !== 'light' && (root.dataset.theme = 'light');
  light();
  new MutationObserver(light).observe(root, { attributes: true, attributeFilter: ['data-theme'] });

  if (root.dataset.look !== 'a') return;
  document.addEventListener('DOMContentLoaded', () => {
    const app = document.getElementById('app');
    const tidy = () =>
      app.querySelectorAll('h2.section > small').forEach((s) => {
        const p = document.createElement('p');
        p.className = 'ta-sub';
        p.append(...s.childNodes);
        s.parentElement.after(p);
        s.remove();
      });
    new MutationObserver(tidy).observe(app, { childList: true, subtree: true });
    tidy();
  });
})();
