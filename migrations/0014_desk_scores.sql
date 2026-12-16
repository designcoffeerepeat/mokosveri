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
