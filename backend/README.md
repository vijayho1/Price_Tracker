# Backend — API Reference and Internals

Node.js + Express + MySQL. Serves market data, accounts, alerts, and runs the
background engine that monitors prices.

**Dependencies: two.** `express` and `mysql2`. Everything else uses Node's built-ins
— `fetch` for HTTP, `crypto` for password hashing, `--env-file` for configuration.

---

## Quick start

```bash
npm install
npm run db:setup        # creates all tables + the 10 coins (wipes existing data)
npm run dev             # starts on http://localhost:3000, auto-restarts on save
```

Requires WAMP running (MySQL on port 3306). Check it worked:

```
http://localhost:3000/health
```

| Command | What it does |
|---|---|
| `npm run dev` | start with auto-restart on file change |
| `npm start` | start normally |
| `npm run db:setup` | rebuild the database from `schema.sql` + `seed.sql` |
| `npm test` | run the alert-engine unit tests |

---

## Folder guide

```
backend/
├── server.js          entry point — middleware, routes, startup. No logic.
│
├── routes/            maps URLs to controller functions. No logic.
├── controllers/       reads the request, calls a service, sends the response.
├── services/          the actual thinking. No req/res anywhere.
├── middleware/        runs before controllers: auth, validation, rate limits.
├── workers/           the background price monitor.
├── utils/             small shared helpers.
└── database/          connection pool, schema.sql, seed.sql, setup script.
```

The rule: **controllers know about HTTP, services know about the problem.** That
split is why `marketDataService` can be used by both a route handler and the
background worker, which has no request or response at all.

---

## API

All responses are JSON. Authentication is a session cookie, set on login and sent
automatically by the browser.

Errors come back as `{ "error": "..." }`, and validation failures add a field map so
the frontend can place each message under the right input:

```json
{ "error": "Validation failed",
  "fields": { "email": "Enter a valid email address" } }
```

### Health

#### `GET /health`
No auth. Reports server, database and worker status.

```json
{ "status": "ok", "database": "connected", "uptimeSeconds": 412,
  "worker": { "running": true, "lastFetchAt": "...", "totalFetches": 261,
              "failedFetches": 0, "totalTriggers": 1 } }
```
If `lastFetchAt` stops advancing, the background worker has died.

---

### Auth

#### `POST /api/auth/register`
```json
{ "name": "Supreeth", "email": "me@example.com", "password": "at-least-8-chars" }
```
`201` → `{ user }` + session cookie · `400` validation · `409` email taken

#### `POST /api/auth/login`
```json
{ "email": "me@example.com", "password": "..." }
```
`200` → `{ user }` + session cookie · `401` wrong email **or** password (same message
for both, deliberately) · `429` rate limited

#### `POST /api/auth/logout`
`200` → `{ message }`. Deletes the session row, so the cookie stops working instantly.

#### `GET /api/auth/me`
**Auth required.** `200` → `{ user }` · `401` not logged in.
The frontend calls this on load to decide whether to show the dashboard.

---

### Assets

#### `GET /api/assets`
No auth. All 10 supported coins with current prices.
```json
{ "count": 10,
  "assets": [ { "assetId": 1, "symbol": "BTCUSDT", "name": "Bitcoin",
                "currency": "USDT", "price": 58490.65,
                "priceUpdatedAt": "2026-11-29T11:14:18.155Z" } ] }
```

#### `GET /api/assets/:symbol`
No auth. One coin. `400` bad format · `404` unsupported coin.

#### `GET /api/assets/:symbol/price`
No auth. Just the price — small and cheap, meant to be polled.
```json
{ "symbol": "BTCUSDT", "price": 58490.65, "currency": "USDT",
  "priceUpdatedAt": "2026-11-29T11:14:18.155Z" }
```
`503` if we support the coin but have no price for it yet.

#### `GET /api/assets/:symbol/history?range=1D`
No auth. Candles for a chart. `range` is `1D` | `1W` | `1M` | `1Y` (default `1D`).
```json
{ "symbol": "BTCUSDT", "range": "1D", "count": 96,
  "candles": [ { "time": 1795863600, "open": 59250.58, "high": 59295.44,
                 "low": 59146.21, "close": 59262.86 } ] }
```
`time` is seconds, and the shape matches what TradingView Lightweight Charts expects.
`502` if Binance fails.

---

### Alerts
**All require auth.** Every query filters by the logged-in user.

#### `GET /api/alerts`
Optional `?status=ACTIVE|TRIGGERED|INACTIVE`. Newest first.

#### `GET /api/alerts/history`
Every time one of your alerts fired. Most recent 200.

#### `POST /api/alerts`
```json
{ "symbol": "BTCUSDT", "conditionType": "CROSSES_ABOVE", "targetPrice": 60000 }
```
```json
{ "symbol": "ETHUSDT", "conditionType": "PERCENT_CHANGE", "percentChange": 5 }
```
`201` → `{ alert }`, plus `warning` if the price has already passed the target.

`conditionType` is `CROSSES_ABOVE` | `CROSSES_BELOW` | `PERCENT_CHANGE`.
Price conditions need `targetPrice`; percentage conditions need `percentChange`.

#### `GET /api/alerts/:id` · `PUT /api/alerts/:id` · `DELETE /api/alerts/:id`
`PUT` takes the same body as `POST` and resets status to `ACTIVE`.
`404` if the alert does not exist **or** belongs to someone else — the two are not
distinguished.

#### `PATCH /api/alerts/:id/status`
```json
{ "status": "INACTIVE" }
```
`ACTIVE` or `INACTIVE` only. `TRIGGERED` is a fact the engine records, not something
a user can set.

---

### Watchlist
**All require auth.**

| | |
|---|---|
| `GET /api/watchlist` | pinned coins with prices |
| `POST /api/watchlist` | `{ "symbol": "BTCUSDT" }` — `201` added, `200` already there |
| `DELETE /api/watchlist/:symbol` | `200` removed, `404` not on your list |

---

## How the alert engine works

Two loops, both in this same Node process.

**Fetch — every 1 second.** One request to Binance returns every price at once. Each
is stored as a row in `price_ticks`, and `assets.last_price` is updated in the same
cycle. Rows older than 2 minutes are deleted as it goes, so the table holds about
1,200 rows and does not grow.

**Evaluate — every 60 seconds.** Reads every `ACTIVE` alert, then walks **every
neighbouring pair** of stored prices for its coin:

```
10:00:00   59,000      ← first
10:00:30   61,000      ← crossed 60,000 HERE
10:01:00   59,500      ← last
```

Comparing only first to last finds nothing. Pair by pair finds it. That is what makes
fetching often and evaluating rarely safe — nothing fetched is discarded unexamined,
so evaluating less often costs delay, never accuracy.

### Why two prices and not one

"Is the price above 60,000?" fires instantly if it is *already* 65,000, even though
nothing happened. The user wanted an **event**, not a **state**:

```
previous < target  AND  current >= target   →  it crossed
```

This also means we never have to witness the exact moment. If it was below and is now
above, it **must** have passed through. We *infer* the crossing, which stays correct
however far apart the samples are.

(And it is why "touches exactly X" is not supported. A touch has to be *witnessed* —
the price can reach a value and leave between two samples. Shipping a condition that
silently never fires is worse than not shipping it.)

### Details that matter

| | |
|---|---|
| Recursive `setTimeout`, not `setInterval` | `setInterval` fires regardless, so a slow fetch means two runs evaluating the same alerts and the same alert firing twice |
| 2 minutes kept, 1 minute evaluated | keeping exactly 1 splits the pair straddling the boundary, and a crossing landing on the join vanishes |
| `created_at` passed to the evaluator | we hold 2 minutes of history, so without it an alert made 30s ago could fire for a move that finished before the user opened the form |
| History row written as `PENDING` *before* status flips | a crash between them can then only produce a duplicate, never silence — nobody notices a notification that did not arrive |
| Once fired, status becomes `TRIGGERED` | so it stops being selected, which is what stops it re-firing while the price stays past target |

### Rate limit budget

```
GET /api/v3/ticker/price  (all symbols)   = weight 4
  one call per second                     = 240 / 6000 per minute  (4%)
```
Asking per-coin would cost weight 2 each — 20 for ten coins, five times more.
Binance reports usage in `x-mbx-used-weight-1m` on every response; we log it if it
climbs.

---

## Security notes

| Area | Approach |
|---|---|
| Passwords | `crypto.scrypt`, unique 16-byte salt per user, compared with `timingSafeEqual` |
| Sessions | rows in MySQL, not tokens, so logout revokes immediately |
| Cookie | `HttpOnly` (scripts cannot read it) + `SameSite=Lax` (blocks CSRF). `Secure` reads from `COOKIE_SECURE` |
| SQL | every query uses `?` placeholders — no string concatenation anywhere |
| Ownership | `user_id` is in the `WHERE` clause, so another user's row is never fetched |
| Login errors | one message for unknown email and wrong password, and a dummy hash is computed when the email is unknown so both take the same time |
| Rate limiting | per IP+email and per IP lockouts, plus a token bucket per email |
| Emails | must be plain ASCII — see below |

**Why emails must be ASCII.** MySQL's `utf8mb4_unicode_ci` collation is accent- and
case-insensitive, so `supreeth@example.com`, `supreetĥ@example.com` and a version
with a zero-width space all match the same row (verified). The rate limiter and the
query therefore disagreed about which account was being addressed, which gave an
attacker a fresh allowance per spelling. Rather than reimplement MySQL's collation
rules in JavaScript, non-ASCII is rejected at validation so it never reaches the
query.

**Why the per-email limit is a token bucket, not a lockout.** A long lockout on an
address hands anyone a way to keep a real user out of their own account forever. A
delay does not work either — parallel requests each wait at the same time, so a
thousand guesses that each pause 5 seconds still finish in about 5 seconds. A bucket
is a real rate limit: measured at 1,500 requests from 300 IPs over 5 seconds, only
**14 guesses** reached the password check.

---

## Testing

```bash
npm test
```

16 tests on `services/alertEvaluation.js` using Node's built-in `node:test` — no
testing library installed.

Only that file is tested, deliberately. It is the one place where a bug is both most
likely (easy-to-get-wrong boundaries) and most expensive, and where the symptom is
**silence** rather than an error. It is also the easiest thing here to test, because
it touches nothing — no database, no network, no server. That is not a coincidence;
it was written that way so it could be tested.

---

## Configuration

Copy `.env.example` to `.env` and fill it in. `.env` is gitignored and must never be
committed.

| Variable | Default | |
|---|---|---|
| `PORT` | 3000 | |
| `DB_HOST` / `DB_PORT` | 127.0.0.1 / 3306 | |
| `DB_USER` / `DB_PASSWORD` | root / *(empty)* | WAMP defaults |
| `DB_NAME` | price_tracker | |
| `BINANCE_BASE_URL` | https://api.binance.com | no API key needed |
| `PRICE_FETCH_INTERVAL_MS` | 1000 | how often prices are fetched |
| `ALERT_EVAL_INTERVAL_MS` | 60000 | how often alerts are evaluated |
| `TICK_RETENTION_MINUTES` | 2 | must exceed the evaluation window |
| `SESSION_DURATION_HOURS` | 24 | |
| `COOKIE_SECURE` | false | **set true when deploying over HTTPS** |
| `TELEGRAM_BOT_TOKEN` | *(empty)* | not yet used |

---

## Deviations from the original project plan

| Change | Reason |
|---|---|
| `mysql` → `mysql2` | the `mysql` package cannot authenticate to MySQL 8.4 (`caching_sha2_password`); it fails with `ER_NOT_SUPPORTED_AUTH_MODE` |
| 7 alert conditions → 3 | greater-than duplicates crosses-above for a one-time alert; touches-exactly cannot be done honestly with sampled prices |
| `price_ticks` added | the plan required a previous price that survives restarts, with nowhere to store it |
| `watchlist` added | an MVP feature with no table and no endpoints anywhere in the plan |
| Multi-market dropped | crypto only. The `market` column and the normalising layer remain, so adding a market is a provider adapter rather than a rewrite |
| Candles not stored | a year of daily candles × every coin × every range is a large pile Binance already serves for free. Store state that is ours, pass through data that is not |
| Frontend served by Express | one origin, one deployment, and no CORS to configure |

---

## Not done yet

- **Telegram notifications.** The database and the engine are ready — triggers are
  recorded with `notification_status = 'PENDING'`, which is what the sending step
  will look for. Needs a bot token from BotFather.
- **Deployment.** Before deploying: set `COOKIE_SECURE=true`, add
  `app.set("trust proxy", 1)` (otherwise every request looks like it came from the
  proxy and all the per-IP limits collapse into one), and pick a host — most free
  Node tiers sleep after ~15 minutes of inactivity, which would kill the worker.
- **Rate limit state is in memory.** It resets on restart and would not be shared
  between two copies of the app. Moving it to MySQL is the fix if that ever matters.
