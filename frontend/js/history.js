// Every time one of the logged-in user's alerts fired.
async function load() {
  try {
    const rows = await api("GET", "/api/history");

    fillTable(
      rows.map(function (row) {
        return [
          row.name ? row.name + " (" + row.symbol + ")" : row.symbol,
          money(row.triggered_price),
          new Date(row.triggered_at).toLocaleString(),
          row.notification_status,
        ];
      }),
      "No alerts have fired yet.",
      4
    );
  } catch (err) {
    showStatus(err.message, "error");
  }
}

load();
setInterval(load, 3000);
