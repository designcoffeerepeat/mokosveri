-- Breakout watch track record. One row per stretch a stock spends on the list
-- (a "spell"): it opens the day the stock first makes the list and stays open
-- while the stock keeps reappearing. Each spell is later scored on what the
-- stock did 5 and 20 trading days after it was first picked, against SPY over
-- the same days. See src/botrack.js.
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
  done INTEGER NOT NULL DEFAULT 0   -- 1 once the 20 day result is in (or no data)
);
CREATE INDEX IF NOT EXISTS idx_bo_ticker ON breakout_picks(ticker, last_day);
CREATE INDEX IF NOT EXISTS idx_bo_open ON breakout_picks(done, first_day);
