// Preview of the redesign at /new and /new/yolo.
//
// It serves the live pages themselves (index.html and yolo.html) with the new
// look's stylesheet and script added on the way out, so every change to the
// live site shows up here by itself and nothing has to be kept in step. The
// live addresses never load the new files. To go live, make the additions
// below in the two pages themselves and remove this file.
const PAGES = { '/new': '/', '/new/yolo': '/yolo' };
const FONTS = 'https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@400;500;600;700&family=Space+Mono:wght@400;700&display=swap';

export const isPreview = (pathname) => pathname === '/new' || pathname.startsWith('/new/');

// Links in the page source that would leave the preview. Links made later by
// scripts are handled in public/redesign.js.
export const previewHref = (href) => (href === '/yolo' || href.startsWith('/yolo?') ? `/new${href}` : href === '/' || href.startsWith('/#') ? `/new${href.slice(1)}` : href);

export async function previewPage(request, env, url) {
  const path = url.pathname.replace(/\/+$/, '');
  const page = PAGES[path];
  if (!page) return Response.redirect(`${url.origin}/new`, 302);
  if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('Method not allowed', { status: 405 });
  // No conditional headers: a 304 would have no page to add the look to.
  const res = await env.ASSETS.fetch(new Request(`${url.origin}${page}`));
  if (!res.ok) return res;
  const headers = new Headers(res.headers);
  headers.delete('etag');
  headers.delete('last-modified');
  headers.set('cache-control', 'no-cache');
  headers.set('x-robots-tag', 'noindex');
  return new HTMLRewriter()
    .on('html', { element: (e) => void e.setAttribute('data-look', 'new') })
    .on('head', {
      element(e) {
        e.prepend('<script src="/redesign.js"></script>', { html: true });
        e.append(`<link href="${FONTS}" rel="stylesheet" /><link rel="stylesheet" href="/redesign.css" />`, { html: true });
      },
    })
    .on('body', { element: (e) => void e.prepend('<nav class="nl-bar" aria-label="Design preview"><span>Design preview</span><a href="/" data-live>See the live site</a></nav>', { html: true }) })
    // One box around the tickers, notes and alerts, for the dotted band.
    .on('#pins', { element: (e) => void e.before('<div class="top-area">', { html: true }) })
    .on('#uoaSlot', { element: (e) => void e.after('</div>', { html: true }) })
    .on('a[href]', {
      element(e) {
        if (!e.hasAttribute('data-live')) e.setAttribute('href', previewHref(e.getAttribute('href')));
      },
    })
    .transform(new Response(res.body, { status: res.status, headers }));
}
