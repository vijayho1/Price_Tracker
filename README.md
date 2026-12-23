# Price Tracker

A crypto price tracker and alert web app. It fetches live prices for 10 coins from Binance, displays them in a web UI, stores coins and alerts in MySQL, and lets you create price alerts like *"tell me when Bitcoin goes above $60,000"*.

The server checks prices every few seconds in the background. When an alert's target is reached, it marks the alert as `TRIGGERED` in MySQL and prints it in the terminal:

```text
============================================================
  *** PRICE ALERT #1 TRIGGERED ***

  Coin:      Bitcoin (BTCUSDT)
  Condition: price ABOVE $60,000
  Price now: $60,012.5
  Time:      29/11/2026, 6:07:40 pm
============================================================
```

## Built With

| Part     | Tool                                |
|----------|-------------------------------------|
| Frontend | HTML, CSS, JavaScript               |
| Backend  | Node.js + Express                   |
| Database | MySQL (WAMP)                        |
| Prices   | Binance public API (no key needed)  |
| Testing  | Python + Selenium WebDriver (Chrome)|

## Folder Structure

```text
Price_Tracker-main/
├── backend/
│   ├── db.js                # Shared MySQL connection pool (local + Aiven SSL)
│   ├── schema.sql           # Database tables (8 tables) and 10 seed coins
│   ├── server.ts            # Single-file TypeScript server (API, checker, Telegram)
│   └── setup.js             # Runs schema.sql (npm run db:setup)
├── frontend/
│   ├── css/
│   │   ├── chart.css        # Styles for TradingView-style chart & range overlay
│   │   ├── set-alert.css    # Styles for Set Alerts and tables
│   │   └── style.css        # Shared, auth & home page styles
│   ├── js/
│   │   ├── alerts.js        # Live price polling, symbol search, alert CRUD
│   │   ├── auth.js          # Login and register form handlers
│   │   ├── chart.js         # TradingView Lightweight Charts + click/range alerts
│   │   ├── common.js        # Shared API/DOM helpers & navbar auth state
│   │   ├── history.js       # Triggered alert history table
│   │   ├── main.js          # Navbar info dialog handlers (ABOUT / BLOGS)
│   │   ├── markets.js       # All coins with live prices & watchlist toggle
│   │   ├── telegram.js      # Per-user Telegram deep-link connection page
│   │   └── watchlist.js     # User's saved watchlist table
│   ├── asset.html           # Asset page placeholder (currently empty)
│   ├── bg.png               # Home page background image
│   ├── chart.html           # Interactive TradingView-style chart & alert page
│   ├── history.html         # Triggered alert history page
│   ├── index.html           # Home landing page
│   ├── login.html           # User login page
│   ├── markets.html         # Live markets & watchlist add/remove page
│   ├── piggy.png            # Decorative graphic for app pages
│   ├── register.html        # User registration page
│   ├── set-alert.html       # Main alert creation & management page
│   ├── telegram.html        # Per-user Telegram linking page
│   └── watchlist.html       # Personal watchlist page
├── tests/
│   ├── requirements.txt     # Python dependencies for Selenium tests
│   └── test_price_tracker.py # 8 simple end-to-end Selenium browser tests
├── .vscode/
│   └── settings.json        # VS Code workspace settings
├── .env                     # Local config (gitignored; copied from .env.example)
├── .env.example             # Example environment variables
├── .gitignore
├── package.json             # Node scripts & dependencies
├── package-lock.json
├── README.md                # Project documentation (this file)
└── SELENIUM.md              # Dedicated guide: how Selenium works & how to run tests
```

## How to Run

### Prerequisites

- **Node.js 22.18+ / 24+** (runs `backend/server.ts` directly with `--env-file` and built-in `fetch`)
- **MySQL** running (for example, WAMP Server)
- **Internet access** (to fetch live prices from Binance's public API)
- **Python 3.10+ & Google Chrome** (only required for running Selenium tests)

### Step-by-Step Setup

1. **Open the project folder** in your terminal (or open `Price_Tracker-main` directly in VS Code via `File -> Open Folder...`).

2. **Install Node.js dependencies:**
   ```bash
   npm install
   ```

3. **Configure environment variables:**
   - Copy `.env.example` to `.env` (already present locally if cloned/configured).
   - Default values work with WAMP MySQL (`root`, empty password, port `3306`):
     ```env
     PORT=3000
     DB_HOST=127.0.0.1
     DB_PORT=3306
     DB_USER=root
     DB_PASSWORD=
     DB_NAME=price_tracker
     CHECK_EVERY_SECONDS=5
     ```

4. **Create the database tables and seed the 10 coins:**
   ```bash
   npm run db:setup
   ```
   > **Warning:** `schema.sql` drops and recreates all 8 tables, so existing rows are cleared when you run `db:setup`.

5. **Start the server:**
   ```bash
   npm run dev          # auto-restarts on file changes
   ```
   Or without watch mode:
   ```bash
   npm start
   ```

6. **Open the app in your browser:**
   ```text
   http://localhost:3000/index.html
   http://localhost:3000/set-alert.html
   ```

> **Tip (Port 3000 already in use):** If another app is already listening on port `3000`, change `PORT=3001` in `.env` or override it for one session:
> ```powershell
> $env:PORT = "3001"; npm start
> ```

> **Note (Older WAMP MySQL 5.0):** `backend/schema.sql` uses `TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP` for `alerts.created_at` so it works on both older WAMP MySQL 5.0 installations and modern MySQL 8.0.

## API Endpoints

Open the `GET` endpoints in your browser or test all routes with Postman / Thunder Client:

| Method   | Endpoint                                    | Auth     | Description                                       |
|----------|---------------------------------------------|----------|---------------------------------------------------|
| `POST`   | `/api/register`                             | No       | Register a new account (`name`, `email`, `password`) |
| `POST`   | `/api/login`                                | No       | Sign in and set session cookie (`email`, `password`) |
| `POST`   | `/api/logout`                               | Yes      | Sign out and delete current session               |
| `GET`    | `/api/me`                                   | Optional | Return current login status and user              |
| `GET`    | `/api/assets`                               | No       | All 10 coins with their latest live prices        |
| `GET`    | `/api/assets/:symbol`                       | No       | Single coin details (e.g. `BTCUSDT`)              |
| `GET`    | `/api/assets/:symbol/chart?range=1W`        | No       | Candlestick data (`1D`, `1W`, `1M`, `1Y`)         |
| `GET`    | `/api/watchlist`                            | Yes      | Current user's watched coins                      |
| `POST`   | `/api/watchlist`                            | Yes      | Add a coin to watchlist (`{ symbol }`)            |
| `DELETE` | `/api/watchlist/:symbol`                    | Yes      | Remove a coin from watchlist                      |
| `GET`    | `/api/alerts`                               | Yes      | Current user's saved alerts                       |
| `POST`   | `/api/alerts`                               | Yes      | Create an alert (`conditionType` or `direction`)  |
| `PATCH`  | `/api/alerts/:id`                           | Yes      | Toggle alert status (`ACTIVE` / `INACTIVE`)       |
| `DELETE` | `/api/alerts/:id`                           | Yes      | Delete one of your alerts by ID                   |
| `GET`    | `/api/history`                              | Yes      | Triggered alert history & notification status     |
| `GET`    | `/api/telegram/status`                      | Yes      | Current user's Telegram connection status         |
| `POST`   | `/api/telegram/connect`                     | Yes      | Generate a personal `t.me` deep link to connect   |
| `POST`   | `/api/telegram/check`                       | Yes      | Check Telegram for the user's `/start` message    |
| `DELETE` | `/api/telegram/disconnect`                  | Yes      | Unlink current user's Telegram account            |
| `POST`   | `/api/telegram/test`                        | Optional | Send a test message to user's chat (or fallback)  |

**Create an alert** (`POST http://localhost:3000/api/alerts`):

```json
{ "symbol": "BTCUSDT", "conditionType": "CROSSES_ABOVE", "targetPrice": 60000 }
```

Or a percentage-move alert:

```json
{ "symbol": "BTCUSDT", "conditionType": "PERCENT_CHANGE", "percentChange": 5 }
```

- Legacy `{ "symbol": "BTCUSDT", "direction": "ABOVE", "targetPrice": 60000 }` is also accepted.
- For `CROSSES_ABOVE` / `CROSSES_BELOW`, the server rejects targets that are already reached (returns HTTP `400`).

**Delete an alert:**

```text
DELETE http://localhost:3000/api/alerts/1
```

## Telegram Alerts (Optional, Per-User Linking)

Each user can link their own Telegram account from the **TELEGRAM** page (`telegram.html`) — no manual `chat_id` lookup needed.

1. *(Host / one-time)* Message **`@BotFather`** on Telegram, send `/newbot`, and put the token in `.env`:
   ```env
   TELEGRAM_BOT_TOKEN=your_bot_token_here
   # Optional fallback chat ID (only for unlinked users or `npm run telegram:test`)
   TELEGRAM_CHAT_ID=
   ```
   *(Share the bot token privately with your team — never commit `.env` to GitHub.)*
2. Start the server (`npm start`). You'll see `Telegram alerts: ENABLED (per-user linking)`.
3. Log in to the web app, open **`TELEGRAM`** in the navbar, and click **Connect Telegram**.
4. Click **Open in Telegram** and tap **Start** — the page detects it automatically and saves your personal `chat_id` in MySQL.
5. Every alert you create will now be sent straight to **your** Telegram chat and logged as `SENT` on **`HISTORY`**.

*(If `TELEGRAM_BOT_TOKEN` is left empty in `.env`, Price Tracker skips Telegram cleanly and keeps terminal-only alerts.)*

## Database

- **`users`** — accounts with salted `scrypt` password hashes: `user_id`, `name`, `email`, `password_hash`, `password_salt`, `created_at`
- **`sessions`** — 24-hour login sessions: `session_id`, `user_id`, `created_at`, `expires_at`
- **`assets`** — one row per coin: `asset_id`, `symbol`, `name`, `market`, `currency`, `last_price`, `last_price_at`
- **`watchlist`** — many-to-many join between `users` and `assets`: `user_id`, `asset_id`, `added_at`
- **`telegram_connections`** — one-to-one link between a user and their Telegram chat: `connection_id`, `user_id`, `chat_id`, `telegram_user`, `link_token`, `connected_at`, `created_at`
- **`alerts`** — per-user alerts: `alert_id`, `user_id`, `asset_id`, `condition_type` (`CROSSES_ABOVE` / `CROSSES_BELOW` / `PERCENT_CHANGE`), `target_price`, `percent_change`, `baseline_price`, `status` (`ACTIVE` / `TRIGGERED` / `INACTIVE`), `created_at`, `triggered_price`, `triggered_at`
- **`alert_history`** — triggered alert log and Telegram delivery status: `history_id`, `alert_id`, `triggered_price`, `triggered_at`, `notification_status`, `attempts`, `last_attempt_at`
- **`price_ticks`** — short rolling history of fetched prices: `tick_id`, `asset_id`, `price`, `fetched_at`

---

## Deploy Online (Render + Aiven MySQL)

This repo includes a [`render.yaml`](./render.yaml) blueprint and SSL-ready MySQL config (`DB_SSL=true`) so the full app runs online.

### 1. Create a free MySQL database on Aiven
1. Go to [aiven.io](https://aiven.io) → **Create Service** → **MySQL** (Free plan).
2. Copy your connection values from the **Overview** tab:
   - `Host` → `DB_HOST`
   - `Port` → `DB_PORT`
   - `User` → `DB_USER` (usually `avnadmin`)
   - `Password` → `DB_PASSWORD`
   - `Database name` → `DB_NAME` (usually `defaultdb`)

### 2. Deploy the web app on Render
1. Go to [render.com](https://render.com) → **New** → **Blueprint** and select `vijayho1/Price_Tracker`.
   *(Or create a **New Web Service** with Build Command `npm install`, Start Command `npm run start:prod`, and Health Check Path `/health`.)*
2. Fill in the environment variables:
   - `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME` (from Aiven)
   - `DB_SSL` = `true`
   - `NODE_ENV` = `production`
   - `CHECK_EVERY_SECONDS` = `5`
   - `TELEGRAM_BOT_TOKEN` = your bot token *(optional; leave `TELEGRAM_CHAT_ID` empty so each user links their own account on `/telegram.html`)*
3. Wait for the deploy to finish.

### 3. Initialize the Aiven tables (one-time)
Open your Render service **Shell** tab (or run locally with those env vars set) and run:
```bash
npm run db:setup:prod
```
*(Safe with Aiven's `defaultdb` — `setup.js` automatically targets `DB_NAME` when it differs from `price_tracker`.)*

> **Note (Render free tier):** Free web services spin down after ~15 minutes of inactivity, so background price checks and Telegram alerts only run while the service is awake.

---

## Selenium End-to-End Testing

This project includes an automated **8-test Selenium WebDriver suite** (`tests/test_price_tracker.py`, under 200 lines) that opens Google Chrome, interacts with the live web app like a real user, verifies MySQL persistence, and cleans up after itself.

> For a complete beginner-friendly explanation of how Selenium works, architecture diagrams, locators, waits, troubleshooting, and how to write new tests, read the dedicated guide: **[SELENIUM.md](./SELENIUM.md)**.

> **Note:** `set-alert.html` now requires logging in first, so update `tests/test_price_tracker.py` to register/log in before running alert tests against the updated schema.

### Quick Start

1. **Install Python Selenium dependency** (one-time):
   ```bash
   pip install -r tests/requirements.txt
   ```

2. **Make sure the Price Tracker server is running** in one terminal:
   ```bash
   npm start
   ```

3. **Run the Selenium test suite** in a second terminal:
   ```bash
   npm run test:selenium
   ```
   Or run silently without opening a visible browser window:
   ```bash
   npm run test:selenium:headless
   ```
   Or target a different port/URL:
   ```bash
   python tests/test_price_tracker.py --url http://localhost:3001 --headless
   ```

### What the 8 Tests Verify

| # | Test Case                          | What It Checks                                              |
|---|------------------------------------|-------------------------------------------------------------|
| 1 | Home page loads                    | Page title is `Set Market Alerts` and CTA button is visible |
| 2 | ABOUT popup alert works            | Clicking `ABOUT` opens JS alert popup and accepts it        |
| 3 | Navigate to Set Alerts page        | Clicking `Set Alerts` button loads `set-alert.html`         |
| 4 | Live crypto price loads            | Waits for a real formatted `$` price from Binance API       |
| 5 | Search & select Ethereum           | Searches `"eth"`, clicks `ETHUSDT`, checks name updates     |
| 6 | ABOVE / BELOW toggle works         | Checks `active` class switches between both buttons         |
| 7 | Form validation (empty & `$1`)     | Empty price error + backend `"already above"` error         |
| 8 | Create, reload & delete alert      | Saves BTC `+25%` alert, refreshes (MySQL check), deletes it |
