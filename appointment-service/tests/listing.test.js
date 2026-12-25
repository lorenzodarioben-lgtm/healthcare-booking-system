const assert = require("node:assert/strict");
const test = require("node:test");
const { pageResult } = require("../src/application/listing");
const { appointmentListQuerySchema } = require("../src/http/schemas");

test("listing constrains searches, filters and sort options to known object fields", () => {
  const result = pageResult([{ patientName: "Amelia", specialist: "Cardiology", date: "2030-02-01", status: "Booked" }, { patientName: "Noah", specialist: "Dermatology", date: "2030-01-01", status: "Cancelled" }], { page: 1, pageSize: 1, q: "dermat", sort: "scheduledAtDesc" }, { searchFields: ["patientName", "specialist"], sortFields: { scheduledAtDesc: "date" }, defaultSort: "date" });
  assert.equal(result.items[0].patientName, "Noah");
  assert.equal(result.pagination.total, 1);
});

test("appointment listing applies a bounded half-open time window before pagination", () => {
  const rows = [
    { id: 1, patientName: "Amelia", specialist: "Cardiology", date: "2030-01-01T09:00:00.000Z", status: "Booked" },
    { id: 2, patientName: "Noah", specialist: "Cardiology", date: "2030-01-02T09:00:00.000Z", status: "Booked" },
    { id: 3, patientName: "Layla", specialist: "Cardiology", date: "2030-01-03T09:00:00.000Z", status: "Booked" }
  ];
  const query = appointmentListQuerySchema.parse({ page: "1", pageSize: "1", from: "2030-01-02T00:00:00.000Z", to: "2030-01-03T00:00:00.000Z" });
  const result = pageResult(rows, query, { searchFields: ["patientName", "specialist"], sortFields: { scheduledAtAsc: "date", scheduledAtDesc: "date" }, defaultSort: "date" });

  assert.deepEqual(result.items.map((row) => row.id), [2]);
  assert.deepEqual(result.pagination, { page: 1, pageSize: 1, total: 1, totalPages: 1 });
});

test("appointment time windows reject reversed and unbounded-range requests", () => {
  const reversed = appointmentListQuerySchema.safeParse({ from: "2030-01-03T00:00:00.000Z", to: "2030-01-02T00:00:00.000Z" });
  const oversized = appointmentListQuerySchema.safeParse({ from: "2030-01-01T00:00:00.000Z", to: "2031-01-03T00:00:00.000Z" });

  assert.equal(reversed.success, false);
  assert.equal(oversized.success, false);
});

test("doctorId filtering matches only row.doctorId and never leaks an appointment whose own id matches", () => {
  const rows = [
    { id: 3, doctorId: 1, patientName: "Wrong Doctor Visit", specialist: "GP", date: "2030-01-01T09:00:00.000Z", status: "Booked" },
    { id: 8, doctorId: 3, patientName: "Right Doctor Visit", specialist: "Cardiology", date: "2030-01-02T09:00:00.000Z", status: "Booked" }
  ];
  const result = pageResult(rows, { page: 1, pageSize: 20, doctorId: 3, sort: "scheduledAtAsc" }, { searchFields: ["patientName", "specialist"], sortFields: { scheduledAtAsc: "date" }, defaultSort: "date" });
  assert.deepEqual(result.items.map((row) => row.id), [8]);
});
