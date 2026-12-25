const fs = require("fs/promises");
const path = require("path");

const migrationsDirectory = path.join(__dirname, "migrations");
// Stable namespace key for serialising schema migrations across replicas.
const MIGRATION_LOCK_KEY = 8470;

async function listMigrationFiles(directory = migrationsDirectory) {
  const entries = await fs.readdir(directory, { withFileTypes: true });
  return entries.filter((entry) => entry.isFile() && /^\d+_.+\.sql$/.test(entry.name)).map((entry) => entry.name).sort();
}

async function runMigrations(pool, directory = migrationsDirectory) {
  const files = await listMigrationFiles(directory);
  const lockClient = await pool.connect();
  try {
    await lockClient.query("SELECT pg_advisory_lock($1)", [MIGRATION_LOCK_KEY]);
    await pool.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      name TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`);
    const applied = await pool.query("SELECT name FROM schema_migrations");
    const appliedNames = new Set(applied.rows.map((row) => row.name));
    for (const file of files) {
      if (appliedNames.has(file)) continue;
      const sql = await fs.readFile(path.join(directory, file), "utf8");
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query(sql);
        await client.query("INSERT INTO schema_migrations (name) VALUES ($1)", [file]);
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        error.message = `Migration ${file} failed: ${error.message}`;
        throw error;
      } finally {
        client.release();
      }
    }
    return files.filter((file) => !appliedNames.has(file));
  } finally {
    await lockClient.query("SELECT pg_advisory_unlock($1)", [MIGRATION_LOCK_KEY]).catch(() => {});
    lockClient.release();
  }
}

module.exports = { listMigrationFiles, runMigrations };
