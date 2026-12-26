-- Paper trading simulator (src/sim/, page #/sim). Pretend money only.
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
