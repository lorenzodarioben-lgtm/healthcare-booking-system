// One thing a person asked for keeps one key until the service answers it.
//
// The key and the exact body are saved together, because a lost answer is only safe to
// ask about again with the same key and the same words. Choosing anything else starts a
// new intent. Nothing private is kept: the service fills in who the visit is for.
import { api, ApiError, type NewVisit, type Visit } from "./api.ts";

export interface Intent {
  key: string;
  body: NewVisit;
  /** Sent at least once with no answer yet, so a visit may already exist. */
  unanswered: boolean;
}

const SLOT = "harbour.intent";
type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export const sameVisit = (a: NewVisit, b: NewVisit) =>
  a.doctorId === b.doctorId && a.startAt === b.startAt && a.endAt === b.endAt;

export function readIntent(store: Store = sessionStorage): Intent | null {
  try {
    return JSON.parse(store.getItem(SLOT) ?? "null");
  } catch {
    return null;
  }
}
export function saveIntent(
  intent: Intent | null,
  store: Store = sessionStorage,
) {
  try {
    if (intent) store.setItem(SLOT, JSON.stringify(intent));
    else store.removeItem(SLOT);
  } catch {
    // Without storage the intent still lives in memory for this page.
  }
}
export function intentFor(body: NewVisit, store?: Store): Intent {
  const kept = readIntent(store);
  if (kept && sameVisit(kept.body, body)) return kept;
  const fresh = { key: crypto.randomUUID(), body, unanswered: false };
  saveIntent(fresh, store);
  return fresh;
}

export type Trouble =
  | "taken" // someone else holds it
  | "hours" // the clinician's hours no longer cover it
  | "stale" // the visit changed since it was read
  | "ended" // cancelled or completed
  | "signin"
  | "unknown" // no answer: it may or may not have happened
  | "wait" // asked too often
  | "away" // the service said it is temporarily unavailable
  | "invalid"
  | "refused";

export function troubleOf(error: unknown): Trouble {
  if (!(error instanceof ApiError)) return "unknown";
  switch (error.code) {
    case "APPOINTMENT_CONFLICT":
      return "taken";
    case "DOCTOR_UNAVAILABLE":
      return "hours";
    case "APPOINTMENT_STALE":
      return "stale";
    case "APPOINTMENT_LIFECYCLE_INVALID":
      return "ended";
    case "RATE_LIMITED":
      return "wait";
    case "UNAUTHORIZED":
      return "signin";
    case "VALIDATION_ERROR":
    case "SCHEDULING_RULE_VIOLATION":
      return "invalid";
    case "DATABASE_UNAVAILABLE":
    case "SESSION_UNAVAILABLE":
      return "away";
    case "IDEMPOTENCY_REQUEST_IN_PROGRESS":
    case "INTERNAL_ERROR":
    case "NO_ANSWER":
      return "unknown";
    default:
      return error.status >= 500 ? "unknown" : "refused";
  }
}

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** Send an intent. While its first attempt is still running, ask again with the same key. */
export async function sendIntent(
  intent: Intent,
  token: string,
  {
    store,
    wait = pause,
  }: { store?: Store; wait?: (ms: number) => Promise<unknown> } = {},
): Promise<{ visit: Visit; replayed: boolean }> {
  saveIntent({ ...intent, unanswered: true }, store);
  for (let attempt = 0; ; attempt += 1) {
    try {
      const answer = await api.book(intent.body, intent.key, token);
      saveIntent(null, store);
      return answer;
    } catch (error) {
      if (
        error instanceof ApiError &&
        error.code === "IDEMPOTENCY_REQUEST_IN_PROGRESS" &&
        attempt < 5
      ) {
        await wait(1000);
        continue;
      }
      const trouble = troubleOf(error);
      // A definite refusal released the key on the service, so the next try is a new one.
      if (
        trouble === "taken" ||
        trouble === "hours" ||
        trouble === "invalid" ||
        trouble === "refused"
      )
        saveIntent(null, store);
      else if (
        trouble !== "unknown" &&
        trouble !== "away" &&
        !intent.unanswered
      )
        saveIntent({ ...intent, unanswered: false }, store);
      throw error;
    }
  }
}
