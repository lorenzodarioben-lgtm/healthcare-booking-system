// The recorded-booking format and the rules a recording must satisfy. The schema
// checks its shape; the scenario rules check that the story it tells is the one that
// was asked for and agrees with what the database held afterwards.
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(
  fileURLToPath(
    new URL("../../../appointment-service/package.json", import.meta.url),
  ),
);
const { z } = require("zod");

export const FORMAT = "harbour-health/booking-trace";
export const VERSION = 1;

const label = (kind) => z.string().regex(new RegExp(`^${kind}-\\d+$`));
const instant = z.string().datetime();
const times = { startAt: instant, endAt: instant };

const outcome = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("response"),
    status: z.number().int().min(200).max(599),
    code: z.string().max(64).nullable(),
    replayed: z.boolean(),
    visit: label("visit").nullable(),
  }),
  // The recording client saw its connection close and nothing else.
  z.strictObject({ kind: z.literal("connection-lost") }),
]);

const request = z.strictObject({
  label: label("request"),
  actor: z.union([label("patient"), label("staff")]),
  instance: label("api"),
  operation: z.enum(["book", "move"]),
  key: label("key").nullable(),
  clinician: label("clinician").optional(),
  ...times,
  sentAtMs: z.number().nonnegative(),
  settledAtMs: z.number().nonnegative(),
  outcome,
});

export const traceSchema = z.strictObject({
  format: z.literal(FORMAT),
  version: z.literal(VERSION),
  scenario: z.strictObject({
    id: z.enum(["A", "B", "C"]),
    name: z.string().min(3),
    question: z.string().min(10),
  }),
  recording: z.strictObject({
    recordedAt: instant,
    run: z.string().regex(/^[0-9a-f]{8}$/),
    source: z.literal("live-http-and-postgresql"),
    postgresql: z.string().regex(/^16\./),
    apiInstances: z.number().int().min(2),
    overlap: z.enum([
      "both-requests-held-at-the-schedule-lock",
      "requests-sent-one-after-another",
    ]),
  }),
  clock: z.strictObject({
    zone: z.literal("Australia/Melbourne"),
    unit: z.literal("milliseconds since the recorder started"),
    measuredBy: z.literal("the recording client"),
  }),
  visit: z.strictObject({
    ...times,
    localDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    localStart: z.string().regex(/^\d{2}:\d{2}$/),
    localEnd: z.string().regex(/^\d{2}:\d{2}$/),
  }),
  observed: z.strictObject({
    requests: z.array(request).min(2),
    database: z.strictObject({
      activeVisits: z.number().int().nonnegative(),
      creationEvents: z.number().int().nonnegative(),
      visits: z.array(
        z.strictObject({
          visit: label("visit"),
          heldBy: label("patient"),
          clinician: label("clinician"),
          ...times,
          status: z.enum(["Booked", "Completed", "Cancelled"]),
        }),
      ),
      eventsCausedBy: z.array(
        z.strictObject({ visit: label("visit"), request: label("request") }),
      ),
    }),
  }),
  // Explanation written by a person. Nothing here was measured.
  interpretation: z.array(z.string().min(10)).min(1),
  notRecorded: z.array(z.string().min(5)).min(1),
});

const responses = (requests) =>
  requests.filter((item) => item.outcome.kind === "response");

const scenarioRules = {
  A({ requests, database }, visit, require) {
    require(requests.length === 2, "two requests are expected");
    const [one, two] = requests;
    require(one.actor !== two.actor, "the two patients must differ");
    require(one.key !== two.key, "the two keys must differ");
    require(one.instance !== two.instance, "two API instances are expected");
    for (const item of requests)
      require(item.startAt === visit.startAt &&
        item.endAt ===
          visit.endAt, "both requests must ask for the visit's interval");
    require(one.sentAtMs < two.settledAtMs &&
      two.sentAtMs < one.settledAtMs, "the requests must overlap");
    const won = responses(requests).filter(
      (item) => item.outcome.status === 201,
    );
    const lost = responses(requests).filter(
      (item) =>
        item.outcome.status === 409 &&
        item.outcome.code === "APPOINTMENT_CONFLICT",
    );
    require(won.length === 1 &&
      lost.length ===
        1, "one 201 and one 409 APPOINTMENT_CONFLICT are expected");
    require(database.activeVisits ===
      1, "exactly one active visit is expected");
    require(won[0]?.actor ===
      database.visits[0]
        ?.heldBy, "the stored visit must belong to the patient who was told 201");
  },
  B({ requests, database }, visit, require) {
    const [first, again, changed] = requests;
    require(requests.length === 3, "three requests are expected");
    require(first?.outcome.kind ===
      "connection-lost", "the first answer must be lost");
    require(again?.outcome.status === 201 &&
      again.outcome.replayed ===
        true, "the second request must be answered with a replayed 201");
    require(requests.every(
      (item) => item.key === first.key && item.actor === first.actor,
    ), "every request must use one key and one patient");
    require(again?.startAt === first?.startAt &&
      first?.startAt ===
        visit.startAt, "the retry must ask for the same interval");
    require(changed?.startAt !== first?.startAt &&
      changed?.outcome.status === 409 &&
      changed.outcome.code ===
        "IDEMPOTENCY_KEY_REUSED", "a changed request with the same key must be refused");
    require(database.activeVisits ===
      1, "exactly one active visit is expected");
    require(database.eventsCausedBy[0]?.request ===
      first?.label, "the only event must come from the first request");
  },
  C({ requests, database }, visit, require) {
    const summary = requests.map((item) => [
      item.operation,
      item.clinician,
      item.outcome.status,
      item.outcome.code,
    ]);
    require(JSON.stringify(summary) ===
      JSON.stringify([
        ["book", "clinician-1", 201, null],
        ["book", "clinician-1", 409, "APPOINTMENT_CONFLICT"],
        ["book", "clinician-1", 201, null],
        ["book", "clinician-2", 201, null],
        ["move", "clinician-1", 409, "APPOINTMENT_CONFLICT"],
      ]), "the five boundary outcomes differ from the expected ones");
    const [booked, overlapping, adjacent, elsewhere] = requests;
    require(overlapping?.startAt < booked?.endAt &&
      overlapping?.endAt >
        booked?.endAt, "the second request must overlap the first");
    require(adjacent?.startAt ===
      booked?.endAt, "the third request must begin as the first ends");
    require(elsewhere?.startAt ===
      booked?.startAt, "the fourth request must ask for the same time elsewhere");
    require(database.activeVisits ===
      3, "exactly three active visits are expected");
    const kept = database.visits.find(
      (item) => item.visit === booked?.outcome.visit,
    );
    require(kept?.startAt === visit.startAt &&
      kept?.endAt ===
        visit.endAt, "the refused move must leave the first visit where it was");
  },
};

// Returns every problem found. An empty list means the recording is valid.
export function traceProblems(trace) {
  const parsed = traceSchema.safeParse(trace);
  if (!parsed.success)
    return parsed.error.issues.map(
      (issue) => `${issue.path.join(".") || "trace"}: ${issue.message}`,
    );
  const { scenario, visit, observed } = parsed.data;
  const { requests, database } = observed;
  const problems = [];
  const require = (condition, problem) => {
    if (!condition) problems.push(problem);
  };
  require(visit.startAt < visit.endAt, "the visit must end after it starts");
  require(new Set(requests.map((item) => item.label)).size ===
    requests.length, "request labels must be unique");
  for (const item of requests)
    require(item.settledAtMs >=
      item.sentAtMs, `${item.label} settled before it was sent`);
  const active = database.visits.filter((item) => item.status !== "Cancelled");
  require(active.length ===
    database.activeVisits, "the active count must match the listed visits");
  require(database.eventsCausedBy.length ===
    database.creationEvents, "the event count must match the listed events");
  require(database.creationEvents ===
    database.visits
      .length, "each stored visit must have exactly one creation event");
  // Every identity a client was given has to be a stored visit, and every event has to
  // name a request in this recording.
  const stored = new Set(database.visits.map((item) => item.visit));
  for (const item of responses(requests)) {
    if (item.outcome.status < 300)
      require(stored.has(
        item.outcome.visit,
      ), `${item.label} was given a visit the database does not hold`);
    else
      require(item.outcome.visit === null &&
        item.outcome.code, `${item.label} was refused without a reason`);
  }
  for (const item of database.eventsCausedBy) {
    require(stored.has(item.visit), "an event names an unknown visit");
    require(requests.some(
      (sent) => sent.label === item.request,
    ), "an event names an unknown request");
  }
  for (const left of active)
    for (const right of active)
      if (left !== right && left.clinician === right.clinician)
        require(left.endAt <= right.startAt ||
          right.endAt <=
            left.startAt, "two active visits overlap for one clinician");
  scenarioRules[scenario.id](observed, visit, require);
  return problems;
}
