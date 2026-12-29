const { readRuntimeConfig } = require("../config/env");
const { createPool } = require("../data/database");
const { runMigrations } = require("../data/migrator");
const { seedDemoVisits, seedDevelopmentData } = require("../data/seed");

// node src/cli/seed.js                 fictional clinicians and their weekly hours
// node src/cli/seed.js --demo-visits   the above, plus a synthetic working fortnight
async function main() {
  const config = readRuntimeConfig(process.env);
  if (config.environment === "production") throw new Error("Refusing to seed production data");
  const pool = createPool(config.database);
  try {
    await runMigrations(pool);
    await seedDevelopmentData(pool);
    if (process.argv.includes("--demo-visits")) console.log(`Synthetic visits added: ${(await seedDemoVisits(pool)).created}`);
    console.log("Development seed data is ready");
  } finally { await pool.end(); }
}
main().catch((error) => { console.error(error.message); process.exit(1); });
