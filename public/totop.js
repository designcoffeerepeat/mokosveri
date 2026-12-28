// Small back to top button in the bottom right corner of every page. It shows
// once you have scrolled down about a screen. Styles: totop.css.
const btn = document.createElement('button');
btn.type = 'button';
btn.className = 'totop';
btn.hidden = true;
btn.setAttribute('aria-label', 'Back to top');
btn.title = 'Back to top';
btn.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M12 19V5M5.5 11.5L12 5l6.5 6.5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
// Right after the phone Sections button, so totop.css can sit above it.
document.body.append(btn);

const update = () => {
  btn.hidden = window.scrollY < window.innerHeight * 0.8;
};
btn.addEventListener('click', () => {
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  // Let go of focus: the button hides once the page is back at the top.
  btn.blur();
  window.scrollTo({ top: 0, behavior: calm ? 'auto' : 'smooth' });
});
window.addEventListener('scroll', update, { passive: true });
window.addEventListener('resize', update);
window.addEventListener('hashchange', update);
update();
