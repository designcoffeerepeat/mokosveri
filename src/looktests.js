// Homepage redesign tests at /test-1, /test-2...: MK compares them with the
// live homepage before picking one.
//
// Each serves the live index.html with one stylesheet and one script added on
// the way out, so content changes to the homepage show up here by themselves
// and the live page never loads any of it. To drop the tests, remove this
// file, its two lines in index.js, the wrangler.toml route and
// public/looktest*.
const INTER = 'family=Inter:wght@400;500;600;700';
export const TESTS = {
  1: { fonts: `family=Inter+Tight:wght@500;600;700&${INTER}&family=IBM+Plex+Mono:wght@400;500;600` },
  2: { fonts: `family=Oxanium:wght@500;600;700&${INTER}&family=IBM+Plex+Mono:wght@400;500` },
  3: { fonts: 'family=Manrope:wght@400;500;600;700&family=Roboto+Mono:wght@400;500' },
};

export const testOf = (pathname) => {
  const m = pathname.match(/^\/test-(\d+)\/?$/);
  return m && Object.hasOwn(TESTS, m[1]) ? m[1] : null;
};

const switcher = (n) => `<nav class="lt-bar" aria-label="Homepage tests"><a href="/">Current</a>${Object.keys(TESTS).map((k) => `<a href="/test-${k}"${k === n ? ' aria-current="page"' : ''} aria-label="Test ${k}"><span>Test </span>${k}</a>`).join('')}</nav>`;

export function testHtml(html, n) {
  return html
    .replace('<html ', `<html data-test="${n}" `)
    .replace('<script src="/redesign.js"></script>', '<script src="/redesign.js"></script>\n  <script src="/looktest.js"></script>')
    .replace('<title>MX Trader</title>', `<title>Homepage test ${n}</title>\n  <meta name="robots" content="noindex" />`)
    .replace('</head>', `  <link href="https://fonts.googleapis.com/css2?${TESTS[n].fonts}&display=swap" rel="stylesheet" />\n  <link rel="stylesheet" href="/looktest.css" />\n  <link rel="stylesheet" href="/looktest-${n}.css" />\n</head>`)
    .replace('</body>', `  ${switcher(n)}\n</body>`);
}

export async function testPage(n, env, url) {
  // A fresh request: a conditional one could answer 304, with no page to change.
  const res = await env.ASSETS.fetch(new Request(`${url.origin}/`));
  if (!res.ok) return res;
  return new Response(testHtml(await res.text(), n), { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache', 'x-robots-tag': 'noindex' } });
}
