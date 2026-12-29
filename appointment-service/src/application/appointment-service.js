const { appointmentValues, availabilityValues, positiveId } = require("../domain/validation");
const { appointmentCreatedEvent } = require("./appointment-events");
const { actorFrom } = require("./audit");
const { AppError, notFound } = require("../http/errors");
const { pageResult } = require("./listing");
const { scheduleOf } = require("./openings-service");
const { visitProblem } = require("../domain/clinic-time");

const TERMINAL = ["Cancelled", "Completed"];
const LISTING = { searchFields: ["patientName", "specialist", "notes"], sortFields: { scheduledAtAsc: "date", scheduledAtDesc: "date" }, defaultSort: "date" };

function schedulingError(code, message, statusCode) {
  return Object.assign(new Error(message), { code, statusCode });
}

const lifecycleError = (message) => schedulingError("APPOINTMENT_LIFECYCLE_INVALID", message, 409);
const staleError = () => schedulingError("APPOINTMENT_STALE", "This appointment changed after you opened it. Load it again before saving", 409);
const forbidden = () => new AppError({ code: "FORBIDDEN", message: "You do not have permission for this action", status: 403 });

// Raises the documented error for a visit that breaks the scheduling rules.
function assertBookable(visit) {
  const problem = visitProblem(visit);
  if (problem === "not_future" || problem === "duration") throw schedulingError("SCHEDULING_RULE_VIOLATION", "Appointments must be future 15-minute increments between 15 and 120 minutes", 400);
  if (problem === "cadence") throw schedulingError("SCHEDULING_RULE_VIOLATION", "Appointments must start on a quarter hour", 400);
  if (problem === "outside_hours") throw schedulingError("DOCTOR_UNAVAILABLE", "The doctor is not available at that time", 409);
}

function sameSchedule(current, values) {
  return Number(current.doctorId) === Number(values.doctorId)
    && Date.parse(current.startAt) === Date.parse(values.startAt)
    && Date.parse(current.endAt) === Date.parse(values.endAt);
}

function createAppointmentService({ appointments, doctors, patients, availability, now = () => Date.now(), dispatcher = { enabled: false, deliverPending: async () => ({ delivered: 0 }) }, audit = { actions: {}, record: async () => {} } }) {
  const auditFor = (action, actor, appointment, context) => audit.record({ action, result: "success", ...actorFrom(actor), targetType: "appointment", targetId: appointment?.id === undefined ? null : String(appointment.id), correlationId: context.correlationId });

  // The "doctor" role exists in the accounts table but has no scoped view of visits yet.
  // Refusing it is safer than showing one clinician every patient at the clinic.
  function assertSupportedActor(actor) {
    if (actor && actor.role !== "admin" && actor.role !== "patient") throw forbidden();
  }

  function owns(actor, appointment) {
    return Boolean(actor.patientId) && Number(appointment.patientId) === Number(actor.patientId);
  }

  // Returns the stored values and, for a scheduled visit, the check to repeat once the
  // clinician's schedule is locked. current is the stored visit when editing one.
  async function schedulingValues(payload, actor, current = null) {
    const values = appointmentValues(payload);
    // Whoever is signed in owns what they file, whatever the body says.
    if (actor?.role === "patient") values.patientId = actor.patientId || null;
    if (!values.doctorId && !values.startAt && !values.endAt) return { values };
    if (!values.doctorId || !values.startAt || !values.endAt) throw schedulingError("SCHEDULING_INPUT_INVALID", "doctorId, startAt and endAt must be supplied together", 400);
    const start = new Date(values.startAt); const end = new Date(values.endAt);
    // Editing a note or a patient does not re-open the question of whether an already
    // confirmed time is still inside the clinician's published hours.
    const keepsTime = Boolean(current) && sameSchedule(current, values);
    if (!keepsTime) assertBookable({ startAt: start, endAt: end, now: now() });
    if (!values.patientId) throw schedulingError("PATIENT_REQUIRED", "A patient is required for a scheduled appointment", 400);
    const [doctor, patient] = await Promise.all([doctors.findById(values.doctorId), patients.findById(values.patientId)]);
    if (!doctor) throw notFound("Doctor"); if (!patient) throw notFound("Patient");
    const verifySchedule = keepsTime ? null : (schedule) => {
      if (!schedule) throw notFound("Doctor");
      assertBookable({ startAt: start, endAt: end, windows: schedule.windows, timeZone: schedule.timeZone, now: now() });
    };
    if (verifySchedule) {
      verifySchedule(await scheduleOf(availability, doctor));
      if (await appointments.hasConflict(values.doctorId, start.toISOString(), end.toISOString(), current?.id || null)) throw schedulingError("APPOINTMENT_CONFLICT", "The doctor already has an appointment in that time range", 409);
    }
    return { values: { ...values, patientName: patient.fullName, specialist: doctor.specialty, date: start.toISOString(), startAt: start.toISOString(), endAt: end.toISOString() }, verifySchedule };
  }

  return {
    async list(query = {}, actor) {
      assertSupportedActor(actor);
      if (actor?.role !== "patient") {
        const result = await appointments.list(query);
        return Array.isArray(result) ? pageResult(result, query, LISTING) : result;
      }
      if (!actor.patientId) return pageResult([], query, LISTING);
      const result = await appointments.list({ ...query, patientId: Number(actor.patientId) });
      if (Array.isArray(result)) return pageResult(result.filter((appointment) => owns(actor, appointment)), query, LISTING);
      if (!result.items.every((appointment) => owns(actor, appointment))) throw new Error("A patient listing returned another patient's visit");
      return result;
    },
    async get(id, actor) {
      assertSupportedActor(actor);
      const found = await appointments.findById(positiveId(id));
      if (!found || (actor?.role === "patient" && !owns(actor, found))) throw notFound("Appointment");
      return found;
    },
    async create(payload, actor, context = {}) {
      assertSupportedActor(actor);
      if (payload.status && payload.status !== "Booked") throw lifecycleError("New appointments must begin as Booked");
      const { values, verifySchedule } = await schedulingValues(payload, actor);
      // The appointment, its pending event, and any replayable outcome commit together.
      // Delivery is a separate pass that the caller never waits for, so a slow or absent
      // broker cannot delay, fail, or lose a confirmed booking.
      const created = await appointments.create(values, dispatcher.enabled ? (appointment) => appointmentCreatedEvent(appointment, context.correlationId) : null, { verifySchedule, settle: context.settle || null });
      if (dispatcher.enabled) dispatcher.deliverSoon?.();
      await auditFor(audit.actions.appointmentCreated, actor, created, context);
      return created;
    },
    // Fields left out keep their stored value. Sending the version that was read makes
    // the edit conditional; without one, only edits that overlap in time are refused.
    async update(id, payload, actor, context = {}) {
      const { version, ...changes } = payload;
      const current = await this.get(id, actor);
      if (TERMINAL.includes(current.status)) throw lifecycleError("Cancelled and completed appointments cannot be changed");
      if (actor?.role === "patient" && changes.status === "Completed") throw lifecycleError("Patients cannot mark appointments as completed");
      if (version !== undefined && current.version !== undefined && version !== current.version) throw staleError();
      let updated;
      if (TERMINAL.includes(changes.status)) {
        // Ending a visit changes its status and notes only, so it still works after the
        // clinician's hours change and a body cannot smuggle in another patient or time.
        const keepNotes = changes.notes === undefined;
        updated = await appointments.update(current.id, { ...current, status: changes.status, notes: keepNotes ? current.notes : changes.notes }, { expectedVersion: version ?? (keepNotes ? null : current.version ?? null), keepNotes });
      } else {
        const { values, verifySchedule } = await schedulingValues({ ...current, ...changes, id: current.id }, actor, current);
        updated = await appointments.update(current.id, values, { expectedVersion: current.version ?? null, verifySchedule });
      }
      if (!updated) {
        const latest = await this.get(id, actor);
        throw TERMINAL.includes(latest.status) ? lifecycleError("Cancelled and completed appointments cannot be changed") : staleError();
      }
      // A cancellation is a status change rather than a delete, so it is audited as its own action.
      await auditFor(updated.status === "Cancelled" ? audit.actions.appointmentCancelled : audit.actions.appointmentUpdated, actor, updated, context);
      return updated;
    },
    // Deleting erases the record, so it is kept for staff. A patient cancels instead.
    async remove(id, actor, context = {}) {
      if (actor && actor.role !== "admin") throw forbidden();
      await this.get(id, actor);
      if (!(await appointments.remove(positiveId(id)))) throw notFound("Appointment");
      await auditFor(audit.actions.appointmentDeleted, actor, { id }, context);
    },
    summary: () => appointments.summary(),
    availability: {
      listForDoctor: (doctorId) => availability.listForDoctor(doctorId),
      async replaceForDoctor(doctorId, slots, actor, context = {}, timeZone = null) {
        const id = positiveId(doctorId);
        if (!(await doctors.findById(id))) throw notFound("Doctor");
        const replaced = await availability.replaceForDoctor(id, availabilityValues(slots), timeZone);
        await audit.record({ action: audit.actions.availabilityReplaced, result: "success", ...actorFrom(actor), targetType: "clinician", targetId: String(doctorId), correlationId: context.correlationId });
        return replaced;
      }
    }
  };
}

module.exports = { createAppointmentService };
