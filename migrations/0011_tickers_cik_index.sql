-- Insider buying looks up each issuer's listed tickers by CIK (the buzz list,
-- /api/insiders and every Form 4 ingest run). With no index on cik each lookup
-- scanned the whole tickers table (~10k rows), once per issuer.
CREATE INDEX IF NOT EXISTS idx_tickers_cik ON tickers(cik);
