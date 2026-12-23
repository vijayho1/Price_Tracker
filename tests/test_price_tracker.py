"""
Selenium End-to-End Test Suite for Price Tracker
Run:
    python tests/test_price_tracker.py
    python tests/test_price_tracker.py --url http://localhost:3001
    python tests/test_price_tracker.py --url http://localhost:3001 --headless
"""

import sys
import time
from selenium import webdriver
from selenium.common.exceptions import (
    ElementClickInterceptedException,
    ElementNotInteractableException,
    StaleElementReferenceException,
)
from selenium.webdriver.chrome.options import Options
from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys
from selenium.webdriver.support import expected_conditions as EC
from selenium.webdriver.support.ui import WebDriverWait

# --- Settings ---
BASE_URL = "http://localhost:3000"
if "--url" in sys.argv:
    BASE_URL = sys.argv[sys.argv.index("--url") + 1].rstrip("/")

TEST_EMAIL = f"selenium_{int(time.time())}@example.com"
if "--email" in sys.argv:
    TEST_EMAIL = sys.argv[sys.argv.index("--email") + 1]
TEST_PASS = "SeleniumTest123!"

options = Options()
options.add_argument("--window-size=1280,900")
if "--headless" in sys.argv:
    options.add_argument("--headless=new")

driver = webdriver.Chrome(options=options)
wait = WebDriverWait(driver, 15)


# --- Small helper functions ---
def wait_for_price():
    """Wait until a real '$' price is displayed."""
    wait.until(lambda d: d.find_element(By.ID, "selected-price-value").text.startswith("$"))


def select_coin(query, symbol):
    """Search for a coin in the dropdown and click it."""
    def pick(d):
        try:
            search = d.find_element(By.ID, "symbol-search")
            search.click()
            search.send_keys(Keys.CONTROL, "a")
            search.send_keys(Keys.BACKSPACE)
            search.send_keys(query)

            xpath = f"//div[@id='symbol-dropdown']//button[contains(., '{symbol}')]"
            option = d.find_element(By.XPATH, xpath)
            d.execute_script("arguments[0].scrollIntoView({block: 'center'});", option)
            option.click()
            return d.find_element(By.ID, "selected-symbol-code").text == symbol
        except (StaleElementReferenceException, ElementNotInteractableException, ElementClickInterceptedException):
            return False

    wait.until(pick)


def click_alert_button(label):
    """Click an alert table action button by exact label (retries across 1s refreshes)."""
    def click_it(d):
        try:
            btn = d.find_element(By.XPATH, f"//tbody[@id='alerts-list']//button[text()='{label}']")
            btn.click()
            return True
        except (StaleElementReferenceException, ElementClickInterceptedException):
            return False

    wait.until(click_it)


def run_test(name, func):
    """Run one test function and print PASS or FAIL."""
    try:
        func()
        print(f"  [PASS] {name}")
        return True
    except Exception as e:
        print(f"  [FAIL] {name} -> {e}")
        return False


# --- Tests ---
def test_home_page():
    driver.get(f"{BASE_URL}/index.html")
    assert driver.title == "Set Market Alerts"
    assert driver.find_element(By.CSS_SELECTOR, ".hero-btn").is_displayed()


def test_about_popup():
    driver.find_element(By.CSS_SELECTOR, "a[data-info='about']").click()
    popup = wait.until(EC.alert_is_present())
    assert "Price Tracker" in popup.text
    popup.accept()


def test_auth_redirect_and_register():
    # Clicking Set Alerts while logged out redirects to login.html
    driver.find_element(By.CSS_SELECTOR, ".hero-btn").click()
    wait.until(EC.url_contains("login.html"))

    # Navigate to register page and create a test account (auto logs in -> markets.html)
    driver.find_element(By.CSS_SELECTOR, "a[href='register.html']").click()
    wait.until(EC.url_contains("register.html"))
    driver.find_element(By.NAME, "name").send_keys("Selenium User")
    driver.find_element(By.NAME, "email").send_keys(TEST_EMAIL)
    driver.find_element(By.NAME, "password").send_keys(TEST_PASS)
    driver.find_element(By.CSS_SELECTOR, "#register-form button[type='submit']").click()

    wait.until(EC.url_contains("markets.html"))
    wait.until(lambda d: d.find_element(By.ID, "auth-link").text == "LOGOUT")


def test_markets_and_watchlist():
    # Wait for live '$' prices on Markets page
    wait.until(lambda d: "$" in d.find_element(By.ID, "rows").text)

    # Add Ethereum to watchlist
    def click_add_eth(d):
        try:
            btn = d.find_element(By.XPATH, "//tbody[@id='rows']//tr[contains(., 'ETHUSDT')]//button[text()='Add']")
            btn.click()
            return True
        except StaleElementReferenceException:
            return False

    wait.until(click_add_eth)
    wait.until(lambda d: "ETHUSDT added" in d.find_element(By.ID, "form-status").text)

    # Verify it appears on Watchlist page, then remove it
    driver.get(f"{BASE_URL}/watchlist.html")
    wait.until(lambda d: "ETHUSDT" in d.find_element(By.ID, "rows").text)

    def click_remove_eth(d):
        try:
            btn = d.find_element(By.XPATH, "//tbody[@id='rows']//tr[contains(., 'ETHUSDT')]//button[text()='Remove']")
            btn.click()
            return True
        except StaleElementReferenceException:
            return False

    wait.until(click_remove_eth)
    wait.until(lambda d: "empty" in d.find_element(By.ID, "rows").text.lower())


def test_open_set_alerts_and_live_price():
    driver.get(f"{BASE_URL}/set-alert.html")
    assert driver.title == "Set Alerts"
    wait_for_price()
    price = driver.find_element(By.ID, "selected-price-value").text
    assert price.startswith("$") and price != "$--"


def test_search_and_select_coin():
    select_coin("eth", "ETHUSDT")
    assert driver.find_element(By.ID, "selected-symbol-name").text == "Ethereum"


def test_condition_toggles():
    btn_above = driver.find_element(By.ID, "btn-above")
    btn_below = driver.find_element(By.ID, "btn-below")
    btn_percent = driver.find_element(By.ID, "btn-percent")

    btn_below.click()
    assert "active" in btn_below.get_attribute("class")

    btn_percent.click()
    assert "active" in btn_percent.get_attribute("class")
    assert driver.find_element(By.ID, "target-price-input").get_attribute("disabled")

    btn_above.click()
    assert "active" in btn_above.get_attribute("class")
    assert not driver.find_element(By.ID, "target-price-input").get_attribute("disabled")


def test_form_validation():
    target = driver.find_element(By.ID, "target-price-input")
    save_btn = driver.find_element(By.ID, "set-alert-btn")
    status = driver.find_element(By.ID, "form-status")

    target.clear()
    save_btn.click()
    wait.until(lambda d: "greater than 0" in status.text)

    target.send_keys("1")
    save_btn.click()
    wait.until(lambda d: "already above" in status.text.lower())


def test_create_reload_toggle_and_delete_alert():
    select_coin("btc", "BTCUSDT")
    wait_for_price()

    count_before = int(driver.find_element(By.ID, "alerts-count").text)
    status = driver.find_element(By.ID, "form-status")

    pct_box = driver.find_element(By.ID, "percent-offset-input")
    pct_box.clear()
    pct_box.send_keys("25")
    driver.find_element(By.ID, "set-alert-btn").click()

    wait.until(lambda d: "saved!" in status.text)
    wait.until(lambda d: int(d.find_element(By.ID, "alerts-count").text) == count_before + 1)

    # Refresh to confirm MySQL persistence
    driver.refresh()
    wait_for_price()
    assert int(driver.find_element(By.ID, "alerts-count").text) == count_before + 1

    # Toggle ACTIVE -> INACTIVE
    click_alert_button("Turn off")
    wait.until(lambda d: "INACTIVE" in d.find_element(By.ID, "alerts-list").text)

    # Delete the test alert
    click_alert_button("Delete")
    wait.until(lambda d: "deleted." in d.find_element(By.ID, "form-status").text)
    wait.until(lambda d: int(d.find_element(By.ID, "alerts-count").text) == count_before)


def test_history_and_telegram_pages():
    driver.get(f"{BASE_URL}/history.html")
    assert driver.title == "Alert History"
    wait.until(lambda d: "No alerts have fired yet" in d.find_element(By.ID, "rows").text)

    driver.get(f"{BASE_URL}/telegram.html")
    assert driver.title == "Telegram Alerts"
    wait.until(lambda d: "Checking" not in d.find_element(By.ID, "tg-summary").text)


# --- Run all tests ---
tests = [
    ("1. Home page loads", test_home_page),
    ("2. ABOUT popup alert works", test_about_popup),
    ("3. Login redirect & register new user", test_auth_redirect_and_register),
    ("4. Markets live prices & watchlist add/remove", test_markets_and_watchlist),
    ("5. Set Alerts page & live crypto price", test_open_set_alerts_and_live_price),
    ("6. Search & select Ethereum", test_search_and_select_coin),
    ("7. ABOVE / BELOW / % CHANGE toggle", test_condition_toggles),
    ("8. Form validation (empty & $1)", test_form_validation),
    ("9. Create, reload, toggle & delete alert", test_create_reload_toggle_and_delete_alert),
    ("10. History & Telegram pages load", test_history_and_telegram_pages),
]

passed = 0
print(f"\nRunning {len(tests)} Selenium tests on {BASE_URL} (user: {TEST_EMAIL})...\n")
try:
    for name, func in tests:
        if run_test(name, func):
            passed += 1
finally:
    driver.quit()

print(f"\nResult: {passed}/{len(tests)} tests passed.\n")
sys.exit(0 if passed == len(tests) else 1)
