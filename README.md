# MX Trader

**Live site: [https://mokosveri.mokosveri.workers.dev](https://mokosveri.mokosveri.workers.dev)**

Stock and ETF research site on Cloudflare Workers (static assets + API + cron jobs, KV cache, D1 database).

## Deploy and scheduled jobs (all on Cloudflare, no GitHub Actions)
Everything runs on Cloudflare's free tier. The repo has no GitHub Actions workflows.

**Deploys.** Cloudflare Workers Builds is connected to this GitHub repo. Every push to `main` builds and deploys:

- Build command: `npm test` (a failing offline test stops the deploy)
- Deploy command: `npx wrangler d1 migrations apply mokosveri-db --remote && npx wrangler deploy`

so new files in `migrations/` are applied before the new code goes live. Pull request branches get preview builds. To deploy, commit and push to `main`.

To connect it (one time, in the Cloudflare dashboard): Workers & Pages, open `mokosveri`, Settings, Build, Connect, pick GitHub and `designcoffeerepeat/mokosveri`, branch `main`, then enter the two commands above.

**Scheduled jobs.** Cron Triggers in `wrangler.toml` run the Worker's `scheduled()` handler; they are deployed with the Worker, so nothing else needs setting up.

- `*/10 * * * *`: Form 4 insider ingest (every 10 min), buzz list (every 30 min), ticker table and cleanup (daily). The last slot of most hours (minute 50) goes to the outlook instead (`src/outlook/build.js`, `runOutlook`).
- `4,19,34,49 * * * *`: Congress scorecard (new trades, a slice of prices, then the scores).
- `1-59/2 13-21 * * 1-5`: unusual options scan (`src/unusual.js`). Every 2 minutes on weekdays it checks a batch of about 7 tickers (three expirations each) from free Yahoo chains, rotating through the liquid core list plus watchlist names, and keeps the results in one D1 cache row that `/api/unusual` serves to the banner on the home and Options Research pages. Outside the session it does one sweep after the close and then skips.
  At 13 minutes past the hour that run goes to the Breakout watchlist instead (`src/paper.js`): a pretend $10,000 that buys what Breakout watch adds and sells what it drops, at live prices while the market is open, plus one closing value a day. State and the trade log are in D1 (`paper_marks`, `paper_positions`, `paper_trades`). Simulated only.
- `5 10,11,16,17,22,23 * * 1-5`: market events refresh at 6:05 AM, 12:05 PM and 6:05 PM New York time on weekdays (the UTC list covers daylight and standard time; the code skips the off hour). Pulls the live calendars into the D1 cache so `/api/events` loads full on the first visit.

**D1 read budget.** D1's free plan allows 5 million rows read per UTC day; past that every query fails, logins included, until midnight UTC (7 PM New York time in winter). Every request and job counts the rows it reads (`src/d1meter.js`), and background jobs pause for the rest of the day once the total passes `JOB_READ_BUDGET` (3.5 million unless set in `[vars]`), leaving the rest for logins and page views. `/api/status` shows today's reads by source under `reads`.

**D1 write budget.** The free plan also allows 100,000 rows written per UTC day (each index on a table adds a row per write); past that every write fails, so new logins fail too. Rows written are counted the same way, and background jobs also pause once the day's writes pass `JOB_WRITE_BUDGET` (60,000 unless set in `[vars]`). `/api/status` shows today's writes by source under `writes` (`meter` is the read counters' own upserts). A bulk data import (such as copying the database to a new account) can use up a whole day's writes by itself.

Last run of each job: `/api/status`. Run one by hand (needs the `ADMIN_TOKEN` secret): `POST /api/admin/{ingest|buzz|daily|events|breakout|botrack}` with header `x-admin-token`. Cron runs are also listed in the dashboard under the Worker's Settings, Trigger events, and in its logs.

Manual deploy (only if Builds is unavailable):

    npm install
    npx wrangler d1 migrations apply mokosveri-db --remote
    npx wrangler deploy

## Custom domain: trade.mx-k.com
mx-k.com's DNS (and its email) stays at DreamHost. A Worker can't take a CNAME from a zone outside Cloudflare (error 1014), so a small Cloudflare Pages project, `mokosveri-trade`, owns the domain and forwards every request to this Worker through a service binding (`pages-proxy/`). Nothing else changes: same Worker, same data, same logins. The only DNS record is one CNAME at DreamHost, so MX, SPF and DKIM are untouched.

One-time setup (Cloudflare dashboard, then DreamHost):

1. Workers & Pages, Create, Pages, Connect to Git, pick `designcoffeerepeat/mokosveri`. Project name `mokosveri-trade`, branch `main`, framework None, build command empty, build output directory `.`, and under Root directory (advanced) enter `pages-proxy`. Save and Deploy. The service binding to `mokosveri` comes from `pages-proxy/wrangler.toml`.
2. In the new project's Settings, Build, Build watch paths, include only `pages-proxy/*` so site pushes don't rebuild it.
3. Open the project, Custom domains, Set up a custom domain, enter `trade.mx-k.com`, and continue until it asks for a CNAME.
4. At DreamHost (Websites, Manage Websites, mx-k.com, DNS), add a CNAME record: name `trade`, value `mokosveri-trade.pages.dev`. Do this after step 3, or Cloudflare shows a 522 at first.
5. Wait for Cloudflare to show the domain as Active (usually minutes; DNS can take up to a few hours).

## Optional settings
- `SEC_USER_AGENT` (in wrangler.toml): SEC asks for "Name contact@email". Replace the placeholder.
- Secrets (set with `npx wrangler secret put NAME`):
  - `ADMIN_TOKEN`: lets you trigger jobs via POST /api/admin/{ingest|buzz|daily|events|breakout|botrack} with header x-admin-token.
  - `ALPACA_KEY_ID` and `ALPACA_SECRET`: from a free Alpaca account (paper trading is enough; Paper account, API Keys). Turns on individual option trade prints (free indicative feed, 15 minutes delayed) for the unusual options banner, which adds sweep, block and spread leg reads and a tick tested bought or sold read.
  - `QUIVER_API_KEY` or `FMP_API_KEY`: more reliable congressional trade data (free Capitol Trades feed is used otherwise).

## AI lenses
Each stock page has six AI lenses (stress test my thesis, margin trends, earnings quality, chart vs fundamentals, macro stress test, moat check). A lens runs only when tapped. It reads quarterly figures from SEC XBRL filings, the latest earnings press release (8-K), valuation and estimates from Yahoo, and the chart, then asks Workers AI for a short structured read. Results are cached for 12 hours per stock and lens.
- Model: `@cf/meta/llama-3.3-70b-instruct-fp8-fast` by default. Set `LENS_MODEL` in wrangler.toml [vars] to change it; it falls back to `AI_MODEL` if the main model fails.
- Limits: 20 new lens runs per IP per hour and 300 per day site wide (saved reads do not count).

## Test offline
    npm test

## Accounts, watchlists and pinned tickers
- Sign up is invite only and capped at 20 accounts. The first account created becomes the admin.
- Create the very first invite once (pick your own code):
    npx wrangler d1 execute mokosveri-db --remote --command "INSERT INTO invites (code, created_at) VALUES ('your-secret-code', 0)"
  then open /#/signup?code=your-secret-code. After that, make invites from the Watchlist page (admin section).
- Optional Cloudflare Turnstile human check on login and sign up: put the site key in wrangler.toml [vars] as TURNSTILE_SITE_KEY and run `npx wrangler secret put TURNSTILE_SECRET`. It switches on only when both are set.
- Login and sign up are rate limited per IP and per username.

## Watchlist columns
Each watchlist picks its own columns with the Columns button (saved per list in `watchlists.columns`, migration 0005). The catalog, groups and defaults live in `public/wlcols.js`, shared by the page and the Worker. Price, returns, YTD, RSI, moving average gaps and the 52 week range come from the 1 year chart; P/E, forward P/E, P/B, market cap, analyst rating, EPS, next earnings date, dividend yield, ex-dividend date and volume come from one batched Yahoo quote call (`src/sources/quotestats.js`, cached 30 minutes, only fetched when one of those columns is shown); beta is worked out from a year of daily returns against SPY.

## Watchlist order
A new ticker goes to the top of its list, and a CSV import goes on top as one block in the file's order. Drag to rearrange, or sort by a column.

## Watchlist Added dates
Click a ticker's Added date to open its date history. Whenever a ticker is removed from a list, or its Added date is changed, the old date (and the price then) is kept in `watchlist_past_adds` (migration 0013), so after removing a ticker by mistake and adding it again you can put the original date back with Use this date. The hover card also says when an earlier first add date is saved. Any date since 1990 can also be set by hand; its price fills in from the daily close when it is within the last year. Only removals made after migration 0013 are kept.

## Watchlist: What if I had invested?
Below each watchlist table (`public/whatif.js`): an amount (default $1,000, kept in the browser) goes into every ticker on its own Added date, and each row shows what it would be worth now with the gain in dollars and percent, best first, plus a total for the list. It uses the row's saved add price and live price, so it moves with the table. Price change only, no dividends. Rows without a price for the Added date say so and are left out of the total. Stock splits after the add date are handled in `splitAdjusted` (`src/watchlist.js`), which also corrects the Since added column.

## Congress scorecard
The Congress scorecard (a section at the bottom of the Insider and Congress trades page; #/trades/scorecard jumps to it; API /api/congress/board) asks whether a member's trades can still be copied once they are disclosed. Every disclosed buy from the last 3 years is priced two ways: at the close on the trade date (total return) and at the close on the disclosure date (delay-adjusted return), each held until the member's next disclosed sale of that stock or today, weighted by the middle of the reported dollar range, and the same cash flows are run through SPY. The gap between the two drives a 1 to 5 copyability score (rules in `copyScore` in `src/congressboard.js`), capped for members who disclose buys and sales together and lowered for late filers. Filters: beats the S&P after the delay, estimated holdings of $1M or more, score 4 or 5.

Trades come from the Capitol Trades feed and are backfilled into D1 (`congress_tx`, migration 0006) a few pages per run; prices are Yahoo daily closes (`congress_px`). The `cboard` job runs every 15 minutes on its own cron (`4,19,34,49 * * * *`) and from scorecard visits when late, so the first members show up within the hour and the full 3 years fill in over a day or so. Run it by hand with `POST /api/admin/cboard`.

## VIX buy signal
The top of the home page (`public/vixsignal.js`) shows a green buy signal for the broad market while the VIX is 30 or higher, one line saying it is getting close from 25 up to 30, and nothing below 25. It uses `/api/quotes?t=VIX`. A missing quote, one over an hour old while the market is open, or one over four days old otherwise never signals. Paper trading checks show it too, uncounted, because the market sentiment score already counts the VIX.

## Under the radar
The Under the radar page (#/radar, API /api/radar) ranks small and mid caps that look ready to break out. Candidates come from open market insider buys (30 days), congressional buys (45 days), Reddit names whose mentions are climbing from a low base (the 15 most mentioned are skipped) and StockTwits trending. A batched Yahoo quote keeps stocks from $30M to $15B market cap, priced over $1, trading at least $250K a day. Anything up 20% or more over 1 or 3 months (or 15% in a week) is dropped and listed separately. Each pick gets a 0 to 99 breakout score (insider size and clustering, Congress, buzz, chart setup: coil, volatility squeeze, accumulation, distance to the 60 day high, plus headline tone), a buy trigger, a target and the level where the setup fails. Rules and weights live in `src/radar.js` (`LIMITS` and the `*Points` functions). The board is cached in D1 for 45 minutes and served stale for up to 12 hours while it rebuilds.

## Market events
The Market events page (#/events, API /api/events) lists recent and upcoming market moving events with an impact rating, actual vs expected for released data, and a plain language note on what each could mean. Official calendars with no free API (Fed, BLS, BEA, Census, NYSE holidays, Russell, OPEC+, the federal funding deadline) are typed into `OFFICIAL` in `src/events.js` and run through `OFFICIAL_THROUGH`; extend both when agencies publish new schedules. Options expiration, VIX expiration, S&P and Nasdaq 100 rebalances, jobless claims and ISM dates are computed. Live feeds (Nasdaq economic, earnings, IPO and split calendars, Yahoo earnings dates, Treasury auctions) are optional, cached in D1, and limited per request so the page fills in over a few visits.

## Dividend aristocrats
The Dividend aristocrats page (#/dividends, API /api/dividends) lists all 69 S&P 500 Dividend Aristocrats and 15 popular dividend ETFs (`ETFS` in `src/dividends.js`: growth, aristocrat, high yield, international and covered call funds, with expense ratios; ETF yield is trailing 12 month distributions over price, from one chart call per fund), filtered by default to yields of 2% or more and ranked by approximate total return (price return plus trailing yield) over 1 year, with YTD, 5 year and yield sorts. Prices, yields and returns are live from Yahoo (one batched quote call and four spark calls, cached 3 hours). Membership and years of raises are typed into `ARISTOCRATS` in `src/dividends.js`; update them after S&P's January review. The r/dividends section counts aristocrat mentions in top recent posts (cached 6 hours; Reddit sometimes refuses cloud servers, and the page says so) alongside summarized community themes and dated research notes in `COMMUNITY` and `RESEARCH`.

The page also has a dividend income calculator (`public/divcalc.js`). One holding: a dividend stock from the aristocrats list (highest yield first, 20 at a time with Load more), an income ETF, or any ticker typed in, with amount, timeframe, dividend growth, price growth and a DRIP toggle. Pool several together: tick any mix of stocks and ETFs, or add any ticker, set an amount for each, and see the combined yield, yearly income and total. Income ETFs are the 15 in `ETFS` plus `INCOME_FUNDS` (more dividend, covered call, real estate, preferred, bond and Treasury bill funds such as SGOV; served by `/api/dividends/funds`, one quote plus one chart call per fund, cached 3 hours, kept out of the ETF table), grouped by type (`CATS` in `public/divcalc.js`). Yield and dividend growth for a ticker come from `/api/dividends/calc/:ticker` (`dividendCalc`: 10 years of monthly Yahoo chart data plus a quote, cached 6 hours). Growth is the compound change in yearly payouts over the last 5 full years, held between -10% and 15% in projections; Treasury bill, bond and preferred funds (and typed T-bill tickers like BIL) are projected flat, 0% payout and price growth.

## ETF tax status
Every ETF shows how its payout is taxed and the account type it usually suits best (`public/etftax.js`): a Taxes and best account card on the ETF's page, a Taxes column and a guide under the dividend ETF table, a line in the income calculator, and an optional ETF tax watchlist column. Types cover qualified dividends, foreign withholding, covered call income (ordinary, or 60/40 index options with return of capital), REITs, preferreds, bonds, Treasuries (no state tax), munis, futures funds (K-1 or 1099), physical metals (collectibles), spot crypto, MLP funds and leveraged funds. About 240 popular tickers are typed into `KNOWN`; anything else is classified from its Yahoo category and name and labelled as a guess. Every view carries a not tax advice note.

## Breakout watch
The top of the home page shows six stocks that look set up to break out upward (API `/api/breakout`, built by `src/breakout.js`, rebuilt hourly from visitor traffic, admin rebuild `POST /api/admin/breakout`). Candidates come from the insider buys (SEC Form 4 store and OpenInsider), Congress purchases and accelerating Reddit and StockTwits chatter. Each one is priced, and ETFs, stocks under $1 or trading under $500K a day, and anything up 20% or more over 1, 2 or 3 months (or 20% off its 3 month low) are dropped. The rest get a 0 to 100 setup score: insiders up to 35, chart setup up to 25 (Bollinger squeeze, quiet accumulation, sitting just under the 3 month high, above its 50 and 200 day averages), Congress up to 15, social up to 15 and headlines up to 10 for the leading ten, with a bonus when three or more agree and points off for a stretched chart. The dashed line on each panel is the 3 month high to clear.

## Breakout watch: reliability and track record
The home page Breakout watch (`/api/breakout`, `src/breakout.js`) rebuilds every hour: from visitor traffic, and from the first slot of each hour on the 10 minute cron so it also runs overnight and on weekends. Each candidate gets a setup score (how much is lining up) and a reliability grade A to D (`reliability()`), built from checks shown on the card: real insider or Congress money behind it (Form 4 code P only), volume confirmation, strength against the S&P 500 over 3 months, trend, how the stock's own 3 month high breakouts over the last two years held up 10 and 20 days later (`pastBreakouts()`), any recent breakout that has failed, and days on the list. A stock without at least 3 past breakouts to judge cannot get an A. Only names with a setup score of 30 or more and a grade above D are listed, so the list can hold fewer or more than six (the page shows six, then Show more).

Every build is logged to D1 (`breakout_picks`, migration 0007, `src/botrack.js`) as one row per stretch on the list. The `botrack` job (every fourth hour's first cron slot, and from `/api/breakout/track` visits) scores each pick 5 and 20 trading days after it first appeared against SPY over the same days, and whether it actually closed above its breakout line. `/api/breakout/track` returns the summary, including A/B vs C/D results, and the page labels it too early to call until 30 picks have results.

## Under the radar: universe, reliability and track record
Under the radar (`#/radar`, `/api/radar`, `src/radar.js`) now covers small, mid and large caps, $30M to $200B (the mega caps stay out; smaller companies earn a few extra points because fewer people watch them). The page has a size filter (Small under $2B, Mid $2B to $10B, Large over $10B). Each pick gets the same reliability grade and evidence as the Breakout watch (`gradePick()` wraps `reliability()`), only names with a breakout score of 35+ and a grade above D are listed (six shown, then Show more), and the rest are listed under Next on the radar with their grade. Picks are logged to the same `breakout_picks` table with `list = 'radar'` (migration 0009) and scored by the `botrack` job; `/api/radar/track` returns its track record. The radar also rebuilds on the 10 minute cron every other hour (second slot) so it logs picks every day.

## Lasting winners
The Lasting winners page (`#/winners`, API `/api/winners?list=breakout|radar`, `src/winners.js`) ranks the stocks that keep making the Breakout watch or Under the radar list, so the hourly churn of the daily lists does not hide the names with staying power. Every list build records each pick for the day in D1 (`pick_days`, migration 0012, one row per stock per weekday; a row is rewritten only when its score or grade changes, so hourly rebuilds cost few writes). Migration 0012 seeds the last 100 days from `breakout_picks`. Over the last 60 list days, a stock still on the list (seen in the last 3) that made it on at least 5 of the last 20 days gets a 0 to 100 staying power: days of the last 20 (35), days of the last 60 (20), current streak (25, full at 15) and average score over its last 10 days on the list (20). Tiers: Core, Steady, Emerging. Names that had a run of 5+ days and dropped off are listed under Recently fell off. Weights live in `STAYING`. Served from KV for 30 minutes.

## Outlook: what could happen next
The signal pages say what is happening now. The outlook says what is likely to happen and who expects what, in three time frames (`src/outlook/horizons.js`): the next few weeks (up to 45 days out), the near term (up to 200 days) and the long term. It shows as a section on every stock and fund page, as a short strip on Pro desk and YOLO results (`mountStrip` in `public/outlookpage.js`), and for all signal stocks plus the visitor's saved ones side by side on `#/outlook` (`?src=` and `?sort=` in the address).

Each stock has five parts, one request each (`/api/outlook/TICKER/PART`), kept in the D1 cache and served at once while a newer copy builds:
- **likely** (`odds.js`): the price range with 2 in 3 odds and the chance of ending higher, read from option prices for the monthly expiration nearest each time frame (a fitted curve of implied volatility, then the odds it implies). Options only count when buyers and sellers are reasonably close on both calls and puts (`priced`). With no fair prices that far out the range is stretched from the longest ones, and with none at all it is only the size of past swings; each range says which. Ten years of weekly prices are shown next to it as a base rate. No momentum or buzz score goes in.
- **analysts** (`analysts.js`): 12 month targets count for the long term only. Sooner than that, the only dated forecast analysts publish is profit for the next reports, so that is what shows, with the direction of the last 30 days of changes. When more analysts cut than raised but the average rose, or the other way round, it is called mixed and points neither way.
- **people** (`people.js`): about 45 well-known investors and commentators, from dated headlines (Bing News RSS). The headline is shown word for word with outlet, date and link. The code only reads which way it points and the time it names, and says there is no clear call otherwise. A price they name is read against today's price. Trades and 13F holdings are listed apart as things already done. The holdings of 14 funds sit in one shared row (`13fbook:v2`, `refreshBooks` in `src/sources/thirteenf.js`), filled one fund per hourly run or visit to the outlook page.
- **crowd** (`crowd.js`): StockTwits posts that name a price or a time to come, one vote per person, and StockTwits' own polls. The price is found by `goal.js`, which judges every number in a sentence by the words right before and after it. Fewer than four posts is called too few. Questions, wishes ("hoping for 14"), recaps, prices inside an "if", what other people say and stocks named only to compare do not count, nor does a price the stock has reached since. A post with a date but no price counts only when it says so in a short, plain sentence. A long post is quoted from the sentence that made the call. Only about one post in thirty looks ahead, so while a stock has too few, each visit reads further back than the last (`?more=1`, up to 450 posts from the last three weeks). How much people talk is not counted.
- **bets** (`bets.js`): Polymarket (real money) and Manifold (play money) questions with a price or a business event and an end date. Songs, gossip and bets that are all but settled are left out.

A view counts for a time frame only when its own words name one ("by May", "in 2027"). The rest is kept under "No date given". Each part also fills a small row per stock (`olrow:v3:TICKER`), which is all the outlook page loads. That page then rereads the rows that are out of date, a few at a time, and skips a source that fails four times in a row. What Strategies holds is saved apart for five days (`aipicks:held:v1`), because its own page is kept only 20 minutes. The hourly run searches four of the people, reads one fund's filings and refreshes the two stocks that have waited longest, counting from the last try, so a stock that keeps failing does not hold up the rest. Tests: `test/outlook.mjs` (the readers and the math) and `test/outlookbuild.mjs` (storage, routes and pages).

## Year-ahead outlook
`#/year-ahead` (newest edition) and `#/year-ahead/2027`: what banks and fund managers expect from the coming year, where they disagree, what to ignore, a shortlist and a scoreboard. One file per year in `public/year-ahead/`, listed newest first in `index.json`. No API route, no AI on the site and no cron: an edition is written by hand each December.

- **Claims:** every figure is one claim with a desk, a date, a source link, our own wording and a fingerprint (sha256) of the words it was read from. This repo is public, so report text and quotes never go in it. A changed forecast is a new claim that `supersedes` the old one.
- **Sources:** A is the firm itself, B a news organization, C a blog or roundup, which can never back a claim. Forecasts made after December 31 do not count.
- **Checks:** `node scripts/yearahead.mjs FILE --texts DIR --quotes FILE` compares each quote with the saved source texts, kept outside the repo. `test/yearahead.mjs` runs the rest on every deploy: the middle figures, one figure per desk, no typed numbers in prose, and the five shortlist tests.
- **Draft or published:** a draft has a banner, is not in the menu and is not read by the paper trading checks. To publish, set `status` in both files, `publishedAt` and `review`, and update the year in the menu link.
- **Scoreboard:** targets and ideas are scored in the browser from `/api/chart`, starting from the last close of the old year. `startLevel` only fixes that close when `final` is true.

## Paper trading simulator

`#/sim` is a broker style order ticket for stocks, ETFs and single options, with pretend money. Before anything can be placed, the trade is analyzed with everything on the site and gets a green, yellow or red light for about a month, four months and a year out.

- **Plugging in new work:** `public/tradesignals.js` is the one place the site's analyses connect. Add a feed and a reader there (or list the route in `NOT_USED` with the reason) and every check uses it. `test/tradecheck.mjs` fails until that is done.
- **Lights** (`public/tradecheck.js`): evidence is grouped so each kind counts once, it nudges a price range taken from option prices, and the exact trade is valued across that range, with strike, time decay, bid and ask and fees. The weights are judgment calls, not fitted. Time frames past an option's expiration say Ended. An uncovered call is never green, and chart patterns are shown but not counted.
- **Account** (`src/sim/engine.js`, `src/sim/store.js`): market orders buy at the ask and sell at the bid, waiting orders are matched against 5 minute bars since they were placed, options cost $0.65 a contract, covered calls lock shares, and splits, dividends, expirations and assignments are applied. Every change is a row in `sim_events`, whose numbering also stops two requests from filling the same order twice.
- **Record:** one run after the close (4:43 PM New York time, on an existing cron) saves the account value and watchlist prices and scores lights whose date has come, for completed and passed trades alike.
- **Starting over** deletes nothing. The page warns first, then the account is closed with waiting orders canceled and positions frozen at their last prices. It stays viewable, read only, at `#/sim/past/ID` (`GET /api/sim/past/ID`). The watchlist, past analyses and light record carry over.
- **Limits:** no multi-leg spreads, no early assignment, no margin interest or taxes.

## Long-term options check
On the Options Research page (`#/options`), below the Market regime board. API `/api/longopts/TICKER` (`src/longopts.js`, served from the D1 cache for 5 minutes). For one stock it reads up to six expirations (about 30, 60, 120, 180, 365 and 540 days out, through the same retrying, stale-tolerant chain fetch as the rest of the page), two years of daily prices and SPY, and scores: trend (price vs 50/200 day averages, slope of the 200), strength vs the S&P 500 over 3 and 6 months, skew (25 delta put vs call IV), put/call volume (open interest when volume is thin) and insider buying (Form 4 code P with a real price only, last 90 days; 10b5-1 plan buys are flagged and not counted). Lean calls or puts needs 3+ points with a trend that agrees. Option prices (ATM IV vs the middle of its 30 day, 90 day and 1 year realized vol, its percentile against a year of realized vol, and IV rank from our own daily ATM IV readings once 30 exist, kept in `cache` under `ivh:v2:TICKER`) act as a cost gate: expensive options turn a moderate lean into no trade for now. Near vs far IV, earnings within two weeks and stretched charts add cautions. The sample contract is the ~0.65 delta call or put at the expiration nearest 150 days (75 to 270), plus a LEAPS alternative 300+ days out. IVs are solved from each contract's mid price, Yahoo's IV only as a fallback.

## Pro desk
The Pro desk (`#/desk`, `src/desk/`) has a saved stocks grid (an account watchlist named "Pro desk" when signed in, localStorage otherwise) and a detail page per ticker (`#/desk/TICKER`, API `/api/desk/TICKER`) with a 0 to 100 Composite Signal Score: Technicals 30, Smart money 30, Fundamentals 20, Sentiment 20 (`src/desk/score.js`). 65+ is Green, under 40 Red. Dark pool numbers are sample data behind `src/desk/providers.js` and never scored.

**Green right now** (`/api/desk/board`, `src/desk/board.js`): every desk report build saves its score to `desk_scores` (migration 0014). The list shows stocks of $2B+ market cap scoring 65+, split into Large ($10B+) and Mid ($2B to $10B). A fixed universe of about 190 liquid US stocks (`UNIVERSE`) is kept fresh two ways: each visit to the grid refreshes the 8 stalest names (one Worker request each), and the hourly cron (`4 * * * *`, after the Congress scorecard) runs one `deskscan` step. Rows older than 12 hours are refreshed; rows older than 4 days are hidden.

**YOLO or not** (`/yolo`, `public/yolo.html`, `public/yololight.js`): one green, yellow or red light per ticker in plain words, from the Pro desk score plus a market mood nudge and a chart breakout check. `/api/yolo/list` (`src/yololist.js`) colors the chips and the all stocks grid from `desk_scores`. Back test (`src/yolotrack.js`): every weekday after 4 PM New York time the hourly `deskscan` cron step logs the green names to `breakout_picks` with `list = 'yolo'` (first_day is the date listed) and to `pick_days`; the `botrack` job scores them 5 and 20 trading days later against SPY. `/api/yolo/track` feeds the "Did the green ones work?" table at the bottom of the page.

## Covered call calculator
One widget (`public/covcall.js`, `public/covcall.css`) on the Options Research page (its own section with its own ticker box; it starts on the page ticker and is independent after that) and under the option chain on every stock page. **Reach a goal**: shares owned, a goal (dollars, percent of the holding, or income per month) and a timeframe (1 week to 1 year, or by a date). It reads the live chain for each expiration in the window (up to 8, spread across it, through the same cached `/api/options/TICKER?date=` endpoint) and lists the calls that reach the goal with the contracts your shares cover, priced at the bid, with yield, upside to the strike, breakeven, delta and the lognormal chance of being called. Views: best call per expiration, all matches, or a ladder that splits the contracts across up to three dates. Filters: strikes above the price only, a cap on the chance of being called, and the ranking. **Classic calculator**: price, cost per share, shares, contracts, expiration, strike and premium give premium collected, static return, return if called, both annualized, max profit, breakeven and downside protection, plus a strike comparison. On a stock page it prefills from the chain, and tapping a call in the chain fills it in. Shares and cost are remembered per ticker in the browser.

## Price chart ranges
The stock page chart (`public/chart.js`) and the Pro desk chart (`public/deskchart.js`) take presets up to 10Y and custom dates (`public/chartrange.js`, API `/api/chart/TICKER?range=custom&from=YYYY-MM-DD&to=YYYY-MM-DD`, no `to` means today). `customPlan` in `src/sources/history.js` picks hourly, daily, weekly or monthly bars by how long the dates are. Long history is fetched only when picked, and the scores and chart read keep their own one and two year data.

## Chart read
Under the price chart on every ticker page: the main trend, chart patterns, gaps, trendline, support and resistance, measured target and protective stop, after the methods in Edwards and Magee, "Technical Analysis of Stock Trends" (our own wording, code and cut offs). `src/analysis/chartread.js` (`chartRead`) works it out from the year of daily bars the analysis already loads, so it adds no requests and about 0.1 ms of compute. `public/chartread.js` puts it in words, and `public/chart.js` draws the lines on the daily time frames (the Patterns checkbox).

- The section opens with What this means (`simpleRead` in `public/chartread.js`): short questions and answers with no chart terms, built from the same numbers, no AI. The details follow.
- Patterns: head and shoulders, double and triple tops and bottoms, triangles, rectangles, wedges, flags and pennants. Rounding turns are left out because they cannot be told apart reliably from daily bars. When nothing is clear the page says so (about three days in four).
- A break needs a finished session's close 3% past the line, more for a stock whose average day is wider than that. An upside break under 1.3x normal volume is called suspect. Double and triple tops and bottoms are only named after the level between them breaks.
- A pattern drops off when price closes back across the line, reaches the target, or after 30 sessions.
- A target more than 50% away from the line is not shown. The stop sits 5% under the last reaction low that price moved clear of and followed with a new high.
- **It is not scored.** Walked forward day by day over 140 large, liquid US stocks (December 2017 to December 2026, about 4,200 breakouts), stocks beat SPY over the next 20 sessions 49% of the time after an upside break on volume, 45% after one without volume and 50% after a downside break, against 49% on any day. The list is today's names, so it leans toward survivors. Volume did help a target get reached before the pattern failed (47% against 40%). With no edge in direction, a finished pattern goes under Watch in The read and never moves the score, the Pro desk, YOLO, Breakout watch, the radar or their track records.
- The AI lens "chart vs fundamentals" also gets the trend and any finished pattern. Volatility gauges get no chart read.
- Tests: `test/chartread.mjs`.
