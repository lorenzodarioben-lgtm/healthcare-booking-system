const bcrypt = require("bcryptjs");
const { readRuntimeConfig } = require("../config/env");
const { createPool } = require("../data/database");
const { createPostgresRepositories } = require("../data/postgres-repositories");

async function main() {
  const email = String(process.env.ADMIN_EMAIL || "").trim().toLowerCase();
  const password = String(process.env.ADMIN_PASSWORD || "");
  if (!/^\S+@\S+\.\S+$/.test(email) || password.length < 12) throw new Error("ADMIN_EMAIL and an ADMIN_PASSWORD of at least 12 characters are required");
  const pool = createPool(readRuntimeConfig(process.env).database); const users = createPostgresRepositories(pool).users;
  try { if (await users.findByEmail(email)) throw new Error("An account already exists for ADMIN_EMAIL"); await users.create({ email, passwordHash: await bcrypt.hash(password, 12), role: "admin", patientId: null }); console.log(`Created administrator account for ${email}`); } finally { await pool.end(); }
}
main().catch((error) => { console.error(error.message); process.exit(1); });
