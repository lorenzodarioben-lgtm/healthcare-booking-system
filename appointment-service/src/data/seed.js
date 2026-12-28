const seedPatients = [
  ["Amelia Shaw", "amelia.shaw@example.test", "+61 400 000 001", "1987-04-12", "Demo patient record"],
  ["Noah Patel", "noah.patel@example.test", "+61 400 000 002", "1992-10-03", "Demo patient record"]
];
const seedDoctors = [
  ["Dr Ruth Wong", "Cardiology", "Harbour Clinic", "Monday,Wednesday,Friday", "Demo clinician record"],
  ["Dr Daniel Ortiz", "General Practice", "Central Clinic", "Monday,Tuesday,Thursday", "Demo clinician record"],
  ["Dr Sofia Malik", "Dermatology", "Riverside Clinic", "Tuesday,Wednesday,Friday", "Demo clinician record"]
];

async function seedDevelopmentData(pool) {
  for (const patient of seedPatients) {
    await pool.query(`INSERT INTO patients (full_name, email, phone, date_of_birth, notes)
      VALUES ($1, $2, $3, $4, $5) ON CONFLICT (email) DO NOTHING`, patient);
  }
  for (const doctor of seedDoctors) {
    await pool.query(`INSERT INTO doctors (full_name, specialty, location, available_days, notes)
      SELECT $1, $2, $3, $4, $5 WHERE NOT EXISTS (SELECT 1 FROM doctors WHERE full_name = $1)`, doctor);
  }
}

module.exports = { seedDevelopmentData };
