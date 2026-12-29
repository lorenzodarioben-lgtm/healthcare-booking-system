import { useEffect, useRef, useState } from "preact/hooks";
import { landing, beatAt, type Story } from "./story.ts";

export const SPEEDS = [0.5, 1, 2] as const;

/** One clock for one story. Changing story, seeking or leaving always stops the old one. */
export function usePlayback(story: Story, waits: boolean, calm: boolean) {
  const [at, setAt] = useState({ story: story.id, t: 0 });
  const [speed, setSpeed] = useState<number>(1);
  /** Null when resting, otherwise the moment play will rest at. */
  const [until, setUntil] = useState<number | null>(null);
  // A new story begins at its own beginning in the very same frame.
  const t = at.story === story.id ? at.t : 0;
  const now = useRef(t);
  now.current = t;
  const goal = at.story === story.id ? until : null;

  // Stops at the press itself. Left to the next render, one more frame could still slip by.
  const frame = useRef(0);
  const rest = () => {
    cancelAnimationFrame(frame.current);
    setUntil(null);
  };
  const seek = (to: number) => {
    rest();
    setAt({ story: story.id, t: Math.min(story.length, Math.max(0, to)) });
  };
  useEffect(() => {
    setUntil(null);
    setAt({ story: story.id, t: 0 });
  }, [story.id]);

  useEffect(() => {
    if (goal === null) return;
    // Play waits for a guess, once, and only when it arrives there by itself.
    const stop =
      waits && story.pause !== null && now.current < story.pause
        ? Math.min(goal, story.pause)
        : goal;
    let last = performance.now();
    const step = (time: number) => {
      // The first frame can be stamped a moment before play was pressed.
      const next = Math.min(
        stop,
        now.current + Math.min(64, Math.max(0, time - last)) * speed,
      );
      last = time;
      now.current = next;
      setAt({ story: story.id, t: next });
      if (next >= stop) setUntil(null);
      else frame.current = requestAnimationFrame(step);
    };
    frame.current = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame.current);
  }, [goal, speed, story.id, waits]);

  const beat = beatAt(story, t);
  return {
    t,
    beat,
    speed,
    setSpeed,
    playing: goal !== null,
    ended: t >= story.length,
    seek,
    play() {
      if (now.current >= story.length)
        setAt({ story: story.id, t: (now.current = 0) });
      setUntil(story.length);
    },
    pause: rest,
    next() {
      const here = landing(story, beat);
      const to = t < here - 1 && beat > 0 ? here : landing(story, beat + 1);
      // A second press while moving, or a wish for less motion, goes straight there.
      if (calm || goal !== null) seek(goal ?? to);
      else setUntil(to);
    },
    previous: () =>
      seek(
        landing(
          story,
          t >= story.length || t > landing(story, beat) - 1
            ? beat - 1
            : beat - (beat > 0 ? 1 : 0),
        ),
      ),
  };
}
