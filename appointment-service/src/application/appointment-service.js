const { appointmentValues, availabilityValues, positiveId } = require("../domain/validation");
const { appointmentCreatedEvent } = require("./appointment-events");
const { actorFrom } = require("./audit");
const { AppError, notFound } = require("../http/errors");
const { pageResult } = require("./listing");
const { LEGACY_TIME_ZONE, fitsPublishedHours, startsOnCadence } = require("../domain/clinic-time");

function createAppointmentService({ appointments, doctors, patients, availability, dispatcher = { enabled: false, deliverPending: async () => ({ delivered: 0 }) }, audit = { actions: {}, record: async () => {} } }) {
  const auditFor = (action, actor, appointment, context) => audit.record({ action, result: "success", ...actorFrom(actor), targetType: "appointment", targetId: appointment?.id === undefined ? null : String(appointment.id), correlationId: context.correlationId });
  const lifecycleError = (message) => { const error = new Error(message); error.statusCode = 409; error.code = "APPOINTMENT_LIFECYCLE_INVALID"; return error; };
  const forbidden = () => new AppError({ code: "FORBIDDEN", message: "You do not have permission for this action", status: 403 });
  function assertSupportedActor(actor) {
    if (actor?.role && actor.role !== "admin" && actor.role !== "patient") throw forbidden();
  }
  function assertAppointmentAccess(appointment, actor) {
    assertSupportedActor(actor);
    if (actor?.role === "patient" && Number(appointment.patientId) !== Number(actor.patientId)) throw notFound("Appointment");
    return appointment;
  }
  async function schedulingValues(payload, actor) {
    assertSupportedActor(actor);
    const values = appointmentValues(payload);
    if (!values.doctorId && !values.startAt && !values.endAt) {
      // An unscheduled record still belongs to whoever is signed in, whatever the body says.
      return actor?.role === "patient" ? { ...values, patientId: actor.patientId } : values;
    }
    if (!values.doctorId || !values.startAt || !values.endAt) {
      const error = new Error("doctorId, startAt and endAt must be supplied together"); error.statusCode = 400; error.code = "SCHEDULING_INPUT_INVALID"; throw error;
    }
    const start = new Date(values.startAt); const end = new Date(values.endAt);
    const minutes = (end.getTime() - start.getTime()) / 60000;
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || start <= new Date() || minutes < 15 || minutes > 120 || minutes % 15 !== 0) {
      const error = new Error("Appointments must be future 15-minute increments between 15 and 120 minutes"); error.statusCode = 400; error.code = "SCHEDULING_RULE_VIOLATION"; throw error;
    }
    if (actor?.role === "patient") values.patientId = actor.patientId;
    if (!values.patientId) { const error = new Error("A patient is required for a scheduled appointment"); error.statusCode = 400; error.code = "PATIENT_REQUIRED"; throw error; }
    const [doctor, patient] = await Promise.all([doctors.findById(values.doctorId), patients.findById(values.patientId)]);
    if (!doctor) throw notFound("Doctor"); if (!patient) throw notFound("Patient");
    const slots = await availability.listForDoctor(values.doctorId);
    const timeZone = doctor.timeZone || LEGACY_TIME_ZONE;
    if (!startsOnCadence(start.getTime(), timeZone)) { const error = new Error("Appointments must start on a quarter hour"); error.statusCode = 400; error.code = "SCHEDULING_RULE_VIOLATION"; throw error; }
    if (!fitsPublishedHours(start, end, slots, timeZone)) { const error = new Error("The doctor is not available at that time"); error.statusCode = 409; error.code = "DOCTOR_UNAVAILABLE"; throw error; }
    if (await appointments.hasConflict(values.doctorId, start.toISOString(), end.toISOString(), payload.id || null)) { const error = new Error("The doctor already has an appointment in that time range"); error.statusCode = 409; error.code = "APPOINTMENT_CONFLICT"; throw error; }
    return { ...values, patientName: patient.fullName, specialist: doctor.specialty, date: start.toISOString(), startAt: start.toISOString(), endAt: end.toISOString() };
  }
  return {
    async list(query = {}, actor) {
      assertSupportedActor(actor);
      const repoQuery = actor?.role === "patient" ? { ...query, patientId: actor.patientId } : query;
      const result = await appointments.list(repoQuery);
      const rows = Array.isArray(result) ? result : result.items;
      const visible = actor?.role === "patient" ? rows.filter((appointment) => Number(appointment.patientId) === Number(actor.patientId)) : rows;
      return pageResult(visible, query, { searchFields: ["patientName", "specialist", "notes"], sortFields: { scheduledAtAsc: "date", scheduledAtDesc: "date" }, defaultSort: "date" });
    },
    async get(id, actor) {
      assertSupportedActor(actor);
      const found = await appointments.findById(positiveId(id));
      if (!found) throw notFound("Appointment");
      return assertAppointmentAccess(found, actor);
    },
    async create(payload, actor, context = {}) {
      assertSupportedActor(actor);
      // The appointment and its pending event commit together; delivery is a separate
      // best-effort pass so a broker outage cannot fail or lose a confirmed booking.
      if (payload.status && payload.status !== "Booked") throw lifecycleError("New appointments must begin as Booked");
      const values = await schedulingValues.call(this, payload, actor);
      const created = await appointments.create(values, dispatcher.enabled ? (appointment) => appointmentCreatedEvent(appointment, context.correlationId) : null);
      if (dispatcher.enabled) await dispatcher.deliverPending().catch(() => ({ delivered: 0 }));
      await auditFor(audit.actions.appointmentCreated, actor, created, context);
      return created;
    },
    async update(id, payload, actor, context = {}) {
      const current = await this.get(id, actor);
      if (["Cancelled", "Completed"].includes(current.status)) throw lifecycleError("Cancelled and completed appointments cannot be changed");
      if (actor?.role === "patient" && payload.status === "Completed") throw lifecycleError("Patients cannot mark appointments as completed");
      // Read before the write: a repository may return the same object it updates.
      const previousStatus = current.status;
      // A terminal transition keeps the stored visit exactly as it was. Only the status
      // and notes move, so cancelling still works after hours change and a body cannot
      // smuggle in a different patient, clinician, or time.
      const values = ["Cancelled", "Completed"].includes(payload.status)
        ? { ...current, status: payload.status, notes: payload.notes ?? current.notes }
        : await schedulingValues.call(this, { ...current, ...payload, id }, actor);
      const updated = await appointments.update(positiveId(id), values);
      if (!updated) {
        await this.get(id, actor);
        throw lifecycleError("Cancelled and completed appointments cannot be changed");
      }
      // A cancellation is a status change rather than a delete, so it is audited as its own action.
      await auditFor(updated.status === "Cancelled" && previousStatus !== "Cancelled" ? audit.actions.appointmentCancelled : audit.actions.appointmentUpdated, actor, updated, context);
      return updated;
    },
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
