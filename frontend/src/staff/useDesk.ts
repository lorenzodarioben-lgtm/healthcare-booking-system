import { useEffect, useState } from "preact/hooks";
import {
  api,
  type Doctor,
  type HoursWindow,
  type Visit,
  type VisitStatus,
} from "../lib/api.ts";
import { troubleOf } from "../lib/intent.ts";
import { staffSession } from "../lib/session.ts";
import { addDays, CLINIC_ZONE, instantAt } from "../lib/time.ts";
import { useLoad } from "../ui/data.ts";
import { zoneOf } from "./desk.ts";

/** Any refusal that means "you are not signed in" ends the session, wherever it appears. */
export function useGuard(...errors: unknown[]) {
  const ended = errors.some((error) => error && troubleOf(error) === "signin");
  useEffect(() => {
    if (ended) staffSession.expire();
  }, [ended]);
}

let hours = new Map<number, Promise<HoursWindow[]>>();
export const forgetHours = () => (hours = new Map());
export function useHours(doctors: Doctor[] | null, turn = 0) {
  return useLoad(
    doctors?.length
      ? `hours:${doctors.map((doctor) => doctor.id)}:${turn}`
      : null,
    async () => {
      const all = await Promise.all(
        doctors!.map((doctor) => {
          const asked = hours.get(doctor.id) ?? api.hours(doctor.id);
          hours.set(doctor.id, asked);
          asked.catch(() => hours.delete(doctor.id));
          return asked.then((list) => [doctor.id, list] as const);
        }),
      );
      return new Map(all);
    },
  );
}

/** Every visit between two dates. The list is paged, and all of its pages are read. */
export function useVisits({
  from,
  to,
  doctorId,
  status,
  doctors,
  token,
}: {
  from: string;
  to: string;
  doctorId: number | null;
  status: VisitStatus | null;
  doctors: Doctor[] | null;
  token: string;
}) {
  const [at, setAt] = useState<number | null>(null);
  // The visits don't wait for the clinicians: the clinic's own day is asked for at once, and
  // again only if somebody turns out to keep different hours of the world.
  const zones = [
    ...new Set([
      CLINIC_ZONE,
      ...(doctors ?? [])
        .filter((doctor) => !doctorId || doctor.id === doctorId)
        .map(zoneOf),
    ]),
  ];
  const loaded = useLoad(
    token ? `visits:${from}:${to}:${doctorId}:${status}:${zones}` : null,
    async (signal) => {
      const starts = zones
        .map((zone) => instantAt(from, 0, zone))
        .filter(Boolean) as string[];
      const ends = zones
        .map((zone) => instantAt(addDays(to, 1), 0, zone))
        .filter(Boolean) as string[];
      const items: Visit[] = [];
      for (let page = 1, pages = 1; page <= pages; page += 1) {
        const answer = await api.visits(
          {
            from: starts.sort()[0],
            to: ends.sort().at(-1),
            page,
            pageSize: 100,
            doctorId: doctorId ?? undefined,
            status: status ?? undefined,
            sort: "scheduledAtAsc",
          },
          token,
          signal,
        );
        items.push(...answer.items);
        pages = Math.min(answer.totalPages, 20);
      }
      setAt(Date.now());
      return items;
    },
    { keep: true },
  );
  // There is no live feed. Look again when someone comes back to the desk, and once a minute.
  useEffect(() => {
    const again = () => {
      if (document.visibilityState === "visible") loaded.reload();
    };
    const timer = setInterval(again, 60_000);
    addEventListener("focus", again);
    return () => {
      clearInterval(timer);
      removeEventListener("focus", again);
    };
  }, []);
  return { ...loaded, at };
}

export function useMedia(query: string) {
  const [matches, setMatches] = useState(() => matchMedia(query).matches);
  useEffect(() => {
    const list = matchMedia(query);
    const change = () => setMatches(list.matches);
    change();
    list.addEventListener("change", change);
    return () => list.removeEventListener("change", change);
  }, [query]);
  return matches;
}

/** Typing settles before anything is asked of the service. */
export function useSettled(value: string, ms = 260) {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    if (!value.trim()) return setSettled("");
    const timer = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(timer);
  }, [value]);
  return settled.trim();
}
export const usePatientSearch = (text: string, token: string, pageSize = 6) => {
  const q = useSettled(text);
  const found = useLoad(
    q.length >= 2 ? `patients:${q}` : null,
    (signal) => api.patients({ q, pageSize }, token, signal),
    { keep: true },
  );
  return {
    ...found,
    q,
    data: q.length >= 2 ? found.data : null,
    waiting: text.trim().length >= 2 && (q !== text.trim() || found.loading),
  };
};
