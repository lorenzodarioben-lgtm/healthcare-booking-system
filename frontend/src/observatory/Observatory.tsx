import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { useReducedMotion } from "../lib/motion.ts";
import { navigate, usePlace } from "../lib/router.ts";
import { clock, wall } from "../lib/time.ts";
import { Arrow, Wordmark } from "../ui/atoms.tsx";
import { Evidence, Transcript } from "./Evidence.tsx";
import { problemsIn, statusOf, type Recording } from "./recordings.ts";
import recorded from "./recordings.json";
import { Stage } from "./Stage.tsx";
import {
  landing,
  lastTimed,
  tell,
  wouldFit,
  type Story,
  type StoryId,
} from "./story.ts";
import { SPEEDS, usePlayback } from "./usePlayback.ts";
import "../styles/observatory.css";

const problems = problemsIn(recorded);
const stories = problems.length
  ? []
  : tell(recorded.stories as unknown as Recording[]);
type Guess = "request-1" | "request-2" | "either";

export default function Observatory() {
  useEffect(() => {
    document.title = "Observatory · Harbour Health";
    const colour = document.querySelector<HTMLMetaElement>(
      'meta[name="theme-color"]',
    );
    const before = colour?.content;
    if (colour) colour.content = "#031c18";
    document.documentElement.classList.add("night");
    return () => {
      if (colour) colour.content = before === "#031c18" ? "#f4f6f2" : before!;
      document.documentElement.classList.remove("night");
    };
  }, []);
  return (
    <div class="observatory">
      <header class="observatory__top">
        <Wordmark />
        <span class="observatory__here">Observatory</span>
        <a class="link" href="/">
          Back to the clinic
        </a>
      </header>
      {stories.length ? (
        <Exhibit />
      ) : (
        <main class="observatory__closed" id="content">
          <h1 class="sign sign--page" data-arrive tabIndex={-1}>
            The replay isn’t available.
          </h1>
          <p>
            The recorded bookings didn’t pass their checks, so there is nothing
            honest to show here.
          </p>
          <a class="act act--sun" href="/">
            Back to the clinic <Arrow />
          </a>
        </main>
      )}
    </div>
  );
}

function Exhibit() {
  const { query } = usePlace();
  const calm = useReducedMotion();
  const story =
    stories.find((item) => item.id === (query.get("story") as StoryId)) ??
    stories[0];
  const [guess, setGuess] = useState<Guess | "skipped" | null>(null);
  const [explore, setExplore] = useState<number | null>(null);
  const film = usePlayback(story, guess === null, calm);
  const { t } = film;
  const trying = story.id === "edge" && film.ended ? explore : null;
  const scene = useMemo(() => story.scene(t, trying), [story, t, trying]);
  const beat = story.beats[film.beat];
  const words = trying === null ? beat : outcome(story, trying);
  const asking =
    story.pause !== null &&
    guess === null &&
    beat.id === "wait" &&
    !film.playing;
  const minutes = wall(
    story.recording.visit.startAt,
    story.recording.zone,
  ).minutes;
  const marks = useMemo(
    () =>
      [-30, -15, 0, 15, 30, 45, 60]
        .map((after) => ({
          at: after / 15 - 1,
          text: clock(minutes + after).replace(/ [ap]m$/, ""),
        }))
        .filter((mark) => trying !== null || mark.at >= -1),
    [minutes, trying !== null],
  );
  const latest = useRef(film);
  latest.current = film;

  const following = stories[stories.indexOf(story) + 1];
  const answer = (value: Guess | "skipped") => {
    setGuess(value);
    if (calm) film.seek(landing(story, film.beat + 1));
    else film.play();
    document.getElementById("playhead")?.focus({ preventScroll: true });
  };
  const choose = (id: StoryId) => {
    setExplore(null);
    navigate(id === "slot" ? "/observatory" : `/observatory?story=${id}`, {
      replace: true,
    });
  };

  useEffect(() => {
    const press = (event: KeyboardEvent) => {
      if (
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.defaultPrevented
      )
        return;
      if (
        (event.target as Element).closest(
          "input, button, a, summary, [role=tab], [tabindex='0']",
        )
      )
        return;
      const now = latest.current;
      if (event.key === " ") now.playing ? now.pause() : now.play();
      else if (event.key === "ArrowRight") now.next();
      else if (event.key === "ArrowLeft") now.previous();
      else return;
      event.preventDefault();
    };
    addEventListener("keydown", press);
    return () => removeEventListener("keydown", press);
  }, []);

  return (
    <main id="content">
      <div class="exhibit" data-story={story.id}>
        <div class="exhibit__words">
          <h1 class="sign" data-arrive tabIndex={-1}>
            {story.title[0]} {story.title[1]}
          </h1>
          <Tabs story={story} choose={choose} />
          <div class="exhibit__beat" aria-live="polite">
            <h2>{words.title}</h2>
            <p>{words.text}</p>
          </div>
          {film.t === 0 && !film.playing && story.pause !== null && guess === null && (
            <p class="exhibit__invite">
              Press play. Before the answer comes back, you’ll be asked to guess it.
            </p>
          )}
          {asking && <Ask story={story} answer={answer} />}
          {story.id === "slot" &&
            film.ended &&
            guess &&
            guess !== "skipped" && <Verdict story={story} guess={guess} />}
          {film.ended && following && (
            <button
              class="link exhibit__on"
              type="button"
              onClick={() => choose(following.id)}
            >
              Next story: {following.nav.toLowerCase()} <Arrow />
            </button>
          )}
        </div>
        <Stage
          scene={scene}
          still={query.get("view") === "still"}
          marks={marks}
          label={describe(story, words.text)}
          onDraw={(share) => {
            setExplore(null);
            film.seek(Math.round(film.t + share * story.length));
          }}
        />
        <Transport
          story={story}
          film={film}
          calm={calm}
          counts={scene.counts}
          asking={asking}
          trying={trying !== null}
          leave={() => setExplore(null)}
        />
        {story.id === "edge" && film.ended && (
          <Try
            story={story}
            minutes={minutes}
            value={explore}
            set={setExplore}
          />
        )}
      </div>
      <div class="beneath">
        <Transcript
          story={story}
          go={(index) => (
            setExplore(null),
            film.seek(landing(story, index)),
            scrollTo({ top: 0, behavior: calm ? "auto" : "smooth" })
          )}
        />
        <Evidence story={story} />
        <p class="beneath__note">
          Recorded from this clinic’s own booking service with made-up patients.
          Playing it back doesn’t book anything.
        </p>
      </div>
    </main>
  );
}

/** What the picture is showing while someone tries a time of their own. */
function outcome(story: Story, after: number) {
  const { recording } = story;
  const [first] = recording.requests;
  const [from, to] = [first.startAt, first.endAt].map(
    (at) => wall(at, recording.zone).minutes,
  );
  const time = clock(from + after);
  if (!wouldFit(recording, after))
    return {
      title: `${time} doesn’t fit`,
      text: after
        ? `Both visits would need the same ${to - from - Math.abs(after)} minutes.`
        : "That is the first visit’s own half-hour.",
    };
  return {
    title: `${time} fits`,
    text:
      after > 0
        ? "It starts at the moment the first visit ends."
        : "It ends at the moment the first visit starts.",
  };
}

const describe = (story: Story, text: string) =>
  `${story.id === "edge" ? "Half-hours of glass standing on a ruler" : "A slab of glass holding one half-hour"}. ${text}`;

function Tabs({
  story,
  choose,
}: {
  story: Story;
  choose: (id: StoryId) => void;
}) {
  return (
    <nav class="tales" aria-label="Stories">
      {stories.map((item) => (
        <button
          key={item.id}
          type="button"
          aria-current={item === story ? "true" : undefined}
          onClick={() => choose(item.id)}
        >
          {item.nav}
        </button>
      ))}
    </nav>
  );
}

function Ask({
  story,
  answer,
}: {
  story: Story;
  answer: (guess: Guess | "skipped") => void;
}) {
  const time = clock(
    wall(story.recording.visit.startAt, story.recording.zone).minutes,
  );
  return (
    <div class="ask" role="group" aria-labelledby="ask">
      <p class="ask__why" aria-hidden="true">
        Both are waiting. Neither has an answer yet.
      </p>
      <p id="ask">Who gets {time}?</p>
      <div>
        <button type="button" onClick={() => answer("request-1")}>
          Patient A
        </button>
        <button type="button" onClick={() => answer("request-2")}>
          Patient B
        </button>
        <button type="button" onClick={() => answer("either")}>
          Either
        </button>
      </div>
    </div>
  );
}

function Verdict({ story, guess }: { story: Story; guess: Guess }) {
  const won = story.recording.requests.find(
    (item) => statusOf(item) === 201,
  )!.label;
  return (
    <p class="verdict">
      {guess === "either"
        ? "You said it could be either, and you were right."
        : guess === won
          ? "You picked the one who got it this time. Next time it could be the other."
          : "You picked the other one. Next time you could be right."}
    </p>
  );
}

function Try({
  story,
  minutes,
  value,
  set,
}: {
  story: Story;
  minutes: number;
  value: number | null;
  set: (value: number) => void;
}) {
  const shown = value ?? 30;
  const fits = wouldFit(story.recording, shown);
  return (
    <div class="try">
      <label for="try">Try another time beside the first visit</label>
      <input
        id="try"
        type="range"
        min={-30}
        max={30}
        step={15}
        value={shown}
        aria-valuetext={`${clock(minutes + shown)}, ${fits ? "fits" : "overlaps"}`}
        style={{ "--share": (shown + 30) / 60 }}
        onInput={(event) => set(Number(event.currentTarget.value))}
      />
      <output for="try">
        <strong>{clock(minutes + shown)}</strong> {fits ? "fits" : "overlaps"}
        {value !== null && (
          <small>Worked out from the same rule, not recorded</small>
        )}
      </output>
    </div>
  );
}

const Glyph = ({ d }: { d: string }) => (
  <svg
    viewBox="0 0 20 20"
    width="20"
    height="20"
    fill="none"
    stroke="currentColor"
    stroke-width="1.6"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <path d={d} />
  </svg>
);

/** What was timed, drawn on the ruler: sent, waiting, answered. The bar between the two is
    a wait, not a measurement of anything inside it. */
function Spans({ story, t }: { story: Story; t: number }) {
  const at = (value: number) => `${(value / story.length) * 100}%`;
  const shown = story.spans.filter((item) => item.back.at > 0);
  return (
    <span class="timed" aria-hidden="true">
      {shown.map((item, lane) => {
        if (t < item.sent.at) return null;
        const back = t >= item.back.at;
        const to = Math.min(t, item.back.at);
        return (
          <span
            key={item.id}
            class={`timed__one timed__one--${item.tone}`}
            data-lane={lane}
            data-how={back ? item.how : undefined}
            style={{
              left: at(item.sent.at),
              width: at(to - item.sent.at),
            }}
          >
            <b>{item.sent.ms.toFixed(1)}</b>
            {back && <b>{item.back.ms.toFixed(1)} ms</b>}
          </span>
        );
      })}
    </span>
  );
}

function Transport({
  story,
  film,
  calm,
  counts,
  asking,
  trying,
  leave,
}: {
  story: Story;
  film: ReturnType<typeof usePlayback>;
  calm: boolean;
  counts: [string, number][];
  asking: boolean;
  trying: boolean;
  leave: () => void;
}) {
  const act = (what: () => void) => () => (leave(), what());
  const timed = lastTimed(story, film.t);
  const main = calm
    ? {
        word: film.ended ? "Start again" : "Next step",
        run: film.ended ? () => film.seek(0) : film.next,
        d: film.ended
          ? "M4.5 10a5.5 5.5 0 1 0 1.9-4.2M6 2.5v3.8h3.8"
          : "M6 3.5 14 10l-8 6.5Z",
      }
    : film.playing
      ? { word: "Pause", run: film.pause, d: "M6.5 4v12M13.5 4v12" }
      : {
          word: film.ended ? "Replay" : asking ? "Resume" : "Play",
          run: film.play,
          d: film.ended
            ? "M4.5 10a5.5 5.5 0 1 0 1.9-4.2M6 2.5v3.8h3.8"
            : "M6 3.5 15 10l-9 6.5Z",
        };
  return (
    <div class="transport" role="group" aria-label="Replay">
      <button class="transport__play" type="button" onClick={act(main.run)}>
        <Glyph d={main.d} />
        {main.word}
      </button>
      <div class="transport__steps">
        <button
          type="button"
          aria-label="Start again"
          aria-disabled={film.t === 0 || undefined}
          onClick={act(() => film.seek(0))}
        >
          <Glyph d="M4.5 4v12M15.5 4.5 7.5 10l8 5.5Z" />
        </button>
        <button
          type="button"
          aria-label="Previous step"
          aria-disabled={film.t === 0 || undefined}
          onClick={act(film.previous)}
        >
          <Glyph d="m12.5 4-6 6 6 6" />
        </button>
        <button
          type="button"
          aria-label="Next step"
          aria-disabled={film.ended || undefined}
          onClick={act(() => !film.ended && film.next())}
        >
          <Glyph d="m7.5 4 6 6-6 6" />
        </button>
      </div>
      <div class="transport__line" style={{ "--share": film.t / story.length }}>
        <input
          id="playhead"
          type="range"
          min={0}
          max={story.length}
          step={10}
          value={film.t}
          aria-label="Playhead"
          aria-valuetext={`Step ${film.beat + 1} of ${story.beats.length}, ${story.beats[film.beat].title}`}
          onKeyDown={(event) => {
            // Arrows move by a readable tenth of a second; Page keys move by a step.
            const by = {
              ArrowRight: 100,
              ArrowUp: 100,
              ArrowLeft: -100,
              ArrowDown: -100,
            }[event.key];
            if (by)
              act(() => film.seek(Math.round((film.t + by) / 100) * 100))();
            else if (event.key === "PageDown") act(film.next)();
            else if (event.key === "PageUp") act(film.previous)();
            else return;
            event.preventDefault();
          }}
          onInput={(event) => {
            leave();
            film.seek(Number(event.currentTarget.value));
          }}
        />
        <Spans story={story} t={film.t} />
        <span class="transport__ticks" aria-hidden="true">
          {story.beats.slice(1).map((beat) => (
            <i
              key={beat.id}
              style={{ left: `${(beat.at / story.length) * 100}%` }}
              data-past={film.t >= beat.at || undefined}
            />
          ))}
        </span>
      </div>
      <p class="transport__time" aria-hidden="true">
        <b>
          Step {film.beat + 1} of {story.beats.length}
        </b>
        <span>
          {timed === null
            ? "Nothing sent yet"
            : `${timed.toFixed(1)} ms on the recording`}
        </span>
      </p>
      {!calm && (
        <button
          class="transport__speed"
          type="button"
          aria-label={`Speed ${film.speed}×. Change speed`}
          onClick={() =>
            film.setSpeed(
              SPEEDS[(SPEEDS.indexOf(film.speed as 1) + 1) % SPEEDS.length],
            )
          }
        >
          {film.speed === 0.5 ? "½" : film.speed}×
        </button>
      )}
      <dl class="transport__counts" data-idle={trying || undefined}>
        {counts.map(([name, value]) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd class="sign">{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
