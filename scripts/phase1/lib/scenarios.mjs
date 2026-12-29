// The three demonstrations, run for real. The contention suite repeats them to check
// their outcomes, and record-traces.mjs runs them once more to write them down.
import { createServer, connect as dial } from "node:net";
import { performance } from "node:perf_hooks";
import { randomUUID } from "node:crypto";
import { interval, newKey, visitBody } from "./client.mjs";

// Notes each request as the recording client saw it. Ids are kept only in `private`,
// which the caller uses for checking and never writes out.
function recorder(client) {
  const origin = performance.now();
  const clock = () => Math.round((performance.now() - origin) * 10) / 10;
  const requests = [];
  const ids = { visits: new Map(), requests: new Map() };
  const label = (id) => {
    if (!ids.visits.has(id)) ids.visits.set(id, `visit-${ids.visits.size + 1}`);
    return ids.visits.get(id);
  };
  async function send(details, base, method, path, options) {
    const requestId = randomUUID();
    const entry = {
      label: `request-${requests.length + 1}`,
      ...details,
      sentAtMs: clock(),
    };
    requests.push(entry);
    ids.requests.set(requestId, entry.label);
    try {
      const result = await client.call(base, method, path, {
        ...options,
        requestId,
      });
      entry.settledAtMs = clock();
      entry.outcome = {
        kind: "response",
        status: result.status,
        code: result.code ?? null,
        replayed: result.replayed,
        visit: result.body?.id ? label(result.body.id) : null,
      };
      return result;
    } catch (error) {
      entry.settledAtMs = clock();
      if (error.name === "TimeoutError") throw error;
      entry.outcome = { kind: "connection-lost" };
      return null;
    }
  }
  return { requests, ids, label, send };
}

async function observe(client, record, clinicians, people) {
  const doctorIds = [...clinicians.keys()];
  const { rows } = await client.db.query(
    "SELECT id, patient_id, doctor_id, start_at, end_at, status FROM appointments WHERE doctor_id = ANY($1) ORDER BY id",
    [doctorIds],
  );
  const events = await client.db.query(
    "SELECT payload->>'appointmentId' AS visit, correlation_id FROM appointment_events WHERE event_type = 'appointment.created' AND (payload->>'doctorId')::int = ANY($1) ORDER BY id",
    [doctorIds],
  );
  return {
    activeVisits: rows.filter((row) => row.status !== "Cancelled").length,
    creationEvents: events.rows.length,
    visits: rows.map((row) => ({
      visit: record.label(row.id),
      heldBy: people.get(row.patient_id),
      clinician: clinicians.get(row.doctor_id),
      startAt: row.start_at.toISOString(),
      endAt: row.end_at.toISOString(),
      status: row.status,
    })),
    // Which request the stored creation event names, by the id that request carried.
    eventsCausedBy: events.rows.map((row) => ({
      visit: record.label(Number(row.visit)),
      request: record.ids.requests.get(row.correlation_id) ?? null,
    })),
  };
}

const shape = (record, database, clinicians, visit) => ({
  visit,
  requests: record.requests,
  database,
  private: { doctorIds: [...clinicians.keys()], visits: record.ids.visits },
});

// A. Two patients, two intentions, one interval.
export async function twoPatients(
  client,
  { staff, first, second, date, overlap = true },
) {
  const doctorId = await client.clinician(staff);
  const visit = interval(date, "16:30", "17:00");
  const record = recorder(client);
  const gate = overlap ? await client.holdClinician(doctorId) : null;
  const book = (patient, actor, instance, base) =>
    record.send(
      {
        actor,
        instance,
        operation: "book",
        key: `key-${actor.slice(-1)}`,
        ...visit,
      },
      base,
      "POST",
      "/appointments",
      {
        as: patient,
        key: newKey(),
        body: visitBody({ doctorId, ...visit }),
      },
    );
  const pending = [
    book(first, "patient-1", "api-1", client.urls.raceA),
    book(second, "patient-2", "api-2", client.urls.raceB),
  ];
  if (gate) {
    try {
      await gate.waiting(2);
    } finally {
      await gate.release();
    }
  }
  const results = await Promise.all(pending);
  const clinicians = new Map([[doctorId, "clinician-1"]]);
  const people = new Map([
    [first.patientId, "patient-1"],
    [second.patientId, "patient-2"],
  ]);
  const database = await observe(client, record, clinicians, people);
  return { results, doctorId, ...shape(record, database, clinicians, visit) };
}

// A plain TCP relay that passes one request on and cuts the connection when the first
// byte of the answer arrives, so the server has finished and the client never knows.
async function relayThatLosesTheAnswer(target) {
  const { hostname, port } = new URL(target);
  let answered = 0;
  const server = createServer((socket) => {
    const upstream = dial(Number(port), hostname);
    socket.pipe(upstream);
    upstream.once("data", () => {
      answered += 1;
      socket.destroy();
      upstream.destroy();
    });
    for (const end of [socket, upstream]) end.on("error", () => {});
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    answered: () => answered,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

// B. One patient, one intention, and an answer that never arrives.
export async function lostResponse(client, { staff, patient, date }) {
  const doctorId = await client.clinician(staff);
  const visit = interval(date, "16:30", "17:00");
  const later = interval(date, "18:00", "18:30");
  const record = recorder(client);
  const relay = await relayThatLosesTheAnswer(client.urls.raceA);
  const key = newKey();
  const book = (instance, base, times) =>
    record.send(
      {
        actor: "patient-1",
        instance,
        operation: "book",
        key: "key-1",
        ...times,
      },
      base,
      "POST",
      "/appointments",
      { as: patient, key, body: visitBody({ doctorId, ...times }) },
    );
  const lost = await book("api-1", relay.url, visit);
  const answered = relay.answered();
  await relay.close();
  const afterLoss = await client.stored(doctorId);
  const replay = await book("api-2", client.urls.raceB, visit);
  const changed = await book("api-1", client.urls.raceA, later);
  const clinicians = new Map([[doctorId, "clinician-1"]]);
  const people = new Map([[patient.patientId, "patient-1"]]);
  const database = await observe(client, record, clinicians, people);
  return {
    results: { lost, answered, afterLoss, replay, changed },
    doctorId,
    ...shape(record, database, clinicians, visit),
  };
}

// C. What touches 16:30 to 17:00, what does not, and a move that is refused.
export async function boundaries(client, { staff, first, second, date }) {
  const doctorId = await client.clinician(staff);
  const colleague = await client.clinician(staff);
  const visit = interval(date, "16:30", "17:00");
  const record = recorder(client);
  let keys = 0;
  const book = (patient, actor, clinician, id, from, to) =>
    record.send(
      {
        actor,
        instance: "api-1",
        operation: "book",
        key: `key-${(keys += 1)}`,
        clinician,
        ...interval(date, from, to),
      },
      client.urls.raceA,
      "POST",
      "/appointments",
      {
        as: patient,
        key: newKey(),
        body: visitBody({ doctorId: id, ...interval(date, from, to) }),
      },
    );
  const booked = await book(
    first,
    "patient-1",
    "clinician-1",
    doctorId,
    "16:30",
    "17:00",
  );
  const overlapping = await book(
    second,
    "patient-2",
    "clinician-1",
    doctorId,
    "16:45",
    "17:15",
  );
  const adjacent = await book(
    second,
    "patient-2",
    "clinician-1",
    doctorId,
    "17:00",
    "17:30",
  );
  const elsewhere = await book(
    second,
    "patient-2",
    "clinician-2",
    colleague,
    "16:30",
    "17:00",
  );
  const moved = await record.send(
    {
      actor: "staff-1",
      instance: "api-2",
      operation: "move",
      key: null,
      clinician: "clinician-1",
      ...interval(date, "16:45", "17:15"),
    },
    client.urls.raceB,
    "PUT",
    `/appointments/${booked.body.id}`,
    {
      as: staff,
      body: { doctorId, ...interval(date, "16:45", "17:15") },
    },
  );
  const clinicians = new Map([
    [doctorId, "clinician-1"],
    [colleague, "clinician-2"],
  ]);
  const people = new Map([
    [first.patientId, "patient-1"],
    [second.patientId, "patient-2"],
  ]);
  const database = await observe(client, record, clinicians, people);
  return {
    results: { booked, overlapping, adjacent, elsewhere, moved },
    doctorId,
    ...shape(record, database, clinicians, visit),
  };
}
