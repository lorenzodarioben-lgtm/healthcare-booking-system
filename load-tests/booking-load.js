// Bounded load test for the appointment API.
//
//   k6 run -e BASE_URL=http://localhost:30007 load-tests/booking-load.js
//
// There is no default target and non-loopback hosts require -e ALLOW_NON_LOCAL=true.
// Virtual users and duration are capped. See load-tests/README.md for how to read the
// output and what the thresholds mean.
import http from "k6/http";
import { check, group } from "k6";
import exec from "k6/execution";
import { Counter, Rate } from "k6/metrics";
import {
  VISIT_MINUTES,
  bookingSlot,
  openStarts,
  openingWindows,
  resolveLoad,
  resolveTarget,
  slotsNeeded,
} from "./lib/plan.js";

const target = resolveTarget(__ENV);
const load = resolveLoad(__ENV);

const bookingConflicts = new Counter("booking_conflicts");
const bookingSuccess = new Rate("booking_success");

export const options = {
  vus: load.vus,
  duration: `${load.durationSeconds}s`,
  // A run that breaches any of these exits non-zero, so the workflow fails loudly
  // rather than producing a report nobody reads.
  //
  // The correctness thresholds are strict: no request may fail, and a booking that
  // was given a slot of its own must succeed.
  //
  // The latency ceilings are regression guards, not performance targets. They are set
  // with headroom over what the local Compose stack actually produces, which is a
  // container limited to 0.5 CPU sharing a developer machine. Login is bcrypt-bound
  // by design and is expected to be the slowest read path. Do not read these numbers
  // as a claim about how the service performs on real hardware; see
  // load-tests/README.md.
  thresholds: {
    http_req_failed: ["rate<0.01"],
    checks: ["rate>0.99"],
    booking_success: ["rate>0.99"],
    "http_req_duration{endpoint:live}": ["p(95)<500"],
    "http_req_duration{endpoint:ready}": ["p(95)<750"],
    "http_req_duration{endpoint:doctors}": ["p(95)<1000"],
    "http_req_duration{endpoint:availability}": ["p(95)<1000"],
    "http_req_duration{endpoint:login}": ["p(95)<3000"],
    "http_req_duration{endpoint:booking}": ["p(95)<4000"],
  },
};

const json = (token) => ({
  headers: {
    "Content-Type": "application/json",
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  },
});

// Free times for the whole run, as the API publishes them.
function freeStarts(clinicianId) {
  const ask = (query) => {
    const response = http.get(
      `${target.baseUrl}/doctors/${clinicianId}/openings?duration=${VISIT_MINUTES}${query}`,
      { tags: { endpoint: "openings" } },
    );
    if (response.status !== 200)
      throw new Error(`Could not read free times (status ${response.status}).`);
    return response.json();
  };
  const starts = [];
  for (const { from, to } of openingWindows(ask("").today)) {
    if (starts.length >= slotsNeeded(load)) break;
    starts.push(...openStarts(ask(`&from=${from}&to=${to}`)));
  }
  return starts;
}

// Registers one disposable patient account and picks a clinician with published
// availability. Runs once, before any load is applied.
export function setup() {
  const health = http.get(`${target.baseUrl}/ready`, {
    tags: { endpoint: "ready" },
  });
  if (health.status !== 200)
    throw new Error(
      `The API at ${target.baseUrl} is not ready (status ${health.status}). Start the stack before load testing.`,
    );

  const email = `loadtest-${Date.now()}-${Math.floor(Math.random() * 100000)}@example.test`;
  const password = `load-test-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
  const registration = http.post(
    `${target.baseUrl}/auth/register`,
    JSON.stringify({
      fullName: "Load Test Patient",
      email,
      password,
      phone: "",
      dateOfBirth: "1990-01-01",
    }),
    { ...json(), tags: { endpoint: "register" } },
  );
  if (registration.status !== 201)
    throw new Error(
      `Could not create a test account (status ${registration.status}). Authentication must be enabled on the target.`,
    );

  const doctors = http.get(
    `${target.baseUrl}/doctors?pageSize=20&sort=nameAsc`,
    { tags: { endpoint: "doctors" } },
  );
  const listed = doctors.json();
  if (!Array.isArray(listed) || listed.length === 0)
    throw new Error(
      "The target has no clinicians. Seed the database before load testing.",
    );

  let clinician = null;
  for (const candidate of listed) {
    const slots = http
      .get(`${target.baseUrl}/doctors/${candidate.id}/availability`, {
        tags: { endpoint: "availability" },
      })
      .json();
    if (Array.isArray(slots) && slots.length > 0) {
      clinician = candidate;
      break;
    }
  }
  const starts = load.booking && clinician ? freeStarts(clinician.id) : [];
  if (load.booking && starts.length === 0)
    throw new Error(
      "No clinician has a free time to book. Publish availability, or set BOOKING=false.",
    );

  return {
    email,
    password,
    token: registration.json("token"),
    clinicianId: clinician ? clinician.id : null,
    specialty: clinician ? clinician.specialty : null,
    starts,
  };
}

export default function scenario(data) {
  group("probes", () => {
    const live = http.get(`${target.baseUrl}/live`, {
      tags: { endpoint: "live" },
    });
    check(live, { "live returns 200": (response) => response.status === 200 });
    const ready = http.get(`${target.baseUrl}/ready`, {
      tags: { endpoint: "ready" },
    });
    check(ready, {
      "ready reports the database": (response) =>
        response.status === 200 && response.json("database") === "connected",
    });
  });

  group("directory", () => {
    const doctors = http.get(
      `${target.baseUrl}/doctors?pageSize=20&sort=nameAsc`,
      { tags: { endpoint: "doctors" } },
    );
    check(doctors, {
      "clinician list returns 200": (response) => response.status === 200,
      "clinician list is paginated": (response) =>
        response.headers["X-Pagination"] !== undefined,
    });
    if (data.clinicianId) {
      const availability = http.get(
        `${target.baseUrl}/doctors/${data.clinicianId}/availability`,
        { tags: { endpoint: "availability" } },
      );
      check(availability, {
        "availability returns 200": (response) => response.status === 200,
      });
    }
  });

  group("authentication", () => {
    const login = http.post(
      `${target.baseUrl}/auth/login`,
      JSON.stringify({ email: data.email, password: data.password }),
      { ...json(), tags: { endpoint: "login" } },
    );
    check(login, {
      "login returns a token": (response) =>
        response.status === 200 && typeof response.json("token") === "string",
    });
  });

  if (!load.booking) return;

  group("booking", () => {
    // Each iteration owns a distinct slot, so a conflict here is a real defect rather
    // than the load test competing with itself.
    const slot = bookingSlot(exec.scenario.iterationInTest, data.starts);
    if (!slot) return;
    const booking = http.post(
      `${target.baseUrl}/appointments`,
      JSON.stringify({
        patientName: "Load Test Patient",
        specialist: data.specialty,
        date: slot.startAt,
        doctorId: data.clinicianId,
        startAt: slot.startAt,
        endAt: slot.endAt,
        status: "Booked",
        notes: "",
      }),
      { ...json(data.token), tags: { endpoint: "booking" } },
    );
    if (booking.status === 409) bookingConflicts.add(1);
    bookingSuccess.add(booking.status === 201);
    check(booking, {
      "booking returns 201": (response) => response.status === 201,
    });
  });
}

export function teardown() {
  console.log(
    `Finished against ${target.baseUrl} with ${load.vus} VUs for ${load.durationSeconds}s (booking ${load.booking ? "enabled" : "disabled"}).`,
  );
  console.log(
    "Booked appointments are left in the target database. Reset it with: docker compose down -v",
  );
}
