-- Breakout watchlist: a pretend $10,000 that buys what Breakout watch adds and
-- sells what it removes (src/paper.js). Simulated only, no real orders.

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
