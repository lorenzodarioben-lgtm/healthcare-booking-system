// The trace rules, tested on an invented recording. It exists only in this file; real
// ones come from npm run traces:phase1.
import assert from "node:assert/strict";
import test from "node:test";
import { traceProblems } from "../phase1/lib/traces.mjs";

const visit = {
  startAt: "2031-03-06T05:30:00.000Z",
  endAt: "2031-03-06T06:00:00.000Z",
};
const request = (number, outcome) => ({
  label: `request-${number}`,
  actor: `patient-${number}`,
  instance: `api-${number}`,
  operation: "book",
  key: `key-${number}`,
  ...visit,
  sentAtMs: number,
  settledAtMs: number + 40,
  outcome: { kind: "response", replayed: false, ...outcome },
});
const invented = () => ({
  format: "harbour-health/booking-trace",
  version: 1,
  scenario: {
    id: "A",
    name: "Two patients, one opening",
    question: "What happens when two people book at once?",
  },
  recording: {
    recordedAt: "2031-03-01T00:00:00.000Z",
    run: "0123abcd",
    source: "live-http-and-postgresql",
    postgresql: "16.4",
    apiInstances: 2,
    overlap: "both-requests-held-at-the-schedule-lock",
  },
  clock: {
    zone: "Australia/Melbourne",
    unit: "milliseconds since the recorder started",
    measuredBy: "the recording client",
  },
  visit: {
    ...visit,
    localDate: "2031-03-06",
    localStart: "16:30",
    localEnd: "17:00",
  },
  observed: {
    requests: [
      request(1, { status: 409, code: "APPOINTMENT_CONFLICT", visit: null }),
      request(2, { status: 201, code: null, visit: "visit-1" }),
    ],
    database: {
      activeVisits: 1,
      creationEvents: 1,
      visits: [
        {
          visit: "visit-1",
          heldBy: "patient-2",
          clinician: "clinician-1",
          ...visit,
          status: "Booked",
        },
      ],
      eventsCausedBy: [{ visit: "visit-1", request: "request-2" }],
    },
  },
  interpretation: ["Either patient could have won."],
  notRecorded: ["Lock order"],
});
const problemsAfter = (change) => {
  const trace = invented();
  change(trace);
  return traceProblems(trace);
};

test("a consistent recording has no problems", () => {
  assert.deepEqual(traceProblems(invented()), []);
});

test("a deliberately wrong outcome is rejected", () => {
  const twoWinners = problemsAfter(({ observed }) => {
    Object.assign(observed.requests[0].outcome, {
      status: 201,
      code: null,
      visit: "visit-1",
    });
  });
  assert.ok(
    twoWinners.includes(
      "one 201 and one 409 APPOINTMENT_CONFLICT are expected",
    ),
  );
  const wrongWinner = problemsAfter(({ observed }) => {
    observed.database.visits[0].heldBy = "patient-1";
  });
  assert.ok(
    wrongWinner.includes(
      "the stored visit must belong to the patient who was told 201",
    ),
  );
});

test("recordings that contradict themselves, are incomplete, mocked or carry extra data are rejected", () => {
  const changes = {
    "an event is missing": (t) => (t.observed.database.creationEvents = 2),
    "no event is listed": (t) => (t.observed.database.eventsCausedBy = []),
    "a visit is unknown": (t) =>
      (t.observed.requests[1].outcome.visit = "visit-9"),
    "an event has an unknown cause": (t) =>
      (t.observed.database.eventsCausedBy[0].request = "request-7"),
    "requests did not overlap": (t) =>
      Object.assign(t.observed.requests[1], { sentAtMs: 90, settledAtMs: 99 }),
    "time runs backwards": (t) => (t.observed.requests[0].settledAtMs = 0),
    "one request is missing": (t) => t.observed.requests.pop(),
    "an outcome is missing": (t) => delete t.observed.requests[0].outcome,
    "it came from a mock": (t) => (t.recording.source = "in-process"),
    "another version": (t) => (t.version = 2),
    "a name was left in": (t) => (t.observed.requests[0].name = "Alex"),
    "a real id was left in": (t) =>
      (t.observed.database.visits[0].visit = "4711"),
  };
  for (const [name, change] of Object.entries(changes))
    assert.ok(problemsAfter(change).length > 0, name);
});

test("two active visits that overlap for one clinician are rejected in any scenario", () => {
  const problems = problemsAfter(({ observed: { database } }) => {
    database.visits.push({ ...database.visits[0], visit: "visit-2" });
    database.activeVisits = 2;
    database.creationEvents = 2;
    database.eventsCausedBy.push({ visit: "visit-2", request: "request-1" });
  });
  assert.ok(problems.includes("two active visits overlap for one clinician"));
});
