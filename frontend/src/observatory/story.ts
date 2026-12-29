// The three stories as a function of time. Nothing here remembers anything: the same
// recording and the same playhead always give the same picture, forwards or backwards.
import { clock, interval, wall } from "../lib/time.ts";
import { blend, THICK, type Vec, type View } from "./camera.ts";
import type { Light } from "./glass.ts";
import { statusOf, type Recorded, type Recording } from "./recordings.ts";

export type StoryId = "slot" | "retry" | "edge";
export interface Beat {
  id: string;
  at: number;
  /** Where a step to this beat stops, if not just before the next one. */
  rest?: number;
  title: string;
  text: string;
}
/** A place on the stage: a share of its width and height, or a point on the glass. */
export type Point = { x: number; y: number } | { on: Vec };
export type Tone = "mint" | "amber";
export interface Path {
  id: string;
  tone: Tone;
  points: Point[];
  /** Neighbours that only shape the bend, so two paths can meet without a corner. */
  before?: Point;
  after?: Point;
  /** How much of the path is lit, from one share of its length to another. */
  from: number;
  to: number;
  /** A travelling head is shown while the light is on its way. */
  head: boolean;
  faint?: boolean;
  /** The connection dropped here: what is left of it stays, in pieces. */
  broken?: boolean;
  /** The sheet of light travels with this one while it moves, sinking from this height. */
  carries?: number;
}
export interface Box {
  id: string;
  tone: Tone;
  start: number; // in half-slabs from the first visit's middle
  lift: number;
  shown: number;
  label: string;
  solid?: boolean;
}
export interface Tag {
  id: string;
  at: Point;
  tone: Tone;
  text: string;
  detail?: string;
  key?: string | null;
  shown: number;
  kind: "from" | "answer";
  lost?: boolean;
}
export interface Scene {
  view: View;
  light: Omit<Light, "view" | "a" | "b" | "lean">;
  paths: Path[];
  boxes: Box[];
  tags: Tag[];
  faces: { text: string; at: Vec; shown: number }[];
  /** The part of the first visit that a second one would share. */
  shared: { from: number; to: number; shown: number } | null;
  ruler: number;
  /** The exact place where one visit ends and another begins. */
  edge: number;
  counts: [string, number][];
}
/** One request as the recorder timed it: when it was sent and when its answer came back,
    each pinned to the moment the replay shows it. Nothing in between was timed. */
export interface Span {
  id: string;
  tone: Tone;
  sent: { at: number; ms: number };
  back: { at: number; ms: number };
  how: "kept" | "refused" | "lost";
}
export interface Story {
  id: StoryId;
  recording: Recording;
  title: [string, string];
  nav: string;
  length: number;
  /** Where play waits for a guess. */
  pause: number | null;
  beats: Beat[];
  spans: Span[];
  scene: (t: number, explore?: number | null) => Scene;
}

const clamp = (value: number) => Math.min(1, Math.max(0, value));
const line = (t: number, from: number, to: number) =>
  clamp((t - from) / (to - from));
const ease = (t: number, from: number, to: number) => {
  const x = line(t, from, to);
  return x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2;
};

export const THREE_QUARTER: View = {
  turn: Math.PI / 4,
  rise: 0.735,
  away: 9.2,
  at: [0, 0.06, 0],
};
const FACING: View = { turn: 0, rise: 0.66, away: 13.1, at: [1, 0.15, 0.15] };
const WIDE: View = { turn: 0, rise: 0.66, away: 17.6, at: [0, 0.15, 0.15] };

/** Points on the glass as the viewer sees them: across, then away. */
const seen = (across: number, away: number, height = THICK): Vec => [
  (across - away) / Math.SQRT2,
  height,
  (-across - away) / Math.SQRT2,
];
const on = (across: number, away: number, height = THICK): Point => ({
  on: seen(across, away, height),
});

const inn = (side: number): Point[] => [
  { x: 0.5 + 0.25 * side, y: 0.115 },
  { x: 0.5 + 0.25 * side, y: 0.2 },
  on(0.6 * side, 0.8),
  on(0.52 * side, 0.44),
];
/** Accepted light sinks into the glass beside the time and comes to rest at the seal. */
const inward = (side: number): Point[] => [
  on(0.52 * side, 0.44),
  on(0.58 * side, 0.02, 0.2),
  on(0.36 * side, -0.4, 0.05),
  on(0, -0.47, 0),
];
/** The answer leaves from the very mark the request came to rest on. */
const outward = (side: number): Point[] => [
  on(0, -0.47, 0),
  on(0.46 * side, -0.86),
  { x: 0.5 + 0.25 * side, y: 0.8 },
  { x: 0.5 + 0.25 * side, y: 0.882 },
];
/** Refused light slides across the polished face and never gets in. */
const aside = (side: number): Point[] => [
  on(0.52 * side, 0.44),
  on(0.74 * side, 0.1),
  on(0.93 * side, -0.32),
  { x: 0.5 + 0.25 * side, y: 0.8 },
  { x: 0.5 + 0.25 * side, y: 0.882 },
];
const bend = (side: number) => ({
  before: on(0.6 * side, 0.8),
  after: on(0.58 * side, 0.02),
});

const nameOf = (request: Recorded) =>
  `Patient ${"ABCDEFG"[Number(request.actor.split("-")[1]) - 1]}`;
/** The sheet of light, facing the viewer, a given way into the glass. */
type Cut = Light["cut"];
const sheet = (away: number, shown: number): Cut => [
  Math.SQRT1_2,
  Math.SQRT1_2,
  -away,
  shown,
];
const span = (
  item: Recorded,
  tone: Tone,
  sent: number,
  back: number,
): Span => ({
  id: item.label,
  tone,
  sent: { at: sent, ms: item.sentAtMs },
  back: { at: back, ms: item.settledAtMs },
  how:
    item.outcome.kind === "connection-lost"
      ? "lost"
      : item.outcome.status < 300
        ? "kept"
        : "refused",
});
/** The last thing the recorder timed by this moment of the replay, in milliseconds. */
export const lastTimed = (story: Story, t: number) =>
  story.spans
    .flatMap((item) => [item.sent, item.back])
    .filter((pin) => pin.at <= t)
    .reduce<number | null>((most, pin) => Math.max(most ?? 0, pin.ms), null);

/** Far edge, resting place and seal, measured into the glass. */
const [FAR, REST, SEAL] = [1.36, 0.44, -0.5];
const across = (enter: number, settle: number) =>
  settle > 0 ? REST + (SEAL - REST) * settle : FAR + (REST - FAR) * enter;
const quiet = {
  cut: sheet(FAR, 0),
  warmth: 1,
  held: 0,
  seal: 0,
  answer: 0,
  second: 0,
  hush: 0,
};

function slot(recording: Recording): Story {
  const [one, two] = recording.requests;
  const time = clock(wall(recording.visit.startAt, recording.zone).minutes);
  const won = recording.requests.find((item) => statusOf(item) === 201)!;
  const lost = recording.requests.find((item) => item !== won)!;
  const gap = Math.abs(two.sentAtMs - one.sentAtMs);
  const side = (item: Recorded) => (item === one ? -1 : 1);
  const tone = (item: Recorded): Tone => (item === one ? "mint" : "amber");
  return {
    id: "slot",
    recording,
    title: ["One slot.", "Two requests."],
    nav: "One slot",
    length: 9600,
    pause: 4300,
    beats: [
      {
        id: "free",
        at: 0,
        title: "One free half-hour",
        text: `One clinician has one free half-hour, at ${time}.`,
      },
      {
        id: "ask",
        at: 700,
        title: "Two people ask",
        text: `Two patients ask for it, ${gap.toLocaleString("en-AU", { maximumFractionDigits: 1 })} milliseconds apart.`,
      },
      {
        id: "wait",
        at: 3300,
        rest: 4300,
        title: "Both are waiting",
        text: "Both requests reach the schedule before either has an answer.",
      },
      {
        id: "answer",
        at: 5400,
        title: "One visit is saved",
        text: `${nameOf(won)} has ${time}. ${nameOf(lost)} is told it has just been taken.`,
      },
      {
        id: "why",
        at: 7600,
        title: "Either could have won",
        text: "Pressing first doesn’t decide it. The schedule lets one request through at a time, and the next one finds the half-hour full.",
      },
    ],
    spans: [
      span(one, "mint", 700, one === won ? 6300 : 6750),
      span(two, "amber", 850, two === won ? 6300 : 6750),
    ],
    scene(t) {
      const entered = [ease(t, 700, 3200), ease(t, 850, 3350)];
      const settle = ease(t, 4500, 5500);
      const out = ease(t, 5500, 6300);
      const off = ease(t, 4650, 6750);
      return {
        view: THREE_QUARTER,
        light: {
          ...quiet,
          warmth: 1,
          cut: sheet(
            across(Math.min(...entered), settle),
            (0.3 + 0.7 * line(t, 0, 1400)) *
              (1 + 0.9 * line(t, 4500, 5300)) *
              (1 - ease(t, 5500, 6300)),
          ),
          held: ease(t, 5100, 6000),
          seal: ease(t, 5250, 6150),
          hush: ease(t, 2900, 3500) * (1 - ease(t, 4500, 5200)),
        },
        paths: [
          {
            id: "in-1",
            carries: THICK,
            tone: "mint",
            points: inn(-1),
            after: bend(-1).after,
            from: 0,
            to: entered[0],
            head: entered[0] < 1 || settle === 0,
          },
          {
            id: "in-2",
            tone: "amber",
            points: inn(1),
            after: bend(1).after,
            from: 0,
            to: entered[1],
            head: entered[1] < 1 || settle === 0,
          },
          {
            id: "win",
            carries: THICK,
            tone: tone(won),
            points: inward(side(won)),
            before: bend(side(won)).before,
            from: 0,
            to: settle,
            head: settle > 0 && settle < 1,
            faint: t >= 5500,
          },
          {
            id: "out",
            tone: tone(won),
            points: outward(side(won)),
            from: 0,
            to: out,
            head: out > 0 && out < 1,
          },
          {
            id: "aside",
            tone: tone(lost),
            points: aside(side(lost)),
            before: bend(side(lost)).before,
            from: 0,
            to: off,
            head: off > 0 && off < 1,
          },
        ],
        boxes: [],
        tags: [
          {
            id: "p1",
            at: { x: 0.25, y: 0.115 },
            tone: "mint",
            text: nameOf(one),
            key: one.key,
            shown: 1,
            kind: "from",
          },
          {
            id: "p2",
            at: { x: 0.75, y: 0.115 },
            tone: "amber",
            text: nameOf(two),
            key: two.key,
            shown: 1,
            kind: "from",
          },
          {
            id: "a1",
            at: { x: 0.5 + 0.25 * side(won), y: 0.882 },
            tone: tone(won),
            text: "Booked",
            shown: line(t, 6150, 6350),
            kind: "answer",
          },
          {
            id: "a2",
            at: { x: 0.5 + 0.25 * side(lost), y: 0.882 },
            tone: tone(lost),
            text: "Already taken",
            shown: line(t, 6600, 6800),
            kind: "answer",
          },
        ],
        faces: [{ text: time, at: [0, THICK, 0], shown: 1 }],
        shared: null,
        ruler: 0,
        edge: 0,
        counts: [
          ["Requests", Number(t >= 700) + Number(t >= 850)],
          ["Visits saved", t >= 5400 ? recording.activeVisits : 0],
        ],
      };
    },
  };
}

function retry(recording: Recording): Story {
  const [first, again] = recording.requests;
  const time = clock(wall(recording.visit.startAt, recording.zone).minutes);
  return {
    id: "retry",
    recording,
    title: ["One visit.", "Two attempts."],
    nav: "One visit",
    length: 11200,
    pause: null,
    beats: [
      {
        id: "ask",
        at: 0,
        title: "One person books",
        text: `A patient asks for ${time}. The request carries a key made for this one booking.`,
      },
      {
        id: "saved",
        at: 2700,
        title: "The visit is saved",
        text: "The clinic saves the visit, remembers the key, and replies.",
      },
      {
        id: "lost",
        at: 4200,
        title: "The reply is lost",
        text: "The connection drops on the way back. The patient can’t tell whether it worked.",
      },
      {
        id: "again",
        at: 5600,
        title: "They ask again",
        text: "Same person, same half-hour, same key.",
      },
      {
        id: "known",
        at: 7900,
        title: "The clinic recognises it",
        text: "The key leads back to the visit that is already there. Nothing new is made.",
      },
      {
        id: "one",
        at: 9400,
        title: "Still one visit",
        text: "The first answer is given again. Two attempts, one visit.",
      },
    ],
    spans: [span(first, "mint", 400, 4600), span(again, "mint", 5600, 9300)],
    scene(t) {
      const in1 = ease(t, 400, 2000);
      const down1 = ease(t, 2000, 2600);
      const reply = ease(t, 3100, 4300) * 0.62;
      const gone = ease(t, 4300, 4900);
      const in2 = ease(t, 5600, 7200);
      const down2 = ease(t, 7200, 7900);
      const out2 = ease(t, 8300, 9300);
      return {
        view: THREE_QUARTER,
        light: {
          ...quiet,
          warmth: 0,
          // The first pass makes the mark. The second finds it already there.
          cut:
            t < 5200
              ? sheet(
                  across(in1, down1),
                  (0.3 + 0.7 * line(t, 0, 900)) * (1 - ease(t, 2600, 3300)),
                )
              : sheet(
                  across(in2, down2),
                  line(t, 5500, 6200) * (1 - ease(t, 8000, 8800)),
                ),
          held: ease(t, 2400, 3000),
          seal: ease(t, 2450, 3200),
          answer: line(t, 7850, 9000),
          hush: ease(t, 4400, 5000) * (1 - ease(t, 5500, 6200)) * 0.8,
        },
        paths: [
          {
            id: "in-1",
            carries: THICK,
            tone: "mint",
            points: inn(-1),
            after: bend(-1).after,
            from: 0,
            to: in1,
            head: in1 > 0 && in1 < 1,
          },
          {
            id: "win",
            carries: THICK,
            tone: "mint",
            points: inward(-1),
            before: bend(-1).before,
            from: 0,
            to: down1,
            head: down1 > 0 && down1 < 1,
            faint: t >= 2600,
          },
          {
            id: "lost",
            tone: "mint",
            points: outward(-1),
            from: 0,
            to: reply,
            head: reply > 0 && gone < 1,
            broken: gone > 0,
          },
          {
            id: "in-2",
            carries: THICK,
            tone: "mint",
            points: inn(1),
            after: bend(1).after,
            from: 0,
            to: in2,
            head: in2 > 0 && in2 < 1,
          },
          {
            id: "win-2",
            carries: THICK,
            tone: "mint",
            points: inward(1),
            before: bend(1).before,
            from: 0,
            to: down2,
            head: down2 > 0 && down2 < 1,
            faint: t >= 7900,
          },
          {
            id: "out",
            tone: "mint",
            points: outward(1),
            from: 0,
            to: out2,
            head: out2 > 0 && out2 < 1,
          },
        ],
        boxes: [],
        tags: [
          {
            id: "p1",
            at: { x: 0.25, y: 0.115 },
            tone: "mint",
            text: "First try",
            key: first.key,
            shown: 1,
            kind: "from",
          },
          {
            id: "p2",
            at: { x: 0.75, y: 0.115 },
            tone: "mint",
            text: "Second try",
            key: again.key,
            shown: line(t, 5200, 5600),
            kind: "from",
          },
          {
            id: "a1",
            at: { x: 0.25, y: 0.882 },
            tone: "mint",
            text: "Reply lost",
            shown: line(t, 4300, 4600),
            kind: "answer",
            lost: true,
          },
          {
            id: "a2",
            at: { x: 0.75, y: 0.882 },
            tone: "mint",
            text: "Same visit",
            shown: line(t, 9200, 9450),
            kind: "answer",
          },
        ],
        faces: [{ text: time, at: [0, THICK, 0], shown: 1 }],
        shared: null,
        ruler: 0,
        edge: 0,
        counts: [
          ["Attempts", t >= 5600 ? 2 : t >= 400 ? 1 : 0],
          ["Visits saved", t >= 2700 ? recording.activeVisits : 0],
        ],
      };
    },
  };
}

function edge(recording: Recording): Story {
  const { zone, requests } = recording;
  const [first, over, next] = requests;
  const origin = Date.parse(first.startAt);
  const half = (Date.parse(first.endAt) - origin) / 2;
  /** Left edge of an interval, where the first visit runs from -1 to 1. */
  const place = (at: string) => (Date.parse(at) - origin) / half - 1;
  const say = (at: string) => clock(wall(at, zone).minutes);
  const short = (at: string) => say(at).replace(/ [ap]m$/, "");
  const shares = Math.round(
    (Date.parse(first.endAt) - Date.parse(over.startAt)) / 60_000,
  );
  const said = (item: Recorded) => interval(item.startAt, item.endAt, zone);
  return {
    id: "edge",
    recording,
    title: ["One ends.", "One begins."],
    nav: "Side by side",
    length: 11000,
    pause: null,
    beats: [
      {
        id: "first",
        at: 0,
        title: `A visit at ${say(first.startAt)}`,
        text: `One visit is booked, from ${short(first.startAt)} to ${say(first.endAt)}.`,
      },
      {
        id: "over",
        at: 1700,
        title: `Someone asks for ${say(over.startAt)}`,
        text: "Same clinician, half an hour, starting before the first visit has finished.",
      },
      {
        id: "no",
        at: 3700,
        title: "It doesn’t fit",
        text: `Both visits would need the same ${shares} minutes, so this one is refused.`,
      },
      {
        id: "next",
        at: 5600,
        title: `Someone asks for ${say(next.startAt)}`,
        text: "Same clinician again, starting as the first visit finishes.",
      },
      {
        id: "yes",
        at: 7700,
        title: "It fits exactly",
        text: `The first visit ends at ${say(first.endAt)}, and that is the moment the next one can start.`,
      },
    ],
    spans: [
      span(first, "mint", 0, 0), // booked before the story opens
      span(over, "amber", 1700, 3700),
      span(next, "mint", 5600, 8000),
    ],
    scene(t, explore = null) {
      const trying = explore !== null;
      const drop1 = ease(t, 1900, 3500);
      const lift1 = ease(t, 4700, 5500);
      const drop2 = ease(t, 5800, 7300);
      const set = ease(t, 7300, 8300);
      const boxes: Box[] = [
        {
          id: "over",
          tone: "amber",
          start: place(over.startAt),
          lift: THICK + 0.015 + (1 - drop1) * 1.5 + lift1 * 1.1,
          shown: line(t, 1700, 2100) * (1 - lift1) * Number(!trying),
          label: said(over),
        },
        {
          id: "next",
          tone: "mint",
          start: place(next.startAt),
          lift: (1 - drop2) * 1.8,
          shown: line(t, 5600, 6000) * (1 - set * 0.999) * Number(!trying),
          label: said(next),
        },
      ];
      if (trying) {
        const from = place(new Date(origin + explore * 60_000).toISOString());
        const hits = !wouldFit(recording, explore);
        boxes.push({
          id: "try",
          tone: hits ? "amber" : "mint",
          start: from,
          lift: hits ? THICK + 0.015 : 0,
          shown: 1,
          label: interval(
            new Date(origin + explore * 60_000).toISOString(),
            new Date(origin + explore * 60_000 + half * 2).toISOString(),
            zone,
          ),
        });
      }
      return {
        view: trying ? WIDE : FACING,
        light: {
          ...quiet,
          held: 0.55,
          second: trying ? 0 : set,
          // The sheet stands where the asked-for visit meets the first one. Inside the glass
          // is minutes that are already somebody’s; on its face, none are.
          cut: trying
            ? [
                1,
                0,
                place(
                  new Date(
                    origin + explore * 60_000 + (explore < 0 ? half * 2 : 0),
                  ).toISOString(),
                ),
                1,
              ]
            : t < 5550
              ? [1, 0, place(over.startAt), ease(t, 1700, 3500) * (1 - lift1)]
              : [1, 0, place(next.startAt), ease(t, 5600, 7300)],
        },
        paths: [],
        boxes,
        tags: [],
        faces: [
          { text: short(first.startAt), at: [-0.46, THICK, 0.1], shown: 1 },
          {
            text: short(next.startAt),
            at: [1.54, THICK, 0.1],
            shown: line(t, 7900, 8300) * Number(!trying),
          },
        ],
        shared: {
          from: place(over.startAt),
          to: 1,
          shown: line(t, 3500, 3700) * (1 - lift1) * Number(!trying),
        },
        ruler: 1,
        edge: ease(t, 7300, 7900) * Number(!trying),
        counts: [
          ["Requests", 1 + Number(t >= 1700) + Number(t >= 5600)],
          ["Visits saved", t >= 8000 ? 2 : 1],
        ],
      };
    },
  };
}

export const tell = (recordings: Recording[]): Story[] => [
  slot(recordings[0]),
  retry(recordings[1]),
  edge(recordings[2]),
];
export const beatAt = (story: Story, t: number) =>
  Math.max(
    0,
    story.beats.findLastIndex((beat) => beat.at <= t + 0.5),
  );
/** Where a step lands: the moment at which that beat can be read in the picture. */
export const landing = (story: Story, index: number) =>
  index <= 0
    ? 0
    : index >= story.beats.length - 1
      ? story.length
      : (story.beats[index].rest ?? story.beats[index + 1].at - 60);
export const between = (a: View, b: View, t: number) => blend(a, b, t);

/** Whether another visit could stand beside the first. Worked out, not recorded. */
export function wouldFit(recording: Recording, minutes: number) {
  const [first] = recording.requests;
  const from = Date.parse(first.startAt) + minutes * 60_000;
  const to = from + (Date.parse(first.endAt) - Date.parse(first.startAt));
  return from >= Date.parse(first.endAt) || to <= Date.parse(first.startAt);
}
