import "./styles/base.css";
import { render, type ComponentType } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { isNarrow } from "./lib/motion.ts";
import {
  interceptLinks,
  savedScroll,
  usePlace,
  type Place,
} from "./lib/router.ts";
import { stage } from "./room/stage.ts";
import { Waiting } from "./ui/atoms.tsx";

type Screen =
  | "home"
  | "book"
  | "team"
  | "visits"
  | "admin"
  | "observatory"
  | "lost";
const screenOf = (path: string): Screen =>
  path === "/"
    ? "home"
    : path === "/book" || path === "/book/review"
      ? "book"
      : path === "/team"
        ? "team"
        : path === "/visits" || /^\/visits\/\d+$/.test(path)
          ? "visits"
          : path === "/admin" || path.startsWith("/admin/")
            ? "admin"
            : path === "/observatory"
              ? "observatory"
              : "lost";

type Front = typeof import("./front.ts");
let front: Front | null = null;
let sent: Promise<Front> | null = null;
export const sendForFront = () =>
  (sent ??= import("./front.ts").then(
    (parts) => (front = parts),
    (error) => {
      sent = null;
      throw error;
    },
  ));

export function open(parts: Front | null = null) {
  front = parts;
  document.addEventListener("click", interceptLinks);
  render(<App />, document.getElementById("app")!);
}

const loaders = {
  book: () => import("./patient/Book.tsx"),
  team: () => import("./patient/Team.tsx"),
  visits: () => import("./patient/Visits.tsx"),
  admin: () => import("./staff/Staff.tsx"),
  observatory: () => import("./observatory/Observatory.tsx"),
  lost: () => import("./patient/Lost.tsx"),
};
type Lazy = keyof typeof loaders;
const ready: Partial<Record<Lazy, ComponentType>> = {};

/** A route's code, fetched when it is first needed and kept after that. */
function Route({ name }: { name: Lazy }) {
  const [, seen] = useState(0);
  const [failed, setFailed] = useState(false);
  const Page = ready[name];
  useEffect(() => {
    if (Page || failed) return;
    // It may have arrived since this was drawn, so ask again rather than assume it shows.
    let gone = false;
    loaders[name]().then(
      (module) => {
        ready[name] = module.default as ComponentType;
        if (!gone) seen((value) => value + 1);
      },
      () => !gone && setFailed(true),
    );
    return () => {
      gone = true;
    };
  }, [name, failed]);
  if (Page) return <Page />;
  return (
    <main id="content" class={`arriving arriving--${name}`}>
      {failed ? (
        <div class="note note--bad" role="alert">
          <strong>This page didn’t load.</strong>
          <button class="link" type="button" onClick={() => setFailed(false)}>
            Try again
          </button>
        </div>
      ) : (
        <Waiting>One moment</Waiting>
      )}
    </main>
  );
}

function App() {
  const place = usePlace();
  const screen = screenOf(place.path);
  const inRoom = screen === "home" || screen === "book";
  // The clinic stays on screen, inert, until the booking has fully arrived, and the
  // other way round. Only one of the two can ever be used.
  const [leaving, setLeaving] = useState<"home" | "book" | null>(null);
  const before = useRef<{ screen: Screen; key: number }>({
    screen,
    key: place.key,
  });

  if (before.current.screen !== screen) {
    const from = before.current.screen;
    before.current = { screen, key: place.key };
    const journey =
      (from === "home" && screen === "book") ||
      (from === "book" && screen === "home");
    const near = scrollY < innerHeight * 0.3;
    if (journey && near) setLeaving(from as "home" | "book");
    else if (leaving) setLeaving(null);
  }

  useLayoutEffect(() => {
    if (!inRoom) return;
    const to = screen === "book" ? 1 : 0;
    const first = place.via === "load";
    stage.go(to, !first && leaving !== null, () => setLeaving(null));
  }, [screen]);

  useScroll(place, leaving !== null);
  useWarm(screen);
  // Coming to the room from the desk or a deep link: its code arrives behind the page.
  const [, arrived] = useState(false);
  const furnished = front !== null;
  useEffect(() => {
    // Judged by what was drawn: the code can land between the drawing and this moment.
    if (inRoom && !furnished)
      sendForFront().then(
        () => arrived(true),
        () => {},
      );
  }, [inRoom]);

  return (
    <>
      <a class="skip" href="#content" onClick={skip}>
        Skip to the content
      </a>
      {inRoom && (
        <div class="stage" data-scene={screen}>
          {front && <front.Room />}
        </div>
      )}
      {(screen === "home" || leaving === "home") &&
        (front ? (
          <front.Home leaving={screen !== "home"} />
        ) : (
          <main id="content" class="arriving">
            <Waiting>One moment</Waiting>
          </main>
        ))}
      {(screen === "book" || leaving === "book") && (
        <div
          class="over"
          inert={screen !== "book"}
          aria-hidden={screen !== "book" || undefined}
          data-leaving={screen !== "book" || undefined}
        >
          <Route name="book" />
        </div>
      )}
      {!inRoom && <Route key={screen} name={screen as Lazy} />}
    </>
  );
}

function skip(event: MouseEvent) {
  event.preventDefault();
  const heading =
    document.querySelector<HTMLElement>("main:not([inert]) [data-arrive]") ??
    document.querySelector<HTMLElement>("main:not([inert])");
  heading?.setAttribute("tabindex", "-1");
  heading?.focus();
}

/** New places start at the top; going back returns to where the person was. */
function useScroll(place: Place, travelling: boolean) {
  useLayoutEffect(() => {
    if (place.via === "load" || place.via === "replace") return;
    if (place.via === "push" || travelling) return scrollTo(0, 0);
    const top = savedScroll(place.key);
    scrollTo(0, top);
    // Lists fill in after the first paint, so ask once more when they have.
    const again = setTimeout(
      () => Math.abs(scrollY - top) > 4 && scrollY < 4 && scrollTo(0, top),
      350,
    );
    return () => clearTimeout(again);
  }, [place.key, place.path]);
}

/** Fetch the booking's code while the visitor is still enjoying the room. */
function useWarm(screen: Screen) {
  useEffect(() => {
    // The pass must be readable the moment a visit is confirmed.
    if (screen === "book")
      void loaders
        .visits()
        .then((module) => (ready.visits = module.default as ComponentType));
    if (screen !== "home") return;
    const warm = () => {
      void loaders
        .book()
        .then((module) => (ready.book = module.default as ComponentType));
    };
    const asked = new Set<string>();
    const reach = (event: Event) => {
      const link = (event.target as Element).closest?.<HTMLAnchorElement>(
        'a[href^="/book"]',
      );
      if (!link || asked.has(link.href)) return;
      asked.add(link.href);
      void loaders.book().then((module) => module.warmOffer(link.href));
    };
    const signs = ["pointerover", "pointerdown", "focusin"];
    signs.forEach((sign) => addEventListener(sign, reach, { passive: true }));
    const timer = setTimeout(warm, isNarrow() ? 2200 : 1400);
    addEventListener("pointerdown", warm, { once: true });
    return () => {
      clearTimeout(timer);
      removeEventListener("pointerdown", warm);
      signs.forEach((sign) => removeEventListener(sign, reach));
    };
  }, [screen]);
}
