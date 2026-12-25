const { positiveId } = require("../domain/validation");
const { LEGACY_TIME_ZONE, SLOT_CADENCE_MINUTES, addDays, daysBetween, freeSlotsOn, wallClock } = require("../domain/clinic-time");
const { AppError, notFound } = require("../http/errors");

const NEXT_OPENING_HORIZON_DAYS = 42;
const DAY = 86400000;

// Answers "what can I actually book?" from the same rules the booking write applies.
// It returns only free instants: never who holds a time, and never that a particular
// visit exists.
function createOpeningsService({ appointments, doctors, availability, now = () => Date.now() }) {
  const zoneOf = (doctor) => doctor.timeZone || LEGACY_TIME_ZONE;

  async function busyBetween(doctorIds, from, to, excludeId = null) {
    if (appointments.busyBetween) return appointments.busyBetween(doctorIds, from, to, excludeId);
    const result = await appointments.list({});
    const rows = Array.isArray(result) ? result : result.items;
    return rows.filter((row) => doctorIds.includes(Number(row.doctorId)) && row.status !== "Cancelled" && row.id !== excludeId && row.startAt && row.endAt && new Date(row.startAt) < new Date(to) && new Date(row.endAt) > new Date(from));
  }

  // Only the visit's own patient, or an administrator, may ask what would be free if
  // that visit were not there. Anyone else would be told whether it exists.
  async function excludedVisit(excludeId, doctorId, actor) {
    if (!excludeId) return null;
    if (!actor) throw new AppError({ code: "UNAUTHORIZED", message: "A valid access token is required", status: 401 });
    const visit = await appointments.findById(excludeId);
    if (!visit || (actor.role !== "admin" && Number(visit.patientId) !== Number(actor.patientId))) throw notFound("Appointment");
    return Number(visit.doctorId) === Number(doctorId) ? visit.id : null;
  }

  return {
    async forDoctor(doctorId, { from, to, duration, excludeAppointmentId }, actor) {
      const doctor = await doctors.findById(positiveId(doctorId));
      if (!doctor) throw notFound("Doctor");
      const timeZone = zoneOf(doctor);
      const instant = now();
      const today = wallClock(instant, timeZone).date;
      const first = from || today;
      const last = to || addDays(first, 6);
      const excludeId = await excludedVisit(excludeAppointmentId, doctorId, actor);
      const [windows, busy] = await Promise.all([
        availability.listForDoctor(doctor.id),
        // One day either side covers every offset between the clinic and UTC.
        busyBetween([Number(doctor.id)], new Date(Date.parse(first) - DAY).toISOString(), new Date(Date.parse(last) + 2 * DAY).toISOString(), excludeId)
      ]);
      const days = [];
      for (let index = 0; index <= daysBetween(first, last); index += 1) {
        const day = freeSlotsOn(addDays(first, index), { windows, busy, timeZone, durationMinutes: duration, now: instant });
        const status = day.slots.length ? "open" : !day.published ? "closed" : day.date < today ? "past" : "full";
        days.push({ date: day.date, status, slots: day.slots });
      }
      return { doctorId: doctor.id, timeZone, today, durationMinutes: duration, cadenceMinutes: SLOT_CADENCE_MINUTES, hoursPublished: windows.length > 0, days };
    },

    // The next few real openings for a page of clinicians, in one bounded pass.
    async next({ doctorIds, duration, from, perDoctor }) {
      const found = (await Promise.all(doctorIds.map((id) => doctors.findById(id)))).filter(Boolean);
      const instant = now();
      const earliest = Math.max(instant, from ? Date.parse(from) - 1 : 0);
      const busy = await busyBetween(found.map((doctor) => Number(doctor.id)), new Date(earliest - DAY).toISOString(), new Date(earliest + (NEXT_OPENING_HORIZON_DAYS + 2) * DAY).toISOString());
      return Promise.all(found.map(async (doctor) => {
        const timeZone = zoneOf(doctor);
        const windows = await availability.listForDoctor(doctor.id);
        const own = busy.filter((interval) => Number(interval.doctorId) === Number(doctor.id));
        const first = wallClock(earliest, timeZone).date;
        const slots = [];
        for (let index = 0; windows.length && index <= NEXT_OPENING_HORIZON_DAYS && slots.length < perDoctor; index += 1) {
          slots.push(...freeSlotsOn(addDays(first, index), { windows, busy: own, timeZone, durationMinutes: duration, now: earliest }).slots);
        }
        return { doctorId: doctor.id, timeZone, hoursPublished: windows.length > 0, horizonDays: NEXT_OPENING_HORIZON_DAYS, next: slots.slice(0, perDoctor) };
      }));
    }
  };
}

module.exports = { NEXT_OPENING_HORIZON_DAYS, createOpeningsService };
