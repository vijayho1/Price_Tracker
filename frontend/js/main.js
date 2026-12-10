document.addEventListener("DOMContentLoaded", function () {
  document.querySelectorAll("[data-info]").forEach(function (link) {
    link.addEventListener("click", function (event) {
      event.preventDefault();
      var type = link.getAttribute("data-info");
      if (type === "about") {
        alert("Price Tracker: fetches live Binance crypto prices every 1s and triggers alerts when target prices are reached.");
      } else {
        alert("Tips: pick a coin, choose ABOVE or BELOW, enter a target price, and click Set Alert.");
      }
    });
  });
});
