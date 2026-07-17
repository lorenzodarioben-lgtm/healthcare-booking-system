const { doctorValues, patientValues, positiveId } = require("../domain/validation");
const { notFound } = require("../http/errors");
const { pageResult } = require("./listing");

function createDirectoryService({ patients, doctors }) {
  async function get(repository, resource, id) {
    const value = await repository.findById(positiveId(id));
    if (value) return value;
    throw notFound(resource);
  }
  return {
    patients: { list: () => patients.list(), get: (id) => get(patients, "Patient", id), create: (payload) => patients.create(patientValues(payload)) },
    doctors: { async list(query = {}) { const result = await doctors.list(query); return Array.isArray(result) ? pageResult(result, query, { searchFields: ["fullName", "specialty", "location"], sortFields: { nameAsc: "fullName", nameDesc: "fullName" }, defaultSort: "fullName" }) : result; }, get: (id) => get(doctors, "Doctor", id), create: (payload) => doctors.create(doctorValues(payload)) }
  };
}

module.exports = { createDirectoryService };
