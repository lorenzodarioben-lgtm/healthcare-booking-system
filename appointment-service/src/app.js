const crypto = require("crypto");
const cors = require("cors");
const express = require("express");
const { createAppointmentService } = require("./application/appointment-service");
const { createDirectoryService } = require("./application/directory-service");
const { createRoutes } = require("./http/routes");

function createApp({ config, repositories, database = { query: async () => ({}) } }) {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", config.trustProxy);
  app.use(cors({ origin: config.corsOrigin }));
  app.use(express.json({ limit: "100kb" }));
  app.use((req, res, next) => { const requestId = req.get("x-request-id") || crypto.randomUUID(); req.requestId = requestId; res.set("x-request-id", requestId); next(); });
  const appointmentService = createAppointmentService(repositories);
  const directoryService = createDirectoryService(repositories);
  app.use(createRoutes({ appointmentService, directoryService, config, database }));
  app.use((req, res) => res.status(404).json({ error: { code: "NOT_FOUND", message: "Route not found", requestId: req.requestId } }));
  app.use((error, req, res, next) => { res.status(error.statusCode || 500).json({ error: { code: error.code || "INTERNAL_ERROR", message: error.statusCode ? error.message : "An unexpected error occurred", fields: error.fields, requestId: req.requestId } }); });
  return app;
}

module.exports = { createApp };
