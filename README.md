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
│   ├── binance.js           # Fetches live prices and chart data from Binance
│   ├── db.js                # MySQL connection pool
│   ├── priceChecker.js      # Background loop checking prices & triggering alerts
│   ├── schema.sql           # Database tables (assets, alerts) and 10 seed coins
│   ├── server.js            # Express server, static frontend & API routes
│   ├── setup.js             # Runs schema.sql (npm run db:setup)
│   └── telegram.js          # Optional Telegram Bot API notifications
├── frontend/
│   ├── css/
│   │   ├── set-alert.css    # Styles for Set Alerts page
│   │   └── style.css        # Shared & home page styles
│   ├── js/
│   │   ├── alerts.js        # Live price polling, symbol search, alert CRUD
│   │   └── main.js          # Navbar info dialog handlers (ABOUT / BLOGS)
│   ├── asset.html           # Asset page placeholder (currently empty)
│   ├── bg.png               # Home page background image
│   ├── index.html           # Home landing page
│   ├── piggy.png            # Decorative graphic for Set Alerts page
│   └── set-alert.html       # Main alert creation & management page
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

- **Node.js 20+** (uses `--env-file` and built-in `fetch`)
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
   > **Warning:** `schema.sql` drops and recreates `alerts` and `assets`, so existing rows are cleared when you run `db:setup`.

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

| Method   | Endpoint                                    | Description                                |
|----------|---------------------------------------------|--------------------------------------------|
| `GET`    | `/api/assets`                               | All 10 coins with their latest live prices |
| `GET`    | `/api/assets/:symbol`                       | Single coin details (e.g. `BTCUSDT`)       |
| `GET`    | `/api/assets/:symbol/chart?range=1W`        | Candlestick data (`1D`, `1W`, `1M`, `1Y`)  |
| `GET`    | `/api/alerts`                               | All saved alerts                           |
| `POST`   | `/api/alerts`                               | Create a new price alert                   |
| `DELETE` | `/api/alerts/:id`                           | Delete an alert by ID                      |
| `POST`   | `/api/telegram/test`                        | Send a test message to your Telegram chat  |

**Create an alert** (`POST http://localhost:3000/api/alerts`):

```json
{ "symbol": "BTCUSDT", "direction": "ABOVE", "targetPrice": 60000 }
```

- `direction` must be `ABOVE` or `BELOW`.
- The server rejects targets that are already reached (returns HTTP `400`).

**Delete an alert:**

```text
DELETE http://localhost:3000/api/alerts/1
```

## Telegram Alerts (Optional)

When an alert triggers, Price Tracker prints it in the terminal and can **also send it straight to your Telegram chat** using the free Telegram Bot API (no extra npm packages needed).

1. Open Telegram, message **`@BotFather`**, send `/newbot`, and copy your **Bot Token**.
2. Open your new bot's chat and send any message (e.g. `hi`).
3. Visit this URL in your browser (replace `<TOKEN>` with your bot token) and copy the `chat.id` number:
   ```text
   https://api.telegram.org/bot<TOKEN>/getUpdates
   ```
4. Add both values to `.env`:
   ```env
   TELEGRAM_BOT_TOKEN=your_bot_token_here
   TELEGRAM_CHAT_ID=your_chat_id_here
   ```
5. Test it right away:
   ```bash
   npm run telegram:test
   ```
   *(Or send `POST http://localhost:3000/api/telegram/test` while the server is running.)*
6. Restart the server (`npm start`). You'll see `Telegram alerts: ENABLED` — from then on, every triggered alert is sent to Telegram automatically.

*(If left empty in `.env`, Price Tracker skips Telegram cleanly and keeps terminal-only alerts.)*

## Database

- **`assets`** — one row per coin: `asset_id`, `symbol`, `name`, `last_price`, `last_price_at`
- **`alerts`** — one row per alert: `alert_id`, `asset_id` (foreign key -> `assets`), `direction` (`ABOVE` / `BELOW`), `target_price`, `status` (`ACTIVE` / `TRIGGERED`), `created_at`, `triggered_price`, `triggered_at`

One coin can have many alerts (one-to-many via `alerts.asset_id` with `ON DELETE CASCADE`).

---

## Selenium End-to-End Testing

This project includes an automated **8-test Selenium WebDriver suite** (`tests/test_price_tracker.py`, under 200 lines) that opens Google Chrome, interacts with the live web app like a real user, verifies MySQL persistence, and cleans up after itself.

> For a complete beginner-friendly explanation of how Selenium works, architecture diagrams, locators, waits, troubleshooting, and how to write new tests, read the dedicated guide: **[SELENIUM.md](./SELENIUM.md)**.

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
