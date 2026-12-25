// Pure helpers shared by the k6 script and its Node unit tests. Nothing here
// performs I/O, so the safety rules can be tested without running a load test.

export const LIMITS = {
  maxVus: 50,
  maxDurationSeconds: 300,
  defaultVus: 5,
  defaultDurationSeconds: 30,
};

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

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

export function toMinutes(time) {
  const [hours, minutes] = String(time).split(":").map(Number);
  return hours * 60 + minutes;
}

function atUtcMidnight(date) {
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}

// First date at least `minDaysAhead` days out that falls on the given weekday.
export function nextOccurrence(now, dayOfWeek, minDaysAhead) {
  const start = new Date(
    atUtcMidnight(new Date(now)) + minDaysAhead * 86400000,
  );
  const shift = (dayOfWeek - start.getUTCDay() + 7) % 7;
  return new Date(start.getTime() + shift * 86400000);
}

function wallClockOffsetMs(instantMs, timeZone) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    })
      .formatToParts(new Date(instantMs))
      .map((part) => [part.type, part.value]),
  );
  const wallUtc = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour),
    Number(parts.minute),
  );
  return wallUtc - Math.floor(instantMs / 60000) * 60000;
}

function clinicInstant(dayUtcMs, minutes, timeZone = "UTC") {
  const local = dayUtcMs + minutes * 60000;
  if (!timeZone || timeZone === "UTC") return new Date(local);
  try {
    const candidates = [
      wallClockOffsetMs(local - 86400000, timeZone),
      wallClockOffsetMs(local + 86400000, timeZone),
    ]
      .map((offset) => local - offset)
      .sort((a, b) => a - b);
    const exact = candidates.find(
      (instant) => instant + wallClockOffsetMs(instant, timeZone) === local,
    );
    return new Date(exact ?? candidates[0]);
  } catch {
    return new Date(local);
  }
}

// Maps a per-iteration sequence number onto a distinct 15-minute slot inside the
// clinician's published availability, walking forward a week at a time once a day is
// full. Two virtual users therefore never request the same clinician and time, so the
// run measures the booking path instead of measuring conflict rejections.
export function bookingSlot(
  sequence,
  availability,
  now = Date.now(),
  durationMinutes = 15,
  timeZone = "UTC",
) {
  if (!availability) return null;
  const opens = toMinutes(availability.startTime);
  const closes = toMinutes(availability.endTime);
  const slotsPerDay = Math.floor((closes - opens) / durationMinutes);
  if (slotsPerDay < 1) return null;

  const weekOffset = Math.floor(sequence / slotsPerDay);
  const slotIndex = sequence % slotsPerDay;
  const day = nextOccurrence(now, availability.dayOfWeek, 7 + weekOffset * 7);
  const startAt = clinicInstant(
    day.getTime(),
    opens + slotIndex * durationMinutes,
    timeZone,
  );
  const endAt = new Date(startAt.getTime() + durationMinutes * 60000);
  return { startAt: startAt.toISOString(), endAt: endAt.toISOString() };
}

// Sequence numbers must be unique across virtual users, across iterations, and across
// runs. Without the run band a second run replays the first run's slots and every
// booking comes back 409, which measures the conflict guard instead of the booking
// path. The band is derived from the run's start minute, so consecutive runs land in
// different future weeks; runs started in the same minute share a band, and a
// long-lived local database should be reset between extended sessions.
export const RUN_BAND_SIZE = 1024;
export const RUN_BAND_COUNT = 60;

export function runBand(startedAt = Date.now()) {
  return Math.floor(startedAt / 60000) % RUN_BAND_COUNT;
}

export function sequenceFor(vu, iteration, band = 0, maxIterationsPerVu = 20) {
  return (
    band * RUN_BAND_SIZE +
    (((vu - 1) * maxIterationsPerVu + iteration) % RUN_BAND_SIZE)
  );
}
