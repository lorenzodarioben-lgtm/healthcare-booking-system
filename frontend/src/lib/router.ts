import { useSyncExternalStore } from "preact/compat";
import { useEffect } from "preact/hooks";

export interface Place {
  path: string;
  query: URLSearchParams;
  state: Record<string, unknown>;
  /** How this place was reached. Transitions and scrolling depend on it. */
  via: "load" | "push" | "replace" | "pop";
  key: number;
}

const read = (via: Place["via"]): Place => {
  const state = (history.state ?? {}) as Record<string, unknown>;
  return {
    path: location.pathname.replace(/\/+$/, "") || "/",
    query: new URLSearchParams(location.search),
    state,
    via,
    key: Number(state.entry) || 0,
  };
};

let place = read("load");
let entry = place.key;
const listeners = new Set<() => void>();
const scrolls = new Map<number, number>();
if ("scrollRestoration" in history) history.scrollRestoration = "manual";

const tell = () => listeners.forEach((listener) => listener());

export function navigate(
  to: string,
  {
    replace = false,
    state = {},
  }: { replace?: boolean; state?: Record<string, unknown> } = {},
) {
  scrolls.set(place.key, scrollY);
  if (!replace) entry += 1;
  const next = { ...state, entry: replace ? place.key : entry };
  history[replace ? "replaceState" : "pushState"](next, "", to);
  place = read(replace ? "replace" : "push");
  tell();
}

addEventListener("popstate", () => {
  scrolls.set(place.key, scrollY);
  place = read("pop");
  tell();
});

/** Go back inside the site when we came from it, otherwise to a sensible parent. */
export function back(fallback: string) {
  if (place.key > 0) history.back();
  else navigate(fallback, { replace: true });
}

export const currentPlace = () => place;
export const usePlace = () =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => place,
  );

export const savedScroll = (key: number) => scrolls.get(key) ?? 0;

/** Title, and focus on the new heading after a navigation a person made. */
export function useArrival(title: string, ready = true) {
  useEffect(() => {
    document.title =
      title === "Harbour Health" ? title : `${title} · Harbour Health`;
  }, [title]);
  const at = usePlace().path;
  useEffect(() => {
    if (!ready || place.via === "load" || place.via === "replace") return;
    document
      .querySelector<HTMLElement>("main:not([inert]) [data-arrive]")
      ?.focus({ preventScroll: true });
  }, [ready, at]);
}

/** Every internal link is a real link; this makes the plain click fast. */
export function interceptLinks(event: MouseEvent) {
  if (
    event.defaultPrevented ||
    event.button ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.altKey
  )
    return;
  const link = (event.target as Element).closest?.("a");
  if (
    !link ||
    link.target ||
    link.hasAttribute("download") ||
    link.origin !== location.origin
  )
    return;
  const href = link.getAttribute("href") ?? "";
  if (href.startsWith("#") || link.pathname.startsWith("/fonts/")) return;
  event.preventDefault();
  if (link.href === location.href) return scrollTo({ top: 0 });
  navigate(link.pathname + link.search);
}
