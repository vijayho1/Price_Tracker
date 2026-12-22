// Helpers shared across all pages.

async function api(method, url, body) {
  const response = await fetch(url, {
    method: method,
    headers: { "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await response.json();

  if (response.status === 401 && url !== "/api/login") {
    location.href = "login.html";
    throw new Error(data.error || "Please log in");
  }
  if (!response.ok) {
    throw new Error(data.error || "Request failed");
  }
  return data;
}

function money(value) {
  if (value === null || value === undefined || value === "") return "--";
  const num = Number(value);
  if (!Number.isFinite(num)) return "--";
  return "$" + num.toLocaleString("en-US", { maximumFractionDigits: 8 });
}

function showStatus(message, type) {
  const box = document.getElementById("form-status");
  if (!box) return;
  box.textContent = message || "";
  box.className = "form-status " + (type || "error");
}

function button(label, onClick) {
  const element = document.createElement("button");
  element.type = "button";
  element.className = "alert-delete-btn";
  element.textContent = label;
  element.onclick = async function () {
    try {
      await onClick();
    } catch (err) {
      showStatus(err.message);
    }
  };
  return element;
}

function link(label, href) {
  const element = document.createElement("a");
  element.textContent = label;
  element.href = href;
  return element;
}

// Fills <tbody id="rows">. Each row is an array of strings, Nodes, or arrays of Nodes.
function fillTable(rows, emptyText, colCount) {
  const body = document.getElementById("rows");
  if (!body) return;
  body.replaceChildren();

  for (const cells of rows) {
    const tr = body.insertRow();
    for (const cell of cells) {
      const td = tr.insertCell();
      if (Array.isArray(cell)) {
        const wrap = document.createElement("div");
        wrap.className = "action-cell";
        wrap.append(...cell);
        td.appendChild(wrap);
      } else {
        td.append(cell);
      }
    }
  }

  if (rows.length === 0) {
    const td = body.insertRow().insertCell();
    td.colSpan = colCount || 5;
    td.textContent = emptyText;
  }
}

// Updates the navbar LOGIN link to LOGOUT when a session is active.
fetch("/api/me")
  .then(function (response) {
    return response.ok ? response.json() : null;
  })
  .then(function (data) {
    if (!data || !data.loggedIn) return;
    const authLink = document.getElementById("auth-link");
    if (!authLink) return;
    authLink.textContent = "LOGOUT";
    authLink.title = "Signed in as " + data.user.name;
    authLink.href = "#logout";
    authLink.onclick = async function (event) {
      event.preventDefault();
      await api("POST", "/api/logout");
      location.href = "index.html";
    };
  })
  .catch(function () {});
