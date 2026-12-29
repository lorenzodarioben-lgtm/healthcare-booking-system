// What the recorder saw, as the Observatory is allowed to hold it. The page checks the
// data again before drawing it: a story that does not add up is never told.

export interface Recorded {
  label: string;
  actor: string;
  instance: string;
  operation: string;
  key: string | null;
  clinician: string | null;
  startAt: string;
  endAt: string;
  sentAtMs: number;
  settledAtMs: number;
  outcome:
    | {
        kind: "response";
        status: number;
        code: string | null;
        replayed: boolean;
        visit: string | null;
      }
    | { kind: "connection-lost" };
}
export interface Recording {
  id: "A" | "B" | "C";
  recordedAt: string;
  postgresql: string;
  apiInstances: number;
  overlap: string;
  zone: string;
  visit: { startAt: string; endAt: string };
  requests: Recorded[];
  activeVisits: number;
  creationEvents: number;
  visits: {
    visit: string;
    heldBy: string;
    clinician: string;
    startAt: string;
    endAt: string;
  }[];
  causedBy: { visit: string; request: string }[];
  interpretation: string[];
  notRecorded: string[];
}

export const statusOf = (request: Recorded | undefined) =>
  request?.outcome.kind === "response" ? request.outcome.status : null;
export const codeOf = (request: Recorded | undefined) =>
  request?.outcome.kind === "response" ? request.outcome.code : null;

const LABEL = /^(request|patient|staff|api|key|visit|clinician)-\d+$/;
const ALLOWED = new Set(
  "id recordedAt postgresql apiInstances overlap zone visit requests activeVisits creationEvents visits causedBy interpretation notRecorded".split(
    " ",
  ),
);

/** Every reason not to tell a story. An empty list means it can be told. */
export function problemsIn(data: unknown): string[] {
  const out: string[] = [];
  const file = data as {
    format?: string;
    version?: number;
    stories?: Recording[];
  };
  if (
    file?.format !== "harbour-health/observatory" ||
    file.version !== 1 ||
    !Array.isArray(file.stories)
  )
    return ["This is not a recording the Observatory can read."];
  if (file.stories.map((story) => story.id).join("") !== "ABC")
    return ["The three stories are not all here."];
  for (const story of file.stories) {
    const need = (ok: unknown, why: string) =>
      void (ok || out.push(`Story ${story.id}: ${why}`));
    need(
      Object.keys(story).every((name) => ALLOWED.has(name)),
      "it carries a field that was never agreed",
    );
    const { requests, visits, causedBy } = story;
    if (
      !Array.isArray(requests) ||
      !Array.isArray(visits) ||
      !Array.isArray(causedBy) ||
      !story.visit
    ) {
      out.push(`Story ${story.id}: it is incomplete`);
      continue;
    }
    for (const item of requests) {
      need(
        [item.label, item.actor, item.instance].every((label) =>
          LABEL.test(label),
        ) &&
          (item.key === null || LABEL.test(item.key)),
        "a label is not one of the recorder’s",
      );
      need(
        item.sentAtMs >= 0 && item.settledAtMs > item.sentAtMs,
        "a request settles before it is sent",
      );
      need(
        Date.parse(item.endAt) > Date.parse(item.startAt),
        "an interval ends before it starts",
      );
    }
    need(
      story.activeVisits === visits.length &&
        story.creationEvents === causedBy.length,
      "the counts do not match the visits",
    );
    const [one, two, three] = requests;
    const start = story.visit.startAt;
    if (story.id === "A") {
      const won = requests.filter((item) => statusOf(item) === 201);
      need(
        requests.length === 2 && one.actor !== two.actor && one.key !== two.key,
        "it needs two people with two requests",
      );
      need(
        won.length === 1 &&
          requests.some((item) => codeOf(item) === "APPOINTMENT_CONFLICT"),
        "it needs one booking and one conflict",
      );
      need(
        story.activeVisits === 1 && visits[0]?.heldBy === won[0]?.actor,
        "the visit belongs to somebody else",
      );
      need(
        one.sentAtMs < two.settledAtMs && two.sentAtMs < one.settledAtMs,
        "the requests never overlapped",
      );
    } else if (story.id === "B") {
      need(
        one?.outcome.kind === "connection-lost",
        "the first answer was not lost",
      );
      need(
        two?.outcome.kind === "response" &&
          two.outcome.replayed &&
          two.outcome.visit === visits[0]?.visit,
        "the retry did not find the same visit",
      );
      need(
        one?.key === two?.key && one?.actor === two?.actor,
        "the retry changed its key",
      );
      need(
        story.activeVisits === 1 && causedBy[0]?.request === one?.label,
        "the visit was not made by the first attempt",
      );
    } else {
      need(
        statusOf(one) === 201 && one.startAt === start,
        "the first visit was not booked",
      );
      need(
        codeOf(two) === "APPOINTMENT_CONFLICT" &&
          two.startAt < one.endAt &&
          two.endAt > one.endAt,
        "the second request did not overlap",
      );
      need(
        statusOf(three) === 201 && three.startAt === one.endAt,
        "the third request did not begin as the first ended",
      );
    }
  }
  return out;
}
