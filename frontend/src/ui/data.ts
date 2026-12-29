import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { api, ApiError, isAbort, type Doctor } from "../lib/api.ts";

export interface Loaded<T> {
  data: T | null;
  error: unknown;
  loading: boolean;
  reload: () => void;
}

/**
 * Load something that belongs to a key. An answer is only ever shown for the key that
 * asked for it: changing the key cancels the old request and ignores it if it lands.
 */
export function useLoad<T>(
  key: string | null,
  load: (signal: AbortSignal) => Promise<T>,
  { keep = false, known = null }: { keep?: boolean; known?: T | null } = {},
): Loaded<T> {
  const [state, setState] = useState<{
    key: string | null;
    data: T | null;
    error: unknown;
  }>(() => ({ key: known ? key : null, data: known, error: null }));
  const [turn, setTurn] = useState(0);
  const latest = useRef(load);
  latest.current = load;
  useEffect(() => {
    if (key === null) return;
    const quit = new AbortController();
    latest
      .current(quit.signal)
      .then(
        (data) => !quit.signal.aborted && setState({ key, data, error: null }),
      )
      .catch(
        (error) =>
          !quit.signal.aborted &&
          !isAbort(error) &&
          setState((old) => ({
            key,
            data: keep && old.key === key ? old.data : null,
            error,
          })),
      );
    return () => quit.abort();
  }, [key, turn]);
  const current = state.key === key;
  return {
    data: current || keep ? state.data : null,
    error: current ? state.error : null,
    loading: key !== null && !current,
    reload: useCallback(() => {
      setState((old) => ({ ...old, error: null }));
      setTurn((value) => value + 1);
    }, []),
  };
}

let directory: Promise<Doctor[]> | null = null;
let known: Doctor[] | null = null;
/** The clinician list, asked for once and shared by every screen. */
export function clinicians(fresh = false) {
  if (!directory || fresh) {
    directory = api.doctors().then((page) => {
      const rank = (doctor: Doctor) =>
        (/^general practice$/i.test(doctor.specialty) ? 0 : 1) * 2 +
        (doctor.location === "Harbour Clinic" ? 0 : 1);
      return (known = page.items.toSorted(
        (a, b) => rank(a) - rank(b) || a.fullName.localeCompare(b.fullName),
      ));
    });
    directory.catch(() => (directory = null));
  }
  return directory;
}
export const useClinicians = () =>
  useLoad<Doctor[]>("clinicians", () => clinicians(), { known });

export function plainly(error: unknown) {
  if (!(error instanceof ApiError)) return "Something went wrong on this page.";
  if (!navigator.onLine) return "You appear to be offline.";
  if (error.code === "RATE_LIMITED")
    return `Too many requests just now. Try again in ${error.retryAfter ?? 60} seconds.`;
  if (error.code === "NO_ANSWER") return "The clinic didn’t answer.";
  if (error.status >= 500)
    return "The clinic’s service is briefly unavailable.";
  if (error.status === 404 || error.status === 403)
    return "That isn’t available.";
  return error.message;
}
