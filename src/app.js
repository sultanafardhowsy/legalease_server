const express = require("express");
const cors = require("cors");
const routes = require("./routes");

const app = express();

const allowedOrigins = [process.env.CLIENT_URL, process.env.CLIENT_URL_PROD]
  .filter(Boolean)
  .map((url) => url.replace(/\/$/, ""));

app.use(
  cors({
    origin: allowedOrigins,
    methods: ["GET", "POST", "PUT", "DELETE", "PATCH", "OPTIONS"],
    credentials: true,
  }),
);
// Stripe webhook needs the raw body to verify its signature, so it is mounted
// before express.json(), which would otherwise parse (and change) the body.
app.post(
  "/api/stripe/webhook",
  express.raw({ type: "application/json", limit: "1mb" }),
  require("./controllers/payment.controller").stripeWebhook,
);

app.use(express.json({ limit: "100kb" }));

app.get("/", (req, res) => {
  res.send("Hello World!");
});

app.use("/api", routes);

// Unknown routes
app.use((req, res) => {
  res.status(404).json({ message: "Route not found" });
});

// Central error handler (Express 5 forwards rejected async handlers here too)
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  console.error(err);
  const status = err.status || err.statusCode || 500;
  res.status(status).json({ message: status === 500 ? "Internal server error" : err.message });
});

module.exports = app;
