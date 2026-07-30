const { doctorValues, patientValues, positiveId } = require("../domain/validation");
const { notFound } = require("../http/errors");
const { pageResult } = require("./listing");
const { actorFrom } = require("./audit");

function createDirectoryService({ patients, doctors, audit = { actions: {}, record: async () => {} } }) {
  async function get(repository, resource, id) {
    const value = await repository.findById(positiveId(id));
    if (value) return value;
    throw notFound(resource);
  }
  // Only identifiers reach the audit trail; the created record's own fields do not.
  const recordCreation = (action, actor, targetType, created, context) => audit.record({ action, result: "success", ...actorFrom(actor), targetType, targetId: String(created.id), correlationId: context.correlationId });
  return {
    patients: {
      async list(query = {}) {
        const result = await patients.list(query);
        return Array.isArray(result) ? pageResult(result, query, { searchFields: ["fullName", "email", "phone"], sortFields: { nameAsc: "fullName", nameDesc: "fullName" }, defaultSort: "fullName" }) : result;
      },
      get: (id) => get(patients, "Patient", id),
      async create(payload, actor, context = {}) { const created = await patients.create(patientValues(payload)); await recordCreation(audit.actions.patientRecordCreated, actor, "patient", created, context); return created; }
    },
    doctors: {
      async list(query = {}) { const result = await doctors.list(query); return Array.isArray(result) ? pageResult(result, query, { searchFields: ["fullName", "specialty", "location"], sortFields: { nameAsc: "fullName", nameDesc: "fullName" }, defaultSort: "fullName" }) : result; },
      get: (id) => get(doctors, "Doctor", id),
      async create(payload, actor, context = {}) { const created = await doctors.create(doctorValues(payload)); await recordCreation(audit.actions.clinicianCreated, actor, "clinician", created, context); return created; }
    }
  };
}

module.exports = { createDirectoryService };
