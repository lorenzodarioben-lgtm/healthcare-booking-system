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

// Serialises concurrent writes for one clinician and re-checks the slot inside the
// transaction, so racing callers receive the documented conflict error rather than
// an exclusion-constraint violation. The constraint added in migration 004 remains
// the authoritative guarantee for any write that bypasses this path.
async function lockClinicianSlot(client, values, excludeId) {
  if (!values.doctorId || !values.startAt || !values.endAt || values.status === "Cancelled") return;
  await client.query("SELECT pg_advisory_xact_lock($1, $2)", [CLINICIAN_SCHEDULE_LOCK_NAMESPACE, Number(values.doctorId)]);
  const conflict = await client.query(CONFLICT_SQL, [values.doctorId, values.startAt, values.endAt, excludeId]);
  if (conflict.rowCount > 0) throw appointmentConflict();
}

function appointmentFromRow(row) {
  return {
    id: row.id,
    patientName: row.patient_name ?? row.patientName,
    specialist: row.specialist,
    date: row.date,
    patientId: row.patient_id ?? row.patientId ?? null,
    doctorId: row.doctor_id ?? row.doctorId ?? null,
    startAt: row.start_at ?? row.startAt ?? null,
    endAt: row.end_at ?? row.endAt ?? null,
    status: row.status,
    notes: row.notes
  };
}

// node-postgres reads a DATE column as local midnight. The API contract is a plain
// calendar date, and an account registered without one reports an empty string.
function calendarDate(value) {
  if (!value) return "";
  if (!(value instanceof Date)) return String(value);
  return [value.getFullYear(), String(value.getMonth() + 1).padStart(2, "0"), String(value.getDate()).padStart(2, "0")].join("-");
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

function createPostgresRepositories(pool) {
  const outbox = createPostgresOutbox(pool);
  return {
    idempotency: createPostgresIdempotencyStore(pool),
    outbox,
    audit: createPostgresAuditStore(pool),
    appointments: {
      async list(query = {}) {
        const conditions = [];
        const params = [];
        const push = (clause, value) => { params.push(value); conditions.push(clause.replace("?", `$${params.length}`)); };
        if (query.patientId !== undefined && query.patientId !== null) push("patient_id = ?", Number(query.patientId));
        if (query.doctorId !== undefined && query.doctorId !== null) push("doctor_id = ?", Number(query.doctorId));
        if (query.status) push("status = ?", query.status);
        if (query.from) push("COALESCE(start_at, date) >= ?", query.from);
        if (query.to) push("COALESCE(start_at, date) < ?", query.to);
        const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
        const result = await pool.query(`SELECT * FROM appointments ${where} ORDER BY date ASC, id ASC`, params);
        return result.rows.map(appointmentFromRow);
      },
      async findById(id) {
        const result = await pool.query("SELECT * FROM appointments WHERE id = $1", [id]);
        return result.rows[0] ? appointmentFromRow(result.rows[0]) : null;
      },
      // eventFactory, when supplied, turns the stored appointment into an outbox
      // event written inside this same transaction.
      async create(values, eventFactory = null) {
        return withTransaction(pool, async (client) => {
          await lockClinicianSlot(client, values, null);
          const result = await client.query(
            `INSERT INTO appointments (patient_name, specialist, date, status, notes, patient_id, doctor_id, start_at, end_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING *`,
            [values.patientName, values.specialist, values.date, values.status, values.notes, values.patientId || null, values.doctorId || null, values.startAt || null, values.endAt || null]
          );
          const appointment = appointmentFromRow(result.rows[0]);
          if (eventFactory) await outbox.recordWithin(client, eventFactory(appointment));
          return appointment;
        });
      },
      async update(id, values) {
        return withTransaction(pool, async (client) => {
          await lockClinicianSlot(client, values, id);
          const result = await client.query(
            `UPDATE appointments SET patient_name = $1, specialist = $2, date = $3, status = $4, notes = $5, patient_id = $6, doctor_id = $7, start_at = $8, end_at = $9,
             cancelled_at = CASE WHEN $4 = 'Cancelled' THEN NOW() ELSE NULL END WHERE id = $10 AND status = 'Booked' RETURNING *`,
            [values.patientName, values.specialist, values.date, values.status, values.notes, values.patientId || null, values.doctorId || null, values.startAt || null, values.endAt || null, id]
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
      // Occupied intervals only. Nothing about the visit or its patient leaves here.
      async busyBetween(doctorIds, from, to, excludeId = null) {
        const result = await pool.query(`SELECT doctor_id AS "doctorId", start_at AS "startAt", end_at AS "endAt" FROM appointments
          WHERE doctor_id = ANY($1::int[]) AND status <> 'Cancelled' AND start_at < $3 AND end_at > $2 AND ($4::int IS NULL OR id <> $4)`, [doctorIds, from, to, excludeId]);
        return result.rows;
      }
    },
    patients: {
      async list() { const result = await pool.query("SELECT * FROM patients ORDER BY full_name ASC"); return result.rows.map(patientFromRow); },
      async findById(id) { const result = await pool.query("SELECT * FROM patients WHERE id = $1", [id]); return result.rows[0] ? patientFromRow(result.rows[0]) : null; },
      async create(values) { const result = await pool.query("INSERT INTO patients (full_name, email, phone, date_of_birth, notes) VALUES ($1,$2,$3,$4,$5) RETURNING *", [values.fullName, values.email, values.phone, values.dateOfBirth || null, values.notes]); return patientFromRow(result.rows[0]); }
    },
    doctors: {
      async list() { const result = await pool.query("SELECT * FROM doctors ORDER BY full_name ASC"); return result.rows.map(doctorFromRow); },
      async findById(id) { const result = await pool.query("SELECT * FROM doctors WHERE id = $1", [id]); return result.rows[0] ? doctorFromRow(result.rows[0]) : null; },
      async create(values) { const result = await pool.query("INSERT INTO doctors (full_name, specialty, location, available_days, notes, schedule_time_zone) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *", [values.fullName, values.specialty, values.location, values.availableDays.join(","), values.notes, CLINIC_TIME_ZONE]); return doctorFromRow(result.rows[0]); }
    },
    availability: {
      async listForDoctor(doctorId) { const result = await pool.query("SELECT day_of_week AS \"dayOfWeek\", start_time::text AS \"startTime\", end_time::text AS \"endTime\" FROM doctor_availability WHERE doctor_id = $1 ORDER BY day_of_week, start_time", [doctorId]); return result.rows; },
      // timeZone is only written when the caller names one, so saving hours never
      // silently changes which clock an existing schedule is read on.
      async replaceForDoctor(doctorId, slots, timeZone = null) {
        return withTransaction(pool, async (client) => {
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
