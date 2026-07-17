function appointmentFromRow(row) {
  return {
    id: row.id,
    patientName: row.patient_name ?? row.patientName,
    specialist: row.specialist,
    date: row.date,
    status: row.status,
    notes: row.notes
  };
}

function patientFromRow(row) {
  return {
    id: row.id,
    fullName: row.full_name ?? row.fullName,
    email: row.email,
    phone: row.phone,
    dateOfBirth: row.date_of_birth ?? row.dateOfBirth,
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
    notes: row.notes
  };
}

function userFromRow(row) {
  return { id: row.id, email: row.email, passwordHash: row.password_hash ?? row.passwordHash, role: row.role, patientId: row.patient_id ?? row.patientId ?? null };
}

function createPostgresRepositories(pool) {
  return {
    appointments: {
      async list() {
        const result = await pool.query("SELECT * FROM appointments ORDER BY date ASC, id ASC");
        return result.rows.map(appointmentFromRow);
      },
      async findById(id) {
        const result = await pool.query("SELECT * FROM appointments WHERE id = $1", [id]);
        return result.rows[0] ? appointmentFromRow(result.rows[0]) : null;
      },
      async create(values) {
        const result = await pool.query(
          `INSERT INTO appointments (patient_name, specialist, date, status, notes)
           VALUES ($1, $2, $3, $4, $5) RETURNING *`,
          [values.patientName, values.specialist, values.date, values.status, values.notes]
        );
        return appointmentFromRow(result.rows[0]);
      },
      async update(id, values) {
        const result = await pool.query(
          `UPDATE appointments SET patient_name = $1, specialist = $2, date = $3, status = $4, notes = $5
           WHERE id = $6 RETURNING *`,
          [values.patientName, values.specialist, values.date, values.status, values.notes, id]
        );
        return result.rows[0] ? appointmentFromRow(result.rows[0]) : null;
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
      async create(values) { const result = await pool.query("INSERT INTO doctors (full_name, specialty, location, available_days, notes) VALUES ($1,$2,$3,$4,$5) RETURNING *", [values.fullName, values.specialty, values.location, values.availableDays.join(","), values.notes]); return doctorFromRow(result.rows[0]); }
    },
    users: {
      async findByEmail(email) { const result = await pool.query("SELECT * FROM users WHERE email = $1", [email]); return result.rows[0] ? userFromRow(result.rows[0]) : null; },
      async create(values) { const result = await pool.query("INSERT INTO users (email, password_hash, role, patient_id) VALUES ($1, $2, $3, $4) RETURNING *", [values.email, values.passwordHash, values.role, values.patientId || null]); return userFromRow(result.rows[0]); }
    }
  };
}

module.exports = { createPostgresRepositories };
