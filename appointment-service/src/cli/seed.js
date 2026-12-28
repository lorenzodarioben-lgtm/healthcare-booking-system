const { readRuntimeConfig } = require("../config/env");
const { createPool } = require("../data/database");
const { runMigrations } = require("../data/migrator");
const { seedDevelopmentData } = require("../data/seed");

async function main() {
  const config = readRuntimeConfig(process.env);
  if (config.environment === "production") throw new Error("Refusing to seed production data");
  const pool = createPool(config.database);
  try { await runMigrations(pool); await seedDevelopmentData(pool); console.log("Development seed data is ready"); } finally { await pool.end(); }
}
main().catch((error) => { console.error(error.message); process.exit(1); });
