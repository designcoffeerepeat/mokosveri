-- Market regime board forward log (src/regimelog.js). Every weekday at about
-- 10:45 AM New York time the board is read on the server: one row per index
-- (SPY, QQQ, SPX) with its regime and levels, then one CALL row with the
-- agreement and the traffic light for ES and NQ. Scored against the day's
-- close on read, so the record fills in with real prices.
CREATE TABLE IF NOT EXISTS regime_log (
  day TEXT NOT NULL,
  id TEXT NOT NULL,
  at INTEGER NOT NULL,
  data TEXT NOT NULL,
  PRIMARY KEY (day, id)
);
