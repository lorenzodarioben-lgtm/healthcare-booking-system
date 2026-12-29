// Helpers for the journeys. Every person here is invented for one test run.
import { randomUUID } from "node:crypto";
import { expect, type Page, type Route } from "@playwright/test";

const API = `${process.env.BASE_URL ?? "http://localhost:30080"}/api`;
export interface Person {
  fullName: string;
  email: string;
  password: string;
}
export const someone = (fullName = "Robin Sample"): Person => ({
  fullName,
  email: `journey.${randomUUID()}@example.test`,
  password: `${randomUUID()}Aa1`,
});

export async function call<T = any>(
  path: string,
  {
    method = "GET",
    body,
    token,
    key,
  }: { method?: string; body?: unknown; token?: string; key?: string } = {},
) {
  const ask = () =>
    fetch(API + path, {
      method,
      headers: {
        ...(body ? { "Content-Type": "application/json" } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(key ? { "Idempotency-Key": key } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
  let response = await ask();
  // Several people signing up at once can keep the small local service busy past its own
  // limit. Its answer for that is 503, try again. Only reads are ever asked twice.
  for (let again = 0; again < 2 && method === "GET" && response.status === 503; again += 1) {
    await new Promise((done) => setTimeout(done, 1_500));
    response = await ask();
  }
  const text = await response.text();
  return {
    status: response.status,
    headers: response.headers,
    data: (text ? JSON.parse(text) : null) as T,
  };
}
/** Everyone a test registered, so their visits can be given back when it ends. */
const here: string[] = [];
export async function tidy() {
  for (const token of here.splice(0))
    for (const visit of [(await mine(token)) ?? []].flat())
      if (visit.status === "Booked")
        await call(`/appointments/${visit.id}`, {
          method: "PUT",
          token,
          body: { version: visit.version, status: "Cancelled" },
        });
}
export async function register(person: Person) {
  const { status, data } = await call<{ token: string }>("/auth/register", {
    method: "POST",
    body: person,
  });
  expect(status).toBe(201);
  here.push(data.token);
  return data.token;
}
export async function staffToken() {
  const email = process.env.HARBOUR_STAFF_EMAIL;
  const password = process.env.HARBOUR_STAFF_PASSWORD;
  if (!email || !password)
    throw new Error(
      "Staff journeys need HARBOUR_STAFF_EMAIL and HARBOUR_STAFF_PASSWORD. Run them with npm run verify:phase2.",
    );
  const { status, data } = await call<{ token: string }>("/auth/login", {
    method: "POST",
    body: { email, password },
  });
  expect(status).toBe(200);
  return data.token;
}

interface Slot {
  startAt: string;
  endAt: string;
}
const dateIn = (days: number) =>
  new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
/** Free half-hours far enough ahead that the sample fortnight and other tests are not disturbed. */
export async function openings(doctorId = 1, worker = 0) {
  const windows = await Promise.all(
    [0, 1, 2].map(async (step) => {
      const from = 35 + (((worker + step * 3) * 21) % 250);
      const { data } = await call<{ days: { slots: Slot[] }[] }>(
        `/doctors/${doctorId}/openings?from=${dateIn(from)}&to=${dateIn(from + 20)}&duration=30`,
      );
      return data.days.map((day) => day.slots);
    }),
  );
  // Only days with nothing in them yet, so a test never lands beside an earlier one.
  const days = windows.flat();
  const most = Math.max(...days.map((slots) => slots.length));
  return days.filter((slots) => slots.length === most);
}
/** Half-hours nobody else in this run is using. */
export async function freeDay(doctorId = 1, worker = 0) {
  const days = await openings(doctorId, worker);
  expect(days.length).toBeGreaterThan(0);
  return days[Math.floor(Math.random() * days.length)];
}
export async function book(
  slot: Slot,
  token: string,
  extra: object = {},
  doctorId = 1,
) {
  const answer = await call("/appointments", {
    method: "POST",
    token,
    key: randomUUID(),
    body: {
      patientName: "Account holder",
      specialist: "Any",
      date: slot.startAt,
      doctorId,
      startAt: slot.startAt,
      endAt: slot.endAt,
      ...extra,
    },
  });
  expect(answer.status, JSON.stringify(answer.data)).toBe(201);
  return answer;
}
export const reviewPath = (slot: Slot, doctorId = 1) =>
  `/book/review?doctor=${doctorId}&start=${slot.startAt}&end=${slot.endAt}`;

/** Put an already signed-in patient or staff member into this browser. */
export const signedIn = (
  page: Page,
  token: string,
  who: "patient" | "staff" = "patient",
) =>
  page.addInitScript(
    ([slot, value]) => {
      if (!sessionStorage.getItem(`${slot}.seeded`)) {
        sessionStorage.setItem(slot, value);
        sessionStorage.setItem(`${slot}.seeded`, "1");
      }
    },
    [`harbour.${who}`, token],
  );
export const mine = async (token: string) =>
  (await call<any[]>("/appointments?pageSize=100", { token })).data;

/** Let the service do its work, then lose the answer on the way back. */
export async function loseAnswer(route: Route) {
  await route.fetch();
  await route.abort("connectionreset");
}
export const isWrite = (method: string) =>
  !["GET", "HEAD", "OPTIONS"].includes(method);
