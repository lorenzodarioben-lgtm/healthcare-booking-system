const { appointmentValues, positiveId } = require("../domain/validation");
const { notFound } = require("../http/errors");
const { pageResult } = require("./listing");

function createAppointmentService({ appointments, doctors, patients, availability, publisher = { publish: async () => ({ published: false }) } }) {
  async function schedulingValues(payload, actor) {
    const values = appointmentValues(payload);
    if (!values.doctorId && !values.startAt && !values.endAt) return values;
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
    const day = start.getUTCDay(); const time = start.toISOString().slice(11, 16); const endTime = end.toISOString().slice(11, 16);
    if (!slots.some((slot) => slot.dayOfWeek === day && slot.startTime.slice(0, 5) <= time && slot.endTime.slice(0, 5) >= endTime)) { const error = new Error("The doctor is not available at that time"); error.statusCode = 409; error.code = "DOCTOR_UNAVAILABLE"; throw error; }
    if (await appointments.hasConflict(values.doctorId, start.toISOString(), end.toISOString(), payload.id || null)) { const error = new Error("The doctor already has an appointment in that time range"); error.statusCode = 409; error.code = "APPOINTMENT_CONFLICT"; throw error; }
    return { ...values, patientName: patient.fullName, specialist: doctor.specialty, date: start.toISOString(), startAt: start.toISOString(), endAt: end.toISOString() };
  }
  return {
    async list(query = {}) { const result = await appointments.list(query); return Array.isArray(result) ? pageResult(result, query, { searchFields: ["patientName", "specialist", "notes"], sortFields: { scheduledAtAsc: "date", scheduledAtDesc: "date" }, defaultSort: "date" }) : result; },
    async get(id) { const found = await appointments.findById(positiveId(id)); if (!found) throw notFound("Appointment"); return found; },
    async create(payload, actor) { const created = await appointments.create(await schedulingValues.call(this, payload, actor)); await publisher.publish("appointment.created", created); return created; },
    async update(id, payload, actor) { const updated = await appointments.update(positiveId(id), await schedulingValues.call(this, { ...payload, id }, actor)); if (!updated) throw notFound("Appointment"); return updated; },
    async remove(id) { if (!(await appointments.remove(positiveId(id)))) throw notFound("Appointment"); },
    summary: () => appointments.summary(),
    availability: { listForDoctor: (doctorId) => availability.listForDoctor(doctorId), replaceForDoctor: (doctorId, slots) => availability.replaceForDoctor(doctorId, slots) }
  };
}

module.exports = { createAppointmentService };
