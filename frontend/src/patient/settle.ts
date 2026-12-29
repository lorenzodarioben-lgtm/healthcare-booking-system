// Pointing at things quickly should feel calm. Nothing is said about a thing until the hand
// has rested on it, and the words change in one breath: the old ones go, then the new come.
import { useEffect, useRef, useState } from "preact/hooks";
import { reducedMotion } from "../lib/motion.ts";

/** How long a hand rests before it means it: at first, from one thing to another, and off. */
const REST = { first: 90, between: 170, off: 340 };

export function usePointing<T>() {
  const [on, setOn] = useState<T | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const point = (next: T | null) => {
    clearTimeout(timer.current);
    if (next === on) return;
    const wait = next === null ? REST.off : on === null ? REST.first : REST.between;
    timer.current = setTimeout(() => setOn(next), wait);
  };
  const drop = () => {
    clearTimeout(timer.current);
    setOn(null);
  };
  return [on, point, drop] as const;
}

/** What is written now, and whether it is on its way out to make room for `next`. */
export function useTurn<T>(next: T, out = 110) {
  const [written, setWritten] = useState(next);
  const turning = written !== next;
  useEffect(() => {
    if (!turning) return;
    if (reducedMotion()) return setWritten(next);
    const timer = setTimeout(() => setWritten(next), out);
    return () => clearTimeout(timer);
  }, [next, turning]);
  return [written, turning] as const;
}
