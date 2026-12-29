const fs = require("fs/promises");
const path = require("path");
const { withClient } = require("./transaction");

const migrationsDirectory = path.join(__dirname, "migrations");
// Session-level advisory lock that serialises migrations across starting instances.
const MIGRATION_LOCK_KEY = 8470;

async function listMigrationFiles(directory = migrationsDirectory) {
  const entries = await fs.readdir(directory, { withFileTypes: true });
  return entries.filter((entry) => entry.isFile() && /^\d+_.+\.sql$/.test(entry.name)).map((entry) => entry.name).sort();
}

// Everything runs on the connection that holds the lock. Taking a second one while
// waiting could exhaust a small pool and hang every instance that is starting.
async function runMigrations(pool, directory = migrationsDirectory) {
  const files = await listMigrationFiles(directory);
  return withClient(pool, async (client, discard) => {
    await client.query("SELECT pg_advisory_lock($1)", [MIGRATION_LOCK_KEY]);
    try {
      await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
        name TEXT PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`);
      const applied = await client.query("SELECT name FROM schema_migrations");
      const appliedNames = new Set((applied?.rows || []).map((row) => row.name));
      const pending = files.filter((file) => !appliedNames.has(file));
      for (const file of pending) {
        const sql = await fs.readFile(path.join(directory, file), "utf8");
        try {
          await client.query("BEGIN");
          await client.query(sql);
          await client.query("INSERT INTO schema_migrations (name) VALUES ($1)", [file]);
          await client.query("COMMIT");
        } catch (error) {
          await client.query("ROLLBACK").catch(discard);
          error.message = `Migration ${file} failed: ${error.message}`;
          throw error;
        }
      }
      return pending;
    } finally {
      // If the unlock cannot be sent, dropping the connection releases the lock.
      await client.query("SELECT pg_advisory_unlock($1)", [MIGRATION_LOCK_KEY]).catch(discard);
    }
  });
}

module.exports = { listMigrationFiles, runMigrations };
