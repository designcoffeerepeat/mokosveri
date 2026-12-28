CREATE TABLE IF NOT EXISTS insider_tx (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  accession TEXT NOT NULL,
  ticker TEXT,
  issuer TEXT,
  issuer_cik TEXT,
  owner TEXT,
  owner_cik TEXT,
  title TEXT,
  is_director INTEGER DEFAULT 0,
  is_officer INTEGER DEFAULT 0,
  is_ten_pct INTEGER DEFAULT 0,
  code TEXT,
  ad TEXT,
  tx_date TEXT,
  filed_date TEXT,
  shares REAL,
  price REAL,
  value REAL,
  owned_after REAL,
  plan_10b5 INTEGER DEFAULT 0,
  UNIQUE(accession, owner_cik, tx_date, code, shares, price)
);
CREATE INDEX IF NOT EXISTS idx_insider_ticker ON insider_tx(ticker, tx_date);
CREATE INDEX IF NOT EXISTS idx_insider_code_date ON insider_tx(code, filed_date);
CREATE TABLE IF NOT EXISTS processed (
  accession TEXT PRIMARY KEY,
  filed_date TEXT,
  status TEXT
);
CREATE TABLE IF NOT EXISTS tickers (
  ticker TEXT PRIMARY KEY,
  cik TEXT NOT NULL,
  name TEXT
);
CREATE INDEX IF NOT EXISTS idx_tickers_cik ON tickers(cik);
CREATE TABLE IF NOT EXISTS kvstate (
  k TEXT PRIMARY KEY,
  v TEXT
);
CREATE TABLE IF NOT EXISTS cache (
  k TEXT PRIMARY KEY,
  v TEXT NOT NULL,
  exp INTEGER NOT NULL
);
-- User accounts (invite only, capped at 20 in code), sessions, invites,
-- rate limiting and per-user watchlists.
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  pass_hash TEXT NOT NULL,
  is_admin INTEGER NOT NULL DEFAULT 0,
  pins TEXT,
  created_at INTEGER NOT NULL,
  last_login INTEGER
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE TABLE IF NOT EXISTS invites (
  code TEXT PRIMARY KEY,
  note TEXT,
  created_by INTEGER,
  created_at INTEGER NOT NULL,
  expires_at INTEGER,
  used_by INTEGER,
  used_at INTEGER
);
CREATE TABLE IF NOT EXISTS rate_limits (
  k TEXT PRIMARY KEY,
  n INTEGER NOT NULL,
  reset_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS watchlist (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  ticker TEXT NOT NULL,
  position INTEGER NOT NULL DEFAULT 0,
  added_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, ticker)
);
CREATE TABLE IF NOT EXISTS watchlists (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  position INTEGER NOT NULL DEFAULT 0,
  columns TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_watchlists_user ON watchlists(user_id, position);
CREATE TABLE IF NOT EXISTS watchlist_items (
  list_id INTEGER NOT NULL REFERENCES watchlists(id) ON DELETE CASCADE,
  ticker TEXT NOT NULL,
  position INTEGER NOT NULL DEFAULT 0,
  added_at INTEGER NOT NULL,
  added_price REAL,
  PRIMARY KEY (list_id, ticker)
);
-- Past Added dates kept when a ticker is removed or its date changed (migration 0013).
CREATE TABLE IF NOT EXISTS watchlist_past_adds (
  list_id INTEGER NOT NULL,
  ticker TEXT NOT NULL,
  added_at INTEGER NOT NULL,
  added_price REAL,
  removed_at INTEGER NOT NULL,
  why TEXT,
  PRIMARY KEY (list_id, ticker, added_at)
) WITHOUT ROWID;
-- Congress scorecard (#/trades/scorecard). Three years of STOCK Act trades,
-- backfilled a few pages at a time from the Capitol Trades feed, and the
-- prices each buy is scored with. See src/congressboard.js.
CREATE TABLE IF NOT EXISTS congress_tx (
  k TEXT PRIMARY KEY,            -- source trade id, or member|ticker|type|dates|value
  mkey TEXT NOT NULL,            -- one key per member
  member TEXT NOT NULL,
  chamber TEXT,
  party TEXT,
  ticker TEXT NOT NULL,
  type TEXT NOT NULL,            -- buy or sell
  value REAL NOT NULL DEFAULT 0, -- estimated dollar size (middle of the reported range)
  tx_date TEXT NOT NULL,
  filed_date TEXT NOT NULL,
  priced INTEGER NOT NULL DEFAULT 0,
  -- Buys only. Entry and exit closes if bought on the trade date (px) or on the
  -- disclosure date (pxd), and the same for SPY. A null exit means still held.
  px_in REAL, px_out REAL, pxd_in REAL, pxd_out REAL,
  spy_in REAL, spy_out REAL, spyd_in REAL, spyd_out REAL,
  is_open INTEGER NOT NULL DEFAULT 0,
  sameday INTEGER NOT NULL DEFAULT 0, -- the sale that closed it was disclosed the same day as the buy
  exit_filed TEXT
);
CREATE INDEX IF NOT EXISTS idx_ctx_ticker ON congress_tx(ticker, priced);
CREATE INDEX IF NOT EXISTS idx_ctx_member ON congress_tx(type, tx_date, mkey);
CREATE INDEX IF NOT EXISTS idx_ctx_unpriced ON congress_tx(priced, ticker);

-- Latest close per ticker (status 'nodata' when Yahoo has no history, e.g. delisted).
CREATE TABLE IF NOT EXISTS congress_px (
  ticker TEXT PRIMARY KEY,
  last REAL,
  updated INTEGER NOT NULL,
  status TEXT NOT NULL
);

-- Breakout watch track record (migration 0007, see src/botrack.js).
CREATE TABLE IF NOT EXISTS breakout_picks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ticker TEXT NOT NULL,
  first_day TEXT NOT NULL,          -- New York date it first made the list
  last_day TEXT NOT NULL,           -- New York date it was last on the list
  days_seen INTEGER NOT NULL DEFAULT 1, -- weekdays on the list in this spell
  entry_px REAL NOT NULL,           -- price when first picked
  entry_spy REAL,                   -- SPY at the same moment
  trigger_px REAL,                  -- the 3 month high it had to clear
  score INTEGER,
  grade TEXT,                       -- reliability grade when first picked (A to D)
  r5 REAL, s5 REAL,                 -- % return of the stock and SPY after 5 trading days
  r20 REAL, s20 REAL,               -- the same after 20 trading days
  broke INTEGER,                    -- 1 if it closed above trigger_px within 20 trading days
  done INTEGER NOT NULL DEFAULT 0,  -- 1 once the 20 day result is in (or no data)
  list TEXT NOT NULL DEFAULT 'breakout' -- which list picked it: breakout or radar (migration 0009)
);
CREATE INDEX IF NOT EXISTS idx_bo_ticker ON breakout_picks(ticker, last_day);
CREATE INDEX IF NOT EXISTS idx_bo_open ON breakout_picks(done, first_day);
CREATE INDEX IF NOT EXISTS idx_bo_list ON breakout_picks(list, ticker, last_day);

-- Lasting winners: one row per stock per weekday on a pick list (migration 0012).
CREATE TABLE IF NOT EXISTS pick_days (
  list TEXT NOT NULL,
  day TEXT NOT NULL,
  ticker TEXT NOT NULL,
  score INTEGER,
  grade TEXT,
  price REAL,
  name TEXT,
  PRIMARY KEY (list, day, ticker)
) WITHOUT ROWID;
-- Pro desk Composite Signal Scores, one row per stock, written whenever a
-- desk report is built (page visits, the grid and the hourly scan). Feeds the
-- "Green right now" list of mid and large caps. WITHOUT ROWID so the primary
-- key is the only index (each index costs a row write per update).
CREATE TABLE IF NOT EXISTS desk_scores (
  ticker TEXT PRIMARY KEY,
  score INTEGER NOT NULL,
  tier TEXT NOT NULL,
  market_cap REAL,
  card TEXT NOT NULL,      -- the grid card JSON (cardOf)
  updated_at INTEGER NOT NULL
) WITHOUT ROWID;

-- Breakout watchlist, simulated money (migration 0015).
-- One row per run. The newest row is the current state (cash), and together
-- they are the value over time. seq is the lock: two runs that start from the
-- same state both try to insert the same seq, and the second one fails along
-- with every trade in its batch, so nothing is bought or sold twice.
CREATE TABLE IF NOT EXISTS paper_marks (
  seq INTEGER PRIMARY KEY,
  at INTEGER NOT NULL,        -- ms
  day TEXT NOT NULL,          -- New York date
  closing INTEGER NOT NULL DEFAULT 0, -- 1 when valued at the day's closing prices
  cash REAL NOT NULL,
  value REAL NOT NULL,        -- cash plus holdings
  spy REAL NOT NULL,          -- SPY price at the same moment
  build TEXT                  -- Breakout watch build last acted on
);

-- What it holds now.
CREATE TABLE IF NOT EXISTS paper_positions (
  ticker TEXT PRIMARY KEY,
  name TEXT,
  shares REAL NOT NULL,
  cost REAL NOT NULL,         -- dollars paid for the shares held
  opened_at INTEGER NOT NULL,
  last_px REAL NOT NULL,      -- last price used to value it
  close_px REAL,              -- last closing price, to spot unreported splits
  backing TEXT,               -- JSON: signal groups and feeds when last on the list
  misses INTEGER NOT NULL DEFAULT 0, -- list checks in a row it was missing from
  unsure_at INTEGER,          -- since when a feed outage has kept its status unknown
  why TEXT,                   -- why the list dropped it
  split_at INTEGER NOT NULL,  -- splits up to this moment (ms) are in the share count
  split_day TEXT              -- New York date splits were last checked
) WITHOUT ROWID;

-- The activity log. Only ever added to.
CREATE TABLE IF NOT EXISTS paper_trades (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at INTEGER NOT NULL,
  side TEXT NOT NULL,         -- buy, sell or split
  ticker TEXT NOT NULL,
  name TEXT,
  shares REAL NOT NULL,
  price REAL,
  amount REAL,                -- dollars moved
  gain REAL,                  -- sells: dollars made or lost
  gain_pct REAL,
  held_since INTEGER,         -- sells: when it was bought
  reason TEXT
);

-- Paper trading simulator (migration 0016).
-- One open account per user. `state` is the whole account as JSON (cash,
-- positions, open orders); `seq` is the lock: every change writes its log rows
-- under the next numbers, so of two requests that start from the same state the
-- second one fails as a whole and nothing is filled or paid twice.
CREATE TABLE IF NOT EXISTS sim_accounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  start_cash REAL NOT NULL,
  start_spy REAL,
  created_at INTEGER NOT NULL,
  closed_at INTEGER,
  closed_value REAL,
  seq INTEGER NOT NULL DEFAULT 0,
  state TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_sim_open_account ON sim_accounts (user_id) WHERE closed_at IS NULL;

-- The activity log. Only ever added to.
CREATE TABLE IF NOT EXISTS sim_events (
  account_id INTEGER NOT NULL,
  seq INTEGER NOT NULL,
  at INTEGER NOT NULL,
  kind TEXT NOT NULL,        -- placed, filled, cancelled, lapsed, worthless, settled, assigned, dividend, split
  ticker TEXT,
  text TEXT NOT NULL,
  qty REAL,
  price REAL,
  amount REAL,               -- change in cash
  gain REAL,                 -- closing trades: dollars made or lost
  order_id INTEGER,
  check_id INTEGER,
  PRIMARY KEY (account_id, seq)
) WITHOUT ROWID;

-- Every analysis that was run, whether or not the trade was completed, with
-- its three lights and (later) how the trade did at each time frame.
CREATE TABLE IF NOT EXISTS sim_checks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  at INTEGER NOT NULL,
  ticker TEXT NOT NULL,
  trade TEXT NOT NULL,
  report TEXT NOT NULL,
  decision TEXT,             -- placed, passed or NULL while undecided
  due_at INTEGER,            -- when the next light can be scored, NULL when done
  results TEXT
);
CREATE INDEX IF NOT EXISTS idx_sim_checks_user ON sim_checks (user_id, id);
CREATE INDEX IF NOT EXISTS idx_sim_checks_due ON sim_checks (due_at) WHERE due_at IS NOT NULL;

-- The simulator's own watchlist: a stock or one option contract.
CREATE TABLE IF NOT EXISTS sim_watch (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  item TEXT NOT NULL,        -- unique key of the stock or contract
  trade TEXT NOT NULL,
  lights TEXT,
  added_at INTEGER NOT NULL,
  px REAL,                   -- price when added
  spy REAL,
  last_px REAL,
  ended_at INTEGER,          -- option expired: last_px is final
  UNIQUE (user_id, item)
);

-- One row per user per trading day: account value and watchlist prices.
CREATE TABLE IF NOT EXISTS sim_days (
  user_id INTEGER NOT NULL,
  day TEXT NOT NULL,
  account_id INTEGER NOT NULL,
  value REAL NOT NULL,
  cash REAL NOT NULL,
  spy REAL,
  watch TEXT,                -- JSON: watch id -> price
  PRIMARY KEY (user_id, day)
) WITHOUT ROWID;

-- Market regime board forward log (src/regimelog.js, migration 0017): one row
-- per index and one CALL row per weekday, scored against the close on read.
CREATE TABLE IF NOT EXISTS regime_log (
  day TEXT NOT NULL,
  id TEXT NOT NULL,
  at INTEGER NOT NULL,
  data TEXT NOT NULL,
  PRIMARY KEY (day, id)
);
