const { appointmentValues, positiveId } = require("../domain/validation");

function notFound(resource) {
  const error = new Error(`${resource} was not found`);
  error.statusCode = 404;
  error.code = "NOT_FOUND";
  return error;
}

function createAppointmentService({ appointments }) {
  return {
    list: () => appointments.list(),
    async get(id) { const found = await appointments.findById(positiveId(id)); if (!found) throw notFound("Appointment"); return found; },
    async create(payload) { return appointments.create(appointmentValues(payload)); },
    async update(id, payload) { const updated = await appointments.update(positiveId(id), appointmentValues(payload)); if (!updated) throw notFound("Appointment"); return updated; },
    async remove(id) { if (!(await appointments.remove(positiveId(id)))) throw notFound("Appointment"); },
    summary: () => appointments.summary()
  };
}

module.exports = { createAppointmentService };
