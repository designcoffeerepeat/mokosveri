-- Past add dates for watchlist tickers. When a ticker is removed from a list,
-- or its Added date is changed, the date it had (and the price then) is kept
-- here so it can be put back later, for example after removing a ticker by
-- mistake and adding it again. Recorded from this migration on; removals made
-- before it left no trace. WITHOUT ROWID so the primary key is the only index.
CREATE TABLE IF NOT EXISTS watchlist_past_adds (
  list_id INTEGER NOT NULL,
  ticker TEXT NOT NULL,
  added_at INTEGER NOT NULL,
  added_price REAL,
  removed_at INTEGER NOT NULL, -- when it stopped being the Added date
  why TEXT,                    -- 'removed' (ticker taken off the list) or 'changed' (date replaced)
  PRIMARY KEY (list_id, ticker, added_at)
) WITHOUT ROWID;
