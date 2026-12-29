import "../styles/pass.css";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { Doctor, NextOpenings, Visit } from "../lib/api.ts";
import { isNarrow } from "../lib/motion.ts";
import { useArrival, usePlace } from "../lib/router.ts";
import { patientSession, useSession } from "../lib/session.ts";
import { instantAt, startOfWeek, wall } from "../lib/time.ts";
import { PALE, useLight } from "../room/light.ts";
import { useLean } from "../room/Room.tsx";
import { frameOf } from "../room/survey.ts";
import { cues, stage } from "../room/stage.ts";
import { Arrow, Door, Waiting, Wordmark } from "../ui/atoms.tsx";
import { plainly, useClinicians } from "../ui/data.ts";
import { Asks, type Thing } from "./Asks.tsx";
import { usePointing, useTurn } from "./settle.ts";
import { Cast } from "./Cast.tsx";
import { Dial } from "./Dial.tsx";
import { Foot, Nav, Photo, goTo, reviewHref, soon, useNext } from "./parts.tsx";
import { Sun } from "./Sun.tsx";
import { Ticket } from "./Ticket.tsx";
import { Tide } from "./Tide.tsx";
import { useOffer } from "./useOffer.ts";

type First = { doctor: Doctor; slot: { startAt: string; endAt: string } } | null;
const firstOf = (doctors: Doctor[] | null, next: NextOpenings[] | null): First =>
  (next ?? [])
    .filter((item) => item.next[0])
    .sort((a, b) => a.next[0].startAt.localeCompare(b.next[0].startAt))
    .flatMap((item) => {
      const doctor = doctors?.find((one) => one.id === item.doctorId);
      return doctor ? [{ doctor, slot: item.next[0] }] : [];
    })[0] ?? null;

const COUNT = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
const said = (count: number) => COUNT[count] ?? String(count);

/** What the wall says about whatever is being pointed at. Only things that are so. */
function Say({
  thing,
  doctors,
  first,
}: {
  thing: Thing | null;
  doctors: Doctor[] | null;
  first: First;
}) {
  switch (thing) {
    case "chair":
      return (
        <p>
          <b>Take the chair.</b> Half an hour is usual. You can ask for as little as
          fifteen minutes or as much as two hours.
        </p>
      );
    case "table":
      return (
        <p>
          <b>No clipboard.</b> A name, an email and a time are all we ask for. There is
          nothing about your health to fill in.
        </p>
      );
    case "branch": {
      const fields = new Set(doctors?.map((doctor) => doctor.specialty));
      return (
        <p>
          <b>Many hands.</b>{" "}
          {doctors
            ? `${said(doctors.length)[0].toUpperCase()}${said(doctors.length).slice(1)} clinicians in ${said(fields.size)} fields look after this place.`
            : "The people who look after this place are further down."}{" "}
          <a href="#team" onClick={(event) => (event.preventDefault(), goTo("team"))}>
            Meet them
          </a>
        </p>
      );
    }
    case "bay":
      return (
        <p>
          <b>First tide.</b>{" "}
          {first
            ? `The next opening is ${soon(first.slot, first.doctor.timeZone).replace(/^T/, "t")}, with ${first.doctor.fullName}.`
            : "The next two weeks are drawn as a tide just below."}
        </p>
      );
    default:
      return (
        <p>
          An independent clinic on the water.{" "}
          <span class="hero__more">
            Choose a person and an hour, then come and take the chair by the window.
          </span>
        </p>
      );
  }
}

function Hero({ doctors, first, leaving }: { doctors: Doctor[] | null; first: First; leaving: boolean }) {
  const hero = useRef<HTMLElement>(null);
  const now = useLight();
  const [pointed, point, letGo] = usePointing<Thing>();
  const [pressed, setPressed] = useState<Thing | null>(null);
  const thing = pointed ?? pressed;
  const [written, turning] = useTurn(thing);
  useLean(!leaving);

  // The lettering is cut to the wall it stands on, so it takes its size from the wall.
  useLayoutEffect(() => {
    const node = hero.current!;
    const measure = () => {
      const [width, height] = [node.clientWidth, node.clientHeight];
      const { scale, at } = frameOf(width, height);
      node.style.setProperty("--m", `${scale.toFixed(2)}px`);
      node.style.setProperty("--jamb", `${(width / 2 + (-0.23 - at[0]) * scale).toFixed(1)}px`);
      node.style.setProperty("--wide", `${width}px`);
      // The words stand on the sea: their baseline is the horizon seen through the arch.
      node.style.setProperty("--horizon", `${(height / 2 + (at[1] - 1.55) * scale).toFixed(1)}px`);
      node.style.setProperty("--crown", `${(height / 2 - (3.07 - at[1]) * scale).toFixed(1)}px`);
    };
    measure();
    const size = new ResizeObserver(measure);
    size.observe(node);
    return () => size.disconnect();
  }, []);
  useLayoutEffect(
    () =>
      stage.watch((progress) => {
        const { words, sheet } = cues(progress);
        const node = hero.current!;
        const on = node.querySelector<HTMLElement>(".hero__wall")!;
        on.style.opacity = progress ? String(1 - words) : "";
        on.style.transform = !progress
          ? ""
          : isNarrow()
            ? `translateY(${-sheet * 40}px)`
            : `translateX(${-40 * words}px)`;
      }),
    [],
  );
  return (
    <section class="hero" ref={hero} data-pale={PALE[now] || undefined}>
      <Asks
        asked={thing}
        onAsk={(next, how) => {
          if (how === "point") point(next);
          else {
            setPressed(next === pressed ? null : next);
            letGo();
          }
        }}
      />
      <div class="hero__wall">
        <header class="hero__top">
          <Wordmark />
          <Nav current="home" />
        </header>
        <div class="hero__sign">
          <h1 class="sign" tabIndex={-1} data-arrive>
            Be seen <br />
            by the sea<span class="reader">.</span>
          </h1>
          <Sun />
        </div>
        <div class="hero__foot">
        <div class="hero__say" id="hero-say" aria-live="polite">
          <div data-turning={turning || undefined}>
            <Say thing={written} doctors={doctors} first={first} />
          </div>
        </div>
        <Dial />
        <div class="hero__do">
          <a class="act act--big" href="/book" data-find>
            Find a time <Door />
          </a>
          <a class="link hero__next" href={first ? reviewHref({ ...first.slot, doctorId: first.doctor.id }, { any: true }) : "/visits"}>
            {first ? (
              <span>
                or take the next one, <b>{soon(first.slot, first.doctor.timeZone).replace(/^T/, "t")}</b>
              </span>
            ) : (
              <span>or see your visits</span>
            )}
          </a>
        </div>
        </div>
      </div>
    </section>
  );
}

function Ways({
  doctors,
  first,
  asking,
}: {
  doctors: Doctor[] | null;
  first: First;
  asking: boolean;
}) {
  const today = wall(Date.now()).date;
  const { offer, error } = useOffer({
    doctors: asking ? (doctors ?? []) : [],
    today,
    week: startOfWeek(today),
    duration: 30,
  });
  return (
    <section class="ways" id="ways" aria-labelledby="ways-title">
      <h2 class="sign" id="ways-title">
        What brings <br />
        you here?
      </h2>
      <div class="ways__one ways__soon">
        <h3 class="sign">As soon as I can</h3>
        {first ? (
          <>
            <p>
              The first chair free is <b>{soon(first.slot, first.doctor.timeZone).replace(/^T/, "t")}</b>, with{" "}
              {first.doctor.fullName}, {first.doctor.specialty.toLowerCase()}.
            </p>
            <a class="link" href={reviewHref({ ...first.slot, doctorId: first.doctor.id }, { any: true })}>
              Look at that time <Arrow />
            </a>
          </>
        ) : (
          <a class="link" href="/book">
            See every open time <Arrow />
          </a>
        )}
      </div>
      <div class="ways__one ways__who">
        <h3 class="sign">Someone in particular</h3>
        <p>
          {doctors?.map((doctor, k) => (
            <span key={doctor.id}>
              {k > 0 && (k === doctors.length - 1 ? " or " : ", ")}
              <a href={`/book?doctor=${doctor.id}`}>{doctor.fullName}</a>
            </span>
          ))}
          {doctors ? "." : "The names are just below."}
        </p>
      </div>
      <div class="ways__one ways__day">
        <h3 class="sign">A day that suits</h3>
        <p>
          The next two weeks, drawn as a tide. High water is a day with plenty of times.
          Carry the sun to the one you want.
        </p>
      </div>
      {error ? (
        <p class="ways__tide">
          <a class="link" href="/book">
            {plainly(error)} Open the calendar <Arrow />
          </a>
        </p>
      ) : (
        <div class="ways__tide">
          <Tide days={offer} today={today} />
        </div>
      )}
    </section>
  );
}

const STEPS = [
  {
    verb: "Choose",
    text: "Pick a person or take whoever is free first, then a day, an hour and how long you’d like. You only ever see starts with enough room for the whole visit.",
  },
  {
    verb: "Confirm",
    text: "Look it over, sign in, and ask for it. The time is yours when the clinic answers, and not before. If someone was quicker, you’ll see what is still open beside it.",
  },
  {
    verb: "Keep",
    text: "You get a pass with a window in it. Open it and the bay is lit for your own hour. Save the date to your calendar, print it, or find it again under Your visits.",
  },
  {
    verb: "Change",
    text: "Plans move. Choose another hour and the sun moves with it. Your old time stays yours until the new one is confirmed.",
  },
] as const;

/** The whole of a visit, acted out by one example pass. */
function Plan({ first }: { first: First }) {
  const [step, setStep] = useState(1);
  const zone = first?.doctor.timeZone;
  const today = wall(Date.now(), zone).date;
  const date = first ? wall(first.slot.startAt, zone).date : today;
  const from = instantAt(date, 555, zone)!;
  const to = instantAt(date, 990, zone)!;
  const start = step === 3 ? to : from;
  const visit: Visit | null =
    step === 0
      ? null
      : {
          id: 0,
          patientName: "",
          specialist: first?.doctor.specialty ?? "General Practice",
          date: start,
          startAt: start,
          endAt: new Date(Date.parse(start) + 1_800_000).toISOString(),
          status: "Booked",
          notes: "",
        };
  return (
    <section class="plan" id="plan" aria-labelledby="plan-title">
      <h2 class="sign" id="plan-title">
        Plan a visit
      </h2>
      <div class="plan__verbs" role="group" aria-label="The four parts of a visit">
        {STEPS.map(({ verb }, k) => (
          <button key={verb} type="button" class="sign" aria-pressed={k === step} aria-controls="plan-say" onClick={() => setStep(k)}>
            {verb}
          </button>
        ))}
      </div>
      <p class="plan__say" id="plan-say" aria-live="polite">
        {STEPS[step].text}
      </p>
      {/* The window's light lies on the wall where it would at the hour on the pass. */}
      <div class="plan__pass" style={{ "--lean": step === 3 ? -0.7 : 0.75 }}>
        <Ticket visit={visit} doctor={first?.doctor ?? null} standing={visit ? "booked" : "blank"} example ajar={step === 2}>
          <p class="sign pass__day">No day yet</p>
          <p>The window is there. The hour is up to you.</p>
        </Ticket>
      </div>
      <div class="plan__asked">
        <h3 class="sign">Good questions</h3>
        {(
          [
            ["Do I need an account?", "Not to look. To confirm a time you’ll need a name, an email and a password, so that only you can see or change your visit."],
            ["Is a time held while I decide?", "No. It is yours once the clinic confirms it. Until then somebody else can take it, and we’ll tell you plainly if they do."],
            ["How do I move or cancel?", "Open the visit under Your visits. Moving keeps your old time until the new one is saved. A cancelled visit gives its time back straight away and can’t be restored."],
            ["Will you remind me?", "No. This demonstration sends no email or messages. Add the visit to your own calendar from the pass."],
            ["Whose clock are the times on?", "The clinic’s. When you look at a particular visit, its distance from UTC is written beside it, in case you’re reading from somewhere else."],
            ["What if it’s urgent?", "Harbour Health isn’t a real clinic and can’t help with anything real. In an emergency, call your local emergency number."],
          ] as const
        ).map(([question, answer]) => (
          <details key={question} name="asked">
            <summary>{question}</summary>
            <p>{answer}</p>
          </details>
        ))}
      </div>
    </section>
  );
}

export function Home({ leaving }: { leaving: boolean }) {
  useArrival("Harbour Health");
  const { query, via } = usePlace();
  const doctors = useClinicians();
  const next = useNext(doctors.data);
  const first = firstOf(doctors.data, next.data);
  const { status } = useSession(patientSession);
  const [below, setBelow] = useState(false);
  const after = useRef<HTMLDivElement>(null);

  // Two weeks of everyone's times are only asked for by somebody who comes down to look.
  useEffect(() => {
    const seen = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        setBelow(true);
        seen.disconnect();
      },
      { rootMargin: "0px 0px -2px" },
    );
    seen.observe(after.current!);
    return () => seen.disconnect();
  }, []);
  useEffect(() => {
    const see = query.get("see");
    if (see && via !== "pop") requestAnimationFrame(() => goTo(see));
  }, [query.get("see")]);

  return (
    <main
      id="content"
      class="home"
      inert={leaving}
      aria-hidden={leaving || undefined}
      data-leaving={leaving || undefined}
    >
      <Hero doctors={doctors.data} first={first} leaving={leaving} />
      <div class="after" ref={after} hidden={leaving}>
        <Ways doctors={doctors.data} first={first} asking={below} />

        <section class="team" id="team" aria-labelledby="team-title">
          <h2 class="sign" id="team-title">
            Meet the team
          </h2>
          {doctors.data?.length ? (
            <Cast doctors={doctors.data} next={next.data} waiting={next.loading} />
          ) : doctors.error ? (
            <div class="note note--bad">
              <p>{plainly(doctors.error)} The team list will appear when it returns.</p>
              <button class="link" type="button" onClick={doctors.reload}>
                Try again
              </button>
            </div>
          ) : doctors.data ? (
            <p>Nobody is listed yet.</p>
          ) : (
            <Waiting>Finding the team</Waiting>
          )}
        </section>

        <section class="look" aria-labelledby="look-title">
          <figure class="look__wide">
            {/* The page comes in under the photograph the way water comes up a beach. */}
            <svg class="look__wave" viewBox="0 0 1440 200" preserveAspectRatio="none" aria-hidden="true">
              <path class="look__veil" d="M0 62C210 142 470 150 742 92S1240-22 1440 14V201H0Z" />
              <path d="M0 62C250 214 560 206 836 132S1266 6 1440 14V201H0Z" />
            </svg>
            <Photo name="chair" alt="An oak armchair facing an arched window, with a bent tree, a rocky point and a sail beyond the glass" width={2200} height={1375} />
          </figure>
          <div class="look__words">
            <h2 class="sign" id="look-title">
              The room faces out, <br />
              and so will you
            </h2>
            <p>
              Your clinician and your hour are settled before you set out. What is left is a
              chair, a window, and a minute to look at the water before anyone says your name.
            </p>
          </div>
          <figure class="look__desk">
            <Photo name="desk" alt="A dark clay vessel of leafy branches on a travertine desk, in low sun" width={1280} height={1600} />
            <figcaption>
              <b>At the desk</b> Your pass has the day, the hour and the name of the
              person you’re seeing. Nothing on it needs scanning.
            </figcaption>
          </figure>
          <figure class="look__book">
            <Photo name="book" alt="Two books on a small round oak table beside the chair" width={1280} height={1280} />
            <figcaption>
              <b>How long</b> Half an hour suits most first visits. If there’s more to say, ask for
              more when you book, up to two hours.
            </figcaption>
          </figure>
        </section>

        <Plan first={first} />

        <section class="last" aria-labelledby="close-title">
          <div class="last__room"><Photo name="close" alt="" width={2560} height={1440} /></div>
          <div class="last__room last__room--tall"><Photo name="closetall" alt="" width={1100} height={1700} /></div>
          <div class="last__words">
            <h2 class="sign" id="close-title">
              There’s a chair <br />
              by the window
            </h2>
            <a class="act act--big act--pale" href="/book">
              Find a time <Door />
            </a>
            <a class="link" href="/visits">
              {status === "in" ? "Open your visits" : "Been here before? See your visits"} <Arrow />
            </a>
          </div>
          <a class="last__glass" href="/observatory">
            <span class="sign">Two people ask for the same half-hour</span>
            <span>
              Watch what the clinic does about it, in the Observatory <Arrow />
            </span>
          </a>
        </section>
      </div>
      {!leaving && <Foot />}
    </main>
  );
}
