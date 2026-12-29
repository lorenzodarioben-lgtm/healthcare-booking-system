import type { Visit } from "../lib/api.ts";

// The visit the service has just acknowledged, so its pass can be read at once. It is
// kept in memory only: names never go into the address bar or the browser's history.
let latest: Visit | null = null;
export const remember = (visit: Visit | null) => void (latest = visit);
export const remembered = (id: number) => (latest?.id === id ? latest : null);
