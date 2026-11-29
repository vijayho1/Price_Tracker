-- ===========================================================================
-- SEED DATA -- the coins this app supports.
--
-- These are the 10 highest-volume USDT trading pairs on Binance, checked on
-- 2026-11-29. Stablecoins (coins deliberately pinned to $1) were excluded:
-- they have huge trading volume but their price never moves, which makes them
-- useless for a price-alert app.
--
-- This list answers a question the original project plan never did: "who puts
-- rows in the assets table?" The answer is this file. Binance lists thousands
-- of pairs, but a student project does not need them -- ten real, actively
-- moving coins is plenty, and it makes asset search a fast local database
-- query instead of an API call.
--
-- ON DUPLICATE KEY UPDATE means running this file twice is harmless: the
-- second run refreshes the names instead of failing on the UNIQUE symbol.
-- ===========================================================================

USE price_tracker;

INSERT INTO assets (symbol, name, market, currency) VALUES
  ('BTCUSDT',  'Bitcoin',                 'CRYPTO', 'USDT'),
  ('ETHUSDT',  'Ethereum',                'CRYPTO', 'USDT'),
  ('SOLUSDT',  'Solana',                  'CRYPTO', 'USDT'),
  ('ZECUSDT',  'Zcash',                   'CRYPTO', 'USDT'),
  ('WLFIUSDT', 'World Liberty Financial', 'CRYPTO', 'USDT'),
  ('XRPUSDT',  'XRP',                     'CRYPTO', 'USDT'),
  ('BNBUSDT',  'BNB',                     'CRYPTO', 'USDT'),
  ('NEARUSDT', 'NEAR Protocol',           'CRYPTO', 'USDT'),
  ('HYPEUSDT', 'Hyperliquid',             'CRYPTO', 'USDT'),
  ('TRXUSDT',  'TRON',                    'CRYPTO', 'USDT')
ON DUPLICATE KEY UPDATE
  name     = VALUES(name),
  market   = VALUES(market),
  currency = VALUES(currency);
