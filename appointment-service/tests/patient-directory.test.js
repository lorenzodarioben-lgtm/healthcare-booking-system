const assert = require("node:assert/strict");
const test = require("node:test");
const { createDirectoryService } = require("../src/application/directory-service");

test("patient directory applies bounded pagination and only searches administrative lookup fields", async () => {
  const patients = [
    { id: 1, fullName: "Avery Quinn", email: "avery@example.test", phone: "+61 400 000 001", notes: "private intake note" },
    { id: 2, fullName: "Jordan Patel", email: "jordan@example.test", phone: "+61 400 000 002", notes: "private intake note" },
    { id: 3, fullName: "Morgan Shaw", email: "morgan@example.test", phone: "+61 400 000 003", notes: "private intake note" }
  ];
  const directory = createDirectoryService({ patients: { list: async () => patients }, doctors: {} });
  const result = await directory.patients.list({ page: 1, pageSize: 1, q: "patel", sort: "nameAsc" });
  assert.deepEqual(result.items.map((patient) => patient.id), [2]);
  assert.deepEqual(result.pagination, { page: 1, pageSize: 1, total: 1, totalPages: 1 });
  const notes = await directory.patients.list({ page: 1, pageSize: 20, q: "private", sort: "nameAsc" });
  assert.equal(notes.items.length, 0);
});
