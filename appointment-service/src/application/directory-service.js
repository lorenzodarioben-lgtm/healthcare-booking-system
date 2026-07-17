const { doctorValues, patientValues, positiveId } = require("../domain/validation");
const { notFound } = require("../http/errors");

function createDirectoryService({ patients, doctors }) {
  async function get(repository, resource, id) {
    const value = await repository.findById(positiveId(id));
    if (value) return value;
    throw notFound(resource);
  }
  return {
    patients: { list: () => patients.list(), get: (id) => get(patients, "Patient", id), create: (payload) => patients.create(patientValues(payload)) },
    doctors: { list: () => doctors.list(), get: (id) => get(doctors, "Doctor", id), create: (payload) => doctors.create(doctorValues(payload)) }
  };
}

module.exports = { createDirectoryService };
