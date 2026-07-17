const { createApp } = require("./src/app");
const { createPostgresRepositories } = require("./src/data/postgres-repositories");
const { createPool, initialiseDatabase } = require("./src/data/database");
const { readRuntimeConfig } = require("./src/runtime-config");

function createProductionApp() {
  const config = readRuntimeConfig(process.env);
  const pool = createPool(config.database);
  const repositories = createPostgresRepositories(pool);
  const app = createApp({ config, repositories, database: pool });
  return { app, config, pool };
}

async function startServer() {
  const { app, config, pool } = createProductionApp();
  await initialiseDatabase(pool);
  return app.listen(config.port, () => {
    console.log(`Appointment service listening on port ${config.port}`);
  });
}

if (require.main === module) {
  startServer().catch((error) => {
    console.error(`Unable to start appointment service: ${error.message}`);
    process.exit(1);
  });
}

module.exports = { createProductionApp, startServer };
