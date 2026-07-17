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
