# Review Demo Script

Everything needed to demonstrate the backend at Review-2, without Telegram.

- **Part 1** — what you are demonstrating, and why it works without Telegram
- **Part 2** — preparation, done before the review starts
- **Part 3** — answers to the questions most likely to be asked
- **Part 4** — **the runbook.** Follow it exactly, in order, and the demo works.

If you are short on time, read Part 2 and run Part 4.

---

# Part 1 — What you are demonstrating

### The point is not the notification

Telegram announces a trigger. It does not detect one. Detection is the hard part — a
server that keeps watching prices, compares them correctly, and records the moment a
condition is met, all with nobody's browser open. **That part is finished.**

So the demo is built around one moment: an alert is created, **the browser is closed**,
and the server notices the crossing anyway and writes it to the database. Telegram
would only have added a message on top of something that already happened.

### What Review-2 asks for, and where it appears

| Requirement | Where in the demo |
|---|---|
| Validation on input fields | Step 5 — a bad registration returns one message per field |
| Implemented modules working | Steps 3–11 — market data, accounts, alerts, the engine |
| 50% implementation | Backend is phases 1–5 of 8; the engine is the hardest part |

### The three moments that land

1. **Live prices from Binance**, served through your own API, refreshing in real time.
2. **The password is not in the database** — only a scrypt hash and a unique salt.
3. **The alert fires with nothing open.** This is the one. Keep the terminal visible.

---

# Part 2 — Preparation

Do all of this **before** the examiner is in front of you.

### 1. Make alerts fire in seconds, not a minute

Open `.env` and change one line:

```
ALERT_EVAL_INTERVAL_MS=5000
```

Default is `60000`. A minute of silence during a demo is a very long time; five
seconds feels instant.

> If asked: this is a configuration value, not a code change. The same switch is how
> the evaluation rate would be tuned in production.

**Put it back to `60000` afterwards.**

### 2. Start everything, in this order

```bash
# 1. Start WAMP. Wait for the tray icon to turn GREEN. Do not skip this.
# 2. Then:
cd C:\WTlab\Price_Tracker
npm run db:setup      # fresh database, no leftover test data
npm run dev
```

### 3. Arrange the screen

You need these visible or one click away:

- **The terminal running the server** — keep it on screen the whole time
- A browser
- **Thunder Client** (VS Code) or Postman — for anything needing a login or a POST
- **phpMyAdmin** at `localhost/phpmyadmin`, database `price_tracker`

### 4. Why the terminal matters

When an alert fires, the server prints this on its own:

```
worker: 1 alert(s) triggered
worker: alert 1 (BTCUSDT CROSSES_ABOVE 58520.00) fired at 58531.20
```

Those two lines appearing with nothing open is the most convincing thing in the
demo. If the terminal is hidden, you lose it.

### 5. Do a full dry run

Run Part 4 start to finish at least once beforehand. It takes about five minutes and
it is the difference between a smooth demo and discovering WAMP was not running.

---

# Part 3 — Likely questions

### "Where is the Telegram notification?"

> The detection half is finished and the database is ready for it — every trigger is
> recorded with `notification_status = 'PENDING'`, which is exactly what the sending
> step will look for. What remains is creating the bot, linking a user's chat id, and
> sending the message. We prioritised the engine because that is what the project
> depends on: a notification nobody can send is a smaller problem than a trigger
> nobody detects.

**Do not imply it works.**

### "Why only three alert conditions? The plan had seven."

> Greater-than and less-than are the same as the two crossings for a one-time alert,
> so they add a choice without adding a capability. Touches-exactly we dropped
> deliberately: we sample the price rather than seeing every trade, so the price can
> reach a value and move away between two samples and we would never know. Crossing
> is different — we *infer* it from two samples (it was below, now it is above, so it
> must have passed through), and that stays correct however far apart the samples
> are. We would rather ship three conditions that work than seven where one silently
> never fires.

### "How does it know the price crossed if it only checks occasionally?"

> It compares each price to the one before it. If the previous sample was below the
> target and the current one is at or above it, the price must have passed through in
> between — we do not need to have seen the exact moment. We fetch every second and
> evaluate every minute, and the evaluation walks **every neighbouring pair** since it
> last ran, so a spike that rises through a target and falls back inside the same
> minute is still caught.

### "What stops one user reading another user's alerts?"

> Every query has `user_id` in the `WHERE` clause, so another user's row is never
> fetched at all. We return 404 rather than 403, because saying "that exists but is
> not yours" would confirm the alert is real.

### "Why MySQL and not SQLite like the plan said?"

> Partly because it is what we have been taught and what the DBMS faculty expect, and
> partly because SQLite would have been a file on one laptop. There was also a
> practical blocker: the `mysql` npm package from our notes cannot authenticate
> against MySQL 8.4 at all — it fails with `ER_NOT_SUPPORTED_AUTH_MODE` — so we use
> `mysql2`, which has the same API.

### "How many API calls does this make?"

> One per second, for all ten coins together. Binance prices requests by weight and
> allows about 6,000 per minute; asking for every price costs 4, so we use roughly
> **4 of 6,000**. Asking coin by coin would have cost five times more.

---

# Part 4 — The runbook

**Follow these in order.** Everything is copy-paste. Lines marked **SAY** are what to
explain while the screen shows the result.

Prerequisite: Part 2 is done — WAMP green, `ALERT_EVAL_INTERVAL_MS=5000`,
`npm run db:setup` and `npm run dev` both run, terminal visible.

---

### ☐ 1. Show the server is alive and working

Browser:
```
http://localhost:3000/health
```

Refresh once. Point at `worker.totalFetches` — the number went up.

> **SAY:** The server is fetching prices from Binance once a second, right now, on its
> own. `failedFetches` is zero.

---

### ☐ 2. Show live market data

Browser:
```
http://localhost:3000/api/assets
```

Refresh a couple of times — prices move.

> **SAY:** Ten coins, real prices. The browser never talks to Binance; it talks to our
> backend and our backend talks to Binance. One rate limit we control, and no API
> credentials can ever end up in frontend JavaScript.

---

### ☐ 3. Show chart data

Browser:
```
http://localhost:3000/api/assets/BTCUSDT/history?range=1W
```

> **SAY:** 168 real candles, already in the shape the chart library expects. Binance
> returns these as raw arrays where you have to know position 4 is the closing price —
> we convert them to named fields so the frontend reads `candle.close`.

---

### ☐ 4. Show an error being handled

Browser:
```
http://localhost:3000/api/assets/DOGEUSDT/price
```

> **SAY:** A valid symbol format, but not a coin we support — so a clean 404, not a
> crash.

---

### ☐ 5. Show validation  ← Review-2 asks for this

Thunder Client → **POST** `http://localhost:3000/api/auth/register`
Body → JSON:

```json
{ "name": "A", "email": "not-an-email", "password": "123" }
```

Result:
```json
{ "error": "Validation failed",
  "fields": { "name": "Name must be at least 2 characters",
              "email": "Enter a valid email address",
              "password": "Password must be at least 8 characters" } }
```

> **SAY:** Every problem is reported at once rather than one per attempt, and each is
> keyed to its field so the form can show it in the right place. The frontend will
> validate too, but anyone can post straight to the API without loading our page — so
> this is the check that actually protects the database.

---

### ☐ 6. Register a real account

Same request, body:

```json
{ "name": "Demo User", "email": "demo@example.com", "password": "demo-password-123" }
```

Expect `201`.

---

### ☐ 7. Show the password is not stored

phpMyAdmin → `price_tracker` → `users` → Browse.

> **SAY:** The password is not here. What is stored is a 128-character scrypt hash and
> a 16-byte random salt unique to this user, so two people with the same password
> still get different hashes. scrypt is deliberately slow — about 100 milliseconds,
> invisible to a person and fatal to anyone trying to guess billions of passwords
> against a stolen database.

---

### ☐ 8. Get your two target prices

Terminal (a second one — leave the server running):

```bash
node -e "fetch('http://localhost:3000/api/assets/BTCUSDT/price').then(r=>r.json()).then(d=>{const p=d.price;console.log('current      :',p);console.log('ABOVE target :',(p*1.0005).toFixed(2));console.log('BELOW target :',(p*0.9995).toFixed(2));})"
```

It prints something like:
```
current      : 58500.12
ABOVE target : 58529.37
BELOW target : 58470.87
```

**Write those two numbers down.** Use them in the next step.

> Why two: the targets sit 0.05% either side of the live price. The price moves
> constantly, so whichever way it goes one of them fires within seconds. Two alerts
> means you are not gambling on the direction.

---

### ☐ 9. Create the alerts

Thunder Client → **POST** `http://localhost:3000/api/alerts`
*(same tab as before — the login cookie is already set from registering)*

Alert 1, using your **ABOVE target**:
```json
{ "symbol": "BTCUSDT", "conditionType": "CROSSES_ABOVE", "targetPrice": 58529.37 }
```

Alert 2, using your **BELOW target**:
```json
{ "symbol": "BTCUSDT", "conditionType": "CROSSES_BELOW", "targetPrice": 58470.87 }
```

Alert 3, a percentage alert:
```json
{ "symbol": "ETHUSDT", "conditionType": "PERCENT_CHANGE", "percentChange": 5 }
```

Look at alert 3's response — it has an absolute `targetPrice` and a `baselinePrice`.

> **SAY:** We asked for a percentage and it stored a price. We compute it at creation
> from the live price and keep the baseline for display. That way the engine only ever
> compares two numbers — three conditions in the interface, two comparisons in the
> code. It also settles "up 5% from *when*", which would otherwise be ambiguous.

---

### ☐ 10. **Close the browser. Close Thunder Client.**

Close them properly. Nothing of ours is open.

Point at the server terminal — prices are still being fetched, once a second.

> **SAY:** This is the whole point of the project. The monitoring is not happening in
> the page. There is no page.

Within about five seconds:

```
worker: 1 alert(s) triggered
worker: alert 1 (BTCUSDT CROSSES_ABOVE 58529.37) fired at 58541.20
```

**Wait for it. Do not click anything.**

---

### ☐ 11. Prove it was recorded

phpMyAdmin → `alert_history` → Browse.

One row: `triggered_price`, `triggered_at`, `notification_status = PENDING`.

Then `alerts` → Browse. The alert that fired now says `TRIGGERED`.

> **SAY:** The status change is what stops it firing again every second while the price
> stays above the target. And `PENDING` is exactly where Telegram plugs in — the
> trigger is detected and recorded; the message is a separate step we have not built
> yet.

---

### ☐ 12. Ownership isolation *(only if there is time)*

Thunder Client → **POST** `http://localhost:3000/api/auth/register`
```json
{ "name": "Other Person", "email": "other@example.com", "password": "another-password" }
```

Then **GET** `http://localhost:3000/api/alerts/1`

Result: `404 Alert not found` — even though alert 1 exists.

> **SAY:** Alert ids are sequential, so if alert 41 is mine, 42 is probably somebody
> else's. Every query has `user_id` in the `WHERE` clause, so another user's row is
> never fetched at all. And we return 404 rather than 403, because "that exists but is
> not yours" would confirm it is real.

---

### ☐ 13. Show the tests *(optional, strong finish)*

Terminal:
```bash
npm test
```

16 passing tests.

> **SAY:** These cover the crossing rule — the one place where a bug would be silent
> rather than loud. An alert that never fires produces no error; nobody notices a
> notification that did not arrive. It is also the easiest thing here to test, because
> it touches nothing: no database, no network. We wrote it that way on purpose.

---

## Afterwards

- [ ] Set `ALERT_EVAL_INTERVAL_MS` back to `60000` in `.env`
- [ ] `npm run db:setup` if you want a clean database again

---

## If something goes wrong

| Symptom | Cause | Fix |
|---|---|---|
| `ECONNREFUSED` on startup | WAMP not running | Start WAMP, wait for green, restart `npm run dev` |
| `/health` shows `database: disconnected` | same | as above |
| Prices are `null` | no internet, or Binance unreachable | check `worker.lastFetchError` in `/health` |
| Alert does not fire | targets too far from the price | redo step 8 and make new alerts |
| Alert does not fire | eval interval still 60s | check `.env`, restart the server |
| `401` on creating an alert | cookie lost | log in again via `POST /api/auth/login` |
| `EADDRINUSE` | old server still running | close the other terminal, or restart |

---

## Quick reference

| | |
|---|---|
| Health + worker | `http://localhost:3000/health` |
| All coins | `http://localhost:3000/api/assets` |
| One price | `http://localhost:3000/api/assets/BTCUSDT/price` |
| Chart data | `http://localhost:3000/api/assets/BTCUSDT/history?range=1D` |
| Database | `localhost/phpmyadmin` → `price_tracker` |
| Fresh database | `npm run db:setup` |
| Tests | `npm test` |
