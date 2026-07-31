const assert = require("node:assert/strict");
const test = require("node:test");
const { createAppointmentService } = require("../src/application/appointment-service");

const startAt = "2030-01-07T10:00:00.000Z";
const endAt = "2030-01-07T10:30:00.000Z";

function createService({ rows = [], onDoctorLookup = () => {}, onPatientLookup = () => {} } = {}) {
  return createAppointmentService({
    appointments: {
      create: async (values) => ({ id: 12, ...values }),
      hasConflict: async () => false,
      list: async () => rows
    },
    doctors: {
      findById: async (id) => {
        onDoctorLookup(id);
        return { id, fullName: "Dr Jordan Lee", specialty: "Cardiology" };
      }
    },
    patients: {
      findById: async (id) => {
        onPatientLookup(id);
        return { id, fullName: "Morgan Shaw" };
      }
    },
    availability: { listForDoctor: async () => [{ dayOfWeek: 1, startTime: "09:00", endTime: "17:00" }] }
  });
}

test("a patient booking always uses the authenticated patient and directory-derived fields", async () => {
  const patientLookups = [];
  const service = createService({ onPatientLookup: (id) => patientLookups.push(id) });

  const created = await service.create({
    patientId: 999,
    patientName: "Forged Patient",
    specialist: "Forged Specialty",
    date: startAt,
    doctorId: 2,
    startAt,
    endAt,
    notes: "Routine review"
  }, { role: "patient", patientId: 3 });

  assert.deepEqual(patientLookups, [3]);
  assert.equal(created.patientId, 3);
  assert.equal(created.patientName, "Morgan Shaw");
  assert.equal(created.specialist, "Cardiology");
});

test("an invalid scheduled range is rejected before directory or availability work", async () => {
  const doctorLookups = [];
  const patientLookups = [];
  const service = createService({ onDoctorLookup: (id) => doctorLookups.push(id), onPatientLookup: (id) => patientLookups.push(id) });

  await assert.rejects(() => service.create({ patientName: "Morgan Shaw", specialist: "Cardiology", date: startAt, patientId: 3, doctorId: 2, startAt: endAt, endAt: startAt }), { code: "SCHEDULING_RULE_VIOLATION", statusCode: 400 });
  assert.deepEqual(doctorLookups, []);
  assert.deepEqual(patientLookups, []);
});

test("patient listing returns a stable empty page when no appointment belongs to the caller", async () => {
  const service = createService({
    rows: [{ id: 1, patientId: 7, patientName: "Another Patient", specialist: "Cardiology", date: startAt, status: "Booked", notes: "" }]
  });

  const result = await service.list({ page: 1, pageSize: 20, sort: "scheduledAtAsc" }, { role: "patient", patientId: 3 });

  assert.deepEqual(result.items, []);
  assert.deepEqual(result.pagination, { page: 1, pageSize: 20, total: 0, totalPages: 1 });
});
