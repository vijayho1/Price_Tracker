-- ===========================================================================
-- PRICE TRACKER -- DATABASE SCHEMA
--
-- This file defines every table the application uses. It is the runnable
-- version of the ER diagram.
--
-- Run it with:   npm run db:setup
--
-- IMPORTANT: every table ends with ENGINE=InnoDB.
-- WAMP's MySQL defaults to the MyISAM engine, and MyISAM ACCEPTS foreign key
-- syntax but then SILENTLY IGNORES IT -- no error, no warning, the constraint
-- simply does not exist. Writing ENGINE=InnoDB explicitly guarantees that the
-- relationships below are actually enforced by the database.
--
-- NOTE ON MONEY: every price column is DECIMAL(20,8), never FLOAT or DOUBLE.
-- Floating point cannot store decimal fractions exactly (0.1 + 0.2 gives
-- 0.30000000000000004). This entire app is built on comparing prices, so a
-- stored price of 99999.99999999 instead of 100000.00 would mean an alert
-- silently never fires. DECIMAL stores exact digits. (20,8) = up to 20 total
-- digits with 8 after the decimal point, enough for coins priced at 0.00000042.
-- ===========================================================================

CREATE DATABASE IF NOT EXISTS price_tracker
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

USE price_tracker;

-- Tables are dropped in reverse dependency order: a table that is pointed AT
-- by a foreign key cannot be dropped while the pointing table still exists.
DROP TABLE IF EXISTS price_ticks;
DROP TABLE IF EXISTS alert_history;
DROP TABLE IF EXISTS alerts;
DROP TABLE IF EXISTS watchlist;
DROP TABLE IF EXISTS telegram_connections;
DROP TABLE IF EXISTS sessions;
DROP TABLE IF EXISTS assets;
DROP TABLE IF EXISTS users;


-- ---------------------------------------------------------------------------
-- USERS -- one row per registered person.
--
-- We never store the actual password. We store a hash of it, plus the random
-- "salt" that was mixed in before hashing. Even if this table leaked, the
-- real passwords could not be read back out of it.
-- ---------------------------------------------------------------------------
CREATE TABLE users (
  user_id        INT AUTO_INCREMENT PRIMARY KEY,
  name           VARCHAR(100)  NOT NULL,
  email          VARCHAR(255)  NOT NULL,
  password_hash  VARCHAR(255)  NOT NULL,
  password_salt  VARCHAR(255)  NOT NULL,
  created_at     DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,

  -- UNIQUE makes the database itself reject a duplicate signup, even if a bug
  -- in our code forgets to check. Constraints beat careful programming.
  UNIQUE KEY uq_users_email (email)
) ENGINE=InnoDB;


-- ---------------------------------------------------------------------------
-- ASSETS -- the coins this app supports (the top 10 by trading volume).
--
-- "symbol" is Binance's name for a trading pair, e.g. BTCUSDT means
-- "the price of Bitcoin measured in USDT (a dollar-equivalent coin)".
--
-- last_price / last_price_at are a deliberate convenience copy of the newest
-- value from price_ticks. The dashboard needs "current price of all 10 coins"
-- on every page load, and reading one column here is far simpler than finding
-- the newest row per asset in a table of thousands of ticks. The price worker
-- writes the tick and updates these two columns in the same operation, so the
-- two can never disagree.
-- ---------------------------------------------------------------------------
CREATE TABLE assets (
  asset_id       INT AUTO_INCREMENT PRIMARY KEY,
  symbol         VARCHAR(20)    NOT NULL,            -- 'BTCUSDT'
  name           VARCHAR(100)   NOT NULL,            -- 'Bitcoin'
  market         VARCHAR(20)    NOT NULL DEFAULT 'CRYPTO',
  currency       VARCHAR(10)    NOT NULL DEFAULT 'USDT',
  last_price     DECIMAL(20,8)  NULL,                -- NULL until first fetch
  last_price_at  DATETIME(3)    NULL,                -- used to detect stale data

  UNIQUE KEY uq_assets_symbol (symbol)
) ENGINE=InnoDB;


-- ---------------------------------------------------------------------------
-- SESSIONS -- who is currently logged in.
--
-- We are not using a session library. When someone logs in we create a row
-- here with a long random id, and send that id to the browser as a cookie.
-- The browser holds ONLY the id -- never the email, never the password.
-- On each request we look the id up here to find out who is asking.
--
-- ON DELETE CASCADE: delete a user and MySQL automatically deletes their
-- sessions. We do not have to remember to do it in code.
-- ---------------------------------------------------------------------------
CREATE TABLE sessions (
  session_id  CHAR(36)  PRIMARY KEY,      -- a UUID from crypto.randomUUID()
  user_id     INT       NOT NULL,
  created_at  DATETIME  NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at  DATETIME  NOT NULL,

  CONSTRAINT fk_sessions_user
    FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE,

  KEY idx_sessions_expiry (expires_at)    -- for clearing out expired sessions
) ENGINE=InnoDB;


-- ---------------------------------------------------------------------------
-- WATCHLIST -- coins a user wants on their dashboard.
--
-- The primary key is the PAIR of columns, not a new id. That means the same
-- user cannot add the same coin twice -- the database refuses it. This is a
-- "composite primary key", and it is the natural choice for a many-to-many
-- link table like this one.
-- ---------------------------------------------------------------------------
CREATE TABLE watchlist (
  user_id   INT       NOT NULL,
  asset_id  INT       NOT NULL,
  added_at  DATETIME  NOT NULL DEFAULT CURRENT_TIMESTAMP,

  PRIMARY KEY (user_id, asset_id),

  CONSTRAINT fk_watchlist_user
    FOREIGN KEY (user_id)  REFERENCES users(user_id)   ON DELETE CASCADE,
  CONSTRAINT fk_watchlist_asset
    FOREIGN KEY (asset_id) REFERENCES assets(asset_id) ON DELETE CASCADE
) ENGINE=InnoDB;


-- ---------------------------------------------------------------------------
-- ALERTS -- "tell me when BTC goes above $60,000".
--
-- WHY target_price IS ALWAYS AN ABSOLUTE PRICE
-- Users can ask for a percentage alert ("tell me if BTC rises 5%"), but we
-- do not store that as a percentage to be worked out later. At the moment the
-- alert is created we read the current price, calculate what 5% above it
-- actually is, and store that number in target_price.
--
-- The payoff: the alert engine only ever compares two numbers. There are
-- three condition types in the user interface, but only two comparisons in
-- the code. percent_change and baseline_price are kept purely so the
-- dashboard can display "+5% from $57,000" instead of a bare target.
-- ---------------------------------------------------------------------------
CREATE TABLE alerts (
  alert_id        INT AUTO_INCREMENT PRIMARY KEY,
  user_id         INT            NOT NULL,
  asset_id        INT            NOT NULL,

  condition_type  ENUM('CROSSES_ABOVE', 'CROSSES_BELOW', 'PERCENT_CHANGE')
                    NOT NULL,

  target_price    DECIMAL(20,8)  NOT NULL,   -- always absolute, always used
  percent_change  DECIMAL(8,4)   NULL,       -- display only, e.g. 5.0000
  baseline_price  DECIMAL(20,8)  NULL,       -- display only, price at creation

  status          ENUM('ACTIVE', 'TRIGGERED', 'INACTIVE')
                    NOT NULL DEFAULT 'ACTIVE',

  created_at      DATETIME       NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at      DATETIME       NOT NULL DEFAULT CURRENT_TIMESTAMP
                    ON UPDATE CURRENT_TIMESTAMP,

  CONSTRAINT fk_alerts_user
    FOREIGN KEY (user_id)  REFERENCES users(user_id)   ON DELETE CASCADE,
  CONSTRAINT fk_alerts_asset
    FOREIGN KEY (asset_id) REFERENCES assets(asset_id) ON DELETE CASCADE,

  -- The alert engine runs this exact lookup many times a minute, forever:
  --     WHERE status = 'ACTIVE' AND asset_id = ?
  -- Without this index MySQL would read every row of the table each time.
  KEY idx_alerts_active_by_asset (status, asset_id),

  -- The dashboard lists one user's alerts newest-first.
  KEY idx_alerts_by_user (user_id, created_at)
) ENGINE=InnoDB;


-- ---------------------------------------------------------------------------
-- ALERT_HISTORY -- a permanent record of every alert that actually fired.
--
-- notification_status tracks the Telegram message separately from the trigger
-- itself, because an alert can correctly fire while the message fails to send
-- (phone offline, user blocked the bot, Telegram briefly down).
--
--   PENDING   = trigger recorded, message not sent yet
--   SENT      = delivered
--   FAILED    = send failed, will be retried
--   ABANDONED = failed too many times, we have given up
--
-- Writing the row as PENDING *before* sending means that if the server
-- crashes mid-send, the record of the trigger still survives the restart.
-- ---------------------------------------------------------------------------
CREATE TABLE alert_history (
  history_id           INT AUTO_INCREMENT PRIMARY KEY,
  alert_id             INT            NOT NULL,
  triggered_price      DECIMAL(20,8)  NOT NULL,
  triggered_at         DATETIME(3)    NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

  notification_status  ENUM('PENDING', 'SENT', 'FAILED', 'ABANDONED')
                         NOT NULL DEFAULT 'PENDING',
  attempts             INT            NOT NULL DEFAULT 0,
  last_attempt_at      DATETIME       NULL,

  CONSTRAINT fk_history_alert
    FOREIGN KEY (alert_id) REFERENCES alerts(alert_id) ON DELETE CASCADE,

  -- Used by the retry sweep: "find messages still waiting to be sent".
  KEY idx_history_pending (notification_status, attempts)
) ENGINE=InnoDB;


-- ---------------------------------------------------------------------------
-- TELEGRAM_CONNECTIONS -- links a user account to their Telegram chat.
--
-- How linking works: the user clicks "Connect Telegram" and we generate a
-- random link_token. They send that token to our bot. The bot receives the
-- message along with Telegram's own chat_id, we match the token to this row,
-- and store the chat_id. From then on we can message that person.
--
-- UNIQUE on user_id enforces one-to-one: a user cannot connect two Telegrams.
-- ---------------------------------------------------------------------------
CREATE TABLE telegram_connections (
  connection_id  INT AUTO_INCREMENT PRIMARY KEY,
  user_id        INT          NOT NULL,
  chat_id        VARCHAR(50)  NULL,     -- NULL until the user completes linking
  link_token     VARCHAR(36)  NULL,     -- the one-time code they send the bot
  connected_at   DATETIME     NULL,
  created_at     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT fk_telegram_user
    FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE,

  UNIQUE KEY uq_telegram_user  (user_id),
  UNIQUE KEY uq_telegram_token (link_token)
) ENGINE=InnoDB;


-- ---------------------------------------------------------------------------
-- PRICE_TICKS -- a short rolling history of prices.
--
-- The worker fetches prices every second and stores them here. Once a minute
-- the evaluator walks through these rows in order, comparing each price to the
-- one before it, so a crossing that happened and reversed within the minute is
-- still detected.
--
-- Rows older than TICK_RETENTION_MINUTES are deleted continuously, so this
-- table stays small -- roughly 10 coins x 60 seconds x 2 minutes = 1,200 rows.
--
-- DATETIME(3) stores milliseconds. Plain DATETIME only stores whole seconds,
-- and at one fetch per second that would produce ties with no reliable order.
-- ---------------------------------------------------------------------------
CREATE TABLE price_ticks (
  tick_id     BIGINT AUTO_INCREMENT PRIMARY KEY,
  asset_id    INT            NOT NULL,
  price       DECIMAL(20,8)  NOT NULL,
  fetched_at  DATETIME(3)    NOT NULL,

  CONSTRAINT fk_ticks_asset
    FOREIGN KEY (asset_id) REFERENCES assets(asset_id) ON DELETE CASCADE,

  -- The evaluator reads "all ticks for asset X, in time order".
  KEY idx_ticks_asset_time (asset_id, fetched_at),
  -- The cleanup deletes "everything older than X".
  KEY idx_ticks_time (fetched_at)
) ENGINE=InnoDB;
