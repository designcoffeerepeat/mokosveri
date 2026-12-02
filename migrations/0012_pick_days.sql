-- Lasting winners. One row per stock per weekday it was on a pick list
-- ('breakout' for the home page Breakout watch, 'radar' for Under the radar),
-- so the site can tell names that keep qualifying day after day from one day
-- wonders. Written by every list build (src/winners.js logDays); a row is only
-- rewritten when the stock's score or grade changes that day, to keep D1 writes
-- low. WITHOUT ROWID so the primary key is the only index (one write per row).
CREATE TABLE IF NOT EXISTS pick_days (
  list TEXT NOT NULL,
  day TEXT NOT NULL,      -- New York date (weekdays only)
  ticker TEXT NOT NULL,
  score INTEGER,          -- latest setup or breakout score that day
  grade TEXT,             -- latest reliability grade that day
  price REAL,             -- price at that build
  name TEXT,
  PRIMARY KEY (list, day, ticker)
) WITHOUT ROWID;

-- Seed the last 100 days from the older list log (breakout_picks), which kept
-- only the first and last day of each run on the list. Every weekday inside a
-- run counts as a day on the list; only the first day has a score and price.
INSERT OR IGNORE INTO pick_days (list, day, ticker, score, grade, price)
WITH RECURSIVE d(list, ticker, day, last_day, score, grade, price) AS (
  SELECT list, ticker, first_day, last_day, score, grade, entry_px
  FROM breakout_picks
  WHERE last_day >= date('now', '-100 days') AND first_day <= last_day
  UNION ALL
  SELECT list, ticker, date(day, '+1 day'), last_day, NULL, grade, NULL
  FROM d WHERE day < last_day
)
SELECT list, day, ticker, score, grade, price FROM d WHERE strftime('%w', day) NOT IN ('0', '6');
