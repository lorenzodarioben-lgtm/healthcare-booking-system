const crypto = require("crypto");
const { RESERVATION_LEASE_SECONDS, decide } = require("./idempotency-store");
const { CLINIC_TIME_ZONE } = require("../domain/clinic-time");

// The repositories of postgres-repositories.js, for a host whose database is one SQLite
// file with a single writer. The rules above them are the same code either way.
//
//   db.all(sql, values)     runs one statement and returns its rows
//   db.transaction(work)    runs async work that commits or rolls back as one

const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const iso = (value) => (value === null || value === undefined || value === "" ? null : new Date(value).toISOString());
const seconds = (time) => (time.length === 5 ? `${time}:00` : time);

// SQLite reports a broken rule in words. The rest of the service knows PostgreSQL's codes.
function translate(error) {
  const text = String(error?.message || "");
  const known = [
    ["appointments_clinician_no_overlap", "23P01"],
    ["appointments_scheduled_range_consistent", "23514"],
    ["UNIQUE constraint failed", "23505"],
    ["FOREIGN KEY constraint failed", "23503"],
    ["CHECK constraint failed", "23514"]
  ].find(([words]) => text.includes(words));
  if (!known) return error;
  return Object.assign(new Error(text), { code: known[1], constraint: known[0], cause: error });
}

// One transaction at a time, in the order they were asked for. That order is what the
// advisory locks give the PostgreSQL version.
function createDatabase({ all, transaction }) {
  let last = Promise.resolve();
  const run = (sql, values = []) => {
    try { return all(sql, values.map((value) => (value === undefined ? null : typeof value === "boolean" ? Number(value) : value))); }
    catch (error) { throw translate(error); }
  };
  return {
    run,
    one: (sql, values) => run(sql, values)[0] ?? null,
    atomically(work) {
      const turn = last.then(() => transaction(work));
      last = turn.catch(() => {});
      return turn;
    }
  };
}

const appointmentFromRow = (row) => ({
  id: row.id, patientName: row.patient_name, specialist: row.specialist, date: row.date, patientId: row.patient_id, doctorId: row.doctor_id,
  startAt: row.start_at, endAt: row.end_at, status: row.status, notes: row.notes, version: row.version
});
const patientFromRow = (row) => ({ id: row.id, fullName: row.full_name, email: row.email, phone: row.phone, dateOfBirth: row.date_of_birth ?? "", notes: row.notes });
const doctorFromRow = (row) => ({
  id: row.id, fullName: row.full_name, specialty: row.specialty, location: row.location,
  availableDays: row.available_days.split(",").filter(Boolean), notes: row.notes, timeZone: row.schedule_time_zone
});
const userFromRow = (row) => ({ id: row.id, email: row.email, passwordHash: row.password_hash, role: row.role, patientId: row.patient_id });

function createSqliteRepositories(source) {
  const db = createDatabase(source);
  const list = (values) => values.map(() => "?").join(", ");

  // Clauses and ordering are fixed text from this file; caller values are parameters.
  function pageOf({ table, filters, search, orderBy, mapRow, query }) {
    const page = query.page || 1;
    const pageSize = query.pageSize || 20;
    const used = filters.filter(([, value]) => value !== undefined && value !== null);
    const conditions = used.map(([clause]) => clause);
    const values = used.map(([, value]) => value);
    if (query.q) {
      conditions.push(`(${search.map((column) => `${column} LIKE ? ESCAPE '\\'`).join(" OR ")})`);
      values.push(...search.map(() => `%${query.q.replace(/[\\%_]/g, "\\$&")}%`));
    }
    const from = `FROM ${table}${conditions.length ? ` WHERE ${conditions.join(" AND ")}` : ""}`;
    const rows = db.run(`SELECT * ${from} ORDER BY ${orderBy} LIMIT ? OFFSET ?`, [...values, pageSize, (page - 1) * pageSize]);
    const { total } = db.one(`SELECT COUNT(*) AS total ${from}`, values);
    return { items: rows.map(mapRow), pagination: { page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) } };
  }

  function conflicts(doctorId, startAt, endAt, excludeId = null) {
    return Boolean(db.one(`SELECT 1 AS taken FROM appointments WHERE doctor_id = ? AND status <> 'Cancelled'
      AND start_at < ? AND end_at > ? AND (? IS NULL OR id <> ?) LIMIT 1`, [doctorId, iso(endAt), iso(startAt), excludeId, excludeId]));
  }

  function schedulesFor(doctorIds) {
    if (!doctorIds.length) return [];
    const windows = db.run(`SELECT doctor_id, day_of_week, start_time, end_time FROM doctor_availability WHERE doctor_id IN (${list(doctorIds)}) ORDER BY day_of_week, start_time`, doctorIds);
    return db.run(`SELECT id, schedule_time_zone FROM doctors WHERE id IN (${list(doctorIds)})`, doctorIds).map((doctor) => ({
      doctorId: doctor.id,
      timeZone: doctor.schedule_time_zone,
      windows: windows.filter((row) => row.doctor_id === doctor.id).map((row) => ({ dayOfWeek: row.day_of_week, startTime: row.start_time, endTime: row.end_time }))
    }));
  }

  // The hours and the slot are judged again inside the transaction that writes.
  function checkSlot(values, excludeId, verifySchedule) {
    if (!values.doctorId || !values.startAt || !values.endAt || values.status === "Cancelled") return;
    if (verifySchedule) verifySchedule(schedulesFor([Number(values.doctorId)])[0] || null);
    if (conflicts(values.doctorId, values.startAt, values.endAt, excludeId)) {
      throw Object.assign(new Error("The doctor already has an appointment in that time range"), { statusCode: 409, code: "APPOINTMENT_CONFLICT" });
    }
  }
  const visitColumns = (values) => [values.patientName, values.specialist, iso(values.date), values.status, values.notes, values.patientId || null, values.doctorId || null, iso(values.startAt), iso(values.endAt)];

  const insertPatient = (values) => patientFromRow(db.one("INSERT INTO patients (full_name, email, phone, date_of_birth, notes) VALUES (?, ?, ?, ?, ?) RETURNING *", [values.fullName, values.email, values.phone, values.dateOfBirth || null, values.notes ?? ""]));
  const insertUser = (values) => userFromRow(db.one("INSERT INTO users (email, password_hash, role, patient_id) VALUES (?, ?, ?, ?) RETURNING *", [values.email, values.passwordHash, values.role, values.patientId || null]));

  return {
    db,
    appointments: {
      async list(query = {}) {
        const direction = query.sort === "scheduledAtDesc" ? "DESC" : "ASC";
        return pageOf({
          table: "appointments",
          query,
          filters: [
            ["patient_id = ?", query.patientId],
            ["doctor_id = ?", query.doctorId],
            ["status = ?", query.status],
            ["COALESCE(start_at, date) >= ?", iso(query.from)],
            ["COALESCE(start_at, date) < ?", iso(query.to)]
          ],
          search: ["patient_name", "specialist", "notes"],
          orderBy: `COALESCE(start_at, date) ${direction}, id ${direction}`,
          mapRow: appointmentFromRow
        });
      },
      async findById(id) { const row = db.one("SELECT * FROM appointments WHERE id = ?", [id]); return row && appointmentFromRow(row); },
      create: (values, _eventFactory = null, { verifySchedule = null, settle = null } = {}) => db.atomically(async () => {
        checkSlot(values, null, verifySchedule);
        const visit = appointmentFromRow(db.one(`INSERT INTO appointments (patient_name, specialist, date, status, notes, patient_id, doctor_id, start_at, end_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`, visitColumns(values)));
        if (settle) await settle(null, visit);
        return visit;
      }),
      update: (id, values, { expectedVersion = null, keepNotes = false, verifySchedule = null } = {}) => db.atomically(async () => {
        let row;
        if (values.status !== "Booked") {
          row = db.one(`UPDATE appointments SET status = ?, notes = CASE WHEN ? THEN notes ELSE ? END, cancelled_at = ?, version = version + 1
            WHERE id = ? AND status = 'Booked' AND (? IS NULL OR version = ?) RETURNING *`,
          [values.status, keepNotes, values.notes, values.status === "Cancelled" ? new Date().toISOString() : null, id, expectedVersion, expectedVersion]);
        } else {
          checkSlot(values, id, verifySchedule);
          row = db.one(`UPDATE appointments SET patient_name = ?, specialist = ?, date = ?, status = ?, notes = ?, patient_id = ?, doctor_id = ?, start_at = ?, end_at = ?, version = version + 1
            WHERE id = ? AND status = 'Booked' AND (? IS NULL OR version = ?) RETURNING *`, [...visitColumns(values), id, expectedVersion, expectedVersion]);
        }
        return row && appointmentFromRow(row);
      }),
      async remove(id) { return db.run("DELETE FROM appointments WHERE id = ? RETURNING id", [id]).length > 0; },
      async summary() {
        return db.one(`SELECT COUNT(*) AS total, COUNT(*) FILTER (WHERE status = 'Booked') AS booked,
          COUNT(*) FILTER (WHERE status = 'Completed') AS completed, COUNT(*) FILTER (WHERE status = 'Cancelled') AS cancelled FROM appointments`);
      },
      async hasConflict(doctorId, startAt, endAt, excludeId = null) { return conflicts(doctorId, startAt, endAt, excludeId); },
      // Occupied intervals only. Nothing about a visit or its patient leaves here.
      async busyBetween(doctorIds, from, to, excludeId = null) {
        if (!doctorIds.length) return [];
        return db.run(`SELECT doctor_id AS doctorId, start_at AS startAt, end_at AS endAt FROM appointments
          WHERE doctor_id IN (${list(doctorIds)}) AND status <> 'Cancelled' AND start_at < ? AND end_at > ? AND (? IS NULL OR id <> ?)`, [...doctorIds, iso(to), iso(from), excludeId, excludeId]);
      }
    },
    patients: {
      async list(query = {}) {
        const direction = query.sort === "nameDesc" ? "DESC" : "ASC";
        return pageOf({ table: "patients", query, filters: [], search: ["full_name", "email", "phone"], orderBy: `full_name COLLATE NOCASE ${direction}, id ${direction}`, mapRow: patientFromRow });
      },
      async findById(id) { const row = db.one("SELECT * FROM patients WHERE id = ?", [id]); return row && patientFromRow(row); },
      create: async (values) => insertPatient(values)
    },
    doctors: {
      async list(query = {}) {
        const direction = query.sort === "nameDesc" ? "DESC" : "ASC";
        return pageOf({ table: "doctors", query, filters: [["specialty = ?", query.specialty]], search: ["full_name", "specialty", "location"], orderBy: `full_name COLLATE NOCASE ${direction}, id ${direction}`, mapRow: doctorFromRow });
      },
      async findById(id) { const row = db.one("SELECT * FROM doctors WHERE id = ?", [id]); return row && doctorFromRow(row); },
      async create(values) {
        return doctorFromRow(db.one("INSERT INTO doctors (full_name, specialty, location, available_days, notes, schedule_time_zone) VALUES (?, ?, ?, ?, ?, ?) RETURNING *",
          [values.fullName, values.specialty, values.location, values.availableDays.join(","), values.notes, CLINIC_TIME_ZONE]));
      }
    },
    availability: {
      async listForDoctor(doctorId) { return schedulesFor([doctorId])[0]?.windows ?? []; },
      schedulesFor: async (doctorIds) => schedulesFor(doctorIds),
      replaceForDoctor: (doctorId, slots, timeZone = null) => db.atomically(async () => {
        db.run("DELETE FROM doctor_availability WHERE doctor_id = ?", [doctorId]);
        for (const slot of slots) db.run("INSERT INTO doctor_availability (doctor_id, day_of_week, start_time, end_time) VALUES (?, ?, ?, ?)", [doctorId, slot.dayOfWeek, seconds(slot.startTime), seconds(slot.endTime)]);
        const days = WEEKDAYS.filter((_, index) => slots.some((slot) => slot.dayOfWeek === (index + 1) % 7));
        db.run("UPDATE doctors SET available_days = ?, schedule_time_zone = COALESCE(?, schedule_time_zone) WHERE id = ?", [days.join(","), timeZone, doctorId]);
        return slots;
      })
    },
    users: {
      async findByEmail(email) { const row = db.one("SELECT * FROM users WHERE email = ?", [email]); return row && userFromRow(row); },
      create: async (values) => insertUser(values)
    },
    accounts: {
      // The patient and the account are created together or not at all.
      registerPatient: (values) => db.atomically(async () => insertUser({ ...values, role: "patient", patientId: insertPatient({ ...values, notes: "" }).id }))
    },
    idempotency: {
      async prune() { return db.run("DELETE FROM idempotency_keys WHERE expires_at <= ? RETURNING scope", [Date.now()]).length; },
      async reserve({ scope, operation, key, fingerprint, ttlSeconds }) {
        const now = Date.now();
        const token = crypto.randomUUID();
        const [reserved] = db.run(`INSERT INTO idempotency_keys (scope, operation, idempotency_key, request_fingerprint, expires_at, reservation_token, lease_expires_at)
          VALUES (?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT (scope, operation, idempotency_key) DO UPDATE
            SET request_fingerprint = excluded.request_fingerprint, response_status = NULL, response_body = NULL,
                expires_at = excluded.expires_at, reservation_token = excluded.reservation_token, lease_expires_at = excluded.lease_expires_at
            WHERE idempotency_keys.expires_at <= ? OR (idempotency_keys.response_status IS NULL AND idempotency_keys.lease_expires_at <= ?)
          RETURNING reservation_token AS token`,
        [scope, operation, key, fingerprint, now + ttlSeconds * 1000, token, now + RESERVATION_LEASE_SECONDS * 1000, now, now]);
        if (reserved) return { state: "reserved", token: reserved.token };
        const row = db.one("SELECT request_fingerprint, response_status, response_body FROM idempotency_keys WHERE scope = ? AND operation = ? AND idempotency_key = ?", [scope, operation, key]);
        return decide({ ...row, response_body: JSON.parse(row.response_body ?? "null") }, fingerprint);
      },
      async complete({ scope, operation, key, token = null }, status, body) {
        return db.run(`UPDATE idempotency_keys SET response_status = ?, response_body = ?, lease_expires_at = NULL
          WHERE scope = ? AND operation = ? AND idempotency_key = ? AND reservation_token IS ? AND response_status IS NULL RETURNING scope`,
        [status, body === undefined ? null : JSON.stringify(body), scope, operation, key, token]).length === 1;
      },
      async release({ scope, operation, key, token = null }) {
        db.run("DELETE FROM idempotency_keys WHERE scope = ? AND operation = ? AND idempotency_key = ? AND reservation_token IS ? AND response_status IS NULL", [scope, operation, key, token]);
      }
    },
    audit: {
      async append(event) {
        db.run("INSERT INTO security_audit_events (occurred_at, action, result, actor, actor_role, target_type, target_id, correlation_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
          [new Date().toISOString(), event.action, event.result, event.actor, event.actorRole, event.targetType, event.targetId, event.correlationId]);
      },
      async search(filters, { page, pageSize }) {
        return pageOf({
          table: "security_audit_events",
          query: { page, pageSize },
          filters: [["action = ?", filters.action], ["result = ?", filters.result], ["actor = ?", filters.actor], ["target_type = ?", filters.targetType], ["occurred_at >= ?", iso(filters.from)], ["occurred_at < ?", iso(filters.to)]],
          search: [],
          orderBy: "occurred_at DESC, id DESC",
          mapRow: (row) => ({ id: row.id, occurredAt: row.occurred_at, action: row.action, result: row.result, actor: row.actor, actorRole: row.actor_role, targetType: row.target_type, targetId: row.target_id, correlationId: row.correlation_id })
        });
      }
    }
  };
}

// Redis's part. Sign-ins and counters are stored, because the host may put this process to
// sleep a few seconds after a visit. Copies of answers live in memory and can be forgotten.
function createLocalGateway(db) {
  const copies = new Map();
  const isCopy = (key) => key.startsWith("healthcare:cache:") && !key.endsWith(":generation");
  return {
    status: () => ({ enabled: true, connected: true, lastError: null }),
    ping: async () => "PONG",
    async get(key) {
      if (!isCopy(key)) return db.one("SELECT value FROM kept WHERE id = ? AND expires_at > ?", [key, Date.now()])?.value ?? null;
      const copy = copies.get(key);
      return copy && copy.until > Date.now() ? copy.value : null;
    },
    async set(key, value, ttlSeconds) {
      const until = Date.now() + ttlSeconds * 1000;
      if (isCopy(key)) return void copies.set(key, { value, until });
      db.run("DELETE FROM kept WHERE expires_at <= ?", [Date.now()]);
      db.run("INSERT OR REPLACE INTO kept (id, value, expires_at) VALUES (?, ?, ?)", [key, value, until]);
    },
    async remove(key) { if (isCopy(key)) copies.delete(key); else db.run("DELETE FROM kept WHERE id = ?", [key]); },
    async increment(key, ttlSeconds) {
      const now = Date.now();
      return Number(db.one(`INSERT INTO kept (id, value, expires_at) VALUES (?, '1', ?)
        ON CONFLICT (id) DO UPDATE SET value = CASE WHEN expires_at <= ? THEN '1' ELSE CAST(value + 1 AS TEXT) END,
          expires_at = CASE WHEN expires_at <= ? THEN excluded.expires_at ELSE expires_at END
        RETURNING value`, [key, now + ttlSeconds * 1000, now, now]).value);
    },
    async close() { copies.clear(); }
  };
}

module.exports = { createLocalGateway, createSqliteRepositories };
