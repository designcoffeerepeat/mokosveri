-- The track record table now holds picks from more than one list: 'breakout'
-- (home page Breakout watch) and 'radar' (Under the radar page).
ALTER TABLE breakout_picks ADD COLUMN list TEXT NOT NULL DEFAULT 'breakout';
CREATE INDEX IF NOT EXISTS idx_bo_list ON breakout_picks(list, ticker, last_day);
