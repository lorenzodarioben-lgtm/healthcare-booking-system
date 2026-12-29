import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import {
  api,
  ApiError,
  codeOf,
  type NewVisit,
  type Visit,
} from "../lib/api.ts";
import {
  intentFor,
  readIntent,
  sameVisit,
  saveIntent,
  sendIntent,
  troubleOf,
  type Trouble,
} from "../lib/intent.ts";
import { carry } from "../lib/motion.ts";
import { nearest, offerOf, type Choice } from "../lib/openings.ts";
import { navigate, useArrival, usePlace } from "../lib/router.ts";
import { patientSession, useSession } from "../lib/session.ts";
import {
  CLINIC_ZONE,
  clock,
  interval,
  longDate,
  minutesLong,
  shortDate,
  timeOf,
  wall,
  year,
  zoneName,
} from "../lib/time.ts";
import { Arrow, Figures, Note, Portrait, Waiting } from "../ui/atoms.tsx";
import { plainly, useClinicians, useLoad } from "../ui/data.ts";
import { Account } from "./Account.tsx";
import type { Shown } from "./Book.tsx";
import { remember } from "./memory.ts";
import { reviewHref } from "./parts.tsx";
import { forgetOpenings } from "./useOffer.ts";

const isInstant = (text: string | null): text is string =>
  Boolean(
    text &&
      /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(text) &&
      !Number.isNaN(Date.parse(text)),
  );

type Phase =
  | { at: "ready" }
  | { at: "sending" }
  | { at: "trouble"; trouble: Trouble; until?: number; message?: string };

export function Review({
  onShow,
}: {
  onShow: (value: Shown) => void;
}) {
  const { query } = usePlace();
  const session = useSession(patientSession);
  const doctors = useClinicians();
  const move = Number(query.get("move")) || null;
  const doctorId = Number(query.get("doctor"));
  const start = query.get("start");
  const end = query.get("end");
  const valid =
    isInstant(start) && isInstant(end) && end > start && doctorId > 0;
  const doctor = doctors.data?.find((item) => item.id === doctorId) ?? null;
  const zone = doctor?.timeZone ?? CLINIC_ZONE;

  const token = session.session?.token ?? null;
  const old = useLoad<Visit>(move && token ? `move:${move}` : null, (signal) =>
    api.visit(move!, token!, signal),
  );

  // One set of words for one intention. The service replaces the name and the specialty
  // with its own records, so nothing private is written down here.
  const body: NewVisit | null =
    valid && doctor
      ? {
          patientName: "Account holder",
          specialist: doctor.specialty,
          date: start,
          doctorId,
          startAt: start,
          endAt: end,
        }
      : null;
  const pending = body && !move ? readIntent() : null;
  const lostBefore = Boolean(
    pending?.unanswered && body && sameVisit(pending.body, body),
  );
  const [phase, setPhase] = useState<Phase>({ at: "ready" });
  const running = useRef(false);
  const shownPhase: Phase =
    phase.at === "ready" && lostBefore
      ? { at: "trouble", trouble: "unknown" }
      : phase;

  useArrival(move ? "Review your new time" : "Review appointment");
  const hour = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => carry.land(hour.current), []);
  useEffect(() => {
    if (!valid) return onShow(null);
    const at = wall(start, zone);
    onShow({
      minutes: at.minutes,
      date: at.date,
      length: minutesLong(start, end),
      who: doctor?.fullName ?? null,
    });
  }, [start, end, zone, doctor]);

  const finish = (visit: Visit, printed: "new" | "moved") => {
    forgetOpenings();
    remember(visit);
    // Where the sun stood before, so the pass can show it moving. Never sent anywhere.
    const before =
      printed === "moved" && old.data?.startAt
        ? wall(old.data.startAt, zone).minutes
        : null;
    navigate(`/visits/${visit.id}`, { replace: true, state: { printed, before } });
  };

  const send = async () => {
    // One press, one request: a second tap finds the first still running.
    if (running.current || !body) return;
    const current = patientSession.get().session;
    if (!current) return;
    running.current = true;
    setPhase({ at: "sending" });
    try {
      if (move) {
        const from = old.data!;
        const visit = await api.change(
          move,
          {
            doctorId,
            startAt: body.startAt,
            endAt: body.endAt,
            version: from.version,
          },
          current.token,
        );
        return finish(visit, "moved");
      }
      const answer = await sendIntent(intentFor(body), current.token);
      finish(answer.visit, "new");
    } catch (error) {
      let trouble = troubleOf(error);
      if (move && (trouble === "unknown" || trouble === "stale")) {
        // Ask what is true now. The move may have been saved before the answer was lost.
        const now = await api.visit(move, current.token).catch(() => null);
        if (now?.startAt === body.startAt && now.endAt === body.endAt)
          return finish(now, "moved");
        if (now && trouble === "unknown")
          trouble = now.version === old.data?.version ? "away" : "stale";
      }
      if (trouble === "signin") patientSession.expire();
      const wait = error instanceof ApiError ? error.retryAfter : null;
      setPhase({
        at: "trouble",
        trouble,
        until:
          trouble === "wait" ? Date.now() + (wait ?? 60) * 1000 : undefined,
        message: codeOf(error),
      });
    } finally {
      running.current = false;
    }
  };

  if (!valid || (doctors.data && !doctor))
    return (
      <div class="book__body">
        <h1 class="sign sign--page" tabIndex={-1} data-arrive>
          Nothing chosen yet
        </h1>
        <p>Pick a time first, and it will wait here for you.</p>
        <a class="act" href="/book">
          Find a time <Arrow />
        </a>
      </div>
    );

  const date = wall(start, zone).date;
  const signedIn = session.status === "in";
  const trouble = shownPhase.at === "trouble" ? shownPhase.trouble : null;
  const over =
    trouble === "taken" ||
    trouble === "hours" ||
    trouble === "stale" ||
    trouble === "ended";
  const same = old.data && old.data.startAt === start && old.data.endAt === end;

  return (
    <div class="book__body review">
      <h1 class="sign sign--page" tabIndex={-1} data-arrive>
        {move ? (
          <>
            Your new time
          </>
        ) : (
          <>
            Your visit
          </>
        )}
      </h1>

      <div class="review__when" data-over={over || undefined}>
        <p class="sign review__hour" ref={hour}>
          <Figures>{interval(start, end, zone)}</Figures>
        </p>
        <span class="half" aria-hidden="true" />
        <p>
          {longDate(date)} {year(date)}
        </p>
      </div>

      <div class="who">
        <Portrait doctor={doctor} />
        <div class="who__name">
          <p class="sign sign--name">
            {doctor?.fullName ?? "Finding the clinician"}
          </p>
          <p class="small">{doctor?.specialty}</p>
        </div>
      </div>

      <dl class="facts">
        {move && old.data?.startAt && (
          <div>
            <dt>Now booked</dt>
            <dd>
              {shortDate(wall(old.data.startAt, zone).date)},{" "}
              {interval(old.data.startAt, old.data.endAt!, zone)}
            </dd>
          </div>
        )}
        <div>
          <dt>Where</dt>
          <dd>{doctor?.location}</dd>
        </div>
        <div>
          <dt>Length</dt>
          <dd>{minutesLong(start, end)} minutes</dd>
        </div>
        <div>
          <dt>Shown in</dt>
          <dd>{zoneName(zone, start)}</dd>
        </div>
        {signedIn && (
          <div>
            <dt>For</dt>
            <dd>{session.session!.me.fullName ?? "You"}</dd>
          </div>
        )}
      </dl>

      {/* The outcome of a request is told here, once, in the place it was asked. */}
      <div class="review__say" aria-live="polite">
        {over && doctor ? (
          <Alternatives
            trouble={trouble!}
            choice={{
              doctorId,
              startAt: start,
              endAt: end,
              minutes: wall(start, zone).minutes,
            }}
            date={date}
            zone={zone}
            name={doctor.fullName}
            move={move}
            any={query.get("any") === "1"}
            token={token}
            onStale={old.reload}
          />
        ) : trouble && trouble !== "signin" ? (
          <Trouble
            trouble={trouble}
            until={shownPhase.at === "trouble" ? shownPhase.until : undefined}
            moving={Boolean(move)}
            onAgain={send}
            ready={signedIn}
            onReady={() => setPhase({ at: "ready" })}
          />
        ) : null}
      </div>

      {session.status === "checking" ? (
        <Waiting>Checking your account</Waiting>
      ) : !signedIn ? (
        <Account
          why={
            lostBefore
              ? "Sign in to check whether this visit was saved."
              : "Sign in to confirm. This time isn’t held yet."
          }
          submit="Sign in and continue"
        />
      ) : move && old.error ? (
        <Note bad title={plainly(old.error)} />
      ) : same ? (
        <Note title="That’s the time you already have." />
      ) : over || trouble === "unknown" || trouble === "wait" ? null : (
        <div class="book__act" data-ready>
          <button
            class="act act--wide"
            type="button"
            onClick={send}
            data-busy={shownPhase.at === "sending" || undefined}
            aria-disabled={
              shownPhase.at === "sending" ||
              !doctor ||
              (Boolean(move) && !old.data)
            }
          >
            <span>
              {shownPhase.at === "sending"
                ? move
                  ? "Saving the new time"
                  : "Confirming with the clinic"
                : trouble === "away"
                  ? "Try again"
                  : move
                    ? "Confirm new time"
                    : "Confirm appointment"}
            </span>
            <Arrow />
          </button>
          {shownPhase.at === "sending" && (
            <span class="reader" role="status">
              Asking the clinic
            </span>
          )}
        </div>
      )}
      {move && !over && (
        <a class="link" href={`/visits/${move}`}>
          Keep current appointment
        </a>
      )}
    </div>
  );
}

function Trouble({
  trouble,
  until,
  moving,
  onAgain,
  onReady,
  ready,
}: {
  trouble: Trouble;
  until?: number;
  moving: boolean;
  onAgain: () => void;
  onReady: () => void;
  ready: boolean;
}) {
  const [left, setLeft] = useState(() =>
    Math.max(0, Math.ceil(((until ?? 0) - Date.now()) / 1000)),
  );
  useEffect(() => {
    if (trouble !== "wait") return;
    const timer = setInterval(() => {
      const next = Math.max(0, Math.ceil(((until ?? 0) - Date.now()) / 1000));
      setLeft(next);
      if (!next) onReady();
    }, 1000);
    return () => clearInterval(timer);
  }, [until]);
  switch (trouble) {
    case "unknown":
      return (
        <Note title="We didn’t hear back, so this visit may already be booked.">
          <p>
            Checking again is safe. If it was saved you’ll get the same visit,
            never a second one.
          </p>
          {ready && (
            <button class="act act--small" type="button" onClick={onAgain}>
              Check again <Arrow />
            </button>
          )}
        </Note>
      );
    case "wait":
      return (
        <Note title="The clinic is busy just now.">
          <p>
            Your choice is kept. You can confirm again in{" "}
            <span class="time">{left}</span> seconds.
          </p>
        </Note>
      );
    case "away":
      return (
        <Note
          bad
          title={
            moving
              ? "The new time wasn’t saved. Your current appointment hasn’t changed."
              : "The clinic’s service is briefly unavailable. Your choice is kept."
          }
        />
      );
    case "invalid":
      return (
        <Note
          bad
          title="This time can’t be booked any more. It may have just passed."
        >
          <a class="link" href="/book">
            Find a time <Arrow />
          </a>
        </Note>
      );
    default:
      return <Note bad title="The clinic didn’t accept this request." />;
  }
}

/** Someone was quicker. The page stays put and offers what is open right now. */
function Alternatives({
  trouble,
  choice,
  date,
  zone,
  name,
  move,
  any,
  token,
  onStale,
}: {
  trouble: Trouble;
  choice: Choice;
  date: string;
  zone: string;
  name: string;
  move: number | null;
  any: boolean;
  token: string | null;
  onStale: () => void;
}) {
  const minutes = minutesLong(choice.startAt, choice.endAt);
  const fresh = useLoad(
    trouble === "stale" || trouble === "ended"
      ? null
      : `alternatives:${choice.startAt}`,
    async (signal) => {
      forgetOpenings();
      const found = await api.openings(
        choice.doctorId,
        {
          from: date,
          to: date,
          duration: minutes,
          excludeAppointmentId: move ?? undefined,
        },
        token,
        signal,
      );
      return nearest(offerOf([found])[0], choice.minutes, 6);
    },
  );
  useEffect(() => saveIntent(null), []);
  if (trouble === "stale" || trouble === "ended")
    return (
      <Note
        bad
        title={
          trouble === "ended"
            ? "This visit has already been cancelled or completed, so it can’t move."
            : "This visit was changed somewhere else since you opened it."
        }
      >
        <p>Nothing was overwritten. Look at it as it is now, then decide.</p>
        <a class="link" href={`/visits/${move}`} onClick={onStale}>
          See the visit <Arrow />
        </a>
      </Note>
    );
  return (
    <Note
      bad
      title={
        trouble === "taken"
          ? `Someone else has just booked ${clock(choice.minutes)}.`
          : `${name} is no longer available at ${clock(choice.minutes)}.`
      }
    >
      {fresh.loading ? (
        <Waiting>Finding what’s still open</Waiting>
      ) : fresh.data?.length ? (
        <>
          <p>
            {move ? "Your current appointment hasn’t changed. " : ""}Still open
            with {name} that day:
          </p>
          <div class="near">
            {fresh.data.map((item) => (
              <button
                key={item.startAt}
                type="button"
                class="slot time"
                onClick={() =>
                  navigate(reviewHref(item, { any, move }), { replace: true })
                }
              >
                {timeOf(item.startAt, zone)}
              </button>
            ))}
          </div>
        </>
      ) : (
        <p>Nothing else of this length is open that day.</p>
      )}
      <a
        class="link"
        href={`/book?${new URLSearchParams({ [any ? "with" : "doctor"]: String(choice.doctorId), ...(move ? { move: String(move) } : {}), date })}`}
      >
        See other days <Arrow />
      </a>
    </Note>
  );
}
