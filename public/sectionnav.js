// Section navigation for the current page (its h2 headings, or h3 headings
// when a page has fewer than two h2s). Works on every route because it
// watches #app for re-renders instead of hooking into each page.
//  - Narrow screens: a round button in the bottom right corner opens a sheet
//    listing the sections. Tapping one scrolls to it.
//  - Wider screens: a sticky bar under the header shows every section as a
//    link. Links that do not fit move into a three dots "more" menu. The
//    section you are reading is highlighted as you scroll.
const app = document.getElementById('app');
const mq = matchMedia('(max-width: 760px)');

if (app) {
  const btn = document.createElement('button');
  btn.className = 'snav-btn';
  btn.type = 'button';
  btn.hidden = true;
  btn.setAttribute('aria-label', 'Jump to a section');
  btn.setAttribute('aria-haspopup', 'true');
  btn.setAttribute('aria-expanded', 'false');
  btn.setAttribute('aria-controls', 'snavSheet');
  btn.innerHTML = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M9 6h11M9 12h11M9 18h11" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><circle cx="4.5" cy="6" r="1.4" fill="currentColor"/><circle cx="4.5" cy="12" r="1.4" fill="currentColor"/><circle cx="4.5" cy="18" r="1.4" fill="currentColor"/></svg><span>Sections</span>';

  const scrim = document.createElement('div');
  scrim.className = 'snav-scrim';
  scrim.hidden = true;

  const sheet = document.createElement('div');
  sheet.className = 'snav-sheet';
  sheet.id = 'snavSheet';
  sheet.hidden = true;
  sheet.setAttribute('role', 'dialog');
  sheet.setAttribute('aria-label', 'Sections on this page');

  document.body.append(scrim, sheet, btn);

  // Desktop sticky bar. It sits right above #app so it scrolls up with the
  // page and then sticks under the header.
  const bar = document.createElement('nav');
  bar.className = 'sbar';
  bar.hidden = true;
  bar.setAttribute('aria-label', 'Sections on this page');
  bar.innerHTML = '<div class="wrap sbar-inner"><ul class="sbar-list"></ul><div class="sbar-more" hidden><button type="button" class="sbar-more-btn" aria-label="More sections" aria-haspopup="true" aria-expanded="false" aria-controls="sbarMenu" title="More sections"><svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><circle cx="5" cy="12" r="1.8" fill="currentColor"/><circle cx="12" cy="12" r="1.8" fill="currentColor"/><circle cx="19" cy="12" r="1.8" fill="currentColor"/></svg></button><ul class="sbar-menu" id="sbarMenu" hidden></ul></div></div>';
  app.parentNode.insertBefore(bar, app);
  const barList = bar.querySelector('.sbar-list');
  const more = bar.querySelector('.sbar-more');
  const moreBtn = bar.querySelector('.sbar-more-btn');
  const menu = bar.querySelector('.sbar-menu');
  let barKey = '';
  let widths = [];
  let overflow = [];

  let heads = [];

  const label = (h) => {
    const c = h.cloneNode(true);
    c.querySelectorAll('small, button, svg, .muted').forEach((n) => n.remove());
    return c.textContent.replace(/\s+/g, ' ').trim();
  };

  const visible = (h) => h.getClientRects().length > 0 && !h.closest('.err, [hidden]');

  const collect = () => {
    const pick = (sel) => [...app.querySelectorAll(sel)].filter(visible).filter((h) => label(h));
    let list = pick('h2');
    if (list.length < 2) list = pick('h3');
    return list.length >= 2 ? list : [];
  };

  const offset = () => {
    const top = document.querySelector('header.top');
    const barH = bar.hidden ? 0 : bar.getBoundingClientRect().height;
    return (top ? top.getBoundingClientRect().height : 0) + barH + 12;
  };

  const current = () => {
    const y = offset() + 8;
    let idx = -1;
    heads.forEach((h, i) => {
      if (h.getBoundingClientRect().top <= y) idx = i;
    });
    return idx;
  };

  const close = (focusBtn) => {
    if (sheet.hidden) return;
    sheet.hidden = true;
    scrim.hidden = true;
    btn.setAttribute('aria-expanded', 'false');
    if (focusBtn) btn.focus();
  };

  const open = () => {
    const cur = current();
    sheet.innerHTML = `<div class="snav-h">On this page</div><ul>${heads
      .map((h, i) => `<li><button type="button" data-i="${i}"${i === cur ? ' aria-current="true"' : ''}>${escapeHtml(label(h))}</button></li>`)
      .join('')}<li class="snav-top"><button type="button" data-i="top">Back to top</button></li></ul>`;
    sheet.hidden = false;
    scrim.hidden = false;
    btn.setAttribute('aria-expanded', 'true');
    const focus = sheet.querySelector('[aria-current]') || sheet.querySelector('button');
    if (focus) {
      focus.focus({ preventScroll: true });
      focus.scrollIntoView({ block: 'nearest' });
    }
  };

  const jump = (h) => {
    const y = h.getBoundingClientRect().top + window.scrollY - offset();
    window.scrollTo({ top: Math.max(0, y), behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  };

  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (sheet.hidden) open();
    else close(false);
  });
  scrim.addEventListener('click', () => close(false));
  sheet.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-i]');
    if (!b) return;
    const i = b.dataset.i;
    close(false);
    if (i === 'top') window.scrollTo({ top: 0, behavior: 'smooth' });
    else if (heads[+i]) jump(heads[+i]);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !sheet.hidden) close(true);
  });

  // ----- desktop bar -----
  const closeMenu = (focusBtn) => {
    if (menu.hidden) return;
    menu.hidden = true;
    moreBtn.setAttribute('aria-expanded', 'false');
    if (focusBtn) moreBtn.focus();
  };

  const openMenu = () => {
    const cur = current();
    menu.innerHTML = overflow
      .map((i) => `<li><button type="button" data-i="${i}"${i === cur ? ' aria-current="true"' : ''}>${escapeHtml(label(heads[i]))}</button></li>`)
      .join('');
    menu.hidden = false;
    moreBtn.setAttribute('aria-expanded', 'true');
    const first = menu.querySelector('[aria-current]') || menu.querySelector('button');
    if (first) first.focus({ preventScroll: true });
  };

  // Decide how many links fit; the rest go into the three dots menu.
  const layout = () => {
    if (bar.hidden) return;
    const items = [...barList.children];
    const gap = parseFloat(getComputedStyle(barList).columnGap) || 0;
    const avail = barList.parentNode.clientWidth;
    const total = widths.reduce((a, w) => a + w, 0) + gap * Math.max(0, widths.length - 1);
    let fit = widths.length;
    if (total > avail) {
      const room = avail - 44 - gap;
      let used = 0;
      fit = 0;
      for (const w of widths) {
        const next = used + (fit ? gap : 0) + w;
        if (next > room) break;
        used = next;
        fit++;
      }
    }
    items.forEach((li, i) => (li.hidden = i >= fit));
    overflow = widths.map((_, i) => i).filter((i) => i >= fit);
    more.hidden = overflow.length === 0;
    if (more.hidden) closeMenu(false);
    mark();
  };

  const mark = () => {
    if (bar.hidden) return;
    const cur = current();
    [...barList.querySelectorAll('button')].forEach((b, i) => {
      if (i === cur) b.setAttribute('aria-current', 'true');
      else b.removeAttribute('aria-current');
    });
    moreBtn.classList.toggle('on', overflow.includes(cur));
  };

  const buildBar = () => {
    const labels = heads.map(label);
    const key = labels.join('\u0001');
    if (key === barKey) return layout();
    barKey = key;
    closeMenu(false);
    barList.innerHTML = labels
      .map((t, i) => `<li><button type="button" data-i="${i}" title="${escapeHtml(t)}">${escapeHtml(t)}</button></li>`)
      .join('');
    more.hidden = true;
    widths = [...barList.children].map((li) => li.getBoundingClientRect().width);
    layout();
  };

  barList.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-i]');
    if (b && heads[+b.dataset.i]) jump(heads[+b.dataset.i]);
  });
  moreBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (menu.hidden) openMenu();
    else closeMenu(false);
  });
  menu.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-i]');
    if (!b) return;
    closeMenu(false);
    if (heads[+b.dataset.i]) jump(heads[+b.dataset.i]);
  });
  menu.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const bs = [...menu.querySelectorAll('button')];
    const i = bs.indexOf(document.activeElement);
    const n = bs[(i + (e.key === 'ArrowDown' ? 1 : -1) + bs.length) % bs.length];
    if (n) n.focus();
  });
  document.addEventListener('click', (e) => {
    if (!menu.hidden && !more.contains(e.target)) closeMenu(false);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !menu.hidden) closeMenu(true);
  });

  let ticking = false;
  window.addEventListener(
    'scroll',
    () => {
      if (ticking) return;
      ticking = true;
      requestAnimationFrame(() => {
        ticking = false;
        mark();
      });
    },
    { passive: true },
  );
  if (window.ResizeObserver) new ResizeObserver(layout).observe(bar);
  else window.addEventListener('resize', layout);

  const refresh = () => {
    heads = collect();
    const mobile = mq.matches;
    btn.hidden = !mobile || heads.length === 0;
    if (btn.hidden) close(false);
    bar.hidden = mobile || heads.length === 0;
    const top = document.querySelector('header.top');
    if (top) bar.style.top = `${top.offsetHeight}px`;
    if (bar.hidden) {
      barKey = '';
      closeMenu(false);
    } else buildBar();
  };

  let timer = 0;
  const schedule = () => {
    clearTimeout(timer);
    timer = setTimeout(refresh, 150);
  };

  new MutationObserver(schedule).observe(app, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden'] });
  window.addEventListener('hashchange', () => {
    close(false);
    schedule();
  });
  if (mq.addEventListener) mq.addEventListener('change', refresh);
  else mq.addListener(refresh);
  refresh();
  // Link widths change once the web font arrives, so measure again.
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(() => {
      barKey = '';
      refresh();
    });
  }
}

function escapeHtml(s) {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}
