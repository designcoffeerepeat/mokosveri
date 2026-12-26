# Notes for Claude

- **New analysis on the site? Plug it into the paper trading simulator too.**
  Every trade check (`#/sim`) reads the whole site through
  `public/tradesignals.js`. Add the new route to `FEEDS` and a reader to
  `READERS`, or name the route in `NOT_USED` with the reason. The header there
  explains the shape. `test/tradecheck.mjs` fails until one of the two is done.
- Never use em dashes, in site copy, code comments, commits or pull requests.
- Insider buying means SEC Form 4 code P only: open market or private purchases
  with their own cash at a real price. No grants (A), exercises (M) or $0.00.
- Free tiers only: no paid services, API keys, new workflows or new crons.
- `npm test` runs on every deploy of `main`; a failure stops it. Migrations in
  `migrations/` are applied then too, and also go in `schema.sql`.
