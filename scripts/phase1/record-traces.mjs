// Records scenarios A, B and C against the running stack and writes them only if they
// pass validation and the database still agrees. Started by verify.mjs, on its own
// with: npm run traces:phase1
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { clinicDay, localTime, openClient, time, ZONE } from "./lib/client.mjs";
import { containsSecret } from "./lib/redact.mjs";
import { boundaries, lostResponse, twoPatients } from "./lib/scenarios.mjs";
import { FORMAT, VERSION, traceProblems } from "./lib/traces.mjs";

const output = process.argv[2];
if (!output) throw new Error("Usage: node record-traces.mjs <output folder>");

const NOT_RECORDED = [
  "Order of locks and other work inside PostgreSQL",
  "Server-side processing times; both times on a request are the client's",
  "Notification delivery, which happens after the booking and separately",
  "Names, contact details, notes, tokens, real record ids and key values",
];
const STORIES = {
  A: {
    name: "Two patients, one opening",
    question: "What happens when two people book the last time at once?",
    overlap: "both-requests-held-at-the-schedule-lock",
    interpretation: [
      "Either patient could have won. The one shown is whoever did in this recording.",
      "The recorder held the clinician's schedule lock until both requests were waiting on it, so that they certainly overlapped. That wait is included in both durations.",
      "The other patient was told of the conflict; no second visit or event was stored.",
    ],
  },
  B: {
    name: "A lost answer",
    question:
      "What happens when the visit is booked but the reply never arrives?",
    overlap: "requests-sent-one-after-another",
    interpretation: [
      "A relay between the client and the API cut the connection when the answer began, so the server had finished and the client could not know.",
      "The retry went to a different API instance, which returned the stored outcome of the first request instead of booking again.",
      "Asking for a different time with the same key is refused, because a key stands for one intention.",
    ],
  },
  C: {
    name: "Edges of a booked time",
    question: "Which times touch a 4:30 to 5:00 visit, and which do not?",
    overlap: "requests-sent-one-after-another",
    interpretation: [
      "A visit occupies its start but not its end, so another can begin at 5:00 exactly.",
      "The same time with a different clinician is unrelated.",
      "The refused move left the first visit exactly where it was.",
    ],
  },
};

const client = openClient();
const run = client.stack.project.slice(-8);
const { version } = await client
  .one("SHOW server_version AS version")
  .catch(async () => ({
    version: (await client.one("SELECT current_setting('server_version') AS v"))
      .v,
  }));

function describe(id, recorded, date) {
  const { overlap, interpretation, name, question } = STORIES[id];
  const { visit } = recorded;
  return {
    format: FORMAT,
    version: VERSION,
    scenario: { id, name, question },
    recording: {
      recordedAt: new Date().toISOString(),
      run,
      source: "live-http-and-postgresql",
      postgresql: version.split(" ")[0],
      apiInstances: 2,
      overlap,
    },
    clock: {
      zone: ZONE,
      unit: "milliseconds since the recorder started",
      measuredBy: "the recording client",
    },
    visit: {
      ...visit,
      localDate: date,
      localStart: localTime(visit.startAt),
      localEnd: localTime(visit.endAt),
    },
    observed: { requests: recorded.requests, database: recorded.database },
    interpretation,
    notRecorded: NOT_RECORDED,
  };
}

// Asks the database again, separately from the recorder, and compares by real id.
async function confirm(trace, { doctorIds, visits }) {
  const { rows } = await client.db.query(
    "SELECT a.id, a.start_at, a.status, (SELECT COUNT(*)::int FROM appointment_events e WHERE (e.payload->>'appointmentId')::int = a.id AND e.event_type = 'appointment.created') AS events FROM appointments a WHERE a.doctor_id = ANY($1)",
    [doctorIds],
  );
  const { database } = trace.observed;
  const byLabel = new Map(database.visits.map((item) => [item.visit, item]));
  if (rows.length !== database.visits.length)
    return ["the database holds a different number of visits"];
  return rows.flatMap((row) => {
    const item = byLabel.get(visits.get(row.id));
    return item &&
      item.startAt === row.start_at.toISOString() &&
      item.status === row.status &&
      row.events === 1
      ? []
      : [`${visits.get(row.id) ?? "a visit"} does not match the database`];
  });
}

try {
  const staff = await client.staff();
  const first = await client.register(client.urls.raceA, "Trace Patient One");
  const second = await client.register(client.urls.raceB, "Trace Patient Two");
  const date = clinicDay(
    [2, 3, 4, 5, 6, 7, 8].find(
      (ahead) => time.weekdayOf(clinicDay(ahead)) === 4,
    ),
  );
  const recorded = {
    A: await twoPatients(client, { staff, first, second, date }),
    B: await lostResponse(client, { staff, patient: first, date }),
    C: await boundaries(client, { staff, first, second, date }),
  };
  mkdirSync(output, { recursive: true });
  const files = [];
  for (const [id, result] of Object.entries(recorded)) {
    const trace = describe(id, result, date);
    const problems = [
      ...traceProblems(trace),
      ...(await confirm(trace, result.private)),
    ];
    const text = `${JSON.stringify(trace, null, 2)}\n`;
    if (containsSecret(text)) problems.push("it contains a secret");
    if (/@|Trace Patient/.test(text)) problems.push("it contains a person");
    if (problems.length)
      throw new Error(`Scenario ${id} is not valid: ${problems.join("; ")}`);
    const file = `scenario-${id.toLowerCase()}.json`;
    writeFileSync(join(output, file), text);
    files.push({
      file,
      scenario: id,
      sha256: createHash("sha256").update(text).digest("hex"),
    });
    const { requests, database } = trace.observed;
    console.log(
      `Scenario ${id}: ${requests.map(({ outcome }) => (outcome.kind === "response" ? `${outcome.status}${outcome.replayed ? " replayed" : ""}${outcome.code ? ` ${outcome.code}` : ""}` : outcome.kind)).join(", ")}; ${database.activeVisits} active visits, ${database.creationEvents} creation events`,
    );
  }
  writeFileSync(
    join(output, "manifest.json"),
    `${JSON.stringify({ format: FORMAT, version: VERSION, run, files }, null, 2)}\n`,
  );
} finally {
  await client.close();
}
