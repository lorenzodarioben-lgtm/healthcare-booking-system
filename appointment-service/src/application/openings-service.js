const { positiveId } = require("../domain/validation");
const { LEGACY_TIME_ZONE, SLOT_CADENCE_MINUTES, addDays, daysBetween, freeSlotsOn, wallClock } = require("../domain/clinic-time");
const { AppError, notFound } = require("../http/errors");

const NEXT_OPENING_HORIZON_DAYS = 42;
const DEFAULT_RANGE_DAYS = 7;
const DAY = 86400000;

// A clinician's weekly windows with the clock they are written in.
async function scheduleOf(availability, doctor) {
  if (availability.schedulesFor) {
    const [schedule] = await availability.schedulesFor([Number(doctor.id)]);
    if (schedule) return schedule;
  }
  return { doctorId: doctor.id, timeZone: doctor.timeZone || LEGACY_TIME_ZONE, windows: await availability.listForDoctor(doctor.id) };
}

// Answers "what can I actually book?" from the same rules the booking write applies.
// It returns only free instants: never who holds a time, and never that a particular
// visit exists. Nothing here is cached, and the write checks everything again.
function createOpeningsService({ appointments, doctors, availability, now = () => Date.now() }) {
  async function busyBetween(doctorIds, from, to, excludeId = null) {
    const range = [new Date(from).toISOString(), new Date(to).toISOString()];
    if (appointments.busyBetween) return appointments.busyBetween(doctorIds, ...range, excludeId);
    const result = await appointments.list({});
    const rows = Array.isArray(result) ? result : result.items;
    return rows.filter((row) => doctorIds.includes(Number(row.doctorId)) && row.status !== "Cancelled" && row.id !== excludeId && row.startAt && row.endAt && new Date(row.startAt) < new Date(to) && new Date(row.endAt) > new Date(from));
  }

  // Only the visit's own patient, or an administrator, may ask what would be free if
  // that visit were not there. Anyone else would be told whether it exists.
  async function excludedVisit(excludeId, actor) {
    if (!excludeId) return null;
    if (!actor) throw new AppError({ code: "UNAUTHORIZED", message: "A valid access token is required", status: 401 });
    const visit = await appointments.findById(excludeId);
    const owns = actor.role === "patient" && Boolean(actor.patientId) && Number(visit?.patientId) === Number(actor.patientId);
    if (!visit || (actor.role !== "admin" && !owns)) throw notFound("Appointment");
    return visit.id;
  }

  async function schedulesOf(doctorIds) {
    if (availability.schedulesFor) return availability.schedulesFor(doctorIds);
    const found = (await Promise.all(doctorIds.map((id) => doctors.findById(id)))).filter(Boolean);
    return Promise.all(found.map((doctor) => scheduleOf(availability, doctor)));
  }

  return {
    async forDoctor(doctorId, { from, to, duration, excludeAppointmentId }, actor) {
      const doctor = await doctors.findById(positiveId(doctorId));
      if (!doctor) throw notFound("Doctor");
      const excludeId = await excludedVisit(excludeAppointmentId, actor);
      const { timeZone, windows } = await scheduleOf(availability, doctor);
      const instant = now();
      const today = wallClock(instant, timeZone).date;
      const first = from || today;
      const last = to || addDays(first, DEFAULT_RANGE_DAYS - 1);
      // One day either side covers every offset between the clinic and UTC.
      const busy = await busyBetween([Number(doctor.id)], Date.parse(first) - DAY, Date.parse(last) + 2 * DAY, excludeId);
      const days = [];
      for (let index = 0; index <= daysBetween(first, last); index += 1) {
        days.push(freeSlotsOn(addDays(first, index), { windows, busy, timeZone, durationMinutes: duration, now: instant }));
      }
      return { doctorId: Number(doctor.id), timeZone, today, durationMinutes: duration, cadenceMinutes: SLOT_CADENCE_MINUTES, hoursPublished: windows.length > 0, days };
    },

    // The next few real openings for a page of clinicians, in one bounded pass and in
    // the order the clinicians were asked for. Unknown clinicians are left out.
    async next({ doctorIds, duration, from, perDoctor }) {
      const schedules = new Map((await schedulesOf(doctorIds)).map((schedule) => [Number(schedule.doctorId), schedule]));
      const found = doctorIds.filter((id) => schedules.has(id));
      const instant = now();
      // from is inclusive, while a visit must start after the current moment.
      const earliest = Math.max(instant, from ? Date.parse(from) - 1 : 0);
      const busy = found.length ? await busyBetween(found, earliest - DAY, earliest + (NEXT_OPENING_HORIZON_DAYS + 2) * DAY) : [];
      return found.map((doctorId) => {
        const { timeZone, windows } = schedules.get(doctorId);
        const own = busy.filter((interval) => Number(interval.doctorId) === doctorId);
        const first = wallClock(earliest, timeZone).date;
        const slots = [];
        for (let index = 0; windows.length && index <= NEXT_OPENING_HORIZON_DAYS && slots.length < perDoctor; index += 1) {
          slots.push(...freeSlotsOn(addDays(first, index), { windows, busy: own, timeZone, durationMinutes: duration, now: earliest }).slots);
        }
        return { doctorId, timeZone, hoursPublished: windows.length > 0, horizonDays: NEXT_OPENING_HORIZON_DAYS, next: slots.slice(0, perDoctor) };
      });
    }
  };
}

module.exports = { NEXT_OPENING_HORIZON_DAYS, createOpeningsService, scheduleOf };
