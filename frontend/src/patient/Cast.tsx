import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { Doctor, NextOpenings } from "../lib/api.ts";
import { clamp, reducedMotion } from "../lib/motion.ts";
import { wall } from "../lib/time.ts";
import { Arrow, Door, portraitOf } from "../ui/atoms.tsx";
import { Bay } from "./Ticket.tsx";
import { inksAt, sunAt } from "./bay.ts";
import { bookHref, daysIn, reviewHref, soon } from "./parts.tsx";

/**
 * The team as an index of names with one person at a time in the light. The light goes with
 * the hand and whoever is under it comes forward at once. A name is also a link to that
 * person's times: with a mouse or a key straight away, by touch on the second tap.
 */
export function Cast({
  doctors,
  next,
  waiting,
}: {
  doctors: Doctor[];
  next: NextOpenings[] | null;
  waiting: boolean;
}) {
  const [id, setId] = useState(doctors[0].id);
  const doctor = doctors.find((item) => item.id === id) ?? doctors[0];
  const cast = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const pool = useRef<HTMLElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const first = useRef(false);
  const choose = (to: number) => {
    if (to === id) return;
    const place = (which: number) => doctors.findIndex((item) => item.id === which);
    frame.current?.style.setProperty("--from", place(to) > place(id) ? "1" : "-1");
    setId(to);
  };

  // One loop moves the light and turns the portrait, and stops when both have arrived.
  const move = useRef({
    want: { y: 0, tx: 0, ty: 0 },
    now: { y: 0, tx: 0, ty: 0 },
    frame: 0,
    last: 0,
    hand: null as number | null,
  });
  const aim = (instant = false) => {
    const m = move.current;
    const row = list.current?.querySelector<HTMLElement>("[aria-current]");
    if (row) {
      const middle = row.offsetTop + row.offsetHeight / 2;
      // It leans to the hand and belongs to the name.
      m.want.y = middle + (m.hand === null ? 0 : (m.hand - middle) * 0.4);
    }
    const paint = () => {
      if (pool.current) pool.current.style.transform = `translateY(${m.now.y.toFixed(1)}px)`;
      frame.current?.style.setProperty("--tx", m.now.tx.toFixed(3));
      frame.current?.style.setProperty("--ty", m.now.ty.toFixed(3));
    };
    if (instant || reducedMotion()) {
      m.now = { ...m.want, ...(reducedMotion() ? { tx: 0, ty: 0 } : {}) };
      return paint();
    }
    if (m.frame) return;
    m.last = performance.now();
    const step = (time: number) => {
      const since = Math.min(50, time - m.last);
      m.last = time;
      const [quick, slow] = [1 - Math.exp(-since / 62), 1 - Math.exp(-since / 190)];
      m.now.y += (m.want.y - m.now.y) * quick;
      m.now.tx += (m.want.tx - m.now.tx) * slow;
      m.now.ty += (m.want.ty - m.now.ty) * slow;
      paint();
      const left =
        Math.abs(m.want.y - m.now.y) / 60 + Math.abs(m.want.tx - m.now.tx) + Math.abs(m.want.ty - m.now.ty);
      m.frame = left > 0.004 ? requestAnimationFrame(step) : 0;
    };
    m.frame = requestAnimationFrame(step);
  };
  useLayoutEffect(() => {
    const size = new ResizeObserver(() => aim(true));
    size.observe(list.current!);
    return () => {
      size.disconnect();
      cancelAnimationFrame(move.current.frame);
      move.current.frame = 0;
    };
  }, []);
  useLayoutEffect(() => aim(), [id]);

  const over = (event: PointerEvent) => {
    if (event.pointerType !== "mouse") return;
    const m = move.current;
    const edge = cast.current!.getBoundingClientRect();
    m.want.tx = clamp(((event.clientX - edge.left) / edge.width) * 2 - 1, -1, 1);
    m.want.ty = clamp(((event.clientY - edge.top) / edge.height) * 2 - 1, -1, 1);
    const names = list.current!.getBoundingClientRect();
    const y = event.clientY - names.top;
    const on = event.clientX < names.right + 24 && y >= 0 && y < names.height;
    m.hand = on ? y : null;
    if (on) {
      const at = [...list.current!.children].findIndex(
        (row) => y < (row as HTMLElement).offsetTop + (row as HTMLElement).offsetHeight,
      );
      if (doctors[at]) choose(doctors[at].id);
    }
    aim();
  };
  const away = () => {
    const m = move.current;
    m.hand = null;
    m.want.tx = m.want.ty = 0;
    aim();
  };
  const step = (event: KeyboardEvent) => {
    const by = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    if (!by) return;
    event.preventDefault();
    const at = (doctors.indexOf(doctor) + by + doctors.length) % doctors.length;
    choose(doctors[at].id);
    list.current?.querySelectorAll<HTMLElement>("a")[at]?.focus();
  };
  const slot = next?.find((item) => item.doctorId === doctor.id)?.next[0];
  return (
    <div class="cast" ref={cast} onPointerMove={over} onPointerLeave={away}>
      <div class="cast__index">
        <i class="cast__pool" ref={pool} aria-hidden="true" />
        <ul ref={list} onKeyDown={step}>
          {doctors.map((item) => (
            <li key={item.id}>
              <a
                class="sign"
                href={bookHref(item.id)}
                draggable={false}
                aria-current={item.id === doctor.id ? "true" : undefined}
                onFocus={() => choose(item.id)}
                onPointerDown={(event) => {
                  first.current = event.pointerType !== "mouse" && item.id !== id;
                }}
                onClick={(event) => {
                  if (first.current) event.preventDefault();
                  first.current = false;
                  choose(item.id);
                }}
              >
                <span>{item.fullName.replace(/^Dr /, "")}</span>
                <small>
                  {item.specialty}
                  <span class="reader">. See times</span>
                  <Arrow />
                </small>
              </a>
            </li>
          ))}
        </ul>
      </div>
      <section class="cast__person" id="cast-person" aria-label={doctor.fullName}>
        <div class="cast__frame" ref={frame}>
          {doctors.map((item) => (
            <Face
              key={item.id}
              doctor={item}
              on={item.id === doctor.id}
              hour={next?.find((one) => one.doctorId === item.id)?.next[0]?.startAt}
            />
          ))}
        </div>
        <div class="cast__about" key={doctor.id}>
          <p class="sign cast__name">{doctor.fullName}</p>
          <p>
            {doctor.specialty}, at {doctor.location}.
            {doctor.availableDays.length > 0 && ` Usually in on ${daysIn(doctor.availableDays)}.`}
          </p>
          {slot ? (
            <a class="act" href={reviewHref({ ...slot, doctorId: doctor.id })}>
              <span>
                <small>Next opening</small>
                {soon(slot, doctor.timeZone)}
              </span>
              <Door />
            </a>
          ) : (
            <p class="small">
              {waiting ? "Checking times" : next ? "No openings published yet." : "Times are on the booking page."}
            </p>
          )}
          <a class="link" href={bookHref(doctor.id)}>
            <span>
              All times<span class="reader"> with {doctor.fullName}</span>
            </span>{" "}
            <Arrow />
          </a>
        </div>
      </section>
    </div>
  );
}

function Face({ doctor, on, hour }: { doctor: Doctor; on: boolean; hour?: string }) {
  const photo = portraitOf(doctor);
  const [wanted, setWanted] = useState(on);
  useEffect(() => {
    if (on) return setWanted(true);
    // The rest arrive quietly, so the first change of person is not a wait.
    const later = setTimeout(() => setWanted(true), 1200);
    return () => clearTimeout(later);
  }, [on]);
  if (photo)
    return (
      <picture class="cast__face" data-on={on || undefined}>
        {wanted && (
          <>
            <source type="image/avif" srcset={photo.avif} />
            <img src={photo.webp} alt={on ? `Portrait of ${doctor.fullName}` : ""} decoding="async" loading="lazy" />
          </>
        )}
      </picture>
    );
  // No portrait yet: the bay as it is at the hour of this person's next opening.
  const minutes = hour ? wall(hour, doctor.timeZone).minutes : 600;
  const { x, y } = sunAt(minutes);
  return (
    <div
      class="cast__face cast__face--bay"
      data-on={on || undefined}
      style={{
        ...Object.fromEntries(Object.entries(inksAt(minutes)).map(([name, ink]) => [`--${name}`, ink])),
        "--sx": `${x}px`,
        "--sy": `${y}px`,
      }}
    >
      <Bay date={null} length={30} />
      <span>Portrait to come</span>
    </div>
  );
}
