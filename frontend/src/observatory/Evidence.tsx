// The second layer: what was recorded, what it means, and what nobody measured.
import type { ComponentChildren } from "preact";
import { interval, longDate, wall } from "../lib/time.ts";
import type { Recorded } from "./recordings.ts";
import type { Story } from "./story.ts";

const milliseconds = (value: number) =>
  `${value.toLocaleString("en-AU", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} ms`;
const plain = (label: string) => label.replace("-", " ").replace(/^api/, "API");

const sources: Record<Story["id"], [string, string][]> = {
  slot: [
    [
      "appointment-service/src/data/postgres-repositories.js",
      "lockClinicianSlot takes the clinician’s schedule before looking for a clash",
    ],
    [
      "appointment-service/src/data/migrations/004_appointment_conflict_guard.sql",
      "the exclusion constraint underneath, which refuses an overlap whatever the code does",
    ],
    [
      "appointment-service/tests/integration/postgres-constraints.test.js",
      "tests for the constraint alone",
    ],
  ],
  retry: [
    [
      "appointment-service/src/data/idempotency-store.js",
      "keeps the outcome of each key beside the visit it made",
    ],
    [
      "appointment-service/tests/idempotency.test.js",
      "tests for repeats and for a key used twice",
    ],
    [
      "scripts/phase1/suites/reliability.test.mjs",
      "the same retry against two running API instances",
    ],
  ],
  edge: [
    [
      "appointment-service/src/data/migrations/013_appointment_constraint_scope.sql",
      "the interval rule, and which visits it applies to",
    ],
    [
      "appointment-service/tests/appointment-conflict.test.js",
      "tests for touching and overlapping visits",
    ],
    [
      "appointment-service/tests/integration/postgres-constraints.test.js",
      "the same edges, asked of PostgreSQL itself",
    ],
  ],
};

function answer({ outcome }: Recorded) {
  if (outcome.kind === "connection-lost") return "No answer arrived";
  const said =
    outcome.status < 300
      ? `visit ${outcome.visit?.split("-")[1]}`
      : (outcome.code ?? "");
  return `${outcome.status}, ${said}${outcome.replayed ? ", given again" : ""}`;
}

const Part = ({
  title,
  children,
}: {
  title: string;
  children: ComponentChildren;
}) => (
  <section>
    <h3>{title}</h3>
    {children}
  </section>
);

export function Transcript({
  story,
  go,
}: {
  story: Story;
  go: (index: number) => void;
}) {
  const { recording } = story;
  const ending = story.scene(story.length).counts;
  const more = recording.requests.length - ending[0][1];
  return (
    <details class="layer" key={story.id}>
      <summary>
        Read it step by step <small>Gives away the ending</small>
      </summary>
      <div class="layer__in">
        <ol class="transcript">
          {story.beats.map((beat, index) => (
            <li key={beat.id}>
              <button class="link" type="button" onClick={() => go(index)}>
                {beat.title}
              </button>
              <p>{beat.text}</p>
            </li>
          ))}
        </ol>
        <p class="quiet">
          At the end:{" "}
          {ending
            .map(([name, value]) => `${name.toLowerCase()}, ${value}`)
            .join("; ")}
          .
          {more > 0 &&
            ` The recording goes on for ${more === 1 ? "one more request" : `${more} more requests`}, listed under “Inspect the recording”.`}
        </p>
      </div>
    </details>
  );
}

export function Evidence({ story }: { story: Story }) {
  const { recording } = story;
  const { zone, requests } = recording;
  const end = Math.max(...requests.map((item) => item.settledAtMs));
  const drawn = (value: number) => `${(value / end) * 100}%`;
  return (
    <details class="layer" key={story.id}>
      <summary>
        Inspect the recording <small>For engineers</small>
      </summary>
      <div class="layer__in">
        <p>
          These requests were sent to {recording.apiInstances} API instances
          sharing PostgreSQL {recording.postgresql} on{" "}
          {longDate(wall(recording.recordedAt, zone).date)}, using made-up
          patients. The whole exchange took <strong>{milliseconds(end)}</strong>
          . The replay above spends{" "}
          {(story.length / 1000).toLocaleString("en-AU")} seconds on it, and its
          movement is a teaching diagram, not a measurement.
        </p>
        <Part title="Measured at the client">
          <div
            class="scroll"
            tabIndex={0}
            role="region"
            aria-label="Recorded requests"
          >
            <table class="record">
              <thead>
                <tr>
                  <th scope="col">Request</th>
                  <th scope="col">From</th>
                  <th scope="col">Asked for</th>
                  <th scope="col">Key</th>
                  <th scope="col">Sent to</th>
                  <th scope="col">Answer</th>
                  <th scope="col">Took</th>
                </tr>
              </thead>
              <tbody>
                {requests.map((item) => (
                  <tr key={item.label}>
                    <th scope="row">{item.label.split("-")[1]}</th>
                    <td>{plain(item.actor)}</td>
                    <td>
                      {interval(item.startAt, item.endAt, zone)}
                      {item.clinician && <small>{plain(item.clinician)}</small>}
                      {/move|reschedule/i.test(item.operation) && (
                        <small>moving visit 1</small>
                      )}
                    </td>
                    <td>{item.key ? plain(item.key) : "None"}</td>
                    <td>{plain(item.instance)}</td>
                    <td>{answer(item)}</td>
                    <td>{milliseconds(item.settledAtMs - item.sentAtMs)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <figure class="spans">
            {requests.map((item) => (
              <div key={item.label} class="spans__row">
                <span>{item.label.split("-")[1]}</span>
                <i>
                  <b
                    data-refused={
                      (item.outcome.kind === "response" &&
                        item.outcome.status >= 400) ||
                      undefined
                    }
                    data-lost={item.outcome.kind !== "response" || undefined}
                    style={{
                      left: drawn(item.sentAtMs),
                      width: drawn(item.settledAtMs - item.sentAtMs),
                    }}
                  />
                </i>
              </div>
            ))}
            <figcaption>
              <span>0 ms</span>
              <span>From sending to answer, to scale</span>
              <span>{milliseconds(end)}</span>
            </figcaption>
          </figure>
        </Part>
        <Part title="Found in the database afterwards">
          <ul class="facts">
            {recording.visits.map((item) => (
              <li key={item.visit}>
                <strong>{plain(item.visit)}</strong>{" "}
                {interval(item.startAt, item.endAt, zone)}, {plain(item.heldBy)}{" "}
                with {plain(item.clinician)}, made by{" "}
                {plain(
                  recording.causedBy.find((event) => event.visit === item.visit)
                    ?.request ?? "",
                )}
              </li>
            ))}
            <li>
              {recording.creationEvents} “visit made”{" "}
              {recording.creationEvents === 1 ? "event" : "events"} stored
              beside {recording.creationEvents === 1 ? "it" : "them"}
            </li>
          </ul>
        </Part>
        <div class="layer__pair">
          <Part title="How to read it">
            <ul class="facts">
              {recording.interpretation.map((line) => (
                <li key={line}>{line}</li>
              ))}
              {story.id !== "retry" && (
                <li>
                  A 409 says there was a conflict. It can’t say which of the two
                  guards found it.
                </li>
              )}
            </ul>
          </Part>
          <Part title="Not recorded">
            <ul class="facts">
              {recording.notRecorded.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </Part>
        </div>
        <Part title="Where to look in the code">
          <ul class="facts facts--code">
            {[
              ...sources[story.id],
              ["scripts/phase1/record-traces.mjs", "makes these recordings"],
            ].map(([path, why]) => (
              <li key={path}>
                <code>{path}</code>
                <span>{why}</span>
              </li>
            ))}
          </ul>
        </Part>
      </div>
    </details>
  );
}
