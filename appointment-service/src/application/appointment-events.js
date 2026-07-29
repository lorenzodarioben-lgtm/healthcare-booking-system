// The notification worker only needs to know which appointment changed, for whom,
// and when. Patient name, contact details, and free-text notes are deliberately not
// published: they would travel through the broker and be retained in worker state
// without the consumer having any use for them.
function appointmentEventPayload(appointment) {
  return {
    appointmentId: appointment.id,
    patientId: appointment.patientId ?? null,
    doctorId: appointment.doctorId ?? null,
    specialist: appointment.specialist ?? null,
    status: appointment.status,
    startAt: appointment.startAt ?? null,
    endAt: appointment.endAt ?? null
  };
}

function appointmentCreatedEvent(appointment) {
  return { type: "appointment.created", payload: appointmentEventPayload(appointment) };
}

module.exports = { appointmentCreatedEvent, appointmentEventPayload };
