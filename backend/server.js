/**
 * SERVER -- the entry point of the whole backend.
 *
 * This file does four things and nothing else:
 *   1. Creates the Express application
 *   2. Switches on the middleware every request passes through
 *   3. Registers the routes
 *   4. Starts listening for requests
 *
 * It deliberately contains NO business logic. When a route needs to do real
 * work, that work lives in a controller file and this file just points at it.
 * The payoff: anyone can open server.js and see the entire shape of the
 * backend on one screen.
 *
 * Start it with:   npm run dev
 *
 * Depends on: express, ./database/connection
 */

const path = require("path");
const express = require("express");
const db = require("./database/connection");
const registerAssetRoutes = require("./routes/assetRoutes");
const registerAuthRoutes = require("./routes/authRoutes");
const registerAlertRoutes = require("./routes/alertRoutes");
const registerWatchlistRoutes = require("./routes/watchlistRoutes");
const sessionService = require("./services/sessionService");
const priceWorker = require("./workers/priceMonitorWorker");

const app = express();
const PORT = Number(process.env.PORT) || 3000;

// ---------------------------------------------------------------------------
// MIDDLEWARE
//
// Middleware is any function that runs on a request BEFORE it reaches the
// route handler. Each one gets a chance to inspect or modify the request.
// ---------------------------------------------------------------------------

/**
 * Reads a JSON request body and puts it on req.body.
 *
 * The course notes used body-parser with urlencodedParser, which handles data
 * from a normal HTML <form> submission. We need the JSON version instead,
 * because our frontend is a dynamic dashboard: its JavaScript sends data
 * without reloading the page, and JSON is how it does that.
 *
 * express.json() is body-parser -- it was moved inside Express itself, so
 * there is nothing extra to install.
 */
app.use(express.json());

/**
 * Serves the frontend files.
 *
 * Instead of hosting the frontend separately, Express hands out the HTML, CSS
 * and JS from the frontend folder. One server, one address, one deployment.
 *
 * This also sidesteps a problem called CORS: browsers block a page on one
 * address from calling an API on a different address. Because our pages and
 * our API both come from localhost:3000, that restriction never applies.
 */
app.use(express.static(path.join(__dirname, "..", "frontend")));

/**
 * Logs every incoming request.
 *
 * Invaluable while building: when something does not work, this tells you
 * instantly whether the request even reached the server.
 *
 * "next" is how a middleware says "I am done, carry on to the next thing".
 * Forgetting to call it is the classic middleware bug -- the request just
 * hangs forever with no error.
 */
app.use(function (req, res, next) {
  console.log(new Date().toISOString() + "  " + req.method + " " + req.url);
  next();
});

// ---------------------------------------------------------------------------
// ROUTES
// ---------------------------------------------------------------------------

/**
 * GET /health
 *
 * Reports whether the server is alive and whether it can reach MySQL.
 *
 * Auth:    not required
 * Returns: 200 { status:"ok",    database:"connected" }
 *          503 { status:"error", database:"disconnected" }
 *
 * Note that the failure response deliberately says nothing about WHY. The
 * real MySQL error goes to our console, not to the caller: a driver error
 * message typically contains the database host, port, username and schema
 * name, and /health needs no login to read. Telling an anonymous visitor
 * exactly how our database is configured would hand them a map.
 *
 * This is the first thing to open when anything seems wrong, and later it is
 * how we will check that the background price worker is still running.
 *
 * 503 means "Service Unavailable" -- the server is up but a thing it depends
 * on is not. Using the right status code matters: monitoring tools and the
 * frontend both decide what to do based on the number, not the message.
 */
app.get("/health", function (req, res) {
  db.testConnection(function (err) {
    if (err) {
      console.error("Health check failed: " + err.message);
      return res.status(503).json({
        status: "error",
        database: "disconnected",
      });
    }

    res.json({
      status: "ok",
      database: "connected",
      uptimeSeconds: Math.floor(process.uptime()),
      time: new Date().toISOString(),

      // The project plan requires that the background worker "remains
      // running" but gave no way to tell whether it has. This is that way:
      // if lastFetchAt stops advancing, the loop has died, and it is
      // visible from a browser instead of having to be guessed at.
      worker: priceWorker.getStatus(),
    });
  });
});

/**
 * Everything under /api/assets -- the coin list, prices and chart data.
 *
 * The routes themselves live in routes/assetRoutes.js. Keeping them out of
 * this file means server.js stays a one-screen summary of the backend
 * instead of growing into a list of every endpoint in the project.
 */
registerAssetRoutes(app);

/**
 * Registration, login, logout and /me.
 */
registerAuthRoutes(app);

/**
 * Creating and managing price alerts. Every route here requires a login.
 */
registerAlertRoutes(app);

/**
 * Pinning coins to the dashboard. Also login-only.
 */
registerWatchlistRoutes(app);

// ---------------------------------------------------------------------------
// ERROR HANDLING
// ---------------------------------------------------------------------------

/**
 * Catches any URL that matched none of the routes above.
 *
 * Order matters in Express: it tries route handlers top to bottom and stops
 * at the first match. Because this one has no path, it matches everything --
 * so it MUST stay below the real routes or it would swallow them all.
 */
app.use(function (req, res) {
  res.status(404).json({ error: "Not found: " + req.method + " " + req.url });
});

/**
 * The safety net. Express recognises this as the error handler because it
 * takes FOUR arguments (err first) instead of three.
 *
 * WHY THIS EXISTS AT ALL
 * The course notes use "if (err) throw err". In a short script that is
 * perfect -- it stops the program and shows you the problem. In a long-running
 * server it is dangerous: a thrown error inside a callback crashes the entire
 * Node process, which would take the price-monitoring worker down with it.
 * One bad request from one user would stop monitoring for everybody.
 *
 * So: log the real error for us, send a short message to the user, stay alive.
 */
app.use(function (err, req, res, next) {
  console.error("Unhandled error on " + req.method + " " + req.url);
  console.error(err);
  res.status(500).json({ error: "Internal server error" });
});

// ---------------------------------------------------------------------------
// STARTUP
// ---------------------------------------------------------------------------

/**
 * We test the database BEFORE listening, so that a wrong password or a
 * stopped WAMP is reported immediately, in plain language, instead of
 * surfacing later as a mysterious failure in some unrelated feature.
 *
 * Note that we start the server either way. A database problem should not
 * stop you from reaching /health -- that is exactly when you need it most.
 */
db.testConnection(function (err) {
  if (err) {
    console.error("WARNING: cannot reach MySQL -- " + err.message);
    console.error("         Is WAMP running? Has 'npm run db:setup' been run?");
  } else {
    console.log("MySQL connected (database: " + process.env.DB_NAME + ")");

    // Housekeeping: clear out sessions that expired while the server was off.
    // They are already ignored by findUserBySession, but without this they
    // would pile up in the table forever.
    sessionService.cleanupExpiredSessions(function (err, deleted) {
      if (err) {
        console.warn("Could not clear expired sessions: " + err.message);
      } else if (deleted > 0) {
        console.log("Cleared " + deleted + " expired session(s)");
      }
    });
  }

  app.listen(PORT, function () {
    console.log("Server running at http://localhost:" + PORT);
    console.log("Health check:     http://localhost:" + PORT + "/health");

    /**
     * Start the background price worker.
     *
     * It runs inside this same Node process, not as a separate program. That
     * is deliberate: one process means one database pool, one set of logs,
     * one thing to deploy, and no chance of two programs fighting over the
     * same rows.
     *
     * It is "background" in the sense that matters -- it keeps working with
     * no browser open and no request arriving. Closing the page stops
     * nothing, which is the requirement the whole project rests on.
     *
     * Only started once the server is listening, so a failure to bind the
     * port does not leave a worker running against a server that never came
     * up.
     */
    priceWorker.start();
  });
});
