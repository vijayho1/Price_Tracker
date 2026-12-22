-- ===========================================================================
-- PRICE TRACKER -- DATABASE
--
-- Tables:
--   users                 -> user accounts (salted scrypt password hash)
--   assets                -> the coins we track, and their latest price
--   sessions              -> active login sessions (24h expiry)
--   watchlist             -> many-to-many between users and assets
--   telegram_connections  -> per-user linked Telegram chat (one-to-one)
--   alerts                -> per-user price alerts (ABOVE, BELOW, or PERCENT_CHANGE)
--   alert_history         -> log of triggered alerts and Telegram delivery status
--   price_ticks           -> recent prices per coin (short rolling window)
--
-- Run it with:   npm run db:setup
-- WARNING: this deletes the old tables and all their data first.
-- ===========================================================================

CREATE DATABASE IF NOT EXISTS price_tracker;
USE price_tracker;

-- Drop child tables before the tables they reference.
DROP TABLE IF EXISTS price_ticks;
DROP TABLE IF EXISTS alert_history;
DROP TABLE IF EXISTS alerts;
DROP TABLE IF EXISTS watchlist;
DROP TABLE IF EXISTS telegram_connections;
DROP TABLE IF EXISTS sessions;
DROP TABLE IF EXISTS assets;
DROP TABLE IF EXISTS users;


-- ---------------------------------------------------------------------------
-- USERS -- people with accounts. Only a salted scrypt hash is stored.
-- ---------------------------------------------------------------------------
CREATE TABLE users (
  user_id        INT AUTO_INCREMENT PRIMARY KEY,
  name           VARCHAR(100)  NOT NULL,
  email          VARCHAR(255)  NOT NULL UNIQUE,
  password_hash  VARCHAR(255)  NOT NULL,
  password_salt  VARCHAR(255)  NOT NULL,
  created_at     TIMESTAMP     NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB;


-- ---------------------------------------------------------------------------
-- ASSETS -- one row per coin.
-- ---------------------------------------------------------------------------
CREATE TABLE assets (
  asset_id       INT AUTO_INCREMENT PRIMARY KEY,
  symbol         VARCHAR(20)    NOT NULL UNIQUE,
  name           VARCHAR(100)   NOT NULL,
  market         VARCHAR(20)    NOT NULL DEFAULT 'CRYPTO',
  currency       VARCHAR(10)    NOT NULL DEFAULT 'USDT',
  last_price     DECIMAL(20,8)  NULL,
  last_price_at  DATETIME       NULL
) ENGINE=InnoDB;


-- ---------------------------------------------------------------------------
-- SESSIONS -- who is currently logged in.
-- ---------------------------------------------------------------------------
CREATE TABLE sessions (
  session_id  CHAR(36)   PRIMARY KEY,
  user_id     INT        NOT NULL,
  created_at  TIMESTAMP  NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at  DATETIME   NOT NULL,

  FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE
) ENGINE=InnoDB;


-- ---------------------------------------------------------------------------
-- WATCHLIST -- many-to-many between users and assets.
-- ---------------------------------------------------------------------------
CREATE TABLE watchlist (
  user_id   INT        NOT NULL,
  asset_id  INT        NOT NULL,
  added_at  TIMESTAMP  NOT NULL DEFAULT CURRENT_TIMESTAMP,

  PRIMARY KEY (user_id, asset_id),
  FOREIGN KEY (user_id)  REFERENCES users(user_id)   ON DELETE CASCADE,
  FOREIGN KEY (asset_id) REFERENCES assets(asset_id) ON DELETE CASCADE
) ENGINE=InnoDB;


-- ---------------------------------------------------------------------------
-- TELEGRAM_CONNECTIONS -- one Telegram chat per user (UNIQUE user_id).
-- ---------------------------------------------------------------------------
CREATE TABLE telegram_connections (
  connection_id  INT AUTO_INCREMENT PRIMARY KEY,
  user_id        INT           NOT NULL UNIQUE,
  chat_id        VARCHAR(50)   NULL,
  telegram_user  VARCHAR(100)  NULL,
  link_token     VARCHAR(36)   NULL UNIQUE,
  connected_at   DATETIME      NULL,
  created_at     TIMESTAMP     NOT NULL DEFAULT CURRENT_TIMESTAMP,

  FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE
) ENGINE=InnoDB;


-- ---------------------------------------------------------------------------
-- ALERTS -- one row per price alert, belonging to a user.
-- ---------------------------------------------------------------------------
CREATE TABLE alerts (
  alert_id         INT AUTO_INCREMENT PRIMARY KEY,
  user_id          INT            NOT NULL,
  asset_id         INT            NOT NULL,
  condition_type   ENUM('CROSSES_ABOVE', 'CROSSES_BELOW', 'PERCENT_CHANGE') NOT NULL,
  target_price     DECIMAL(20,8)  NOT NULL,
  percent_change   DECIMAL(8,4)   NULL,
  baseline_price   DECIMAL(20,8)  NULL,
  status           ENUM('ACTIVE', 'TRIGGERED', 'INACTIVE') NOT NULL DEFAULT 'ACTIVE',
  created_at       TIMESTAMP      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  triggered_price  DECIMAL(20,8)  NULL,
  triggered_at     DATETIME       NULL,

  FOREIGN KEY (user_id)  REFERENCES users(user_id)   ON DELETE CASCADE,
  FOREIGN KEY (asset_id) REFERENCES assets(asset_id) ON DELETE CASCADE
) ENGINE=InnoDB;


-- ---------------------------------------------------------------------------
-- ALERT_HISTORY -- one row each time an alert fires.
-- ---------------------------------------------------------------------------
CREATE TABLE alert_history (
  history_id           INT AUTO_INCREMENT PRIMARY KEY,
  alert_id             INT            NOT NULL,
  triggered_price      DECIMAL(20,8)  NOT NULL,
  triggered_at         TIMESTAMP      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  notification_status  ENUM('PENDING', 'SENT', 'FAILED', 'ABANDONED') NOT NULL DEFAULT 'PENDING',
  attempts             INT            NOT NULL DEFAULT 0,
  last_attempt_at      DATETIME       NULL,

  FOREIGN KEY (alert_id) REFERENCES alerts(alert_id) ON DELETE CASCADE
) ENGINE=InnoDB;


-- ---------------------------------------------------------------------------
-- PRICE_TICKS -- recent prices of each coin (pruned automatically).
-- ---------------------------------------------------------------------------
CREATE TABLE price_ticks (
  tick_id     BIGINT AUTO_INCREMENT PRIMARY KEY,
  asset_id    INT            NOT NULL,
  price       DECIMAL(20,8)  NOT NULL,
  fetched_at  DATETIME       NOT NULL,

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
