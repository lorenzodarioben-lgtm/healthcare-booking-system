const { createApp } = require("./src/app");
const { createPostgresRepositories } = require("./src/data/postgres-repositories");
const { createPool } = require("./src/data/database");
const { runMigrations } = require("./src/data/migrator");
const { seedDevelopmentData } = require("./src/data/seed");
const { readRuntimeConfig } = require("./src/config/env");

function createProductionApp() {
  const config = readRuntimeConfig(process.env);
  const pool = createPool(config.database);
  const repositories = createPostgresRepositories(pool);
  const app = createApp({ config, repositories, database: pool });
  return { app, config, pool };
}

async function startServer() {
  const { app, config, pool } = createProductionApp();
  await runMigrations(pool);
  if (config.environment !== "production") await seedDevelopmentData(pool);
  const dispatcher = app.locals.outboxDispatcher;
  dispatcher.start();
  const server = app.listen(config.port, () => {
    console.log(`Appointment service listening on port ${config.port}`);
  });

  // Stopping between delivery passes is safe: outbox claims are transaction-scoped
  // row locks, so an interrupted pass rolls back rather than stranding an event.
  const shutdown = () => {
    dispatcher.stop();
    server.close(() => pool.end().catch(() => {}));
  };
  process.once("SIGTERM", shutdown);
  process.once("SIGINT", shutdown);
  return server;
}

if (require.main === module) {
  startServer().catch((error) => {
    console.error(`Unable to start appointment service: ${error.message}`);
    process.exit(1);
  });
}

module.exports = { createProductionApp, startServer };
