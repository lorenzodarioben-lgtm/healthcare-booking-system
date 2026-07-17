const APPOINTMENT_STATUSES = ["Booked", "Completed", "Cancelled"];

function validationError(message, fields) {
  const error = new Error(message);
  error.statusCode = 400;
  error.code = "VALIDATION_ERROR";
  error.fields = fields;
  return error;
}

function requiredString(value, field, fields, min = 1) {
  const clean = typeof value === "string" ? value.trim() : "";
  if (clean.length < min) fields[field] = min > 1 ? `${field} must be at least ${min} characters` : `${field} is required`;
  return clean;
}

function appointmentValues(payload = {}) {
  const fields = {};
  const patientName = requiredString(payload.patientName, "patientName", fields, 2);
  const specialist = requiredString(payload.specialist, "specialist", fields);
  const date = requiredString(payload.date, "date", fields);
  const status = typeof payload.status === "string" && payload.status.trim() ? payload.status.trim() : "Booked";
  const notes = typeof payload.notes === "string" ? payload.notes.trim() : "";
  if (!APPOINTMENT_STATUSES.includes(status)) fields.status = `status must be one of ${APPOINTMENT_STATUSES.join(", ")}`;
  if (date && Number.isNaN(Date.parse(date))) fields.date = "date must be an ISO-compatible date and time";
  if (Object.keys(fields).length) throw validationError("Appointment request is invalid", fields);
  return { patientName, specialist, date, status, notes, patientId: payload.patientId ? Number(payload.patientId) : null, doctorId: payload.doctorId ? Number(payload.doctorId) : null, startAt: payload.startAt || null, endAt: payload.endAt || null };
}

function patientValues(payload = {}) {
  const fields = {};
  const fullName = requiredString(payload.fullName, "fullName", fields, 2);
  const email = requiredString(payload.email, "email", fields).toLowerCase();
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fields.email = "email must be valid";
  if (Object.keys(fields).length) throw validationError("Patient request is invalid", fields);
  return { fullName, email, phone: typeof payload.phone === "string" ? payload.phone.trim() : "", dateOfBirth: typeof payload.dateOfBirth === "string" ? payload.dateOfBirth.trim() : "", notes: typeof payload.notes === "string" ? payload.notes.trim() : "" };
}

function doctorValues(payload = {}) {
  const fields = {};
  const fullName = requiredString(payload.fullName, "fullName", fields, 2);
  const specialty = requiredString(payload.specialty, "specialty", fields);
  const location = requiredString(payload.location, "location", fields);
  const availableDays = (Array.isArray(payload.availableDays) ? payload.availableDays : String(payload.availableDays || "").split(",")).map(String).map((item) => item.trim()).filter(Boolean);
  if (Object.keys(fields).length) throw validationError("Doctor request is invalid", fields);
  return { fullName, specialty, location, availableDays, notes: typeof payload.notes === "string" ? payload.notes.trim() : "" };
}

function positiveId(value) {
  const id = Number(value);
  if (!Number.isInteger(id) || id < 1) {
    const error = new Error("Resource id must be a positive integer");
    error.statusCode = 400;
    error.code = "INVALID_ID";
    throw error;
  }
  return id;
}

module.exports = { APPOINTMENT_STATUSES, appointmentValues, doctorValues, patientValues, positiveId };
