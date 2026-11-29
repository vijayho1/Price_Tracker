# Database Design — Price Tracker

**Everything needed to draw the ER diagram and write the relational schema.**

The database is already built and running. This document describes what is actually
in it, so the diagram and the code match. The runnable version of all of this is
[`backend/database/schema.sql`](../backend/database/schema.sql) — if anything here
disagrees with that file, the file wins.

To build the database yourself:

```bash
npm install
npm run db:setup
```

That drops everything, recreates all 8 tables, and inserts the 10 supported coins.

---

## 1. Changes from the original plan

The Notion plan listed 5 tables. There are now 8. Three changes matter, and two of
them fix things that would have broken the project.

### `price_ticks` — new table, required

The plan's Phase 5 says *"retrieve its previous observed price"* and Phase 5.4 says
*"handle application restarts."* There was no table to keep a previous price in.

Keeping it in a JavaScript variable fails the restart requirement — every restart
wipes it, and "has the price crossed $100,000?" cannot be answered without knowing
where the price was before. The alert engine compares two prices; both have to
survive a restart.

### `watchlist` — new table, required

*"Personal watchlist"* is MVP feature #5 and appears in the dashboard mock-up, but
had no table and no endpoints anywhere in the plan. It existed in the feature list
and nowhere else.

### `sessions` — new table

We are not using a session library, so login state is stored ourselves. This is also
what makes logout work properly: a session row can be deleted, so the cookie stops
working immediately.

### Also changed

| Change | Why |
|---|---|
| `alerts.condition` → `ENUM` | Free text would let any string into the column |
| All prices → `DECIMAL(20,8)` | `FLOAT` cannot store decimals exactly — see §6 |
| Every table → `ENGINE=InnoDB` | WAMP defaults to MyISAM, which **silently ignores foreign keys** |
| `assets.last_price` added | See §7, this one is a deliberate trade-off |

---

## 2. Entities and attributes

Primary keys are **bold**. Foreign keys are marked *(FK)*.

### USERS
One row per registered person.

| Attribute | Type | Notes |
|---|---|---|
| **user_id** | `INT AUTO_INCREMENT` | |
| name | `VARCHAR(100)` | |
| email | `VARCHAR(255)` | `UNIQUE` — candidate key |
| password_hash | `VARCHAR(255)` | scrypt hash, never the password |
| password_salt | `VARCHAR(255)` | random per user, not secret |
| created_at | `DATETIME` | |

### ASSETS
The 10 supported coins.

| Attribute | Type | Notes |
|---|---|---|
| **asset_id** | `INT AUTO_INCREMENT` | |
| symbol | `VARCHAR(20)` | `UNIQUE` — candidate key, e.g. `BTCUSDT` |
| name | `VARCHAR(100)` | e.g. `Bitcoin` |
| market | `VARCHAR(20)` | `'CRYPTO'` for all rows currently |
| currency | `VARCHAR(10)` | `'USDT'` |
| last_price | `DECIMAL(20,8)` | nullable — see §7 |
| last_price_at | `DATETIME(3)` | nullable |

### SESSIONS
Who is currently logged in.

| Attribute | Type | Notes |
|---|---|---|
| **session_id** | `CHAR(36)` | a random UUID, not auto-increment |
| user_id *(FK)* | `INT` | → `users` |
| created_at | `DATETIME` | |
| expires_at | `DATETIME` | |

### WATCHLIST
Coins a user has pinned. **Composite primary key.**

| Attribute | Type | Notes |
|---|---|---|
| **user_id** *(FK)* | `INT` | → `users` |
| **asset_id** *(FK)* | `INT` | → `assets` |
| added_at | `DATETIME` | |

### ALERTS
"Tell me when BTC goes above $60,000."

| Attribute | Type | Notes |
|---|---|---|
| **alert_id** | `INT AUTO_INCREMENT` | |
| user_id *(FK)* | `INT` | → `users` |
| asset_id *(FK)* | `INT` | → `assets` |
| condition_type | `ENUM` | `CROSSES_ABOVE`, `CROSSES_BELOW`, `PERCENT_CHANGE` |
| target_price | `DECIMAL(20,8)` | **always an absolute price** — see §5 |
| percent_change | `DECIMAL(8,4)` | nullable, display only |
| baseline_price | `DECIMAL(20,8)` | nullable, display only |
| status | `ENUM` | `ACTIVE`, `TRIGGERED`, `INACTIVE` |
| created_at | `DATETIME` | |
| updated_at | `DATETIME` | |

### ALERT_HISTORY
A permanent record of every alert that fired.

| Attribute | Type | Notes |
|---|---|---|
| **history_id** | `INT AUTO_INCREMENT` | |
| alert_id *(FK)* | `INT` | → `alerts` |
| triggered_price | `DECIMAL(20,8)` | |
| triggered_at | `DATETIME(3)` | |
| notification_status | `ENUM` | `PENDING`, `SENT`, `FAILED`, `ABANDONED` |
| attempts | `INT` | retry counter |
| last_attempt_at | `DATETIME` | nullable |

### TELEGRAM_CONNECTIONS
Links an account to a Telegram chat. **One per user.**

| Attribute | Type | Notes |
|---|---|---|
| **connection_id** | `INT AUTO_INCREMENT` | |
| user_id *(FK)* | `INT` | → `users`, **`UNIQUE`** — this enforces 1:1 |
| chat_id | `VARCHAR(50)` | nullable until linking completes |
| link_token | `VARCHAR(36)` | nullable, `UNIQUE`, the one-time code |
| connected_at | `DATETIME` | nullable |
| created_at | `DATETIME` | |

### PRICE_TICKS
A rolling ~2-minute history of prices. Written once per second, pruned continuously.
Holds roughly 1,200 rows at any moment and does not grow.

| Attribute | Type | Notes |
|---|---|---|
| **tick_id** | `BIGINT AUTO_INCREMENT` | `BIGINT` because rows are created fast |
| asset_id *(FK)* | `INT` | → `assets` |
| price | `DECIMAL(20,8)` | |
| fetched_at | `DATETIME(3)` | **millisecond precision** — see §6 |

---

## 3. Relationships

```
                        ┌───────────────────────┐
                        │        USERS          │
                        └───────────────────────┘
                          │    │    │         │
         ┌────────────────┘    │    │         └──────────────┐
         │ 1              1    │    │ 1                    1 │
         │                     │    │                        │
         ▼ N                   │    ▼ N                      ▼ 1
  ┌─────────────┐              │  ┌───────────┐   ┌──────────────────────┐
  │  SESSIONS   │              │  │ WATCHLIST │   │ TELEGRAM_CONNECTIONS │
  └─────────────┘              │  └───────────┘   └──────────────────────┘
                               │        │ N
                               │        │
                               │        ▼ 1
                               │  ┌───────────┐
                               │  │  ASSETS   │
                               │  └───────────┘
                               │     │      │
                               │ 1   │ 1    │ 1
                               ▼ N   ▼ N    ▼ N
                        ┌──────────┐  ┌─────────────┐
                        │  ALERTS  │  │ PRICE_TICKS │
                        └──────────┘  └─────────────┘
                              │ 1
                              ▼ N
                     ┌─────────────────┐
                     │  ALERT_HISTORY  │
                     └─────────────────┘
```

| # | Relationship | Cardinality | Participation |
|---|---|---|---|
| 1 | USER **has** SESSION | 1 : N | USER partial, SESSION total |
| 2 | USER **creates** ALERT | 1 : N | USER partial, ALERT total |
| 3 | ASSET **is watched by** ALERT | 1 : N | ASSET partial, ALERT total |
| 4 | ALERT **produces** ALERT_HISTORY | 1 : N | ALERT partial, HISTORY total |
| 5 | USER **watches** ASSET | **M : N** | both partial |
| 6 | USER **connects** TELEGRAM | 1 : 1 | USER partial, TELEGRAM total |
| 7 | ASSET **has** PRICE_TICK | 1 : N | ASSET partial, TICK total |

### Three notes that will come up in the viva

**`watchlist` is a relationship, not an entity.** It is the M:N between USERS and
ASSETS. In Chen notation draw it as a **diamond** with `added_at` hanging off it as a
relationship attribute, *not* as a rectangle. It becomes a table only because
relational databases cannot store M:N directly. Its primary key is the pair
`(user_id, asset_id)` — which is also what makes it impossible to add the same coin
twice.

**`alerts` IS an entity, even though it sits between two others.** It has its own
identity and its own attributes (`target_price`, `status`, …), and two alerts can
exist for the same user-and-coin pair. That is what distinguishes an entity from a
relationship.

**`telegram_connections` is 1:1, enforced by `UNIQUE(user_id)`** — not by the foreign
key. A plain FK would allow many rows per user. The `UNIQUE` is what makes it 1:1,
and it is worth pointing at when asked.

---

## 4. Relational schema

```
USERS( user_id, name, email, password_hash, password_salt, created_at )
    PK: user_id
    AK: email

ASSETS( asset_id, symbol, name, market, currency, last_price, last_price_at )
    PK: asset_id
    AK: symbol

SESSIONS( session_id, user_id, created_at, expires_at )
    PK: session_id
    FK: user_id  -> USERS(user_id)   ON DELETE CASCADE

WATCHLIST( user_id, asset_id, added_at )
    PK: (user_id, asset_id)
    FK: user_id  -> USERS(user_id)    ON DELETE CASCADE
    FK: asset_id -> ASSETS(asset_id)  ON DELETE CASCADE

ALERTS( alert_id, user_id, asset_id, condition_type, target_price,
        percent_change, baseline_price, status, created_at, updated_at )
    PK: alert_id
    FK: user_id  -> USERS(user_id)    ON DELETE CASCADE
    FK: asset_id -> ASSETS(asset_id)  ON DELETE CASCADE

ALERT_HISTORY( history_id, alert_id, triggered_price, triggered_at,
               notification_status, attempts, last_attempt_at )
    PK: history_id
    FK: alert_id -> ALERTS(alert_id)  ON DELETE CASCADE

TELEGRAM_CONNECTIONS( connection_id, user_id, chat_id, link_token,
                      connected_at, created_at )
    PK: connection_id
    AK: user_id       (UNIQUE — enforces the 1:1)
    AK: link_token
    FK: user_id  -> USERS(user_id)    ON DELETE CASCADE

PRICE_TICKS( tick_id, asset_id, price, fetched_at )
    PK: tick_id
    FK: asset_id -> ASSETS(asset_id)  ON DELETE CASCADE
```

**Every foreign key is `ON DELETE CASCADE.`** Delete a user and their sessions,
alerts, watchlist entries, Telegram link and alert history all go with them —
enforced by the database, not by remembering to do it in code.

---

## 5. Why `target_price` is always an absolute price

This is the main design decision in the schema and the one most worth explaining.

A user can ask for a percentage alert — *"tell me if ETH rises 5%."* We do **not**
store that as a percentage to be worked out later. At the moment the alert is
created we read the current price and store the resulting price:

```
ETH is at 1623.10, user asks for +5%

  stored:  target_price    = 1704.255
           percent_change  = 5.0000      (display only)
           baseline_price  = 1623.10     (display only)
```

**Two payoffs:**

1. The alert engine only ever compares two numbers. There are three condition types
   in the interface and **two comparisons in the code** — a percentage alert is just
   a crossing whose target was computed at creation.

2. It removes a real ambiguity. *"Up 5%"* — from when? From creation? From midnight?
   From 24 hours ago? Fixing the baseline at creation answers that once, visibly,
   instead of leaving it to be guessed later.

`percent_change` and `baseline_price` exist only so the dashboard can display
*"+5% from $1,623.10"* instead of a bare number.

---

## 6. MySQL specifics that actually matter

### `ENGINE=InnoDB` on every table — not optional

WAMP's MySQL defaults to the **MyISAM** engine. MyISAM **accepts foreign key syntax
and then silently ignores it.** No error, no warning — the constraints simply do not
exist.

Without `ENGINE=InnoDB`, you would draw a perfect ER diagram, run the `CREATE TABLE`
statements, and end up with a database enforcing none of the relationships on it.
Verified on the real database: all 8 tables are InnoDB and all 8 foreign keys exist.

MyISAM also has no transactions.

### `DECIMAL(20,8)` for every price — never `FLOAT` or `DOUBLE`

Floating point cannot represent decimal fractions exactly:

```
0.1 + 0.2  ===  0.30000000000000004     (in every language, not just JS)
```

This entire application is built on comparing prices. A stored value of
`99999.99999999` instead of `100000.00` means an alert **silently never fires** — and
nobody notices a notification that did not arrive.

`DECIMAL` stores exact decimal digits. `(20,8)` is 20 digits total with 8 after the
point, enough for coins priced at `0.00000042`.

### `DATETIME(3)` on `price_ticks.fetched_at` and `alert_history.triggered_at`

The `(3)` means milliseconds. Plain `DATETIME` stores whole seconds only, and we
write one tick per coin per second — without fractional precision there would be ties
with no reliable ordering, and the engine depends on reading ticks in time order.

### Indexes beyond the keys

```sql
alerts         KEY idx_alerts_active_by_asset (status, asset_id)
price_ticks    KEY idx_ticks_asset_time       (asset_id, fetched_at)
```

The first one matters most. The alert engine runs
`WHERE status='ACTIVE' AND asset_id=?` many times a minute, forever. Without the
index MySQL reads the whole table every time. Mentioning that you indexed for a known
query pattern — rather than scattering indexes everywhere — is worth marks.

---

## 7. Two honest discussion points

These are both deliberate, and both are things a DBMS examiner may well pick on. It
is much better to raise them yourself than to be caught by them.

### `assets.last_price` is denormalised

`price_ticks` already holds every price, so the newest one is **derived data** —
strictly, storing it again breaks normalisation.

**Why it is there anyway:** the dashboard needs "current price of all 10 coins" on
every page load. Without this column that means finding the newest row per asset in a
table of thousands — either a correlated subquery, a window function, or ten separate
queries. One indexed column read is simpler and far faster.

**Why it is safe:** the price worker writes the tick and updates this column in the
same cycle, so there is exactly one code path writing both and they cannot drift
apart.

This is a normal, defensible denormalisation: trading a little redundancy for a lot
of read performance, with a single writer keeping it consistent.

### `alerts` has attributes that are only used for some condition types

`percent_change` and `baseline_price` are `NULL` unless `condition_type` is
`PERCENT_CHANGE`. Strictly this is optional-attributes-by-subtype.

**The textbook alternative** is specialisation: an `alerts` supertype plus a
`percent_alerts` subtype table holding the two extra columns. That is more correct,
and for two nullable display-only columns it means an extra table and a JOIN on every
read.

**Our reasoning:** the two columns are never used in any comparison — the engine only
ever reads `target_price`. They exist purely so the dashboard can render
*"+5% from $1,623.10"*. A whole subtype table to hold two presentational fields is
not worth it at this scale.

Saying *"we considered specialisation and chose not to, because…"* is a much stronger
answer than not having noticed.

---

## 8. Normalisation

**All eight tables are in BCNF.**

| Table | Functional dependency | Note |
|---|---|---|
| USERS | `user_id → {all}`, `email → {all}` | both determinants are candidate keys |
| ASSETS | `asset_id → {all}`, `symbol → {all}` | both candidate keys |
| SESSIONS | `session_id → {all}` | |
| WATCHLIST | `(user_id, asset_id) → added_at` | no partial dependency — `added_at` depends on the whole key, so 2NF holds |
| ALERTS | `alert_id → {all}` | |
| ALERT_HISTORY | `history_id → {all}` | |
| TELEGRAM_CONNECTIONS | `connection_id → {all}`, `user_id → {all}` | both candidate keys |
| PRICE_TICKS | `tick_id → {all}` | |

Checked in order:

- **1NF** — every attribute is atomic. No repeating groups, no comma-separated lists.
- **2NF** — only `watchlist` has a composite key, and its single non-key attribute
  depends on both parts of it.
- **3NF** — no non-key attribute determines another non-key attribute anywhere.
- **BCNF** — every determinant listed above is a candidate key.

The one caveat is `assets.last_price`, which is derived from `price_ticks` rather
than being a functional dependency violation. That is the denormalisation discussed
in §7, not a normalisation error.

---

## 9. Checklist before you get it signed

- [ ] All 8 entities drawn (not just the 5 from the original plan)
- [ ] `watchlist` drawn as an **M:N relationship**, with `added_at` as a relationship
      attribute — not as an entity
- [ ] `telegram_connections` shown as **1:1**, and you can say the `UNIQUE` on
      `user_id` is what enforces it
- [ ] Every foreign key marked, cascade behaviour noted
- [ ] Price attributes labelled `DECIMAL(20,8)`, not "number" or "float"
- [ ] `condition_type` and `status` shown as constrained/enumerated
- [ ] Composite key on `watchlist` clearly marked
- [ ] You can answer: *"why is there a `price_ticks` table?"*
      → the engine compares the previous price to the current one, and the previous
      price has to survive a server restart
- [ ] You can answer: *"why store `last_price` when `price_ticks` has it?"* → §7

---

## 10. Reference

| | |
|---|---|
| Runnable schema | `backend/database/schema.sql` |
| Seed data (10 coins) | `backend/database/seed.sql` |
| Rebuild the database | `npm run db:setup` |
| Browse the tables | phpMyAdmin at `localhost/phpmyadmin`, database `price_tracker` |

Database name: **`price_tracker`** · charset `utf8mb4` · collation `utf8mb4_unicode_ci`

> One note on that collation: it is **accent- and case-insensitive**, so
> `supreeth@example.com`, `supreetĥ@example.com` and a version with a zero-width space
> all match the same row. That is verified behaviour, not a guess. The backend now
> rejects non-ASCII email addresses at validation so this cannot be exploited — worth
> knowing if the subject of collations comes up.
