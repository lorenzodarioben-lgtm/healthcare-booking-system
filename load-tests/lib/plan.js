// Pure helpers shared by the k6 script and its Node unit tests. Nothing here
// performs I/O, so the safety rules can be tested without running a load test.

export const LIMITS = {
  maxVus: 50,
  maxDurationSeconds: 300,
  defaultVus: 5,
  defaultDurationSeconds: 30,
};

const LOCAL_HOSTS = new Set([
  "localhost",
  "127.0.0.1",
  "::1",
  "[::1]",
  "0.0.0.0",
]);

function hostOf(url) {
  // The bracketed IPv6 form must be tried first, or the leading "[" is taken as a host.
  const match = /^https?:\/\/(\[[^\]]+\]|[^/:?#]+)(?::(\d+))?/i.exec(
    String(url).trim(),
  );
  return match
    ? { host: match[1].toLowerCase(), port: match[2] || null }
    : null;
}

// There is no default target. A load test must be pointed somewhere deliberately,
// and anything that is not loopback needs an explicit acknowledgement, so a stray
// run cannot generate traffic against a shared or public deployment.
export function resolveTarget(env = {}) {
  const raw = env.BASE_URL;
  if (!raw)
    throw new Error(
      "BASE_URL is required. Example: k6 run -e BASE_URL=http://localhost:30007 load-tests/booking-load.js",
    );
  const parsed = hostOf(raw);
  if (!parsed)
    throw new Error("BASE_URL must be an absolute http:// or https:// URL");
  const local = LOCAL_HOSTS.has(parsed.host);
  if (!local && env.ALLOW_NON_LOCAL !== "true") {
    throw new Error(
      `Refusing to load test ${parsed.host}: only loopback targets run by default. Set -e ALLOW_NON_LOCAL=true if you own this environment and it is not production.`,
    );
  }
  return {
    baseUrl: String(raw).trim().replace(/\/+$/, ""),
    host: parsed.host,
    local,
  };
}

function bounded(value, fallback, max, label) {
  if (value === undefined || value === "") return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1)
    throw new Error(`${label} must be a positive whole number`);
  if (parsed > max)
    throw new Error(
      `${label} is capped at ${max} for this project; ${parsed} was requested`,
    );
  return parsed;
}

export function resolveLoad(env = {}) {
  return {
    vus: bounded(env.VUS, LIMITS.defaultVus, LIMITS.maxVus, "VUS"),
    durationSeconds: bounded(
      env.DURATION_SECONDS,
      LIMITS.defaultDurationSeconds,
      LIMITS.maxDurationSeconds,
      "DURATION_SECONDS",
    ),
    booking: env.BOOKING !== "false",
  };
}

const WINDOW_DAYS = 42;
const MAX_WINDOWS = 12;

function plusDays(date, days) {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86400000)
    .toISOString()
    .slice(0, 10);
}

// The date ranges to ask the API for free times in, starting a week from its own
// `today`. Each is as long as one request may be, and none share a day.
export function openingWindows(today) {
  return Array.from({ length: MAX_WINDOWS }, (_unused, index) => {
    const from = plusDays(today, 7 + index * WINDOW_DAYS);
    return { from, to: plusDays(from, WINDOW_DAYS - 1) };
  });
}

export const VISIT_MINUTES = 15;

// The start of every free time in one response. A visit as long as the spacing between
// starts means that no two of them overlap.
export function openStarts(openings) {
  return openings.days.flatMap((day) => day.slots.map((slot) => slot.startAt));
}

// Every iteration of the whole run has its own number, so no two of them ask for the
// same time. The times come from the API, which knows the clinician's hours, clock and
// existing visits, so a rerun is not given what an earlier run booked.
export function bookingSlot(iteration, starts) {
  const startAt = starts[iteration];
  if (!startAt) return null;
  return {
    startAt,
    endAt: new Date(Date.parse(startAt) + VISIT_MINUTES * 60000).toISOString(),
  };
}

// One time per virtual user and second is more than this workload has ever used.
export function slotsNeeded(load) {
  return load.booking ? load.vus * load.durationSeconds : 0;
}
