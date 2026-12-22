// Login and register form handlers.
const loginForm = document.getElementById("login-form");
const registerForm = document.getElementById("register-form");
const form = loginForm || registerForm;

if (form) {
  form.addEventListener("submit", async function (event) {
    event.preventDefault();
    const details = Object.fromEntries(new FormData(form));

    try {
      if (registerForm) {
        await api("POST", "/api/register", details);
      }
      await api("POST", "/api/login", details);
      location.href = "markets.html";
    } catch (err) {
      showStatus(err.message, "error");
    }
  });
}
