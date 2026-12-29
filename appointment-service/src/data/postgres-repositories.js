const { createPostgresIdempotencyStore } = require("./idempotency-store");
const { createPostgresAuditStore } = require("./audit-store");
const { createPostgresOutbox } = require("./outbox");
const { withTransaction } = require("./transaction");
const { CLINIC_TIME_ZONE, LEGACY_TIME_ZONE } = require("../domain/clinic-time");

// Namespace for pg_advisory_xact_lock so clinician schedule locks cannot collide
// with any other advisory lock the database may use.
const CLINICIAN_SCHEDULE_LOCK_NAMESPACE = 8471;
const ACCOUNT_REGISTRATION_LOCK_NAMESPACE = 8472;
const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

const CONFLICT_SQL = `SELECT 1 FROM appointments WHERE doctor_id = $1 AND status <> 'Cancelled'
  AND start_at < $3 AND end_at > $2 AND ($4::int IS NULL OR id <> $4) LIMIT 1`;

function appointmentConflict() {
  const error = new Error("The doctor already has an appointment in that time range");
  error.statusCode = 409;
  error.code = "APPOINTMENT_CONFLICT";
  return error;
}

// One statement, so the hours and the clock they are written in always belong together.
const SCHEDULES_SQL = `SELECT d.id AS "doctorId", d.schedule_time_zone AS "timeZone",
    COALESCE(json_agg(json_build_object('dayOfWeek', a.day_of_week, 'startTime', a.start_time::text, 'endTime', a.end_time::text)
      ORDER BY a.day_of_week, a.start_time) FILTER (WHERE a.id IS NOT NULL), '[]'::json) AS windows
  FROM doctors d LEFT JOIN doctor_availability a ON a.doctor_id = d.id
  WHERE d.id = ANY($1::int[]) GROUP BY d.id`;

async function lockClinician(client, doctorId) {
  await client.query("SELECT pg_advisory_xact_lock($1, $2)", [CLINICIAN_SCHEDULE_LOCK_NAMESPACE, Number(doctorId)]);
}

// Serialises concurrent writes for one clinician and re-checks the slot inside the
// transaction, so racing callers receive the documented conflict error rather than
// an exclusion-constraint violation. The constraint added in migration 004 remains
// the authoritative guarantee for any write that bypasses this path.
//
// Changing a clinician's hours takes the same lock, so verifySchedule sees either the
// whole old schedule or the whole new one, and neither can change before this commits.
async function lockClinicianSlot(client, values, excludeId, verifySchedule) {
  if (!values.doctorId || !values.startAt || !values.endAt || values.status === "Cancelled") return;
  await lockClinician(client, values.doctorId);
  if (verifySchedule) verifySchedule((await client.query(SCHEDULES_SQL, [[Number(values.doctorId)]])).rows[0] || null);
  const conflict = await client.query(CONFLICT_SQL, [values.doctorId, values.startAt, values.endAt, excludeId]);
  if (conflict.rowCount > 0) throw appointmentConflict();
}

// node-postgres returns timestamps as Date objects. The rest of the application works
// with ISO text, which compares, sorts, and serialises the same way everywhere.
function instant(value) {
  return value instanceof Date ? value.toISOString() : value ?? null;
}

// A DATE column arrives as local midnight. The API contract is a plain calendar date,
// and an account registered without one reports an empty string.
function calendarDate(value) {
  if (!value) return "";
  if (!(value instanceof Date)) return String(value);
  return [String(value.getFullYear()).padStart(4, "0"), String(value.getMonth() + 1).padStart(2, "0"), String(value.getDate()).padStart(2, "0")].join("-");
}

function appointmentFromRow(row) {
  return {
    id: row.id,
    patientName: row.patient_name ?? row.patientName,
    specialist: row.specialist,
    date: instant(row.date),
    patientId: row.patient_id ?? row.patientId ?? null,
    doctorId: row.doctor_id ?? row.doctorId ?? null,
    startAt: instant(row.start_at ?? row.startAt),
    endAt: instant(row.end_at ?? row.endAt),
    status: row.status,
    notes: row.notes,
    version: row.version
  };
}

function patientFromRow(row) {
  return {
    id: row.id,
    fullName: row.full_name ?? row.fullName,
    email: row.email,
    phone: row.phone,
    dateOfBirth: calendarDate(row.date_of_birth ?? row.dateOfBirth),
    notes: row.notes
  };
}

function doctorFromRow(row) {
  const availableDays = row.available_days ?? row.availableDays ?? "";
  return {
    id: row.id,
    fullName: row.full_name ?? row.fullName,
    specialty: row.specialty,
    location: row.location,
    availableDays: Array.isArray(availableDays)
      ? availableDays
      : String(availableDays).split(",").map((day) => day.trim()).filter(Boolean),
    notes: row.notes,
    timeZone: row.schedule_time_zone ?? row.timeZone ?? LEGACY_TIME_ZONE
  };
}

function userFromRow(row) {
  return { id: row.id, email: row.email, passwordHash: row.password_hash ?? row.passwordHash, role: row.role, patientId: row.patient_id ?? row.patientId ?? null };
}

// Builds one bounded page. Clauses and ordering are fixed text from this file; every
// caller-supplied value travels as a parameter.
async function pageOf(pool, { table, filters, search, orderBy, mapRow, query }) {
  const page = query.page || 1;
  const pageSize = query.pageSize || 20;
  const parameters = [];
  const conditions = [];
  for (const [clause, value] of filters) {
    if (value === undefined || value === null) continue;
    parameters.push(value);
    conditions.push(clause.replace("?", `$${parameters.length}`));
  }
  if (query.q) {
    // LIKE wildcards in the search text are matched literally.
    parameters.push(`%${query.q.replace(/[\\%_]/g, "\\$&")}%`);
    conditions.push(`(${search.map((column) => `${column} ILIKE $${parameters.length}`).join(" OR ")})`);
  }
  const from = `FROM ${table}${conditions.length ? ` WHERE ${conditions.join(" AND ")}` : ""}`;
  const [rows, counted] = await Promise.all([
    pool.query(`SELECT * ${from} ORDER BY ${orderBy} LIMIT $${parameters.length + 1} OFFSET $${parameters.length + 2}`, [...parameters, pageSize, (page - 1) * pageSize]),
    pool.query(`SELECT COUNT(*)::int AS total ${from}`, parameters)
  ]);
  const total = counted.rows[0].total;
  return { items: rows.rows.map(mapRow), pagination: { page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) } };
}

function createPostgresRepositories(pool) {
  const outbox = createPostgresOutbox(pool);
  return {
    idempotency: createPostgresIdempotencyStore(pool),
    outbox,
    audit: createPostgresAuditStore(pool),
    appointments: {
      async list(query = {}) {
        const direction = query.sort === "scheduledAtDesc" ? "DESC" : "ASC";
        return pageOf(pool, {
          table: "appointments",
          query,
          filters: [
            ["patient_id = ?", query.patientId],
            ["doctor_id = ?", query.doctorId],
            ["status = ?", query.status],
            ["COALESCE(start_at, date) >= ?", query.from],
            ["COALESCE(start_at, date) < ?", query.to]
          ],
          search: ["patient_name", "specialist", "notes"],
          // The id breaks ties, so no visit repeats or goes missing between pages.
          orderBy: `COALESCE(start_at, date) ${direction}, id ${direction}`,
          mapRow: appointmentFromRow
        });
      },
      async findById(id) {
        const result = await pool.query("SELECT * FROM appointments WHERE id = $1", [id]);
        return result.rows[0] ? appointmentFromRow(result.rows[0]) : null;
      },
      // eventFactory, when supplied, turns the stored appointment into an outbox
      // event written inside this same transaction. verifySchedule judges the hours read
      // under the clinician's lock, and settle stores the replayable outcome.
      async create(values, eventFactory = null, { verifySchedule = null, settle = null } = {}) {
        return withTransaction(pool, async (client) => {
          await lockClinicianSlot(client, values, null, verifySchedule);
          const result = await client.query(
            `INSERT INTO appointments (patient_name, specialist, date, status, notes, patient_id, doctor_id, start_at, end_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING *`,
            [values.patientName, values.specialist, values.date, values.status, values.notes, values.patientId || null, values.doctorId || null, values.startAt || null, values.endAt || null]
          );
          const appointment = appointmentFromRow(result.rows[0]);
          if (eventFactory) await outbox.recordWithin(client, eventFactory(appointment));
          if (settle) await settle(client, appointment);
          return appointment;
        });
      },
      // Returns null when no booked row matches: the visit is gone, has ended, or has
      // moved on from expectedVersion. The caller reads it again to say which.
      async update(id, values, { expectedVersion = null, keepNotes = false, verifySchedule = null } = {}) {
        // Ending a visit writes only its status and notes. The stored patient, clinician,
        // and time stay exactly as they are, even if another edit has just moved them.
        if (values.status !== "Booked") {
          const ended = await pool.query(
            `UPDATE appointments SET status = $2, notes = CASE WHEN $5 THEN notes ELSE $3 END, cancelled_at = CASE WHEN $2 = 'Cancelled' THEN NOW() ELSE NULL END,
               version = version + 1, updated_at = NOW()
             WHERE id = $1 AND status = 'Booked' AND ($4::int IS NULL OR version = $4) RETURNING *`,
            [id, values.status, values.notes, expectedVersion, keepNotes]
          );
          return ended.rows[0] ? appointmentFromRow(ended.rows[0]) : null;
        }
        return withTransaction(pool, async (client) => {
          await lockClinicianSlot(client, values, id, verifySchedule);
          const result = await client.query(
            `UPDATE appointments SET patient_name = $1, specialist = $2, date = $3, status = $4, notes = $5, patient_id = $6, doctor_id = $7, start_at = $8, end_at = $9,
               version = version + 1, updated_at = NOW()
             WHERE id = $10 AND status = 'Booked' AND ($11::int IS NULL OR version = $11) RETURNING *`,
            [values.patientName, values.specialist, values.date, values.status, values.notes, values.patientId || null, values.doctorId || null, values.startAt || null, values.endAt || null, id, expectedVersion]
          );
          return result.rows[0] ? appointmentFromRow(result.rows[0]) : null;
        });
      },
      async remove(id) {
        const result = await pool.query("DELETE FROM appointments WHERE id = $1 RETURNING id", [id]);
        return result.rowCount > 0;
      },
      async summary() {
        const result = await pool.query(`SELECT COUNT(*)::int AS total,
          COUNT(*) FILTER (WHERE status = 'Booked')::int AS booked,
          COUNT(*) FILTER (WHERE status = 'Completed')::int AS completed,
          COUNT(*) FILTER (WHERE status = 'Cancelled')::int AS cancelled
          FROM appointments`);
        return result.rows[0];
      },
      async hasConflict(doctorId, startAt, endAt, excludeId = null) {
        const result = await pool.query(CONFLICT_SQL, [doctorId, startAt, endAt, excludeId]);
        return result.rowCount > 0;
      },
      // Occupied intervals only. Nothing about a visit or its patient leaves here.
      async busyBetween(doctorIds, from, to, excludeId = null) {
        const result = await pool.query(`SELECT doctor_id AS "doctorId", start_at AS "startAt", end_at AS "endAt" FROM appointments
          WHERE doctor_id = ANY($1::int[]) AND status <> 'Cancelled' AND start_at < $3 AND end_at > $2 AND ($4::int IS NULL OR id <> $4)`, [doctorIds, from, to, excludeId]);
        return result.rows;
      }
    },
    patients: {
      async list(query = {}) {
        return pageOf(pool, { table: "patients", query, filters: [], search: ["full_name", "email", "phone"], orderBy: query.sort === "nameDesc" ? "full_name DESC, id DESC" : "full_name ASC, id ASC", mapRow: patientFromRow });
      },
      async findById(id) { const result = await pool.query("SELECT * FROM patients WHERE id = $1", [id]); return result.rows[0] ? patientFromRow(result.rows[0]) : null; },
      async create(values) { const result = await pool.query("INSERT INTO patients (full_name, email, phone, date_of_birth, notes) VALUES ($1,$2,$3,$4,$5) RETURNING *", [values.fullName, values.email, values.phone, values.dateOfBirth || null, values.notes]); return patientFromRow(result.rows[0]); }
    },
    doctors: {
      async list(query = {}) {
        return pageOf(pool, { table: "doctors", query, filters: [["specialty = ?", query.specialty]], search: ["full_name", "specialty", "location"], orderBy: query.sort === "nameDesc" ? "full_name DESC, id DESC" : "full_name ASC, id ASC", mapRow: doctorFromRow });
      },
      async findById(id) { const result = await pool.query("SELECT * FROM doctors WHERE id = $1", [id]); return result.rows[0] ? doctorFromRow(result.rows[0]) : null; },
      async create(values) { const result = await pool.query("INSERT INTO doctors (full_name, specialty, location, available_days, notes, schedule_time_zone) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *", [values.fullName, values.specialty, values.location, values.availableDays.join(","), values.notes, CLINIC_TIME_ZONE]); return doctorFromRow(result.rows[0]); }
    },
    availability: {
      async listForDoctor(doctorId) { const result = await pool.query("SELECT day_of_week AS \"dayOfWeek\", start_time::text AS \"startTime\", end_time::text AS \"endTime\" FROM doctor_availability WHERE doctor_id = $1 ORDER BY day_of_week, start_time", [doctorId]); return result.rows; },
      async schedulesFor(doctorIds) {
        return (await pool.query(SCHEDULES_SQL, [doctorIds])).rows;
      },
      // The time zone changes only when the caller names one, so saving hours never
      // silently changes which clock an existing schedule is read on. Confirmed visits
      // are left alone: new hours decide what can be booked or moved from now on.
      async replaceForDoctor(doctorId, slots, timeZone = null) {
        return withTransaction(pool, async (client) => {
          await lockClinician(client, doctorId);
          await client.query("DELETE FROM doctor_availability WHERE doctor_id = $1", [doctorId]);
          for (const slot of slots) await client.query("INSERT INTO doctor_availability (doctor_id, day_of_week, start_time, end_time) VALUES ($1,$2,$3,$4)", [doctorId, slot.dayOfWeek, slot.startTime, slot.endTime]);
          const days = WEEKDAYS.filter((_, index) => slots.some((slot) => slot.dayOfWeek === (index + 1) % 7));
          await client.query("UPDATE doctors SET available_days = $2, schedule_time_zone = COALESCE($3, schedule_time_zone), updated_at = NOW() WHERE id = $1", [doctorId, days.join(","), timeZone]);
          return slots;
        });
      }
    },
    users: {
      async findByEmail(email) { const result = await pool.query("SELECT * FROM users WHERE LOWER(email) = LOWER($1)", [email]); return result.rows[0] ? userFromRow(result.rows[0]) : null; },
      async create(values) { const result = await pool.query("INSERT INTO users (email, password_hash, role, patient_id) VALUES ($1, $2, $3, $4) RETURNING *", [values.email, values.passwordHash, values.role, values.patientId || null]); return userFromRow(result.rows[0]); }
    },
    accounts: {
      async registerPatient(values) {
        return withTransaction(pool, async (client) => {
          // A stable hash-based advisory lock serialises case-insensitive account
          // creation for one address without locking unrelated registrations.
          await client.query("SELECT pg_advisory_xact_lock($1, hashtext($2))", [ACCOUNT_REGISTRATION_LOCK_NAMESPACE, values.email]);
          const existing = await client.query("SELECT 1 FROM users WHERE LOWER(email) = LOWER($1) LIMIT 1", [values.email]);
          if (existing.rowCount) { const error = new Error("An account already exists for that email"); error.code = "23505"; throw error; }
          const patientResult = await client.query("INSERT INTO patients (full_name, email, phone, date_of_birth, notes) VALUES ($1,$2,$3,$4,'') RETURNING *", [values.fullName, values.email, values.phone, values.dateOfBirth || null]);
          const patient = patientFromRow(patientResult.rows[0]);
          const userResult = await client.query("INSERT INTO users (email, password_hash, role, patient_id) VALUES ($1, $2, 'patient', $3) RETURNING *", [values.email, values.passwordHash, patient.id]);
          return userFromRow(userResult.rows[0]);
        });
      }
    }
  };
}

module.exports = { createPostgresRepositories, withTransaction };
