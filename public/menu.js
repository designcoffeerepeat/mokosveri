// Header hamburger menu: toggles the dropdown (a grouped megamenu panel on
// desktop, a single list on phones) and marks the current page.
const btn = document.getElementById('menuBtn');
const list = document.getElementById('menuList');
if (btn && list) {
  const close = () => {
    list.hidden = true;
    btn.setAttribute('aria-expanded', 'false');
    document.body.classList.remove('menu-open');
  };
  const open = () => {
    list.hidden = false;
    btn.setAttribute('aria-expanded', 'true');
    list.scrollTop = 0;
    document.body.classList.add('menu-open');
    const first = list.querySelector('a');
    if (first) first.focus();
  };
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (list.hidden) open();
    else close();
  });
  document.addEventListener('click', (e) => {
    if (!list.hidden && !list.contains(e.target)) close();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !list.hidden) {
      close();
      btn.focus();
    }
  });
  // Close when keyboard focus moves out of the menu (Tab past the last link).
  list.addEventListener('focusout', (e) => {
    if (!list.hidden && e.relatedTarget && !list.contains(e.relatedTarget) && e.relatedTarget !== btn) close();
  });
  list.addEventListener('click', (e) => {
    if (e.target.closest('a')) close();
  });
  const mark = () => {
    const h = (location.hash || '#/').split('?')[0];
    for (const a of list.querySelectorAll('a')) {
      const target = a.getAttribute('href');
      const on = target === '#/' ? h === '#/' || h === '' || h.startsWith('#/t/') : h.startsWith(target);
      if (on) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    }
  };
  window.addEventListener('hashchange', mark);
  mark();
}
