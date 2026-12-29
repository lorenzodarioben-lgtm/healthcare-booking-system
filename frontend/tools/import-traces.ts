// Copies the three recorded bookings into the Observatory, field by named field.
//
//   npm run import:traces -- <folder with scenario-a.json, scenario-b.json, scenario-c.json>
//
// The folder is normally tmp/phase1/latest/traces after `npm run verify:phase1`. A
// recording that breaks the recorder's own rules is refused, and nothing is written.
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
// @ts-expect-error The recorder's rules are plain JavaScript.
import { traceProblems } from "../../scripts/phase1/lib/traces.mjs";
import { problemsIn } from "../src/observatory/recordings.ts";

const root = fileURLToPath(new URL("../../", import.meta.url));
const from = resolve(process.argv[2] ?? join(root, "tmp/phase1/latest/traces"));
const to = fileURLToPath(
  new URL("../src/observatory/recordings.json", import.meta.url),
);

const stories = ["a", "b", "c"].map((id) => {
  const trace = JSON.parse(
    readFileSync(join(from, `scenario-${id}.json`), "utf8"),
  );
  const problems: string[] = traceProblems(trace);
  if (problems.length)
    throw new Error(
      `scenario-${id}.json was refused:\n  ${problems.join("\n  ")}`,
    );
  const { requests, database } = trace.observed;
  return {
    id: trace.scenario.id,
    recordedAt: trace.recording.recordedAt,
    postgresql: trace.recording.postgresql,
    apiInstances: trace.recording.apiInstances,
    overlap: trace.recording.overlap,
    zone: trace.clock.zone,
    visit: { startAt: trace.visit.startAt, endAt: trace.visit.endAt },
    requests: requests.map((item: any) => ({
      label: item.label,
      actor: item.actor,
      instance: item.instance,
      operation: item.operation,
      key: item.key,
      clinician: item.clinician ?? null,
      startAt: item.startAt,
      endAt: item.endAt,
      sentAtMs: item.sentAtMs,
      settledAtMs: item.settledAtMs,
      outcome:
        item.outcome.kind === "response"
          ? {
              kind: "response",
              status: item.outcome.status,
              code: item.outcome.code,
              replayed: item.outcome.replayed,
              visit: item.outcome.visit,
            }
          : { kind: "connection-lost" },
    })),
    activeVisits: database.activeVisits,
    creationEvents: database.creationEvents,
    visits: database.visits.map((item: any) => ({
      visit: item.visit,
      heldBy: item.heldBy,
      clinician: item.clinician,
      startAt: item.startAt,
      endAt: item.endAt,
    })),
    causedBy: database.eventsCausedBy.map((item: any) => ({
      visit: item.visit,
      request: item.request,
    })),
    interpretation: trace.interpretation,
    notRecorded: trace.notRecorded,
  };
});
const data = { format: "harbour-health/observatory", version: 1, stories };
const problems = problemsIn(data);
if (problems.length)
  throw new Error(`The import was refused:\n  ${problems.join("\n  ")}`);
writeFileSync(to, `${JSON.stringify(data, null, 1)}\n`);
console.log(
  `Imported ${stories.length} recordings, made ${stories[0].recordedAt}.`,
);
