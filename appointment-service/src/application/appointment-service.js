const { appointmentValues, availabilityValues, positiveId } = require("../domain/validation");
const { appointmentCreatedEvent } = require("./appointment-events");
const { actorFrom } = require("./audit");
const { notFound } = require("../http/errors");
const { pageResult } = require("./listing");

function createAppointmentService({ appointments, doctors, patients, availability, dispatcher = { enabled: false, deliverPending: async () => ({ delivered: 0 }) }, audit = { actions: {}, record: async () => {} } }) {
  const auditFor = (action, actor, appointment, context) => audit.record({ action, result: "success", ...actorFrom(actor), targetType: "appointment", targetId: appointment?.id === undefined ? null : String(appointment.id), correlationId: context.correlationId });
  const lifecycleError = (message) => { const error = new Error(message); error.statusCode = 409; error.code = "APPOINTMENT_LIFECYCLE_INVALID"; return error; };
  function assertAppointmentAccess(appointment, actor) {
    if (actor?.role === "patient" && Number(appointment.patientId) !== Number(actor.patientId)) throw notFound("Appointment");
    return appointment;
  }
  async function schedulingValues(payload, actor) {
    const values = appointmentValues(payload);
    if (!values.doctorId && !values.startAt && !values.endAt) return values;
    if (!values.doctorId || !values.startAt || !values.endAt) {
      const error = new Error("doctorId, startAt and endAt must be supplied together"); error.statusCode = 400; error.code = "SCHEDULING_INPUT_INVALID"; throw error;
    }
    // A terminal transition preserves the already validated appointment range;
    // it must not be blocked because the clinician later changes availability.
    if (values.status !== "Booked") return values;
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
    const day = start.getUTCDay(); const time = start.toISOString().slice(11, 16); const endTime = end.toISOString().slice(11, 16);
    if (!slots.some((slot) => slot.dayOfWeek === day && slot.startTime.slice(0, 5) <= time && slot.endTime.slice(0, 5) >= endTime)) { const error = new Error("The doctor is not available at that time"); error.statusCode = 409; error.code = "DOCTOR_UNAVAILABLE"; throw error; }
    if (await appointments.hasConflict(values.doctorId, start.toISOString(), end.toISOString(), payload.id || null)) { const error = new Error("The doctor already has an appointment in that time range"); error.statusCode = 409; error.code = "APPOINTMENT_CONFLICT"; throw error; }
    return { ...values, patientName: patient.fullName, specialist: doctor.specialty, date: start.toISOString(), startAt: start.toISOString(), endAt: end.toISOString() };
  }
  return {
    async list(query = {}, actor) { const result = await appointments.list(query); const rows = Array.isArray(result) ? result : result.items; const visible = actor?.role === "patient" ? rows.filter((appointment) => Number(appointment.patientId) === Number(actor.patientId)) : rows; return pageResult(visible, query, { searchFields: ["patientName", "specialist", "notes"], sortFields: { scheduledAtAsc: "date", scheduledAtDesc: "date" }, defaultSort: "date" }); },
    async get(id, actor) { const found = await appointments.findById(positiveId(id)); if (!found) throw notFound("Appointment"); return assertAppointmentAccess(found, actor); },
    async create(payload, actor, context = {}) {
      // The appointment and its pending event commit together; delivery is a separate
      // best-effort pass so a broker outage cannot fail or lose a confirmed booking.
      if (payload.doctorId && payload.status && payload.status !== "Booked") throw lifecycleError("New scheduled appointments must begin as Booked");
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
      const updated = await appointments.update(positiveId(id), await schedulingValues.call(this, { ...current, ...payload, id }, actor));
      if (!updated) throw notFound("Appointment");
      // A cancellation is a status change rather than a delete, so it is audited as its own action.
      await auditFor(updated.status === "Cancelled" && previousStatus !== "Cancelled" ? audit.actions.appointmentCancelled : audit.actions.appointmentUpdated, actor, updated, context);
      return updated;
    },
    async remove(id, actor, context = {}) {
      await this.get(id, actor);
      if (!(await appointments.remove(positiveId(id)))) throw notFound("Appointment");
      await auditFor(audit.actions.appointmentDeleted, actor, { id }, context);
    },
    summary: () => appointments.summary(),
    availability: {
      listForDoctor: (doctorId) => availability.listForDoctor(doctorId),
      async replaceForDoctor(doctorId, slots, actor, context = {}) {
        const id = positiveId(doctorId);
        if (!(await doctors.findById(id))) throw notFound("Doctor");
        const replaced = await availability.replaceForDoctor(id, availabilityValues(slots));
        await audit.record({ action: audit.actions.availabilityReplaced, result: "success", ...actorFrom(actor), targetType: "clinician", targetId: String(doctorId), correlationId: context.correlationId });
        return replaced;
      }
    }
  };
}

module.exports = { createAppointmentService };
