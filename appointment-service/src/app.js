const crypto = require("crypto");
const cors = require("cors");
const express = require("express");
const { createAppointmentService } = require("./application/appointment-service");
const { createDirectoryService } = require("./application/directory-service");
const { createAuthService } = require("./application/auth-service");
const { createRoutes } = require("./http/routes");
const { errorHandler } = require("./http/errors");

function createApp({ config, repositories, database = { query: async () => ({}) } }) {
  const app = express();
  app.locals.environment = config.environment;
  app.disable("x-powered-by");
  app.set("trust proxy", config.trustProxy);
  app.use(cors({ origin: config.corsOrigin }));
  app.use(express.json({ limit: "100kb" }));
  app.use((req, res, next) => { const requestId = req.get("x-request-id") || crypto.randomUUID(); req.requestId = requestId; res.set("x-request-id", requestId); next(); });
  const appointmentService = createAppointmentService({ ...repositories, availability: repositories.availability || { listForDoctor: async () => [], replaceForDoctor: async () => [] } });
  const directoryService = createDirectoryService(repositories);
  const authService = createAuthService(config.auth, repositories);
  app.use(createRoutes({ appointmentService, directoryService, authService, config, database }));
  app.use((req, res, next) => next(Object.assign(new Error("Route not found"), { statusCode: 404, code: "NOT_FOUND" })));
  app.use(errorHandler);
  return app;
}

module.exports = { createApp };
