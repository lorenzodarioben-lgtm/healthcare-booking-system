import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { lens, THICK } from "../../src/observatory/camera.ts";
import {
  codeOf,
  problemsIn,
  statusOf,
  type Recording,
} from "../../src/observatory/recordings.ts";
import {
  beatAt,
  landing,
  lastTimed,
  tell,
  THREE_QUARTER,
  wouldFit,
} from "../../src/observatory/story.ts";

const file = JSON.parse(
  readFileSync(
    new URL("../../src/observatory/recordings.json", import.meta.url),
    "utf8",
  ),
);
const stories = tell(file.stories as Recording[]);
const [slot, retry, edge] = stories;
const shownTags = (scene: ReturnType<typeof slot.scene>) =>
  scene.tags
    .filter((tag) => tag.shown > 0 && tag.kind === "answer")
    .map((tag) => `${tag.text} ${tag.detail ?? ""}`.trim());

test("the shipped recordings add up", () =>
  assert.deepEqual(problemsIn(file), []));

test("a recording that doesn’t add up is not told", () => {
  const broken = (change: (stories: any[]) => void) => {
    const copy = structuredClone(file);
    change(copy.stories);
    return problemsIn(copy).length;
  };
  assert.ok(
    broken((all) => (all[0].requests[1].outcome = all[0].requests[0].outcome)),
    "two winners",
  );
  assert.ok(
    broken((all) => (all[0].visits[0].heldBy = "patient-9")),
    "a visit held by the loser",
  );
  assert.ok(
    broken((all) => (all[1].requests[1].key = "key-9")),
    "a retry with a new key",
  );
  assert.ok(
    broken((all) => (all[1].activeVisits = 2)),
    "a count that isn’t there",
  );
  assert.ok(
    broken((all) => (all[2].requests[2].startAt = all[2].requests[1].startAt)),
    "a boundary that isn’t one",
  );
  assert.ok(
    broken((all) => (all[0].requests[0].actor = "Robin Sample")),
    "a name",
  );
  assert.ok(
    broken((all) => (all[0].token = "x")),
    "a field nobody agreed to",
  );
  assert.ok(problemsIn(null).length && problemsIn({}).length);
});

test("nothing private is in the file", () => {
  assert.doesNotMatch(
    JSON.stringify(file),
    /@|Bearer|eyJ|password|[0-9a-f]{8}-[0-9a-f]{4}-/i,
  );
});

test("every ending is the recorded one", () => {
  const [a, b, c] = file.stories as Recording[];
  const end = (story: typeof slot) => story.scene(story.length);
  assert.deepEqual(a.requests.map(statusOf).sort(), [201, 409]);
  assert.deepEqual(shownTags(end(slot)), ["Booked", "Already taken"]);
  assert.equal(end(slot).counts[1][1], a.activeVisits);
  assert.deepEqual(shownTags(end(retry)), ["Reply lost", "Same visit"]);
  assert.equal(end(retry).counts[1][1], b.activeVisits);
  assert.equal(
    new Set(
      end(retry)
        .tags.filter((tag) => tag.kind === "from")
        .map((tag) => tag.key),
    ).size,
    1,
    "one key, twice",
  );
  assert.equal(codeOf(c.requests[1]), "APPOINTMENT_CONFLICT");
  assert.ok(
    !wouldFit(c, 15) &&
      wouldFit(c, 30) &&
      wouldFit(c, -30) &&
      !wouldFit(c, -15),
  );
});

test("the other patient wins when the recording says so", () => {
  const swapped = structuredClone(file.stories[0]) as Recording;
  [swapped.requests[0].outcome, swapped.requests[1].outcome] = [
    swapped.requests[1].outcome,
    swapped.requests[0].outcome,
  ];
  swapped.visits[0].heldBy = swapped.requests[1].actor;
  const [story] = tell([swapped, file.stories[1], file.stories[2]]);
  assert.match(
    story.beats.find((beat) => beat.id === "answer")!.text,
    /^Patient B has/,
  );
  assert.equal(
    story.scene(story.length).tags.find((tag) => tag.text === "Booked")!.tone,
    "amber",
  );
});

test("the same moment is always the same picture, whichever way it is reached", () => {
  for (const story of stories) {
    const moments = Array.from(
      { length: 60 },
      (_, index) => (index / 59) * story.length,
    );
    const forwards = moments.map((t) => JSON.stringify(story.scene(t)));
    const backwards = moments
      .toReversed()
      .map((t) => JSON.stringify(story.scene(t)))
      .reverse();
    assert.deepEqual(backwards, forwards);
  }
});

test("going back takes later answers away, and nothing is given away early", () => {
  assert.deepEqual(shownTags(slot.scene(slot.pause!)), []);
  assert.equal(slot.scene(slot.pause!).counts[1][1], 0);
  assert.equal(slot.scene(slot.pause!).light.seal, 0);
  assert.deepEqual(shownTags(retry.scene(3000)), []);
  assert.equal(edge.scene(5000).light.second, 0);
  const early = slot.beats
    .filter((beat) => beat.at <= slot.pause!)
    .map((beat) => beat.text)
    .join(" ");
  assert.doesNotMatch(early, /has 4:30 pm|taken/);
});

test("each step lands inside its own beat", () => {
  for (const story of stories)
    story.beats.forEach((_, index) =>
      assert.equal(
        beatAt(story, landing(story, index)),
        index,
        `${story.id} ${index}`,
      ),
    );
});

test("a point on the glass is found again from its place on the screen", () => {
  const seen = lens(THREE_QUARTER, 640, 620);
  const back = seen.unproject(...seen.project([0.4, THICK, -0.2]), THICK);
  back.forEach((value, axis) =>
    assert.ok(Math.abs(value - [0.4, THICK, -0.2][axis]) < 1e-6),
  );
});

test("a playhead a moment before the start still has a step to stand on", () => {
  for (const story of stories) {
    assert.equal(beatAt(story, -12), 0);
    assert.ok(story.beats[beatAt(story, story.length + 50)]);
  }
});

test("every time on the ruler was recorded, and nothing between them is claimed", () => {
  for (const story of stories) {
    const recorded = new Set(
      story.recording.requests.flatMap((item) => [
        item.sentAtMs,
        item.settledAtMs,
      ]),
    );
    assert.ok(story.spans.length > 0);
    for (const span of story.spans) {
      assert.ok(recorded.has(span.sent.ms) && recorded.has(span.back.ms));
      // A visit saved before the story opens stands at its very beginning.
      assert.ok(span.sent.at <= span.back.at && span.back.at <= story.length);
    }
    assert.equal(lastTimed(story, -1), null);
    let last = 0;
    for (let t = 0; t <= story.length; t += 50) {
      const now = lastTimed(story, t);
      if (now === null) continue;
      assert.ok(recorded.has(now) && now >= last);
      last = now;
    }
  }
});
