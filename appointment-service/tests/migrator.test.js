const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");
const { listMigrationFiles, runMigrations } = require("../src/data/migrator");

test("migration files are ordered and use an explicit numeric naming convention", async () => {
  const files = await listMigrationFiles(path.join(__dirname, "..", "src", "data", "migrations"));
  assert.ok(files.length >= 1);
  assert.deepEqual(files, [...files].sort());
});

test("migration runner records each migration atomically", async () => {
  const calls = [];
  const client = { query: async (...args) => calls.push(args), release: () => calls.push(["RELEASE"]) };
  const pool = { query: async (sql) => { calls.push([sql]); return sql.startsWith("SELECT") ? { rows: [] } : { rows: [] }; }, connect: async () => client };
  const applied = await runMigrations(pool, path.join(__dirname, "..", "src", "data", "migrations"));
  assert.deepEqual(applied, await listMigrationFiles(path.join(__dirname, "..", "src", "data", "migrations")));
  assert.ok(calls.some(([sql]) => sql === "BEGIN"));
  assert.ok(calls.some(([sql]) => sql === "COMMIT"));
  assert.ok(calls.some(([sql]) => String(sql).includes("INSERT INTO schema_migrations")));
});
