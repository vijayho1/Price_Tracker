# Price Tracker

A simple crypto price tracker. It gets live prices for 10 coins from Binance,
and lets you set price alerts like *"tell me when Bitcoin goes above $60,000"*.

The server checks prices every few seconds in the background. When an alert's
target is reached, it is printed in the terminal:

```
============================================================
  *** PRICE ALERT #1 TRIGGERED ***

  Coin:      Bitcoin (BTCUSDT)
  Condition: price ABOVE $60,000
  Price now: $60,012.5
  Time:      29/11/2026, 6:07:40 pm
============================================================
```

## Built with

| Part      | Tool                                 |
|-----------|--------------------------------------|
| Frontend  | HTML, CSS, JavaScript                |
| Backend   | Node.js + Express                    |
| Database  | MySQL (WAMP)                         |
| Prices    | Binance public API (no key needed)   |

## How to run it

You need **Node.js 20+** and **WAMP** running (for MySQL).

```bash
npm install
# copy .env.example to a new file called .env
npm run db:setup     # creates the database and the 10 coins
npm run dev          # starts the server at http://localhost:3000
```

## Try it

Open these in the browser:

```
http://localhost:3000/api/assets
http://localhost:3000/api/assets/BTCUSDT
http://localhost:3000/api/assets/BTCUSDT/chart?range=1W
http://localhost:3000/api/alerts
```

To **create an alert**, send a `POST` to `http://localhost:3000/api/alerts`
(using Thunder Client in VS Code, or Postman) with this JSON body:

```json
{ "symbol": "BTCUSDT", "direction": "ABOVE", "targetPrice": 60000 }
```

`direction` is `ABOVE` or `BELOW`. To see an alert fire quickly, pick a target
just a little above or below the current price.

To **delete an alert**: `DELETE http://localhost:3000/api/alerts/1`

## Files

```
backend/
  server.js        starts the server, all the API routes
  priceChecker.js  checks prices + alerts every few seconds, prints alerts
  binance.js       gets prices and chart data from Binance
  db.js            the MySQL connection
  schema.sql       the database tables and the 10 coins
  setup.js         runs schema.sql (npm run db:setup)
frontend/          the web pages
```

## Database

**assets** — one row per coin: `symbol`, `name`, `last_price`, `last_price_at`

**alerts** — one row per alert: which coin (`asset_id`), `direction`
(ABOVE / BELOW), `target_price`, `status` (ACTIVE / TRIGGERED), and the
`triggered_price` and `triggered_at` once it fires.

One coin can have many alerts (one-to-many, through `alerts.asset_id`).
