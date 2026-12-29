const assert = require("node:assert/strict");
const test = require("node:test");
const { createAppointmentService } = require("../src/application/appointment-service");

function serviceFor({ slots, conflicting = false } = {}) {
  return createAppointmentService({
    appointments: { create: async (values) => ({ id: 7, ...values }), hasConflict: async () => conflicting },
    doctors: { findById: async () => ({ id: 2, fullName: "Dr Lin", specialty: "Cardiology" }) },
    patients: { findById: async () => ({ id: 3, fullName: "Morgan Shaw" }) },
    availability: { listForDoctor: async () => slots || [{ dayOfWeek: 1, startTime: "09:00", endTime: "17:00" }] }
  });
}

test("scheduling service derives patient and clinician details for available future times", async () => {
  const startAt = "2030-01-07T10:00:00.000Z";
  const appointment = await serviceFor().create({ patientName: "Morgan Shaw", specialist: "Cardiology", date: startAt, doctorId: 2, patientId: 3, startAt, endAt: "2030-01-07T10:30:00.000Z" });
  assert.equal(appointment.doctorId, 2);
  assert.equal(appointment.patientName, "Morgan Shaw");
});

test("scheduling service rejects unavailable and overlapping appointments", async () => {
  const input = { patientName: "Morgan Shaw", specialist: "Cardiology", date: "2030-01-07T10:00:00.000Z", doctorId: 2, patientId: 3, startAt: "2030-01-07T10:00:00.000Z", endAt: "2030-01-07T10:30:00.000Z" };
  await assert.rejects(() => serviceFor({ slots: [] }).create(input), { code: "DOCTOR_UNAVAILABLE" });
  await assert.rejects(() => serviceFor({ conflicting: true }).create(input), { code: "APPOINTMENT_CONFLICT" });
});

test("scheduling service hides appointments outside a patient role boundary", async () => {
  const service = createAppointmentService({ appointments: { list: async () => [{ id: 1, patientId: 3, patientName: "Avery", date: "2030-01-01" }, { id: 2, patientId: 4, patientName: "Noah", date: "2030-01-02" }] }, doctors: {}, patients: {}, availability: {} });
  const result = await service.list({ page: 1, pageSize: 20, sort: "scheduledAtAsc" }, { role: "patient", patientId: 3 });
  assert.deepEqual(result.items.map((appointment) => appointment.id), [1]);
});

test("availability replacements are ordered, quarter-hour aligned, and non-overlapping", async () => {
  let saved;
  const service = createAppointmentService({ appointments: {}, doctors: { findById: async () => ({ id: 2 }) }, patients: {}, availability: { replaceForDoctor: async (id, slots) => { saved = { id, slots }; return slots; } } });
  await service.availability.replaceForDoctor(2, [{ dayOfWeek: 2, startTime: "13:00", endTime: "17:00" }, { dayOfWeek: 2, startTime: "09:00", endTime: "12:00" }]);
  assert.deepEqual(saved, { id: 2, slots: [{ dayOfWeek: 2, startTime: "09:00", endTime: "12:00" }, { dayOfWeek: 2, startTime: "13:00", endTime: "17:00" }] });
  await assert.rejects(() => service.availability.replaceForDoctor(2, [{ dayOfWeek: 2, startTime: "09:10", endTime: "10:00" }]), { code: "VALIDATION_ERROR" });
  await assert.rejects(() => service.availability.replaceForDoctor(2, [{ dayOfWeek: 2, startTime: "09:00", endTime: "11:00" }, { dayOfWeek: 2, startTime: "10:30", endTime: "12:00" }]), { code: "VALIDATION_ERROR" });
});

test("availability cannot be configured for a missing clinician", async () => {
  const service = createAppointmentService({ appointments: {}, doctors: { findById: async () => null }, patients: {}, availability: { replaceForDoctor: async () => [] } });
  await assert.rejects(() => service.availability.replaceForDoctor(99, []), { code: "NOT_FOUND" });
});

test("appointment lifecycle prevents reopening terminal records and patient completion", async () => {
  const scheduled = { id: 8, patientId: 3, patientName: "Morgan Shaw", specialist: "Cardiology", date: "2030-01-07T10:00:00.000Z", doctorId: 2, startAt: "2030-01-07T10:00:00.000Z", endAt: "2030-01-07T10:30:00.000Z", status: "Booked", notes: "" };
  const service = createAppointmentService({ appointments: { findById: async () => scheduled, update: async (id, values) => ({ id, ...values }), create: async () => { throw new Error("should not create"); } }, doctors: { findById: async () => ({ id: 2, specialty: "Cardiology" }) }, patients: { findById: async () => ({ id: 3, fullName: "Morgan Shaw" }) }, availability: { listForDoctor: async () => [] } });
  await assert.rejects(() => service.create({ ...scheduled, status: "Completed" }, { role: "admin" }), { code: "APPOINTMENT_LIFECYCLE_INVALID" });
  await assert.rejects(() => service.update(8, { status: "Completed" }, { role: "patient", patientId: 3 }), { code: "APPOINTMENT_LIFECYCLE_INVALID" });
  scheduled.status = "Cancelled";
  await assert.rejects(() => service.update(8, { status: "Booked" }, { role: "admin" }), { code: "APPOINTMENT_LIFECYCLE_INVALID" });
});

test("doctor role cannot read clinic-wide appointments and patients cannot delete records or create completed unscheduled visits", async () => {
  const service = createAppointmentService({
    appointments: {
      list: async () => [{ id: 1, patientId: 3, patientName: "Avery", date: "2030-01-01", status: "Booked" }],
      findById: async () => ({ id: 1, patientId: 3, patientName: "Avery", date: "2030-01-01", status: "Booked" }),
      remove: async () => true,
      create: async (v) => ({ id: 2, ...v })
    },
    doctors: {},
    patients: {},
    availability: {}
  });
  await assert.rejects(() => service.list({}, { role: "doctor" }), { code: "FORBIDDEN", status: 403 });
  await assert.rejects(() => service.remove(1, { role: "patient", patientId: 3 }), { code: "FORBIDDEN", status: 403 });
  await assert.rejects(() => service.create({ patientName: "Avery", specialist: "GP", date: "2030-01-01T10:00:00Z", status: "Completed" }, { role: "patient", patientId: 3 }), { code: "APPOINTMENT_LIFECYCLE_INVALID" });
});
