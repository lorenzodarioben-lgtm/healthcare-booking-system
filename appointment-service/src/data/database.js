const { Pool } = require("pg");

function createPool(config) {
  return new Pool(config);
}

async function initialiseDatabase(pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS patients (
      id SERIAL PRIMARY KEY,
      full_name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      phone TEXT NOT NULL DEFAULT '',
      date_of_birth DATE,
      notes TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS doctors (
      id SERIAL PRIMARY KEY,
      full_name TEXT NOT NULL,
      specialty TEXT NOT NULL,
      location TEXT NOT NULL,
      available_days TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS appointments (
      id SERIAL PRIMARY KEY,
      patient_name TEXT NOT NULL,
      specialist TEXT NOT NULL,
      date TIMESTAMPTZ NOT NULL,
      status TEXT NOT NULL DEFAULT 'Booked',
      notes TEXT NOT NULL DEFAULT ''
    );
  `);
}

module.exports = { createPool, initialiseDatabase };
