const { CLINIC_TIME_ZONE, addDays, fitsPublishedHours, instantsFor, wallClock, weekdayOf } = require("../domain/clinic-time");
const { demoPatients, demoVisitsOn, minutesOf, seedDoctors, seedPatients } = require("./seed");
const { EVERY_TABLE, SCHEMA } = require("./sqlite-schema");

// Empties the clinic and fills it again: the same invented people, hours and working
// fortnight that `npm run seed:demo` gives PostgreSQL. Every record is fictional.
function startAgain(db, { now = Date.now(), daysBack = 5, daysAhead = 14 } = {}) {
  return db.atomically(async () => {
    for (const table of EVERY_TABLE) db.run(`DROP TABLE IF EXISTS ${table}`);
    for (const statement of SCHEMA) db.run(statement);

    const people = new Map();
    const addPatient = ([fullName, email, phone = "", born = null]) => people.set(email, { fullName, id: db.one("INSERT INTO patients (full_name, email, phone, date_of_birth, notes) VALUES (?, ?, ?, ?, 'Demo patient record') RETURNING id", [fullName, email, phone, born]).id });
    [...seedPatients, ...demoPatients].forEach(addPatient);

    const today = wallClock(now, CLINIC_TIME_ZONE).date;
    let visits = 0;
    for (const { key, details, windows } of seedDoctors) {
      const { id } = db.one("INSERT INTO doctors (full_name, specialty, location, available_days, notes, schedule_time_zone) VALUES (?, ?, ?, ?, ?, ?) RETURNING id", [...details, CLINIC_TIME_ZONE]);
      for (const window of windows) db.run("INSERT INTO doctor_availability (doctor_id, day_of_week, start_time, end_time) VALUES (?, ?, ?, ?)", [id, window.dayOfWeek, `${window.startTime}:00`, `${window.endTime}:00`]);
      for (let index = -daysBack; index <= daysAhead; index += 1) {
        const date = addDays(today, index);
        if (!windows.some((window) => window.dayOfWeek === weekdayOf(date))) continue;
        for (const visit of demoVisitsOn(date, key)) {
          const [start] = instantsFor(date, minutesOf(visit.time), CLINIC_TIME_ZONE);
          if (start === undefined) continue;
          const end = start + visit.minutes * 60000;
          if (!fitsPublishedHours(start, end, windows, CLINIC_TIME_ZONE)) continue;
          const status = end < now ? (visit.time === "11:00" ? "Cancelled" : "Completed") : "Booked";
          const patient = people.get(visit.patient[1]);
          const startAt = new Date(start).toISOString();
          db.run(`INSERT INTO appointments (patient_name, specialist, date, status, notes, patient_id, doctor_id, start_at, end_at, cancelled_at) VALUES (?, ?, ?, ?, 'Synthetic demo visit', ?, ?, ?, ?, ?)`,
            [patient.fullName, details[1], startAt, status, patient.id, id, startAt, new Date(end).toISOString(), status === "Cancelled" ? new Date(start - 86400000).toISOString() : null]);
          visits += 1;
        }
      }
    }
    return { visits };
  });
}

// The next time the clinic's own clock says three in the morning.
function nextNight(now = Date.now()) {
  const today = wallClock(now, CLINIC_TIME_ZONE).date;
  for (let index = 0; ; index += 1) {
    const [at] = instantsFor(addDays(today, index), 180, CLINIC_TIME_ZONE);
    if (at > now) return at;
  }
}

module.exports = { nextNight, startAgain };
