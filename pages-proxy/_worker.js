// Pages front door for trade.mx-k.com.
//
// mx-k.com's DNS stays at DreamHost, and a Worker can't take a CNAME from a
// zone outside Cloudflare (error 1014), but a Pages project can. So this tiny
// Pages project owns the custom domain and hands every request, unchanged, to
// the real site: the `mokosveri` Worker, through a free service binding.
// Cookies, the API, static files and logins all keep working because the
// Worker sees the original request (same URL, headers and body).
const FALLBACK = 'https://mokosveri.mokosveri.workers.dev';

export default {
  async fetch(request, env) {
    if (env.SITE) return env.SITE.fetch(request);
    // No binding yet (first deploy before the binding was added): proxy over
    // the public workers.dev address instead.
    const url = new URL(request.url);
    const target = new URL(url.pathname + url.search, FALLBACK);
    const res = await fetch(new Request(target, request), { redirect: 'manual' });
    return res;
  },
};
