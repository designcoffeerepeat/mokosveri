-- priceTrades looks up tickers with unpriced trades every run. Without this
-- index that is a full scan of congress_tx (tens of thousands of rows read per
-- run), which helped exhaust D1's free 5 million daily row reads.
CREATE INDEX IF NOT EXISTS idx_ctx_unpriced ON congress_tx(priced, ticker);
