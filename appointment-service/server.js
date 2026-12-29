const { createApp } = require("./src/app");
const { createPostgresRepositories } = require("./src/data/postgres-repositories");
const { createPool } = require("./src/data/database");
const { runMigrations } = require("./src/data/migrator");
const { seedDevelopmentData } = require("./src/data/seed");
const { readRuntimeConfig } = require("./src/config/env");
const { configureHttpServer, createGracefulShutdown, installShutdownHandlers } = require("./src/http-lifecycle");

// Stored booking outcomes hold a patient's name and notes, so expired ones are removed
// on a timer rather than waiting for the next booking to come along.
const IDEMPOTENCY_SWEEP_MS = 10 * 60 * 1000;

function createProductionApp() {
  const config = readRuntimeConfig(process.env);
  const pool = createPool(config.database);
  const repositories = createPostgresRepositories(pool);
  const app = createApp({ config, repositories, database: pool });
  return { app, config, pool, repositories };
}

async function startServer() {
  const { app, config, pool, repositories } = createProductionApp();
  await runMigrations(pool);
  if (config.environment !== "production") await seedDevelopmentData(pool);
  await app.locals.warmRuntime();
  app.locals.outboxDispatcher.start();
  const sweep = setInterval(() => repositories.idempotency.prune().catch(() => {}), IDEMPOTENCY_SWEEP_MS);
  sweep.unref();
  const server = configureHttpServer(app.listen(config.port, () => {
    console.log(`Appointment service listening on port ${config.port}`);
  }));

  // Requests finish first, then the broker and Redis connections close, then the pool.
  // Stopping between delivery passes is safe: outbox claims are transaction-scoped row
  // locks, so an interrupted pass rolls back rather than stranding an event.
  installShutdownHandlers(createGracefulShutdown({
    server,
    close: async () => {
      clearInterval(sweep);
      await app.locals.closeRuntime();
      await pool.end();
    }
  }));
  return server;
}

if (require.main === module) {
  startServer().catch((error) => {
    console.error(`Unable to start appointment service: ${error.message}`);
    process.exit(1);
  });
}

module.exports = { createProductionApp, startServer };
