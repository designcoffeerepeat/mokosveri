// Section navigation for the current page (its h2 headings, or h3 headings
// when a page has fewer than two h2s). Works on every route because it
// watches #app for re-renders instead of hooking into each page.
//  - Narrow screens: a round button in the bottom right corner opens a sheet
//    listing the sections. Tapping one scrolls to it.
//  - Wider screens: a sticky bar under the header shows every section as a
//    link. Links that do not fit move into a three dots "more" menu. The
//    section you are reading is highlighted as you scroll.
//  - Every section gets a shareable link: the menu items are real links, and
//    hovering a heading shows a small # link that copies it. The section is
//    kept in the hash as ?s=<slug> (for example #/options?t=SPY&s=covered-call-income),
//    set with replaceState so the hash router does not re-render the page.
//    Opening such a link scrolls to that section once it has rendered.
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
  let slugs = [];

  const label = (h) => {
    const c = h.cloneNode(true);
    c.querySelectorAll('small, button, svg, .muted, .hlink').forEach((n) => n.remove());
    return c.textContent.replace(/\s+/g, ' ').trim();
  };

  const visible = (h) => h.getClientRects().length > 0 && !h.closest('.err, [hidden], .desk');

  const collect = () => {
    const pick = (sel) => [...app.querySelectorAll(sel)].filter(visible).filter((h) => label(h));
    let list = pick('h2');
    if (list.length < 2) list = pick('h3');
    return list.length >= 2 ? list : [];
  };

  const slugify = (t) =>
    t
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48)
      .replace(/-+$/, '') || 'section';

  const makeSlugs = (list) => {
    const seen = {};
    return list.map((h) => {
      const base = slugify(label(h));
      seen[base] = (seen[base] || 0) + 1;
      return seen[base] > 1 ? `${base}-${seen[base]}` : base;
    });
  };

  const hashParts = () => {
    const h = location.hash || '#/';
    const at = h.indexOf('?');
    return at < 0 ? [h, ''] : [h.slice(0, at), h.slice(at + 1)];
  };

  const hrefFor = (slug) => {
    const [base, q] = hashParts();
    const p = new URLSearchParams(q);
    p.set('s', slug);
    return `${base}?${p}`;
  };

  const wanted = () => new URLSearchParams(hashParts()[1]).get('s');

  // A plain click stays on the page: put the section in the URL and scroll.
  // Ctrl, Cmd, Shift or middle click fall through to the browser (new tab).
  const follow = (e, i) => {
    if (!heads[i]) return false;
    if (e && (e.button > 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey)) return false;
    if (e) e.preventDefault();
    pending = null;
    try {
      history.replaceState(history.state, '', hrefFor(slugs[i]));
    } catch {}
    jump(heads[i]);
    return true;
  };

  // Links are built once per set of sections, but the rest of the hash (the
  // ticker on Options, say) can change, so refresh hrefs before they are used.
  const freshen = (root) => {
    root.querySelectorAll('a[data-i]').forEach((a) => {
      const i = +a.dataset.i;
      if (slugs[i]) a.setAttribute('href', hrefFor(slugs[i]));
    });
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
      .map((h, i) => `<li><a href="${escapeHtml(hrefFor(slugs[i]))}" data-i="${i}"${i === cur ? ' aria-current="true"' : ''}>${escapeHtml(label(h))}</a></li>`)
      .join('')}<li class="snav-top"><button type="button" data-i="top">Back to top</button></li></ul>`;
    sheet.hidden = false;
    scrim.hidden = false;
    btn.setAttribute('aria-expanded', 'true');
    const focus = sheet.querySelector('[aria-current]') || sheet.querySelector('a, button');
    if (focus) {
      focus.focus({ preventScroll: true });
      focus.scrollIntoView({ block: 'nearest' });
    }
  };

  const jump = (h, instant) => {
    const y = h.getBoundingClientRect().top + window.scrollY - offset();
    const smooth = !instant && !matchMedia('(prefers-reduced-motion: reduce)').matches;
    window.scrollTo({ top: Math.max(0, y), behavior: smooth ? 'smooth' : 'auto' });
  };

  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (sheet.hidden) open();
    else close(false);
  });
  scrim.addEventListener('click', () => close(false));
  sheet.addEventListener('click', (e) => {
    const b = e.target.closest('[data-i]');
    if (!b) return;
    const i = b.dataset.i;
    if (i === 'top') {
      close(false);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } else if (follow(e, +i)) close(false);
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
      .map((i) => `<li><a href="${escapeHtml(hrefFor(slugs[i]))}" data-i="${i}"${i === cur ? ' aria-current="true"' : ''}>${escapeHtml(label(heads[i]))}</a></li>`)
      .join('');
    menu.hidden = false;
    moreBtn.setAttribute('aria-expanded', 'true');
    const first = menu.querySelector('[aria-current]') || menu.querySelector('a');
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
    [...barList.querySelectorAll('a')].forEach((b, i) => {
      if (i === cur) b.setAttribute('aria-current', 'true');
      else b.removeAttribute('aria-current');
    });
    moreBtn.classList.toggle('on', overflow.includes(cur));
  };

  const buildBar = () => {
    const labels = heads.map(label);
    const key = labels.join('\u0001');
    if (key === barKey) {
      freshen(barList);
      return layout();
    }
    barKey = key;
    closeMenu(false);
    barList.innerHTML = labels
      .map((t, i) => `<li><a href="${escapeHtml(hrefFor(slugs[i]))}" data-i="${i}" title="${escapeHtml(t)}">${escapeHtml(t)}</a></li>`)
      .join('');
    more.hidden = true;
    widths = [...barList.children].map((li) => li.getBoundingClientRect().width);
    layout();
  };

  barList.addEventListener('click', (e) => {
    const b = e.target.closest('[data-i]');
    if (b) follow(e, +b.dataset.i);
  });
  moreBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (menu.hidden) openMenu();
    else closeMenu(false);
  });
  menu.addEventListener('click', (e) => {
    const b = e.target.closest('[data-i]');
    if (b && follow(e, +b.dataset.i)) closeMenu(false);
  });
  for (const root of [barList, menu, sheet]) {
    root.addEventListener('pointerdown', () => freshen(root));
    root.addEventListener('focusin', () => freshen(root));
  }
  menu.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const bs = [...menu.querySelectorAll('a')];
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

  // ----- # links on the headings themselves -----
  const LINK_SVG = '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const tagHeads = () => {
    heads.forEach((h, i) => {
      h.dataset.sec = slugs[i];
      let a = h.querySelector(':scope > a.hlink');
      if (!a) {
        a = document.createElement('a');
        a.className = 'hlink';
        a.innerHTML = LINK_SVG;
        a.setAttribute('aria-label', `Link to ${label(h)}`);
        a.title = 'Copy link to this section';
        const note = h.querySelector(':scope > small');
        if (note) note.before(a);
        else h.append(a);
      }
      a.dataset.i = i;
      a.setAttribute('href', hrefFor(slugs[i]));
    });
  };
  app.addEventListener('click', (e) => {
    const a = e.target.closest('a.hlink');
    if (!a) return;
    e.stopPropagation();
    const i = heads.indexOf(a.parentNode);
    if (i < 0) return;
    if (!follow(e, i)) return;
    const done = () => {
      a.classList.add('copied');
      a.title = 'Link copied';
      setTimeout(() => {
        a.classList.remove('copied');
        a.title = 'Copy link to this section';
      }, 1600);
    };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(location.href).then(done, () => {});
  });
  app.addEventListener('pointerdown', (e) => {
    const a = e.target.closest('a.hlink');
    const i = a ? heads.indexOf(a.parentNode) : -1;
    if (i >= 0) a.setAttribute('href', hrefFor(slugs[i]));
  });

  // ----- opening a link to a section -----
  // Pages render in steps (cards fill in as data arrives), so keep scrolling
  // to the section for a moment after it first appears, unless the reader
  // starts scrolling on their own.
  let pending = null;
  const want = () => {
    const s = wanted();
    pending = s ? { s, hash: location.hash, until: Date.now() + 20000, settle: 0 } : null;
  };
  const seek = () => {
    if (!pending) return;
    const now = Date.now();
    if (pending.hash !== location.hash && wanted() !== pending.s) return (pending = null);
    if (now > pending.until || (pending.settle && now > pending.settle)) return (pending = null);
    const i = slugs.indexOf(pending.s);
    if (i < 0) return;
    if (!pending.settle) pending.settle = now + 3000;
    jump(heads[i], true);
    mark();
  };
  const stop = () => (pending = null);
  window.addEventListener('wheel', stop, { passive: true });
  window.addEventListener('touchstart', stop, { passive: true });
  window.addEventListener('keydown', (e) => {
    if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(e.key)) stop();
  });

  const refresh = () => {
    heads = collect();
    slugs = makeSlugs(heads);
    tagHeads();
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
    seek();
  };

  let timer = 0;
  const schedule = () => {
    clearTimeout(timer);
    timer = setTimeout(refresh, 150);
  };

  new MutationObserver(schedule).observe(app, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden'] });
  window.addEventListener('hashchange', () => {
    close(false);
    want();
    schedule();
  });
  if (mq.addEventListener) mq.addEventListener('change', refresh);
  else mq.addListener(refresh);
  want();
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
