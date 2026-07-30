const APPOINTMENT_STATUSES = ["Booked", "Completed", "Cancelled"];

function timeOfDayMinutes(value) {
  const match = typeof value === "string" && value.match(/^(\d{2}):(\d{2})(?::\d{2})?$/);
  if (!match || Number(match[1]) > 23 || Number(match[2]) > 59) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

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

// Weekly availability is a public promise to patients. Validate the whole
// replacement set, not only each row, so a confusing overlap cannot make it
// through to the database and produce non-deterministic booking choices.
function availabilityValues(slots) {
  const fields = {};
  const normalised = (Array.isArray(slots) ? slots : []).map((slot, index) => {
    const start = timeOfDayMinutes(slot.startTime);
    const end = timeOfDayMinutes(slot.endTime);
    if (!Number.isInteger(slot.dayOfWeek) || slot.dayOfWeek < 0 || slot.dayOfWeek > 6) fields[`${index}.dayOfWeek`] = "dayOfWeek must be between 0 and 6";
    if (start === null || end === null) fields[`${index}.time`] = "startTime and endTime must be valid times";
    else if (start >= end) fields[`${index}.endTime`] = "endTime must be later than startTime";
    else if (start % 15 || end % 15) fields[`${index}.time`] = "availability times must use 15-minute increments";
    return { dayOfWeek: slot.dayOfWeek, startTime: String(slot.startTime || "").slice(0, 5), endTime: String(slot.endTime || "").slice(0, 5), start, end, index };
  }).sort((left, right) => left.dayOfWeek - right.dayOfWeek || left.start - right.start);
  for (let index = 1; index < normalised.length; index += 1) {
    const previous = normalised[index - 1]; const current = normalised[index];
    if (previous.dayOfWeek === current.dayOfWeek && previous.end > current.start) fields[`${current.index}.startTime`] = "availability windows must not overlap";
  }
  if (Object.keys(fields).length) throw validationError("Availability schedule is invalid", fields);
  return normalised.map(({ dayOfWeek, startTime, endTime }) => ({ dayOfWeek, startTime, endTime }));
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

module.exports = { APPOINTMENT_STATUSES, appointmentValues, availabilityValues, doctorValues, patientValues, positiveId };
