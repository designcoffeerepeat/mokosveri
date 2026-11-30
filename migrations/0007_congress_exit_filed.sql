-- Date the follower would have sold each closed buy (the later of the sale's
-- and the buy's disclosure), so the scorecard's out of sample check can keep
-- only trades that were closed and public before its cutoff. Every row is
-- priced again once so the column fills in.
ALTER TABLE congress_tx ADD COLUMN exit_filed TEXT;
UPDATE congress_tx SET priced = 0;
