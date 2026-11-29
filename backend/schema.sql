-- ===========================================================================
-- PRICE TRACKER -- DATABASE
--
-- Two tables:
--   assets  -> the coins we track, and their latest price
--   alerts  -> "tell me when Bitcoin goes ABOVE 60000"
--
-- Run it with:   npm run db:setup
-- WARNING: this deletes the old tables and all their data first.
-- ===========================================================================

CREATE DATABASE IF NOT EXISTS price_tracker;
USE price_tracker;

-- alerts points at assets, so it has to be dropped first.
DROP TABLE IF EXISTS alerts;
DROP TABLE IF EXISTS assets;


-- ---------------------------------------------------------------------------
-- ASSETS -- one row per coin.
--
-- "symbol" is Binance's name for the coin, e.g. BTCUSDT = Bitcoin priced in
-- USDT (a coin that is always worth about 1 US dollar).
--
-- Prices use DECIMAL instead of FLOAT, because FLOAT cannot store decimals
-- exactly (0.1 + 0.2 = 0.30000000000000004).
-- ---------------------------------------------------------------------------
CREATE TABLE assets (
  asset_id       INT AUTO_INCREMENT PRIMARY KEY,
  symbol         VARCHAR(20)   NOT NULL UNIQUE,
  name           VARCHAR(100)  NOT NULL,
  last_price     DECIMAL(20,8) NULL,        -- empty until the first fetch
  last_price_at  DATETIME      NULL
) ENGINE=InnoDB;


-- ---------------------------------------------------------------------------
-- ALERTS -- one row per price alert.
--
-- direction = 'ABOVE'  -> fire when price goes up to target_price or higher
-- direction = 'BELOW'  -> fire when price goes down to target_price or lower
--
-- Once an alert fires, status becomes 'TRIGGERED' and we save the price and
-- time it fired at, so it never fires twice.
-- ---------------------------------------------------------------------------
CREATE TABLE alerts (
  alert_id         INT AUTO_INCREMENT PRIMARY KEY,
  asset_id         INT            NOT NULL,
  direction        ENUM('ABOVE', 'BELOW')        NOT NULL,
  target_price     DECIMAL(20,8)  NOT NULL,
  status           ENUM('ACTIVE', 'TRIGGERED')   NOT NULL DEFAULT 'ACTIVE',
  created_at       DATETIME       NOT NULL DEFAULT CURRENT_TIMESTAMP,
  triggered_price  DECIMAL(20,8)  NULL,
  triggered_at     DATETIME       NULL,

  FOREIGN KEY (asset_id) REFERENCES assets(asset_id) ON DELETE CASCADE
) ENGINE=InnoDB;


-- ---------------------------------------------------------------------------
-- The 10 coins this app supports.
-- ---------------------------------------------------------------------------
INSERT INTO assets (symbol, name) VALUES
  ('BTCUSDT',  'Bitcoin'),
  ('ETHUSDT',  'Ethereum'),
  ('SOLUSDT',  'Solana'),
  ('ZECUSDT',  'Zcash'),
  ('WLFIUSDT', 'World Liberty Financial'),
  ('XRPUSDT',  'XRP'),
  ('BNBUSDT',  'BNB'),
  ('NEARUSDT', 'NEAR Protocol'),
  ('HYPEUSDT', 'Hyperliquid'),
  ('TRXUSDT',  'TRON');
