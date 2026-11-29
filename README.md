# Price Tracker

A crypto price tracker with background alert monitoring.

Users search for a coin, view its live price and historical chart, add it to a
watchlist, and create price alerts. The backend keeps watching those alerts
**after the browser is closed** — which is the part that makes this more than a
website.

Built for Web Technologies + Software Engineering.

---

## What works today

| | |
|---|---|
| Live market data | 10 coins, real prices from Binance, historical candles |
| Accounts | registration, login, logout, hashed passwords, sessions |
| Alerts | create, edit, delete, pause/resume, trigger history |
| Watchlist | pin coins to your dashboard |
| **Alert engine** | **runs in the background, fires with no browser open** |
| Frontend | in progress |
| Telegram notifications | not started — see `backend/README.md` |

---

## Running it

**You need:** Node.js 20+, and WAMP running (for MySQL).

```bash
git clone https://github.com/vijayho1/Price_Tracker.git
cd Price_Tracker

npm install

# copy .env.example to .env  (defaults already match WAMP)
npm run db:setup        # creates the tables and the 10 coins
npm run dev             # http://localhost:3000
```

Check it came up:

```
http://localhost:3000/health
```

Then try these straight in the browser:

```
http://localhost:3000/api/assets
http://localhost:3000/api/assets/BTCUSDT/price
http://localhost:3000/api/assets/BTCUSDT/history?range=1W
```

For anything that needs a login or a `POST`, use **Thunder Client** (VS Code
extension) or Postman.

---

## Stack

| Layer | Choice |
|---|---|
| Frontend | HTML, CSS, vanilla JavaScript |
| Backend | Node.js + Express |
| Database | MySQL 8 (InnoDB) |
| Charts | TradingView Lightweight Charts |
| Market data | Binance public API (no key required) |

**Two npm dependencies: `express` and `mysql2`.** Everything else uses Node's
built-ins — `fetch` for HTTP, `crypto` for password hashing, `--env-file` for config.
That was deliberate: fewer libraries means more of the code is ours to explain.

---

## Layout

```
Price_Tracker/
├── backend/        API, alert engine, database      → backend/README.md
├── frontend/       pages, styles, browser JS
├── docs/           database design               → docs/database-design.md
└── .env.example    copy to .env and fill in
```

---

## Documentation

| | |
|---|---|
| [`backend/README.md`](backend/README.md) | full API reference, how the alert engine works, security notes, configuration |
| [`docs/database-design.md`](docs/database-design.md) | ER diagram, relational schema, normalisation analysis — everything needed for the DBMS write-up |
| [`docs/demo-script.md`](docs/demo-script.md) | step-by-step walkthrough for the review demo |

---

## A note on the alert engine

The core rule is one comparison:

```
previous < target  AND  current >= target   →  the price crossed
```

Two prices, not one. Asking "is the price above the target?" would fire instantly for
an alert created when the price was already past it, even though nothing happened —
the user wanted an **event**, not a **state**.

It also means the engine never has to witness the exact moment. If the price was
below a second ago and is above now, it must have passed through in between. The
crossing is *inferred*, which stays correct however far apart the samples are.

Prices are fetched every second, alerts are evaluated every minute, and evaluation
walks **every neighbouring pair** of samples since it last ran — so a spike that
rises through a target and falls back inside the same minute is still caught.

`npm test` covers that rule with 16 tests.
