const { doctorValues, patientValues, positiveId } = require("../domain/validation");

function createDirectoryService({ patients, doctors }) {
  async function get(repository, resource, id) {
    const value = await repository.findById(positiveId(id));
    if (value) return value;
    const error = new Error(`${resource} was not found`); error.statusCode = 404; error.code = "NOT_FOUND"; throw error;
  }
  return {
    patients: { list: () => patients.list(), get: (id) => get(patients, "Patient", id), create: (payload) => patients.create(patientValues(payload)) },
    doctors: { list: () => doctors.list(), get: (id) => get(doctors, "Doctor", id), create: (payload) => doctors.create(doctorValues(payload)) }
  };
}

module.exports = { createDirectoryService };
