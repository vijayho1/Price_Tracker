// Coins currently in the logged-in user's watchlist.
async function load() {
  try {
    const coins = await api("GET", "/api/watchlist");

    fillTable(
      coins.map(function (coin) {
        return [
          coin.name + " (" + coin.symbol + ")",
          money(coin.last_price),
          new Date(coin.added_at).toLocaleString(),
          [
            link("Chart", "chart.html?symbol=" + encodeURIComponent(coin.symbol)),
            link("Set alert", "set-alert.html?symbol=" + encodeURIComponent(coin.symbol)),
          ],
          button("Remove", async function () {
            await api("DELETE", "/api/watchlist/" + encodeURIComponent(coin.symbol));
            showStatus(coin.symbol + " removed from watchlist.", "success");
            await load();
          }),
        ];
      }),
      "Your watchlist is empty. Add coins from the Markets page.",
      5
    );
  } catch (err) {
    showStatus(err.message, "error");
  }
}

load();
setInterval(load, 5000);
