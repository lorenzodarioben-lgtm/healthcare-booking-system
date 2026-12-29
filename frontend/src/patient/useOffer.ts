import { useMemo, useRef } from "preact/hooks";
import { ApiError, api, type Doctor, type Openings } from "../lib/api.ts";
import { offerOf } from "../lib/openings.ts";
import { addDays, daysBetween, startOfWeek, wall } from "../lib/time.ts";
import { clinicians, useLoad } from "../ui/data.ts";

/** Two weeks arrive together: the week on screen, and the one most people turn to next. */
const SPAN = 14;
const FRESH = 45_000;
const kept = new Map<string, { at: number; answer: Promise<Openings> }>();

export const forgetOpenings = () => kept.clear();

function openings(
  doctorId: number,
  from: string,
  duration: number,
  move: number | null,
  token: string | null,
) {
  const key = [doctorId, from, duration, move ?? "", move ? "own" : ""].join(
    ":",
  );
  const found = kept.get(key);
  if (found && Date.now() - found.at < FRESH) return found.answer;
  const ask = () =>
    api.openings(
      doctorId,
      {
        from,
        to: addDays(from, SPAN - 1),
        duration,
        excludeAppointmentId: move ?? undefined,
      },
      move ? token : null,
    );
  // One clinician's answer lost to a busy moment is asked for once more, not all of them.
  const answer = ask().catch(async (error) => {
    if (!(error instanceof ApiError) || error.status !== 503) throw error;
    await new Promise((done) => setTimeout(done, 700));
    return ask();
  });
  kept.set(key, { at: Date.now(), answer });
  answer.catch(() => kept.delete(key));
  return answer;
}

/** Start asking as soon as someone reaches for a booking, so the times are often there first. */
export async function warmOffer(href: string) {
  const query = new URL(href, location.origin).searchParams;
  const doctors = await clinicians().catch(() => []);
  const one = Number(query.get("doctor"));
  for (const doctor of doctors)
    if (!one || doctor.id === one)
      void openings(
        doctor.id,
        startOfWeek(wall(Date.now(), doctor.timeZone).date),
        30,
        null,
        null,
      ).catch(() => {});
}

export function useOffer({
  doctors,
  today,
  week,
  duration,
  move = null,
  token = null,
}: {
  doctors: Doctor[];
  today: string;
  week: string;
  duration: number;
  move?: number | null;
  token?: string | null;
}) {
  const first = startOfWeek(today);
  const block = Math.max(0, Math.floor(daysBetween(first, week) / SPAN));
  const from = addDays(first, block * SPAN);
  const key = doctors.length
    ? [
        doctors.map((doctor) => doctor.id),
        from,
        duration,
        move,
        token ? "in" : "out",
      ].join("|")
    : null;
  const loaded = useLoad(key, () =>
    Promise.all(
      doctors.map((doctor) => openings(doctor.id, from, duration, move, token)),
    ),
  );
  const offer = useMemo(
    () => (loaded.data ? offerOf(loaded.data) : null),
    [loaded.data],
  );
  const again = useRef(loaded.reload);
  again.current = loaded.reload;
  return {
    ...loaded,
    offer,
    from,
    published: loaded.data?.some((item) => item.hoursPublished) ?? true,
    refresh: () => {
      forgetOpenings();
      again.current();
    },
  };
}
