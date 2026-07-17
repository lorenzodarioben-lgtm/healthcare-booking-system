const { createPool } = require("../data/database");
const { runMigrations } = require("../data/migrator");
const { readRuntimeConfig } = require("../config/env");

async function main() {
  const config = readRuntimeConfig(process.env);
  const pool = createPool(config.database);
  try { console.log(`Applied migrations: ${(await runMigrations(pool)).join(", ") || "none"}`); } finally { await pool.end(); }
}
main().catch((error) => { console.error(error.message); process.exit(1); });
