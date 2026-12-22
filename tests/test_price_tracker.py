"""
Simple Selenium Test Suite for Price Tracker
Run:
    python tests/test_price_tracker.py
    python tests/test_price_tracker.py --url http://localhost:3001
    python tests/test_price_tracker.py --url http://localhost:3001 --headless
"""

import sys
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


def test_open_set_alerts():
    driver.find_element(By.CSS_SELECTOR, ".hero-btn").click()
    wait.until(EC.url_contains("set-alert.html"))
    assert driver.title == "Set Alerts"


def test_live_price_loads():
    wait_for_price()
    price = driver.find_element(By.ID, "selected-price-value").text
    assert price.startswith("$") and price != "$--"


def test_search_and_select_coin():
    select_coin("eth", "ETHUSDT")
    assert driver.find_element(By.ID, "selected-symbol-name").text == "Ethereum"


def test_direction_toggle():
    btn_above = driver.find_element(By.ID, "btn-above")
    btn_below = driver.find_element(By.ID, "btn-below")

    btn_below.click()
    assert "active" in btn_below.get_attribute("class")

    btn_above.click()
    assert "active" in btn_above.get_attribute("class")


def test_form_validation():
    target = driver.find_element(By.ID, "target-price-input")
    save_btn = driver.find_element(By.ID, "set-alert-btn")
    status = driver.find_element(By.ID, "form-status")

    # Empty price should show error
    target.clear()
    save_btn.click()
    wait.until(lambda d: "greater than 0" in status.text)

    # Price already reached (ABOVE $1) should show backend error
    target.send_keys("1")
    save_btn.click()
    wait.until(lambda d: "already above" in status.text.lower())


def test_create_reload_and_delete_alert():
    select_coin("btc", "BTCUSDT")
    wait_for_price()

    count_before = int(driver.find_element(By.ID, "alerts-count").text)
    status = driver.find_element(By.ID, "form-status")

    # Enter +25% so alert stays ACTIVE, then save
    pct_box = driver.find_element(By.ID, "percent-offset-input")
    pct_box.clear()
    pct_box.send_keys("25")
    driver.find_element(By.ID, "set-alert-btn").click()

    wait.until(lambda d: "saved!" in status.text)
    wait.until(lambda d: int(d.find_element(By.ID, "alerts-count").text) == count_before + 1)

    # Refresh page to prove alert was saved in MySQL
    driver.refresh()
    wait_for_price()
    assert int(driver.find_element(By.ID, "alerts-count").text) == count_before + 1

    # Delete the test alert (retry if 1s table refresh replaces button)
    def click_delete(d):
        try:
            d.find_element(By.CSS_SELECTOR, "#alerts-list button.alert-delete-btn").click()
            return True
        except StaleElementReferenceException:
            return False

    wait.until(click_delete)
    wait.until(lambda d: "deleted." in d.find_element(By.ID, "form-status").text)
    wait.until(lambda d: int(d.find_element(By.ID, "alerts-count").text) == count_before)


def test_wrong_coin_intentional_fail():
    # Intentional FAIL demo 1: wrong coin name
    actual = driver.find_element(By.ID, "selected-symbol-name").text
    assert actual == "Dogecoin", f"Expected Dogecoin but got {actual}"

def test_wrong_title_intentional_fail():
    # Intentional FAIL demo 2: wrong page title
    assert driver.title == "Stock Tracker", f"Expected Stock Tracker but got {driver.title}"

# --- Run all tests ---
tests = [
    ("1. Home page loads", test_home_page),
    ("2. ABOUT popup alert works", test_about_popup),
    ("3. Navigate to Set Alerts page", test_open_set_alerts),
    ("4. Live crypto price loads", test_live_price_loads),
    ("5. Search & select Ethereum", test_search_and_select_coin),
    ("6. ABOVE / BELOW toggle works", test_direction_toggle),
    ("7. Form validation (empty & $1)", test_form_validation),
    ("8. Create, reload & delete alert", test_create_reload_and_delete_alert),
    ("9. Coin name is Dogecoin (expected FAIL)", test_wrong_coin_intentional_fail),
    ("10. Page title is Stock Tracker (expected FAIL)", test_wrong_title_intentional_fail),
]

passed = 0
print(f"\nRunning {len(tests)} Selenium tests on {BASE_URL}...\n")
try:
    for name, func in tests:
        if run_test(name, func):
            passed += 1
finally:
    driver.quit()

print(f"\nResult: {passed}/{len(tests)} tests passed.\n")
sys.exit(0 if passed == len(tests) else 1)
