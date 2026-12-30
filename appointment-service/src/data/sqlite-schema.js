// The PostgreSQL schema after its last migration, for a host whose database is SQLite.
// Instants are ISO text in UTC with milliseconds, which sorts in time order.
const TABLES = [
  `CREATE TABLE patients (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    full_name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE COLLATE NOCASE,
    phone TEXT NOT NULL DEFAULT '',
    date_of_birth TEXT,
    notes TEXT NOT NULL DEFAULT ''
  )`,
  `CREATE TABLE doctors (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    full_name TEXT NOT NULL,
    specialty TEXT NOT NULL,
    location TEXT NOT NULL,
    available_days TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    schedule_time_zone TEXT NOT NULL DEFAULT 'UTC'
  )`,
  `CREATE TABLE doctor_availability (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    doctor_id INTEGER NOT NULL REFERENCES doctors(id) ON DELETE CASCADE,
    day_of_week INTEGER NOT NULL CHECK (day_of_week BETWEEN 0 AND 6),
    start_time TEXT NOT NULL,
    end_time TEXT NOT NULL,
    CHECK (start_time < end_time),
    UNIQUE (doctor_id, day_of_week, start_time, end_time)
  )`,
  `CREATE TABLE users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('patient', 'doctor', 'admin')),
    patient_id INTEGER UNIQUE REFERENCES patients(id) ON DELETE SET NULL
  )`,
  `CREATE TABLE appointments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    patient_name TEXT NOT NULL,
    specialist TEXT NOT NULL,
    date TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'Booked',
    notes TEXT NOT NULL DEFAULT '',
    patient_id INTEGER REFERENCES patients(id) ON DELETE SET NULL,
    doctor_id INTEGER REFERENCES doctors(id) ON DELETE SET NULL,
    start_at TEXT,
    end_at TEXT,
    cancelled_at TEXT,
    version INTEGER NOT NULL DEFAULT 1,
    CONSTRAINT appointments_scheduled_range_consistent CHECK (
      (doctor_id IS NULL AND start_at IS NULL AND end_at IS NULL)
      OR (doctor_id IS NOT NULL AND start_at IS NOT NULL AND end_at IS NOT NULL AND start_at < end_at)
    )
  )`,
  "CREATE INDEX appointments_schedule ON appointments (doctor_id, start_at, end_at)",
  "CREATE INDEX appointments_patient ON appointments (patient_id)",
  `CREATE TABLE idempotency_keys (
    scope TEXT NOT NULL,
    operation TEXT NOT NULL,
    idempotency_key TEXT NOT NULL,
    request_fingerprint TEXT NOT NULL,
    response_status INTEGER,
    response_body TEXT,
    expires_at INTEGER NOT NULL,
    reservation_token TEXT,
    lease_expires_at INTEGER,
    PRIMARY KEY (scope, operation, idempotency_key)
  )`,
  `CREATE TABLE security_audit_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    occurred_at TEXT NOT NULL,
    action TEXT NOT NULL,
    result TEXT NOT NULL CHECK (result IN ('success', 'failure', 'denied')),
    actor TEXT,
    actor_role TEXT NOT NULL DEFAULT 'anonymous',
    target_type TEXT,
    target_id TEXT,
    correlation_id TEXT
  )`,
  // Sign-ins and rate-limit counters: what Redis holds for the containers.
  "CREATE TABLE kept (id TEXT PRIMARY KEY, value TEXT NOT NULL, expires_at INTEGER NOT NULL)"
];

// SQLite has no exclusion constraint. These triggers are its equivalent: no write, by any
// route, can leave one clinician with two live visits at the same time.
const overlap = (event, self) => `CREATE TRIGGER appointments_no_overlap_${event} BEFORE ${event.toUpperCase()} ON appointments
  WHEN NEW.doctor_id IS NOT NULL AND NEW.status <> 'Cancelled'
  BEGIN
    SELECT RAISE(ABORT, 'appointments_clinician_no_overlap') WHERE EXISTS (
      SELECT 1 FROM appointments WHERE doctor_id = NEW.doctor_id AND status <> 'Cancelled'
        AND start_at < NEW.end_at AND end_at > NEW.start_at${self}
    );
  END`;
const appendOnly = (event) => `CREATE TRIGGER security_audit_no_${event} BEFORE ${event.toUpperCase()} ON security_audit_events
  BEGIN SELECT RAISE(ABORT, 'security_audit_events is append-only'); END`;

const SCHEMA = [...TABLES, overlap("insert", ""), overlap("update", " AND id <> OLD.id"), appendOnly("update"), appendOnly("delete")];

// Children first, so nothing is dropped while something still refers to it.
const EVERY_TABLE = ["kept", "security_audit_events", "idempotency_keys", "appointments", "users", "doctor_availability", "doctors", "patients"];

module.exports = { EVERY_TABLE, SCHEMA };
