// What the public pages share: the way in, the way round, and a person in a list.
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { api, type Doctor, type Slot } from "../lib/api.ts";
import { CLEARED_NIGHTLY } from "../lib/host.ts";
import { reducedMotion, useReducedMotion } from "../lib/motion.ts";
import { patientSession, useSession } from "../lib/session.ts";
import { addDays, shortDate, timeOf, wall } from "../lib/time.ts";
import { still } from "../room/stills.ts";
import { Arrow, Portrait, Wordmark } from "../ui/atoms.tsx";
import { useLoad } from "../ui/data.ts";

export const bookHref = (doctorId?: number) =>
  doctorId ? `/book?doctor=${doctorId}` : "/book";

export const reviewHref = (
  choice: Slot & { doctorId: number },
  extra: { any?: boolean; move?: number | null } = {},
) => {
  const query = new URLSearchParams({
    doctor: String(choice.doctorId),
    start: choice.startAt,
    end: choice.endAt,
  });
  if (extra.any) query.set("any", "1");
  if (extra.move) query.set("move", String(extra.move));
  return `/book/review?${query}`;
};

/** "Tomorrow, 8:30 am" on the clinic's calendar. */
export function soon(slot: Slot, zone: string) {
  const today = wall(Date.now(), zone).date;
  const { date } = wall(slot.startAt, zone);
  const day =
    date === today
      ? "Today"
      : date === addDays(today, 1)
        ? "Tomorrow"
        : shortDate(date);
  return `${day}, ${timeOf(slot.startAt, zone)}`;
}

export function useNext(doctors: Doctor[] | null) {
  const ids = doctors?.map((doctor) => doctor.id) ?? [];
  return useLoad(ids.length ? `next:${ids}` : null, (signal) =>
    api.next(ids, 1, 30, signal),
  );
}

/** Go to a part of this page without touching the address or the history. */
export function goTo(id: string) {
  const node = document.getElementById(id);
  if (!node) return false;
  node.scrollIntoView({
    behavior: reducedMotion() ? "auto" : "smooth",
    block: "start",
  });
  const heading = node.querySelector<HTMLElement>("h2") ?? node;
  heading.tabIndex = -1;
  heading.focus({ preventScroll: true });
  return true;
}

export type Here = "team" | "visits" | "home";
export function Nav({ current }: { current?: Here }) {
  const { status } = useSession(patientSession);
  const [open, setOpen] = useState(false);
  return (
    <nav
      class="nav"
      aria-label="Main"
      data-open={open || undefined}
      onKeyDown={(event) => event.key === "Escape" && setOpen(false)}
    >
      <button
        class="nav__menu"
        type="button"
        aria-expanded={open}
        aria-controls="nav-list"
        onClick={() => setOpen(!open)}
      >
        {open ? "Close" : "Menu"}
      </button>
      <ul id="nav-list" onClick={() => setOpen(false)}>
        <li>
          <a href="/team" aria-current={current === "team" ? "page" : undefined}>
            Our team
          </a>
        </li>
        <li>
          <a
            href="/?see=plan"
            onClick={(event) => {
              if (current === "home" && goTo("plan")) event.preventDefault();
            }}
          >
            Plan a visit
          </a>
        </li>
        <li>
          <a
            href="/visits"
            aria-current={current === "visits" ? "page" : undefined}
          >
            {status === "in" ? "Your visits" : "Sign in"}
          </a>
        </li>
      </ul>
    </nav>
  );
}

export function Foot() {
  return (
    <footer class="foot">
      <div class="foot__top">
        <Wordmark />
        <nav class="foot__ways" aria-label="More">
          <ul>
            <li>
              <a href="/book">Find a time</a>
            </li>
            <li>
              <a href="/team">Our team</a>
            </li>
            <li>
              <a href="/visits">Your visits</a>
            </li>
          </ul>
          <ul>
            <li>
              <a href="/admin">Staff desk</a>
            </li>
            <li>
              <a href="/observatory">The Observatory</a>
            </li>
          </ul>
        </nav>
      </div>
      <p class="foot__note">
        Harbour Health is a fictional clinic, built as a demonstration. The
        people, times and visits are sample data, so please don’t enter real
        health information.
        {CLEARED_NIGHTLY && " Accounts and visits made here are cleared every night."}
      </p>
    </footer>
  );
}

export function DoctorRow({
  doctor,
  next,
  waiting,
  children,
}: {
  doctor: Doctor;
  next?: { next: Slot[]; hoursPublished: boolean };
  waiting: boolean;
  children?: ComponentChildren;
}) {
  const slot = next?.next[0];
  return (
    <li>
      <a class="row" href={bookHref(doctor.id)}>
        <Portrait doctor={doctor} />
        <span class="row__who">
          <span class="sign sign--name">{doctor.fullName}</span>
          <span class="small">
            {doctor.specialty}
            <span class="row__place"> · {doctor.location}</span>
          </span>
        </span>
        <span class="row__next">
          {slot ? (
            <>
              <span class="small">Next opening</span>
              <span class="time">{soon(slot, doctor.timeZone)}</span>
            </>
          ) : (
            <span class="small">
              {waiting
                ? "Checking times"
                : next
                  ? "No openings yet"
                  : "See times"}
            </span>
          )}
        </span>
        <Arrow />
      </a>
      {children}
    </li>
  );
}

/**
 * One of the photographs, never asked for until it is nearly in sight. Then it can be looked
 * into: it follows the pointer, or the page going by, and its water and leaves move.
 * With less motion, less data or no graphics it stays the photograph it was.
 */
export function Photo({
  name,
  alt,
  width,
  height,
}: {
  name: string;
  alt: string;
  width: number;
  height: number;
}) {
  const frame = useRef<HTMLPictureElement>(null);
  const calm = useReducedMotion();
  useEffect(() => {
    const node = frame.current!;
    const shot = name.replace(/-in$/, "");
    const facts = still(`${shot.replace(/^\w+-tall$/, "early-tall")}-facts`);
    if (calm || !facts || (navigator as { connection?: { saveData?: boolean } }).connection?.saveData)
      return;
    let stop: (() => void) | null = null;
    let [near, turn] = [false, 0];
    let again: ReturnType<typeof setTimeout> | undefined;
    const start = (tries: number) => {
      const mine = (turn += 1);
      // Something went wrong on the way: a lost request, or graphics taken back by the computer.
      const retry = () => {
        if (mine !== turn) return;
        stop = null;
        if (near && tries) again = setTimeout(() => near && start(tries - 1), 1200);
      };
      void import("../room/relief.ts")
        .then(({ relief }) => {
          const image = node.querySelector("img")!;
          const type = image.currentSrc.includes(".webp") ? "webp" : "avif";
          return relief(image, shot, still(`${shot}-layers`, type), facts, retry);
        })
        .then((made) => (mine === turn && near ? (stop = made) : made?.()))
        .catch(retry);
    };
    const end = () => {
      near = false;
      turn += 1;
      clearTimeout(again);
      stop?.();
      stop = null;
    };
    // Made ready a screen away and kept while the visitor is anywhere about, so scrolling back
    // finds it already awake. It rests whenever it can't be seen.
    const coming = new IntersectionObserver(
      (entries) => {
        // A busy page is told several things at once. Only the last of them is still so.
        if (!entries.at(-1)!.isIntersecting || near) return;
        near = true;
        start(2);
      },
      { rootMargin: "90% 0px" },
    );
    const leaving = new IntersectionObserver(
      (entries) => !entries.at(-1)!.isIntersecting && near && end(),
      { rootMargin: "200% 0px" },
    );
    coming.observe(node);
    leaving.observe(node);
    return () => {
      coming.disconnect();
      leaving.disconnect();
      end();
    };
  }, [name, calm]);
  return (
    <picture class="photo" ref={frame}>
      <source type="image/avif" srcset={still(name, "avif")} />
      <img src={still(name)} alt={alt} width={width} height={height} loading="lazy" decoding="async" />
    </picture>
  );
}

const ORDER = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
/** "Monday to Friday", or "Monday, Wednesday and Thursday". */
export function daysIn(days: string[]) {
  const at = ORDER.map((day, k) => (days.includes(day) ? k : -1)).filter((k) => k >= 0);
  if (!at.length) return "";
  if (at.length > 2 && at.at(-1)! - at[0] === at.length - 1)
    return `${ORDER[at[0]]} to ${ORDER[at.at(-1)!]}`;
  const names = at.map((k) => ORDER[k]);
  return names.length < 2 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}
