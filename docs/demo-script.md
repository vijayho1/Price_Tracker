# Review Demo Script

How to demonstrate the backend without Telegram.

**The thing to show is not the notification — it is that the server kept watching
after the browser was closed.** Telegram is just one way of announcing a trigger that
has already been detected and recorded. The detection is the hard part and it is
finished, so the demo works fine without it.

---

## Before the review

### 1. Make the alert fire quickly

By default alerts are evaluated once a minute. A minute of silence in front of an
examiner is a long time. Open `.env` and change one line:

```
ALERT_EVAL_INTERVAL_MS=5000
```

Now alerts fire within about five seconds. Put it back to `60000` afterwards.

> Worth saying out loud if asked: this is a config value, not a code change. The same
> switch is how the poll rate would be tuned in production.

### 2. Start everything

```bash
# WAMP first — wait for the tray icon to go green
npm run db:setup     # fresh database, no leftover test data
npm run dev
```

### 3. Keep the terminal visible

This matters more than it sounds. When an alert fires, the server prints:

```
worker: 1 alert(s) triggered
worker: alert 4 (BTCUSDT CROSSES_ABOVE 58717.01) fired at 58775.70
```

That line appearing live, with nothing open, is the single most convincing moment in
the demo. Arrange the screen so the terminal is visible throughout.

### 4. Have these open

- The terminal running the server
- A browser
- **Thunder Client** (VS Code) or Postman — for anything needing a login
- **phpMyAdmin** at `localhost/phpmyadmin`, database `price_tracker`

---

## The demo

### Step 1 — It is alive

```
http://localhost:3000/health
```

Point at `worker.totalFetches` climbing and `failedFetches: 0`. Refresh once; the
number goes up. The server is talking to Binance once a second, right now.

### Step 2 — Real market data, through our own server

```
http://localhost:3000/api/assets
```

Ten coins with live prices. Refresh — the numbers move.

```
http://localhost:3000/api/assets/BTCUSDT/history?range=1W
```

168 real candles, ready for the chart.

> **Say this:** the browser never talks to Binance. It talks to our backend, and our
> backend talks to Binance. One rate limit we control, and no API credentials could
> ever end up in frontend JavaScript. We use **4 of 6,000** of Binance's per-minute
> budget, because we ask for every price in one request instead of one request per
> coin.

### Step 3 — Validation (Review-2 asks for this explicitly)

In Thunder Client, `POST http://localhost:3000/api/auth/register`:

```json
{ "name": "A", "email": "not-an-email", "password": "123" }
```

```json
{ "error": "Validation failed",
  "fields": { "name": "Name must be at least 2 characters",
              "email": "Enter a valid email address",
              "password": "Password must be at least 8 characters" } }
```

> **Say this:** every problem is reported at once rather than one per attempt, and
> each is keyed to its field so the form can show it in the right place. The frontend
> will validate too — but anyone can post straight to the API without loading our
> page, so this is the check that actually protects the database.

### Step 4 — Register properly

```json
{ "name": "Demo User", "email": "demo@example.com", "password": "demo-password-123" }
```

Then **open phpMyAdmin → `users`** and show the row.

> **Say this:** the password is not there. What is stored is a 128-character scrypt
> hash and a random salt unique to this user, so two people with the same password
> still get different hashes. scrypt is deliberately slow — about 100ms, invisible to
> a person and fatal to anyone trying to guess billions of passwords against a stolen
> database.

### Step 5 — Create two alerts

Check the current BTC price first:

```
http://localhost:3000/api/assets/BTCUSDT/price
```

Say it reads **58,500**. Create two alerts, one just above and one just below:

`POST http://localhost:3000/api/alerts`
```json
{ "symbol": "BTCUSDT", "conditionType": "CROSSES_ABOVE", "targetPrice": 58520 }
```
```json
{ "symbol": "BTCUSDT", "conditionType": "CROSSES_BELOW", "targetPrice": 58480 }
```

**Use targets about 0.05% either side of the live price.** The price moves constantly,
so whichever way it goes, one of them fires within seconds. Two alerts means you are
not relying on it moving in a particular direction.

Also show a percentage alert:
```json
{ "symbol": "ETHUSDT", "conditionType": "PERCENT_CHANGE", "percentChange": 5 }
```

> **Say this:** notice the response has an absolute `targetPrice` even though we asked
> for a percentage. We compute it at creation from the live price and store the
> baseline for display. That way the engine only ever compares two numbers — three
> conditions in the interface, two comparisons in the code. It also settles "up 5%
> from *when*" at creation instead of leaving it ambiguous.

### Step 6 — **Close the browser**

Close it properly. Close Thunder Client too.

Point at the terminal. Prices are still being fetched, once a second, with nothing
open.

> **Say this:** this is the whole point of the project. The monitoring is not
> happening in the page. There is no page.

Within a few seconds:

```
worker: 1 alert(s) triggered
worker: alert 1 (BTCUSDT CROSSES_ABOVE 58520.00) fired at 58531.20
```

### Step 7 — Prove it was recorded

Reopen and show `alert_history` in phpMyAdmin, or:

```
GET http://localhost:3000/api/alerts/history
```

```json
{ "count": 1,
  "history": [ { "symbol": "BTCUSDT", "conditionType": "CROSSES_ABOVE",
                 "targetPrice": 58520, "triggeredPrice": 58531.2,
                 "triggeredAt": "...", "notificationStatus": "PENDING" } ] }
```

Also show in `alerts` that its status is now `TRIGGERED`.

> **Say this:** the status change is what stops it firing again every second while the
> price stays above the target. And `notificationStatus: PENDING` is exactly where
> Telegram plugs in — the trigger is detected and recorded, the message is a separate
> step that has not been built yet.

### Step 8 — Ownership (if there is time)

Register a second user, log in as them, and request the first user's alert:

```
GET http://localhost:3000/api/alerts/1
→ 404 Alert not found
```

> **Say this:** alert ids are sequential, so if alert 41 is mine, 42 is probably
> somebody else's. Every query has `user_id` in the `WHERE` clause, so another user's
> row is never fetched at all. And we return 404 rather than 403 — saying "that exists
> but is not yours" would confirm it is real.

---

## If asked "where is Telegram?"

> The detection half is finished and the database is ready for it — every trigger is
> recorded with `notification_status = 'PENDING'`, which is what the sending step will
> look for. What is left is creating the bot, linking a user's chat id, and sending
> the message. We prioritised the engine because that is the part the project depends
> on; a notification nobody can send is a smaller problem than a trigger nobody
> detects.

That is an honest answer and a good one. **Do not imply it works.**

---

## If asked "why only three alert conditions?"

> The plan listed seven. Greater-than and less-than are the same as the two crossings
> for a one-time alert. Touches-exactly we deliberately dropped, because we sample the
> price rather than seeing every tick — the price can reach a value and move away
> between two samples, so we could not promise to catch it. Crossing is different: we
> *infer* it from two samples (it was below, now it is above, so it must have passed
> through), and that stays correct however far apart the samples are. We would rather
> ship three conditions that work than seven where one silently never fires.

---

## Quick reference

| | |
|---|---|
| Health + worker status | `http://localhost:3000/health` |
| All coins | `http://localhost:3000/api/assets` |
| One price | `http://localhost:3000/api/assets/BTCUSDT/price` |
| Chart data | `http://localhost:3000/api/assets/BTCUSDT/history?range=1D` |
| Database | `localhost/phpmyadmin` → `price_tracker` |
| Fresh database | `npm run db:setup` |
| Run the tests | `npm test` (16 tests on the alert rule) |

**Afterwards:** set `ALERT_EVAL_INTERVAL_MS` back to `60000`.
