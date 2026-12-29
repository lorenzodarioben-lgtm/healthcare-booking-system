// Where the room sits, and how far the visitor is between the clinic and the booking.
// 0 is the clinic, 1 is the booking. Every moving part reads the same number, so the
// journey can stop, turn round or be skipped at any instant.
import { cue, glide, reducedMotion, reveal, settle } from "../lib/motion.ts";

const SCORE = 620; // milliseconds from room to booking
/** A body setting off and coming to rest, not a camera on a rail. */
const amble = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
type Watcher = (progress: number, moving: boolean) => void;
const watchers = new Set<Watcher>();
let latest = { progress: 0, moving: false };

const travel = glide(0, (progress, moving) => {
  latest = { progress, moving };
  watchers.forEach((watcher) => watcher(progress, moving));
});

export const stage = {
  get progress() {
    return latest.progress;
  },
  get moving() {
    return latest.moving;
  },
  go(to: 0 | 1, animate: boolean, arrived?: () => void) {
    const distance = Math.abs(to - latest.progress);
    travel.to(
      to,
      animate && !reducedMotion() ? SCORE * distance * (to ? 1 : 0.8) : 0,
      arrived,
    );
  },
  watch(watcher: Watcher) {
    watchers.add(watcher);
    watcher(latest.progress, latest.moving);
    return () => {
      watchers.delete(watcher);
    };
  },
};

/** The score, in milliseconds along the outward journey. */
export function cues(progress: number) {
  const now = progress * SCORE;
  return {
    compress: settle(cue(now, 0, 170)),
    words: settle(cue(now, 0, 220)),
    drop: reveal(cue(now, 90, 420)),
    sheet: reveal(cue(now, 60, 540)),
    hour: reveal(cue(now, 130, 610)),
    card: settle(cue(now, 380, 620)),
    // The visitor sets off at once and arrives with the paper.
    walk: amble(cue(now, 0, 600)),
  };
}

/** Height of the paper the scale is set into, which the room ends at. */
export const scale = { foot: null as number | null };
