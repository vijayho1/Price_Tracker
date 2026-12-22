# Selenium Testing Guide — Price Tracker

A simple, exam-friendly guide explaining **what Selenium is**, **how it works**, **what our 8 tests do**, and **how to run them**.

> **TL;DR — Exam & Viva Cheat Sheet**
>
> **Important Topics to Remember:**
> 1. **Selenium WebDriver** — automates a real browser (Chrome) for **End-to-End (E2E)** testing (UI + API + MySQL together).
> 2. **Selenium Manager** — auto-matches ChromeDriver to your Chrome version (no manual download).
> 3. **Locators** — how we find elements: `By.ID` (best/fastest), `By.CSS_SELECTOR`, `By.XPATH`.
> 4. **Explicit Waits** — `WebDriverWait` + `expected_conditions` (waits until ready, better than `time.sleep`).
> 5. **Assertions** — `assert condition` checks expected vs actual result (pass/fail).
> 6. **Browser Actions** — `get()`, `click()`, `send_keys()`, `refresh()`, `switch_to.alert`, `quit()`.
> 7. **Common Exceptions** — `TimeoutException`, `StaleElementReferenceException` (page refreshed element mid-click), `ElementNotInteractableException`, `ElementClickInterceptedException`.
> 8. **Headless Mode** — `--headless=new` runs Chrome with no visible window.
>
> **Step-by-Step Flow:**
> 1. Launch Chrome (`webdriver.Chrome(options=options)`).
> 2. Open app URL (`driver.get(f"{BASE_URL}/index.html")`).
> 3. Find elements → interact (`click`, `send_keys`) → wait (`WebDriverWait`).
> 4. Check results with `assert` → print `[PASS]` or `[FAIL]`.
> 5. Close Chrome cleanly in `finally: driver.quit()`.
>
> **What Each of the 8 Tests Does:**
> 1. **Home page loads** — checks title is `Set Market Alerts` and `Set Alerts` button is visible.
> 2. **ABOUT popup alert** — clicks `ABOUT`, checks JS `alert()` text, clicks OK.
> 3. **Navigate to Set Alerts** — clicks button and confirms URL changes to `set-alert.html`.
> 4. **Live crypto price loads** — waits for a real `$` price from Binance via backend API.
> 5. **Search & select Ethereum** — searches `"eth"`, clicks `ETHUSDT`, checks name updates.
> 6. **ABOVE / BELOW toggle** — clicks both buttons and checks `active` class switches.
> 7. **Form validation** — checks empty price error and `ABOVE $1` ("already above") error.
> 8. **Create, reload & delete alert** — saves BTC `+25%` alert, refreshes page (proves MySQL saved it), deletes it.
>
> **Easy Code Inference (What the Code Means):**
> - `WebDriverWait(driver, 15).until(...)` → *"Wait up to 15s until the condition becomes True."*
> - `popup = wait.until(EC.alert_is_present()); popup.accept()` → *"Wait for JS popup and click OK."*
> - `Keys.CONTROL, "a"` + `Keys.BACKSPACE` → *"Clears search box like a human without triggering blur."*
> - `except StaleElementReferenceException: return False` → *"Page refreshes every 1s; if element refreshed mid-click, retry."*
> - `scrollIntoView({block: 'center'})` → *"Scroll to center so the navbar doesn't cover the click."*
> - `finally: driver.quit()` → *"Always close Chrome when done, even if a test fails."*

---

## 1. How Selenium Works

```mermaid
flowchart LR
    A["tests/test_price_tracker.py\n(Simple Python Script)"] --> B["Selenium WebDriver\n(Commands)"]
    B --> C["ChromeDriver\n(Auto-managed)"]
    C --> D["Google Chrome\n(Visible or Headless)"]
    D --> E["Express Server\n(http://localhost:3000)"]
    E --> F["MySQL Database\n(assets & alerts)"]
    E --> G["Binance Public API\n(Live prices)"]
```

1. Python sends commands (*open URL*, *find button*, *click*).
2. **Selenium Manager** automatically handles the matching ChromeDriver for Chrome.
3. Chrome interacts with the real Price Tracker app, Express backend, MySQL database, and live Binance prices.
4. `assert` checks if the result matches what we expect.

---

## 2. How to Run

### One-time Setup
```bash
pip install -r tests/requirements.txt
```

### Step 1 — Start the server (Terminal 1)
```bash
npm start
```
*(If port `3000` is busy: `$env:PORT = "3001"; npm start`)*

### Step 2 — Run the Selenium tests (Terminal 2)
```bash
python tests/test_price_tracker.py
```
Or with custom port / headless mode:
```bash
python tests/test_price_tracker.py --url http://localhost:3001
python tests/test_price_tracker.py --url http://localhost:3001 --headless
```

### Verified Output
```text
Running 8 Selenium tests on http://localhost:3001...

  [PASS] 1. Home page loads
  [PASS] 2. ABOUT popup alert works
  [PASS] 3. Navigate to Set Alerts page
  [PASS] 4. Live crypto price loads
  [PASS] 5. Search & select Ethereum
  [PASS] 6. ABOVE / BELOW toggle works
  [PASS] 7. Form validation (empty & $1)
  [PASS] 8. Create, reload & delete alert

Result: 8/8 tests passed.
```

---

## 3. Common Troubleshooting

| Error | Fix |
|-------|-----|
| `ModuleNotFoundError: No module named 'selenium'` | Run `pip install -r tests/requirements.txt` |
| `net::ERR_CONNECTION_REFUSED` | Start the Price Tracker server first (`npm start`) |
| Wrong page on port `3000` | Another app uses `3000` — run on `3001` with `--url http://localhost:3001` |
| `StaleElementReferenceException` | Re-find the element after `refresh()` or inside a retry wait |
| `Invalid default value for 'created_at'` (MySQL 5.0) | Already fixed in `backend/schema.sql` using `TIMESTAMP` |

---

## 4. How to Add a New Test

1. Write a short function in `tests/test_price_tracker.py`:
   ```python
   def test_heading_visible():
       assert driver.find_element(By.CSS_SELECTOR, ".price-heading").text == "Current Price"
   ```
2. Add it to the `tests` list at the bottom of the file:
   ```python
   ("9. Heading is visible", test_heading_visible),
   ```
