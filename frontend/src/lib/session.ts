import { useSyncExternalStore } from "preact/compat";
import { api, ApiError, type Me } from "./api.ts";

// Patients and staff sign in separately, even in one browser tab. A token lives in
// session storage so a refresh keeps the visit in hand and closing the tab ends it.
// Which screens a person may use is always the service's decision, never this file's.

export interface Session {
  token: string;
  me: Me;
}
type State = {
  status: "checking" | "out" | "in";
  session: Session | null;
  ended: boolean;
};

function createSession(name: "patient" | "staff") {
  const slot = `harbour.${name}`;
  const listeners = new Set<() => void>();
  let state: State = { status: "out", session: null, ended: false };
  let started: Promise<void> | null = null;
  let away = false;

  const set = (next: State) => {
    state = next;
    listeners.forEach((listener) => listener());
  };
  const keep = (token: string | null) => {
    try {
      if (token) sessionStorage.setItem(slot, token);
      else sessionStorage.removeItem(slot);
    } catch {
      // Storage can be blocked. The session then lasts until the page is reloaded.
    }
  };
  const stored = () => {
    try {
      return sessionStorage.getItem(slot);
    } catch {
      return null;
    }
  };

  async function adopt(token: string) {
    const me = await api.me(token);
    const right =
      name === "staff" ? me.role === "admin" : me.role === "patient";
    if (!right) {
      void api.logout(token).catch(() => {});
      throw new ApiError(
        403,
        "WRONG_DOOR",
        "This account belongs to the other entrance",
      );
    }
    keep(token);
    set({ status: "in", session: { token, me }, ended: false });
  }

  const self = {
    name,
    get: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    /** Whether this tab remembers somebody. It says nothing about who they may be. */
    remembers: () => !away && stored() !== null,
    /** Ask the service who a remembered token belongs to. Runs once per page. */
    resume() {
      const token = stored();
      if (!token) return Promise.resolve();
      if (started) return started;
      set({ status: "checking", session: null, ended: false });
      started = adopt(token).catch((error) => {
        const refused =
          error instanceof ApiError && [401, 403].includes(error.status);
        if (refused) keep(null);
        else started = null; // The service was away. Keep the token and allow another try.
        away = !refused;
        set({ status: "out", session: null, ended: refused });
      });
      return started;
    },
    async signIn(email: string, password: string) {
      await adopt((await api.login(email, password)).token);
    },
    async register(body: {
      fullName: string;
      email: string;
      password: string;
    }) {
      await adopt((await api.register(body)).token);
    },
    async signOut() {
      const token = state.session?.token;
      keep(null);
      started = null;
      set({ status: "out", session: null, ended: false });
      if (token) await api.logout(token).catch(() => {});
    },
    /** The service answered 401: forget the token but say why. */
    expire() {
      keep(null);
      started = null;
      set({ status: "out", session: null, ended: true });
    },
  };
  return self;
}

export type SessionStore = ReturnType<typeof createSession>;
export const patientSession = createSession("patient");
export const staffSession = createSession("staff");
export const useSession = (store: SessionStore) =>
  useSyncExternalStore(store.subscribe, store.get);
