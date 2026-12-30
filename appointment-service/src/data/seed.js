const { withTransaction } = require("./transaction");
const { CLINIC_TIME_ZONE, addDays, fitsPublishedHours, instantsFor, wallClock, weekdayOf } = require("../domain/clinic-time");

// Development-only synthetic data. Every person, address, and visit here is fictional.

const seedPatients = [
  ["Amelia Shaw", "amelia.shaw@example.test", "+61 400 000 001", "1987-04-12", "Demo patient record"],
  ["Noah Patel", "noah.patel@example.test", "+61 400 000 002", "1992-10-03", "Demo patient record"]
];

const weekly = (days, ...windows) => days.flatMap((dayOfWeek) => windows.map(([startTime, endTime]) => ({ dayOfWeek, startTime, endTime })));

const seedDoctors = [
  { key: "mei-chen", details: ["Dr Mei Chen", "General Practice", "Harbour Clinic", "Monday,Tuesday,Wednesday,Thursday,Friday", "Demo clinician record"], windows: weekly([1, 2, 3, 4, 5], ["08:30", "12:30"], ["13:00", "17:00"]) },
  { key: "sam-ellis", details: ["Dr Sam Ellis", "Skin Health", "Harbour Clinic", "Monday,Wednesday,Thursday", "Demo clinician record"], windows: weekly([1, 3, 4], ["09:00", "12:00"], ["13:00", "17:30"]) },
  { key: "ava-patel", details: ["Dr Ava Patel", "Women's Health", "Harbour Clinic", "Tuesday,Thursday,Friday,Saturday", "Demo clinician record"], windows: [...weekly([2, 4, 5], ["10:00", "13:30"], ["14:00", "18:30"]), ...weekly([6], ["09:00", "12:30"])] },
  { key: "ruth-wong", details: ["Dr Ruth Wong", "Cardiology", "Harbour Clinic", "Monday,Wednesday,Friday", "Demo clinician record"], windows: weekly([1, 3, 5], ["09:00", "13:00"]) },
  { key: "daniel-ortiz", details: ["Dr Daniel Ortiz", "General Practice", "Central Clinic", "Monday,Tuesday,Thursday", "Demo clinician record"], windows: weekly([1, 2, 4], ["08:00", "12:00"], ["16:00", "20:30"]) },
  { key: "sofia-malik", details: ["Dr Sofia Malik", "Dermatology", "Riverside Clinic", "Tuesday,Wednesday,Friday", "Demo clinician record"], windows: weekly([2, 3, 5], ["12:00", "18:00"]) }
];

// Claims a seed step for good. A step that has ever run is never repeated, which is
// what keeps a restart from restoring hours or visits that someone has since changed.
async function claim(client, key) {
  return (await client.query("INSERT INTO development_seed_log (seed_key) VALUES ($1) ON CONFLICT DO NOTHING RETURNING seed_key", [key])).rowCount === 1;
}

async function seedDevelopmentData(pool) {
  for (const patient of seedPatients) {
    await withTransaction(pool, async (client) => {
      if (!(await claim(client, `patient:${patient[1]}`))) return;
      await client.query(`INSERT INTO patients (full_name, email, phone, date_of_birth, notes)
        VALUES ($1, $2, $3, $4, $5) ON CONFLICT (email) DO NOTHING`, patient);
    });
  }
  for (const doctor of seedDoctors) {
    await withTransaction(pool, async (client) => {
      if (!(await claim(client, `clinician:${doctor.key}`))) return;
      const existing = await client.query("SELECT id FROM doctors WHERE full_name = $1 ORDER BY id LIMIT 1", [doctor.details[0]]);
      const id = existing.rows[0]?.id ?? (await client.query(`INSERT INTO doctors (full_name, specialty, location, available_days, notes, schedule_time_zone)
        VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`, [...doctor.details, CLINIC_TIME_ZONE])).rows[0].id;
      // A clinician who already has hours keeps them, and keeps the clock they were
      // written in. Only a schedule that is still empty is filled.
      const hours = await client.query("SELECT 1 FROM doctor_availability WHERE doctor_id = $1 LIMIT 1", [id]);
      if (hours.rowCount) return;
      for (const window of doctor.windows) {
        await client.query("INSERT INTO doctor_availability (doctor_id, day_of_week, start_time, end_time) VALUES ($1, $2, $3, $4)", [id, window.dayOfWeek, window.startTime, window.endTime]);
      }
      await client.query("UPDATE doctors SET schedule_time_zone = $2 WHERE id = $1", [id, CLINIC_TIME_ZONE]);
    });
  }
}

const demoPatients = [
  ["Jamie Clarke", "jamie.clarke@example.test"], ["Riley Singh", "riley.singh@example.test"], ["Emma Reid", "emma.reid@example.test"],
  ["Jordan Miles", "jordan.miles@example.test"], ["Casey Nguyen", "casey.nguyen@example.test"], ["Priya Raman", "priya.raman@example.test"],
  ["Tom Whitlock", "tom.whitlock@example.test"], ["Anneliese Featherstonehaugh-Oyelaran", "anneliese.fo@example.test"]
];

// [start, minutes] by clinician. Dr Chen's 4:30 pm is deliberately never in this list:
// it is the visit a first-time visitor should be able to find and book.
const demoPatterns = {
  "mei-chen": [["09:00", 30], ["09:45", 15], ["10:30", 45], ["11:45", 30], ["13:30", 15], ["14:30", 30], ["15:15", 30]],
  "sam-ellis": [["09:30", 60], ["11:00", 30], ["13:00", 30], ["15:30", 30], ["16:15", 45]],
  "ava-patel": [["10:15", 45], ["12:00", 30], ["14:00", 30], ["16:00", 30], ["17:30", 60]],
  "ruth-wong": [["09:00", 60], ["11:15", 45]],
  "daniel-ortiz": [["08:30", 30], ["10:00", 30], ["16:30", 45], ["18:00", 30]],
  "sofia-malik": [["12:30", 30], ["14:15", 45], ["16:00", 15]]
};

function minutesOf(time) {
  return Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
}

// Every Wednesday morning Dr Wong has back-to-back visits from open to close, so the
// next fortnight always contains a day that is published and completely full.
const fullDay = { key: "ruth-wong", weekday: 3, visits: [["09:00", 60], ["10:00", 45], ["10:45", 45], ["11:30", 30], ["12:00", 60]] };

// Which entries of a clinician's pattern fall on a given day. Rotating by date gives
// neighbouring days a different shape while staying the same on every run.
function demoVisitsOn(date, key) {
  if (key === fullDay.key && weekdayOf(date) === fullDay.weekday) {
    return fullDay.visits.map(([time, minutes], index) => ({ time, minutes, patient: demoPatients[index % demoPatients.length] }));
  }
  const dayNumber = Math.round(Date.parse(date) / 86400000);
  return demoPatterns[key].filter((_, index) => (dayNumber + index * 2) % 5 !== 0).map(([time, minutes], index) => ({ time, minutes, patient: demoPatients[(dayNumber + index * 3 + key.length) % demoPatients.length] }));
}

// Optional: a believable working fortnight for the staff schedule, relative to today
// in Melbourne. Rerunning it later extends the fortnight and repeats nothing.
async function seedDemoVisits(pool, { now = Date.now(), daysBack = 5, daysAhead = 14 } = {}) {
  await seedDevelopmentData(pool);
  for (const [fullName, email] of demoPatients) {
    await pool.query("INSERT INTO patients (full_name, email, phone, notes) VALUES ($1, $2, '', 'Demo patient record') ON CONFLICT (email) DO NOTHING", [fullName, email]);
  }
  const today = wallClock(now, CLINIC_TIME_ZONE).date;
  let created = 0;
  for (const doctor of seedDoctors) {
    const row = (await pool.query("SELECT id, full_name, specialty, schedule_time_zone FROM doctors WHERE full_name = $1 ORDER BY id LIMIT 1", [doctor.details[0]])).rows[0];
    if (!row) continue;
    const windows = (await pool.query(`SELECT day_of_week AS "dayOfWeek", start_time::text AS "startTime", end_time::text AS "endTime" FROM doctor_availability WHERE doctor_id = $1`, [row.id])).rows;
    for (let index = -daysBack; index <= daysAhead; index += 1) {
      const date = addDays(today, index);
      if (!windows.some((window) => window.dayOfWeek === weekdayOf(date))) continue;
      for (const visit of demoVisitsOn(date, doctor.key)) {
        const [start] = instantsFor(date, minutesOf(visit.time), row.schedule_time_zone);
        if (start === undefined) continue;
        const end = start + visit.minutes * 60000;
        if (!fitsPublishedHours(start, end, windows, row.schedule_time_zone)) continue;
        const key = `visit:${doctor.key}:${date}:${visit.time}`;
        const status = end < now ? (visit.time === "11:00" ? "Cancelled" : "Completed") : "Booked";
        created += await withTransaction(pool, async (client) => {
          if (!(await claim(client, key))) return 0;
          await client.query("SELECT pg_advisory_xact_lock(8471, $1)", [row.id]);
          const taken = await client.query("SELECT 1 FROM appointments WHERE doctor_id = $1 AND status <> 'Cancelled' AND start_at < $3 AND end_at > $2 LIMIT 1", [row.id, new Date(start), new Date(end)]);
          if (taken.rowCount) return 0;
          await client.query(`INSERT INTO appointments (patient_name, specialist, date, status, notes, patient_id, doctor_id, start_at, end_at, cancelled_at)
            SELECT full_name, $2, $3, $4, 'Synthetic demo visit', id, $5, $3, $6, CASE WHEN $4 = 'Cancelled' THEN $3::timestamptz - INTERVAL '1 day' END FROM patients WHERE email = $1`,
          [visit.patient[1], row.specialty, new Date(start), status, row.id, new Date(end)]);
          return 1;
        });
      }
    }
  }
  return { created };
}

module.exports = { demoPatients, demoVisitsOn, minutesOf, seedDemoVisits, seedDevelopmentData, seedDoctors, seedPatients };
