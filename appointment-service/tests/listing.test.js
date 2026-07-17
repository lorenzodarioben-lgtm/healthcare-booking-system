const assert = require("node:assert/strict");
const test = require("node:test");
const { pageResult } = require("../src/application/listing");

test("listing constrains searches, filters and sort options to known object fields", () => {
  const result = pageResult([{ patientName: "Amelia", specialist: "Cardiology", date: "2030-02-01", status: "Booked" }, { patientName: "Noah", specialist: "Dermatology", date: "2030-01-01", status: "Cancelled" }], { page: 1, pageSize: 1, q: "dermat", sort: "scheduledAtDesc" }, { searchFields: ["patientName", "specialist"], sortFields: { scheduledAtDesc: "date" }, defaultSort: "date" });
  assert.equal(result.items[0].patientName, "Noah");
  assert.equal(result.pagination.total, 1);
});
