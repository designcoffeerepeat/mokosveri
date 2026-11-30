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
  sameday INTEGER NOT NULL DEFAULT 0 -- the sale that closed it was disclosed the same day as the buy
);
CREATE INDEX IF NOT EXISTS idx_ctx_ticker ON congress_tx(ticker, priced);
CREATE INDEX IF NOT EXISTS idx_ctx_member ON congress_tx(type, tx_date, mkey);

-- Latest close per ticker (status 'nodata' when Yahoo has no history, e.g. delisted).
CREATE TABLE IF NOT EXISTS congress_px (
  ticker TEXT PRIMARY KEY,
  last REAL,
  updated INTEGER NOT NULL,
  status TEXT NOT NULL
);
