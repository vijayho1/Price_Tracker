// All coins with live prices and watchlist Add/Remove toggle.
async function load() {
  try {
    const coins = await api("GET", "/api/assets");

    // Check login cleanly so logged-out visitors see prices without 401 errors.
    const me = await fetch("/api/me").then((r) => (r.ok ? r.json() : null));
    let watched = [];
    if (me && me.loggedIn) {
      const watchlist = await api("GET", "/api/watchlist");
      watched = watchlist.map((w) => w.symbol);
    }

    fillTable(
      coins.map(function (coin) {
        const isWatched = watched.includes(coin.symbol);
        const toggle = button(isWatched ? "Remove" : "Add", async function () {
          if (isWatched) {
            await api("DELETE", "/api/watchlist/" + encodeURIComponent(coin.symbol));
            showStatus(coin.symbol + " removed from watchlist.", "success");
          } else {
            await api("POST", "/api/watchlist", { symbol: coin.symbol });
            showStatus(coin.symbol + " added to watchlist.", "success");
          }
          await load();
        });
        return [
          coin.name + " (" + coin.symbol + ")",
          money(coin.last_price),
          toggle,
          [
            link("Chart", "chart.html?symbol=" + encodeURIComponent(coin.symbol)),
            link("Set alert", "set-alert.html?symbol=" + encodeURIComponent(coin.symbol)),
          ],
        ];
      }),
      "No coins.",
      4
    );
  } catch (err) {
    showStatus(err.message, "error");
  }
}

load();
setInterval(load, 5000);
