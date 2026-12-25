import { ApiError, type ApiResult } from "./api";
import { CLINIC_ZONE, addDays, daysBetween, instantOf, today, wallClock, weekday } from "./time";
import type { Account, AuditEvent, Clinician, NextOpenings, Opening, Openings, OpeningsDay, Pagination, Patient, Visit, WeeklyWindow } from "./types";

const STORAGE_KEY = "harbour.demo.state.v1";
const CADENCE_MINUTES = 15;
const NEXT_HORIZON_DAYS = 42;
const MINUTE = 60_000;

export const DEMO_CREDENTIALS = {
  patient: {
    email: "amelia.shaw@example.test",
    password: "harbour-demo-patient",
    fullName: "Amelia Shaw"
  },
  admin: {
    email: "ops.demo@harbourhealth.example.test",
    password: "harbour-demo-staff"
  }
} as const;

interface DemoAccount {
  id: number;
  email: string;
  password: string;
  role: Account["role"];
  patientId: number | null;
  fullName: string | null;
}

interface IdempotencyRecord {
  scope: string;
  fingerprint: string;
  visit: Visit;
}

interface DemoState {
  version: 1;
  seededDate: string;
  doctors: Clinician[];
  availability: Record<number, WeeklyWindow[]>;
  patients: Patient[];
  accounts: DemoAccount[];
  appointments: Visit[];
  auditEvents: AuditEvent[];
  idempotency: Record<string, IdempotencyRecord>;
  revokedTokens: string[];
  nextIds: { doctor: number; patient: number; account: number; appointment: number; audit: number };
}

const WEEKDAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;

const weekly = (days: number[], ...windows: [string, string][]): WeeklyWindow[] =>
  days.flatMap((dayOfWeek) => windows.map(([startTime, endTime]) => ({ dayOfWeek, startTime, endTime })));

const SEED_DOCTORS: { key: string; doctor: Omit<Clinician, "id">; windows: WeeklyWindow[] }[] = [
  {
    key: "mei-chen",
    doctor: {
      fullName: "Dr Mei Chen",
      specialty: "General Practice",
      location: "Harbour Clinic",
      availableDays: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"],
      timeZone: CLINIC_ZONE,
      notes: "Demo clinician record"
    },
    windows: weekly([1, 2, 3, 4, 5], ["08:30", "12:30"], ["13:00", "17:00"])
  },
  {
    key: "sam-ellis",
    doctor: {
      fullName: "Dr Sam Ellis",
      specialty: "Skin Health",
      location: "Harbour Clinic",
      availableDays: ["Monday", "Wednesday", "Thursday"],
      timeZone: CLINIC_ZONE,
      notes: "Demo clinician record"
    },
    windows: weekly([1, 3, 4], ["09:00", "12:00"], ["13:00", "17:30"])
  },
  {
    key: "ava-patel",
    doctor: {
      fullName: "Dr Ava Patel",
      specialty: "Women's Health",
      location: "Harbour Clinic",
      availableDays: ["Tuesday", "Thursday", "Friday", "Saturday"],
      timeZone: CLINIC_ZONE,
      notes: "Demo clinician record"
    },
    windows: [...weekly([2, 4, 5], ["10:00", "13:30"], ["14:00", "18:30"]), ...weekly([6], ["09:00", "12:30"])]
  },
  {
    key: "ruth-wong",
    doctor: {
      fullName: "Dr Ruth Wong",
      specialty: "Cardiology",
      location: "Harbour Clinic",
      availableDays: ["Monday", "Wednesday", "Friday"],
      timeZone: CLINIC_ZONE,
      notes: "Demo clinician record"
    },
    windows: weekly([1, 3, 5], ["09:00", "13:00"])
  },
  {
    key: "daniel-ortiz",
    doctor: {
      fullName: "Dr Daniel Ortiz",
      specialty: "General Practice",
      location: "Central Clinic",
      availableDays: ["Monday", "Tuesday", "Thursday"],
      timeZone: CLINIC_ZONE,
      notes: "Demo clinician record"
    },
    windows: weekly([1, 2, 4], ["08:00", "12:00"], ["16:00", "20:30"])
  },
  {
    key: "sofia-malik",
    doctor: {
      fullName: "Dr Sofia Malik",
      specialty: "Dermatology",
      location: "Riverside Clinic",
      availableDays: ["Tuesday", "Wednesday", "Friday"],
      timeZone: CLINIC_ZONE,
      notes: "Demo clinician record"
    },
    windows: weekly([2, 3, 5], ["12:00", "18:00"])
  }
];

const SEED_PATIENTS: Omit<Patient, "id">[] = [
  { fullName: "Amelia Shaw", email: "amelia.shaw@example.test", phone: "+61 400 000 001", dateOfBirth: "1987-04-12", notes: "Demo patient record" },
  { fullName: "Noah Patel", email: "noah.patel@example.test", phone: "+61 400 000 002", dateOfBirth: "1992-10-03", notes: "Demo patient record" },
  { fullName: "Jamie Clarke", email: "jamie.clarke@example.test", phone: "+61 400 000 101", dateOfBirth: "1988-05-12", notes: "Synthetic demo patient" },
  { fullName: "Riley Singh", email: "riley.singh@example.test", phone: "+61 400 000 102", dateOfBirth: "1991-09-23", notes: "Synthetic demo patient" },
  { fullName: "Emma Reid", email: "emma.reid@example.test", phone: "+61 400 000 103", dateOfBirth: "1985-11-04", notes: "Synthetic demo patient" },
  { fullName: "Jordan Miles", email: "jordan.miles@example.test", phone: "+61 400 000 104", dateOfBirth: "1994-02-19", notes: "Synthetic demo patient" },
  { fullName: "Casey Nguyen", email: "casey.nguyen@example.test", phone: "+61 400 000 105", dateOfBirth: "1990-07-30", notes: "Synthetic demo patient" },
  { fullName: "Priya Raman", email: "priya.raman@example.test", phone: "+61 400 000 106", dateOfBirth: "1983-03-14", notes: "Synthetic demo patient" },
  { fullName: "Tom Whitlock", email: "tom.whitlock@example.test", phone: "+61 400 000 107", dateOfBirth: "1979-12-08", notes: "Synthetic demo patient" },
  { fullName: "Anneliese Featherstonehaugh-Oyelaran", email: "anneliese.fo@example.test", phone: "+61 400 000 108", dateOfBirth: "1993-06-27", notes: "Long surname layout check" }
];

// Dr Mei Chen's 4:30 pm is deliberately kept open for visitors to book.
const DEMO_PATTERNS: Record<string, [string, number][]> = {
  "mei-chen": [["09:00", 30], ["09:45", 15], ["10:30", 45], ["11:45", 30], ["13:30", 15], ["14:30", 30], ["15:15", 30]],
  "sam-ellis": [["09:30", 60], ["11:00", 30], ["13:00", 30], ["15:30", 30], ["16:15", 45]],
  "ava-patel": [["10:15", 45], ["12:00", 30], ["14:00", 30], ["16:00", 30], ["17:30", 60]],
  "ruth-wong": [["09:00", 60], ["11:15", 45]],
  "daniel-ortiz": [["08:30", 30], ["10:00", 30], ["16:30", 45], ["18:00", 30]],
  "sofia-malik": [["12:30", 30], ["14:15", 45], ["16:00", 15]]
};

let memoryState: DemoState | null = null;

function parseMinutes(hhmm: string): number {
  return Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
}

function makeRequestId(): string {
  const bytes = new Uint8Array(6);
  if (typeof crypto !== "undefined" && crypto.getRandomValues) crypto.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  return `hb-demo-${Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")}`;
}

function fitsPublishedHours(startMs: number, endMs: number, windows: WeeklyWindow[], timeZone: string): boolean {
  if (endMs <= startMs) return false;
  const startWall = wallClock(startMs, timeZone);
  const endWall = wallClock(endMs, timeZone);
  if (startWall.date !== endWall.date && !(endWall.minutes === 0 && daysBetween(startWall.date, endWall.date) === 1)) {
    return false;
  }
  const endMinutes = endWall.date === startWall.date ? endWall.minutes : 1440;
  const day = weekday(startWall.date);
  return windows.some((w) => w.dayOfWeek === day && parseMinutes(w.startTime) <= startWall.minutes && parseMinutes(w.endTime) >= endMinutes);
}

function freeSlotsOn(
  date: string,
  {
    windows,
    busy,
    timeZone,
    durationMinutes,
    nowMs
  }: { windows: WeeklyWindow[]; busy: { startAt: string; endAt: string }[]; timeZone: string; durationMinutes: number; nowMs: number }
): { date: string; published: boolean; slots: Opening[] } {
  const day = weekday(date);
  const dayWindows = windows.filter((w) => w.dayOfWeek === day);
  if (dayWindows.length === 0) return { date, published: false, slots: [] };

  const slots: Opening[] = [];
  const seen = new Set<string>();
  for (const w of dayWindows) {
    const startMin = parseMinutes(w.startTime);
    const endMin = parseMinutes(w.endTime);
    const firstTick = Math.ceil(startMin / CADENCE_MINUTES) * CADENCE_MINUTES;
    for (let m = firstTick; m + durationMinutes <= endMin; m += CADENCE_MINUTES) {
      const startIso = instantOf(date, m, timeZone);
      const startMs = Date.parse(startIso);
      const endMs = startMs + durationMinutes * MINUTE;
      if (startMs <= nowMs) continue;
      if (!fitsPublishedHours(startMs, endMs, dayWindows, timeZone)) continue;
      const endIso = new Date(endMs).toISOString();
      if (seen.has(startIso)) continue;
      const clashes = busy.some((b) => Date.parse(b.startAt) < endMs && Date.parse(b.endAt) > startMs);
      if (!clashes) {
        seen.add(startIso);
        slots.push({ startAt: startIso, endAt: endIso });
      }
    }
  }
  slots.sort((a, b) => Date.parse(a.startAt) - Date.parse(b.startAt));
  return { date, published: true, slots };
}

function buildSeedState(nowMs = Date.now()): DemoState {
  const todayStr = today(CLINIC_ZONE, nowMs);
  const doctors: Clinician[] = SEED_DOCTORS.map((entry, idx) => ({ id: idx + 1, ...entry.doctor }));
  const availability: Record<number, WeeklyWindow[]> = {};
  SEED_DOCTORS.forEach((entry, idx) => {
    availability[idx + 1] = entry.windows.map((w) => ({ ...w }));
  });

  const patients: Patient[] = SEED_PATIENTS.map((entry, idx) => ({ id: idx + 1, ...entry }));
  const accounts: DemoAccount[] = [
    {
      id: 1,
      email: DEMO_CREDENTIALS.patient.email,
      password: DEMO_CREDENTIALS.patient.password,
      role: "patient",
      patientId: 1,
      fullName: DEMO_CREDENTIALS.patient.fullName
    },
    {
      id: 2,
      email: DEMO_CREDENTIALS.admin.email,
      password: DEMO_CREDENTIALS.admin.password,
      role: "admin",
      patientId: null,
      fullName: "Harbour Operations"
    }
  ];

  const appointments: Visit[] = [];
  const rosterPatients = patients.slice(2); // Jamie Clarke .. Anneliese

  for (let dIdx = 0; dIdx < SEED_DOCTORS.length; dIdx += 1) {
    const seedDoc = SEED_DOCTORS[dIdx];
    const doc = doctors[dIdx];
    const wins = availability[doc.id];
    const pattern = DEMO_PATTERNS[seedDoc.key] ?? [];
    for (let offset = -3; offset <= 10; offset += 1) {
      const date = addDays(todayStr, offset);
      if (!wins.some((w) => w.dayOfWeek === weekday(date))) continue;
      const dayNumber = Math.round(Date.parse(`${date}T00:00:00Z`) / 86_400_000);
      const picked = pattern.filter((_, index) => (dayNumber + index * 2) % 5 !== 0);
      for (let i = 0; i < picked.length; i += 1) {
        const [time, minutes] = picked[i];
        const startIso = instantOf(date, parseMinutes(time), doc.timeZone);
        const startMs = Date.parse(startIso);
        const endMs = startMs + minutes * MINUTE;
        if (!fitsPublishedHours(startMs, endMs, wins, doc.timeZone)) continue;
        const pat = rosterPatients[(dayNumber + i * 3 + seedDoc.key.length) % rosterPatients.length];
        const status: Visit["status"] = endMs < nowMs ? (time === "11:00" ? "Cancelled" : "Completed") : "Booked";
        appointments.push({
          id: appointments.length + 1,
          patientName: pat.fullName,
          specialist: doc.specialty,
          date: startIso,
          status,
          notes: "Synthetic demo visit",
          patientId: pat.id,
          doctorId: doc.id,
          startAt: startIso,
          endAt: new Date(endMs).toISOString()
        });
      }
    }
  }

  // Give the demo patient (Amelia Shaw) one upcoming visit with Dr Ava Patel so "My visits"
  // immediately displays a live Appointment Pass ready to inspect, reschedule, or export.
  const ava = doctors.find((d) => d.fullName === "Dr Ava Patel");
  if (ava) {
    const avaWins = availability[ava.id];
    const busy = appointments
      .filter((a) => a.doctorId === ava.id && a.status !== "Cancelled" && a.startAt && a.endAt)
      .map((a) => ({ startAt: a.startAt!, endAt: a.endAt! }));
    for (let offset = 1; offset <= 7; offset += 1) {
      const candidate = freeSlotsOn(addDays(todayStr, offset), {
        windows: avaWins,
        busy,
        timeZone: ava.timeZone,
        durationMinutes: 30,
        nowMs
      });
      if (candidate.slots.length > 0) {
        const slot = candidate.slots[Math.min(2, candidate.slots.length - 1)];
        appointments.push({
          id: appointments.length + 1,
          patientName: patients[0].fullName,
          specialist: ava.specialty,
          date: slot.startAt,
          status: "Booked",
          notes: "Routine follow-up check",
          patientId: patients[0].id,
          doctorId: ava.id,
          startAt: slot.startAt,
          endAt: slot.endAt
        });
        break;
      }
    }
  }

  const auditEvents: AuditEvent[] = [
    {
      id: 1,
      occurredAt: new Date(nowMs - 45 * MINUTE).toISOString(),
      action: "availability.updated",
      result: "success",
      actor: DEMO_CREDENTIALS.admin.email,
      actorRole: "admin",
      targetType: "doctor",
      targetId: "1",
      correlationId: "hb-demo-seed-01"
    },
    {
      id: 2,
      occurredAt: new Date(nowMs - 22 * MINUTE).toISOString(),
      action: "appointment.created",
      result: "success",
      actor: DEMO_CREDENTIALS.patient.email,
      actorRole: "patient",
      targetType: "appointment",
      targetId: String(appointments.length),
      correlationId: "hb-demo-seed-02"
    },
    {
      id: 3,
      occurredAt: new Date(nowMs - 11 * MINUTE).toISOString(),
      action: "auth.login",
      result: "denied",
      actor: "unknown@example.test",
      actorRole: "anonymous",
      targetType: "session",
      targetId: null,
      correlationId: "hb-demo-seed-03"
    }
  ];

  return {
    version: 1,
    seededDate: todayStr,
    doctors,
    availability,
    patients,
    accounts,
    appointments,
    auditEvents,
    idempotency: {},
    revokedTokens: [],
    nextIds: {
      doctor: doctors.length + 1,
      patient: patients.length + 1,
      account: accounts.length + 1,
      appointment: appointments.length + 1,
      audit: auditEvents.length + 1
    }
  };
}

function loadState(nowMs = Date.now()): DemoState {
  const currentDay = today(CLINIC_ZONE, nowMs);
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as DemoState;
        if (parsed?.version === 1 && parsed.seededDate === currentDay && Array.isArray(parsed.doctors)) {
          memoryState = parsed;
          return parsed;
        }
      }
    }
  } catch {
    // Private browsing or unavailable localStorage falls back cleanly to memory.
  }
  if (memoryState && memoryState.seededDate === currentDay) return memoryState;
  const fresh = buildSeedState(nowMs);
  saveState(fresh);
  return fresh;
}

function saveState(state: DemoState) {
  memoryState = state;
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    }
  } catch {
    // Ignore quota or storage restriction errors.
  }
}

export function resetDemoState(nowMs = Date.now()) {
  memoryState = null;
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      window.localStorage.removeItem(STORAGE_KEY);
    }
    if (typeof window !== "undefined" && window.sessionStorage) {
      window.sessionStorage.removeItem("harbour.patient.session");
      window.sessionStorage.removeItem("harbour.staff.session");
      window.sessionStorage.removeItem("harbour.booking.intent");
    }
  } catch {
    // Ignore storage restriction errors.
  }
  const fresh = buildSeedState(nowMs);
  saveState(fresh);
  return fresh;
}

function makeToken(account: DemoAccount): string {
  return `demo.${account.role}.${account.id}.${Date.now().toString(36)}`;
}

function resolveActor(state: DemoState, token: string | null): DemoAccount | null {
  if (!token || state.revokedTokens.includes(token)) return null;
  const parts = token.split(".");
  if (parts.length < 3 || parts[0] !== "demo") return null;
  const id = Number(parts[2]);
  return state.accounts.find((a) => a.id === id) ?? null;
}

function recordAudit(
  state: DemoState,
  entry: Omit<AuditEvent, "id" | "occurredAt" | "correlationId">,
  requestId: string,
  nowMs: number
) {
  state.auditEvents.unshift({
    id: state.nextIds.audit++,
    occurredAt: new Date(nowMs).toISOString(),
    correlationId: requestId,
    ...entry
  });
  if (state.auditEvents.length > 200) state.auditEvents.length = 200;
}

function paginate<T>(items: T[], pageParam: string | null, pageSizeParam: string | null): { slice: T[]; pagination: Pagination } {
  const pageSize = Math.min(100, Math.max(1, Number(pageSizeParam) || 20));
  const page = Math.max(1, Number(pageParam) || 1);
  const total = items.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const start = (page - 1) * pageSize;
  return { slice: items.slice(start, start + pageSize), pagination: { page, pageSize, total, totalPages } };
}

function isWeakPassword(password: string): boolean {
  if (password.length < 12) return true;
  if (/(.)\1{5,}/.test(password)) return true;
  const lowered = password.toLowerCase();
  return ["password1234", "123456789012", "qwertyuiopas", "letmein12345"].some((weak) => lowered.includes(weak));
}

function extractBearer(headers: Record<string, string>, token: string | null): string | null {
  const authHeader = headers.Authorization || headers.authorization;
  if (authHeader && authHeader.toLowerCase().startsWith("bearer ")) {
    return authHeader.slice(7).trim();
  }
  return token;
}

function ok<T>(data: T, requestId: string, pagination: Pagination | null = null, replayed = false): ApiResult<T> {
  return { data, pagination, requestId, replayed };
}

function fail(
  status: number,
  code: string,
  message: string,
  requestId: string,
  fields: Record<string, string> = {}
): never {
  throw new ApiError(message, { status, code, fields, requestId });
}

export async function handleDemoRequest<T>(
  rawPath: string,
  {
    method = "GET",
    body,
    headers = {},
    token = null,
    nowMs = Date.now()
  }: {
    method?: string;
    body?: unknown;
    headers?: Record<string, string>;
    token?: string | null;
    nowMs?: number;
  } = {}
): Promise<ApiResult<T>> {
  const requestId = makeRequestId();
  const state = loadState(nowMs);
  const url = new URL(rawPath, "https://harbour.demo.local");
  const path = url.pathname;
  const params = url.searchParams;
  const upperMethod = method.toUpperCase();
  const effectiveToken = extractBearer(headers, token);
  const actor = resolveActor(state, effectiveToken);

  const requireAuth = (): DemoAccount => {
    if (!actor) fail(401, "UNAUTHORIZED", "Your session has expired. Please sign in again.", requestId);
    return actor;
  };
  const requireAdmin = (): DemoAccount => {
    const user = requireAuth();
    if (user.role !== "admin") fail(403, "FORBIDDEN", "Administrator access is required for this action.", requestId);
    return user;
  };

  // Auth routes
  if (upperMethod === "POST" && path === "/auth/login") {
    const payload = (body ?? {}) as { email?: string; password?: string };
    const email = String(payload.email ?? "").trim().toLowerCase();
    const password = String(payload.password ?? "");
    const found = state.accounts.find((a) => a.email === email);
    if (!found || found.password !== password) {
      recordAudit(state, { action: "auth.login", result: "denied", actor: email || null, actorRole: "anonymous", targetType: "session", targetId: null }, requestId, nowMs);
      saveState(state);
      fail(401, "INVALID_CREDENTIALS", "Email or password did not match a demo account.", requestId);
    }
    const nextToken = makeToken(found);
    recordAudit(state, { action: "auth.login", result: "success", actor: found.email, actorRole: found.role, targetType: "session", targetId: String(found.id) }, requestId, nowMs);
    saveState(state);
    return ok({ token: nextToken, tokenType: "Bearer", expiresIn: "2h", user: { email: found.email, role: found.role } } as T, requestId);
  }

  if (upperMethod === "POST" && path === "/auth/register") {
    const payload = (body ?? {}) as { fullName?: string; email?: string; password?: string; phone?: string; dateOfBirth?: string };
    const fields: Record<string, string> = {};
    const fullName = String(payload.fullName ?? "").trim();
    const email = String(payload.email ?? "").trim().toLowerCase();
    const password = String(payload.password ?? "");
    const phone = String(payload.phone ?? "").trim();
    const dateOfBirth = String(payload.dateOfBirth ?? "").trim();
    if (fullName.length < 2) fields.fullName = "Enter your full name.";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fields.email = "Enter a valid email address.";
    if (isWeakPassword(password)) fields.password = "Use at least 12 characters without repeated runs or common passwords.";
    if (Object.keys(fields).length > 0) fail(400, "VALIDATION_ERROR", "Please check the highlighted fields.", requestId, fields);
    if (state.accounts.some((a) => a.email === email)) {
      fail(409, "EMAIL_EXISTS", "An account with that email already exists.", requestId, { email: "This email is already registered." });
    }
    const existingPatient = state.patients.find((p) => p.email === email);
    const patient: Patient = existingPatient ?? {
      id: state.nextIds.patient++,
      fullName,
      email,
      phone,
      dateOfBirth,
      notes: "Browser preview patient"
    };
    if (!existingPatient) state.patients.push(patient);
    const account: DemoAccount = {
      id: state.nextIds.account++,
      email,
      password,
      role: "patient",
      patientId: patient.id,
      fullName
    };
    state.accounts.push(account);
    const nextToken = makeToken(account);
    recordAudit(state, { action: "auth.register", result: "success", actor: email, actorRole: "patient", targetType: "patient", targetId: String(patient.id) }, requestId, nowMs);
    saveState(state);
    return ok({ token: nextToken, tokenType: "Bearer", expiresIn: "2h", user: { email, role: "patient" } } as T, requestId);
  }

  if (upperMethod === "GET" && path === "/auth/me") {
    const user = requireAuth();
    return ok<Account>({ email: user.email, role: user.role, patientId: user.patientId, fullName: user.fullName } as T as Account, requestId) as ApiResult<T>;
  }

  if (upperMethod === "POST" && path === "/auth/logout") {
    if (effectiveToken && !state.revokedTokens.includes(effectiveToken)) {
      state.revokedTokens.push(effectiveToken);
      if (actor) {
        recordAudit(state, { action: "auth.logout", result: "success", actor: actor.email, actorRole: actor.role, targetType: "session", targetId: String(actor.id) }, requestId, nowMs);
      }
      saveState(state);
    }
    return ok(undefined as T, requestId);
  }

  // Health & Stats
  if (upperMethod === "GET" && path === "/health") {
    return ok(
      {
        status: "ok",
        appName: "Harbour Health (Browser Preview)",
        environment: "browser-demo",
        database: "browser-storage",
        redis: "simulated",
        messaging: "simulated",
        outbox: { enabled: true, pending: 0, failed: 0 }
      } as T,
      requestId
    );
  }

  if (upperMethod === "GET" && path === "/stats") {
    return ok(
      {
        total: state.appointments.length,
        booked: state.appointments.filter((a) => a.status === "Booked").length,
        completed: state.appointments.filter((a) => a.status === "Completed").length,
        cancelled: state.appointments.filter((a) => a.status === "Cancelled").length
      } as T,
      requestId
    );
  }

  // Doctors
  if (upperMethod === "GET" && path === "/doctors") {
    const q = (params.get("q") ?? "").trim().toLowerCase();
    const specialty = (params.get("specialty") ?? "").trim().toLowerCase();
    const sort = params.get("sort") ?? "nameAsc";
    let items = [...state.doctors];
    if (specialty) items = items.filter((d) => d.specialty.toLowerCase() === specialty);
    if (q) items = items.filter((d) => `${d.fullName} ${d.specialty} ${d.location}`.toLowerCase().includes(q));
    items.sort((a, b) => (sort === "nameDesc" ? b.fullName.localeCompare(a.fullName) : a.fullName.localeCompare(b.fullName)));
    const { slice, pagination } = paginate(items, params.get("page"), params.get("pageSize"));
    return ok(slice as T, requestId, pagination);
  }

  if (upperMethod === "POST" && path === "/doctors") {
    const admin = requireAdmin();
    const payload = (body ?? {}) as { fullName?: string; specialty?: string; location?: string; availableDays?: string[]; notes?: string };
    const fullName = String(payload.fullName ?? "").trim();
    const specialty = String(payload.specialty ?? "").trim();
    const location = String(payload.location ?? "").trim();
    if (!fullName || !specialty || !location) fail(400, "VALIDATION_ERROR", "Full name, specialty, and location are required.", requestId);
    const created: Clinician = {
      id: state.nextIds.doctor++,
      fullName,
      specialty,
      location,
      availableDays: Array.isArray(payload.availableDays) ? payload.availableDays : [],
      timeZone: CLINIC_ZONE,
      notes: String(payload.notes ?? "").trim()
    };
    state.doctors.push(created);
    state.availability[created.id] = [];
    recordAudit(state, { action: "doctor.created", result: "success", actor: admin.email, actorRole: admin.role, targetType: "doctor", targetId: String(created.id) }, requestId, nowMs);
    saveState(state);
    return ok(created as T, requestId);
  }

  const doctorOpeningsMatch = path.match(/^\/doctors\/(\d+)\/openings$/);
  if (upperMethod === "GET" && doctorOpeningsMatch) {
    const doctorId = Number(doctorOpeningsMatch[1]);
    const doctor = state.doctors.find((d) => d.id === doctorId);
    if (!doctor) fail(404, "NOT_FOUND", "Clinician could not be found.", requestId);
    const timeZone = doctor.timeZone || CLINIC_ZONE;
    const todayStr = today(timeZone, nowMs);
    const first = params.get("from") || todayStr;
    const last = params.get("to") || addDays(first, 6);
    const duration = Math.min(180, Math.max(15, Number(params.get("duration")) || 30));
    const excludeParam = params.get("excludeAppointmentId");
    let excludeId: number | null = null;
    if (excludeParam) {
      const user = requireAuth();
      const visit = state.appointments.find((a) => a.id === Number(excludeParam));
      if (!visit || (user.role !== "admin" && Number(visit.patientId) !== Number(user.patientId))) {
        fail(404, "NOT_FOUND", "Appointment could not be found.", requestId);
      }
      if (Number(visit.doctorId) === doctorId) excludeId = visit.id;
    }
    const windows = state.availability[doctorId] ?? [];
    const busy = state.appointments
      .filter((a) => Number(a.doctorId) === doctorId && a.status !== "Cancelled" && a.id !== excludeId && a.startAt && a.endAt)
      .map((a) => ({ startAt: a.startAt!, endAt: a.endAt! }));
    const days: OpeningsDay[] = [];
    const span = Math.min(42, Math.max(0, daysBetween(first, last)));
    for (let i = 0; i <= span; i += 1) {
      const day = freeSlotsOn(addDays(first, i), { windows, busy, timeZone, durationMinutes: duration, nowMs });
      const status: OpeningsDay["status"] = day.slots.length > 0 ? "open" : !day.published ? "closed" : day.date < todayStr ? "past" : "full";
      days.push({ date: day.date, status, slots: day.slots });
    }
    const result: Openings = {
      doctorId: doctor.id,
      timeZone,
      today: todayStr,
      durationMinutes: duration,
      cadenceMinutes: CADENCE_MINUTES,
      hoursPublished: windows.length > 0,
      days
    };
    return ok(result as T, requestId);
  }

  const doctorAvailMatch = path.match(/^\/doctors\/(\d+)\/availability$/);
  if (doctorAvailMatch) {
    const doctorId = Number(doctorAvailMatch[1]);
    const doctor = state.doctors.find((d) => d.id === doctorId);
    if (!doctor) fail(404, "NOT_FOUND", "Clinician could not be found.", requestId);
    if (upperMethod === "GET") {
      return ok((state.availability[doctorId] ?? []) as T, requestId);
    }
    if (upperMethod === "PUT") {
      const admin = requireAdmin();
      const windows = (Array.isArray(body) ? body : []) as WeeklyWindow[];
      const timeZone = params.get("timeZone") || CLINIC_ZONE;
      state.availability[doctorId] = windows.map((w) => ({
        dayOfWeek: Number(w.dayOfWeek),
        startTime: String(w.startTime).slice(0, 5),
        endTime: String(w.endTime).slice(0, 5)
      }));
      doctor.timeZone = timeZone;
      const dayIndices = Array.from(new Set(state.availability[doctorId].map((w) => w.dayOfWeek))).sort((a, b) => a - b);
      doctor.availableDays = dayIndices.map((idx) => WEEKDAY_NAMES[idx]);
      recordAudit(state, { action: "availability.updated", result: "success", actor: admin.email, actorRole: admin.role, targetType: "doctor", targetId: String(doctorId) }, requestId, nowMs);
      saveState(state);
      return ok(state.availability[doctorId] as T, requestId);
    }
  }

  const singleDoctorMatch = path.match(/^\/doctors\/(\d+)$/);
  if (upperMethod === "GET" && singleDoctorMatch) {
    const doctor = state.doctors.find((d) => d.id === Number(singleDoctorMatch[1]));
    if (!doctor) fail(404, "NOT_FOUND", "Clinician could not be found.", requestId);
    return ok(doctor as T, requestId);
  }

  // Next openings across clinicians
  if (upperMethod === "GET" && path === "/openings") {
    const idsParam = (params.get("doctorIds") ?? "").split(",").map((s) => Number(s.trim())).filter((n) => Number.isInteger(n) && n > 0);
    const duration = Math.min(180, Math.max(15, Number(params.get("duration")) || 30));
    const perDoctor = Math.min(10, Math.max(1, Number(params.get("perDoctor")) || 3));
    const fromParam = params.get("from");
    const earliest = Math.max(nowMs, fromParam && !Number.isNaN(Date.parse(fromParam)) ? Date.parse(fromParam) - 1 : 0);
    const result: NextOpenings[] = idsParam
      .map((id) => state.doctors.find((d) => d.id === id))
      .filter((d): d is Clinician => Boolean(d))
      .map((doctor) => {
        const timeZone = doctor.timeZone || CLINIC_ZONE;
        const windows = state.availability[doctor.id] ?? [];
        const busy = state.appointments
          .filter((a) => Number(a.doctorId) === doctor.id && a.status !== "Cancelled" && a.startAt && a.endAt)
          .map((a) => ({ startAt: a.startAt!, endAt: a.endAt! }));
        const firstDay = wallClock(earliest, timeZone).date;
        const slots: Opening[] = [];
        for (let i = 0; windows.length > 0 && i <= NEXT_HORIZON_DAYS && slots.length < perDoctor; i += 1) {
          slots.push(...freeSlotsOn(addDays(firstDay, i), { windows, busy, timeZone, durationMinutes: duration, nowMs: earliest }).slots);
        }
        return { doctorId: doctor.id, timeZone, hoursPublished: windows.length > 0, horizonDays: NEXT_HORIZON_DAYS, next: slots.slice(0, perDoctor) };
      });
    return ok(result as T, requestId);
  }

  // Appointments
  if (upperMethod === "GET" && path === "/appointments") {
    const user = requireAuth();
    let items = [...state.appointments];
    if (user.role !== "admin") items = items.filter((a) => Number(a.patientId) === Number(user.patientId));
    const status = params.get("status");
    const doctorId = params.get("doctorId");
    const q = (params.get("q") ?? "").trim().toLowerCase();
    const from = params.get("from");
    const to = params.get("to");
    const sort = params.get("sort") ?? "scheduledAtAsc";
    if (status) items = items.filter((a) => a.status === status);
    if (doctorId) items = items.filter((a) => Number(a.doctorId) === Number(doctorId));
    if (from) items = items.filter((a) => Date.parse(a.endAt || a.date) > Date.parse(from));
    if (to) items = items.filter((a) => Date.parse(a.startAt || a.date) < Date.parse(to));
    if (q) items = items.filter((a) => `${a.patientName} ${a.specialist} ${a.notes}`.toLowerCase().includes(q));
    items.sort((a, b) => {
      const diff = Date.parse(a.startAt || a.date) - Date.parse(b.startAt || b.date);
      return sort === "scheduledAtDesc" ? -diff : diff;
    });
    const { slice, pagination } = paginate(items, params.get("page"), params.get("pageSize"));
    return ok(slice as T, requestId, pagination);
  }

  if (upperMethod === "POST" && path === "/appointments") {
    const user = requireAuth();
    const payload = (body ?? {}) as {
      patientName?: string;
      specialist?: string;
      date?: string;
      status?: Visit["status"];
      notes?: string;
      patientId?: number;
      doctorId?: number;
      startAt?: string;
      endAt?: string;
    };
    const doctorId = Number(payload.doctorId);
    const doctor = state.doctors.find((d) => d.id === doctorId);
    if (!doctor) fail(404, "NOT_FOUND", "Clinician could not be found.", requestId);
    if (!payload.startAt || !payload.endAt) fail(400, "VALIDATION_ERROR", "Start and end times are required.", requestId);
    const startMs = Date.parse(payload.startAt);
    const endMs = Date.parse(payload.endAt);
    if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs <= startMs) {
      fail(400, "VALIDATION_ERROR", "Choose a valid appointment time range.", requestId);
    }

    const idempotencyKey = headers["Idempotency-Key"] || headers["idempotency-key"];
    const fingerprint = JSON.stringify({
      doctorId,
      startAt: new Date(startMs).toISOString(),
      endAt: new Date(endMs).toISOString(),
      notes: String(payload.notes ?? "").trim(),
      patientId: user.role === "admin" ? payload.patientId ?? null : user.patientId
    });
    if (idempotencyKey) {
      const scope = `${user.email}:${idempotencyKey}`;
      const existing = state.idempotency[scope];
      if (existing) {
        if (existing.fingerprint !== fingerprint) {
          fail(409, "IDEMPOTENCY_KEY_REUSED", "This booking request changed after an earlier attempt.", requestId);
        }
        return ok(existing.visit as T, requestId, null, true);
      }
    }

    const windows = state.availability[doctorId] ?? [];
    if (!fitsPublishedHours(startMs, endMs, windows, doctor.timeZone || CLINIC_ZONE)) {
      fail(400, "DOCTOR_UNAVAILABLE", "This clinician is not available at that time.", requestId);
    }

    const clash = state.appointments.some(
      (a) =>
        a.status !== "Cancelled" &&
        Number(a.doctorId) === doctorId &&
        a.startAt &&
        a.endAt &&
        Date.parse(a.startAt) < endMs &&
        Date.parse(a.endAt) > startMs
    );
    if (clash) {
      recordAudit(state, { action: "appointment.conflict", result: "denied", actor: user.email, actorRole: user.role, targetType: "doctor", targetId: String(doctorId) }, requestId, nowMs);
      saveState(state);
      fail(409, "APPOINTMENT_CONFLICT", "The doctor already has an appointment in that time range.", requestId);
    }

    const patientId = user.role === "admin" ? (payload.patientId ?? null) : user.patientId;
    const patientRecord = patientId ? state.patients.find((p) => p.id === patientId) : null;
    const created: Visit = {
      id: state.nextIds.appointment++,
      patientName: patientRecord?.fullName || String(payload.patientName ?? user.fullName ?? user.email).trim(),
      specialist: doctor.specialty,
      date: new Date(startMs).toISOString(),
      status: "Booked",
      notes: String(payload.notes ?? "").trim(),
      patientId,
      doctorId,
      startAt: new Date(startMs).toISOString(),
      endAt: new Date(endMs).toISOString()
    };
    state.appointments.push(created);
    if (idempotencyKey) {
      state.idempotency[`${user.email}:${idempotencyKey}`] = { scope: `${user.email}:${idempotencyKey}`, fingerprint, visit: created };
    }
    recordAudit(state, { action: "appointment.created", result: "success", actor: user.email, actorRole: user.role, targetType: "appointment", targetId: String(created.id) }, requestId, nowMs);
    saveState(state);
    return ok(created as T, requestId);
  }

  const apptMatch = path.match(/^\/appointments\/(\d+)$/);
  if (apptMatch) {
    const user = requireAuth();
    const id = Number(apptMatch[1]);
    const existing = state.appointments.find((a) => a.id === id);
    if (!existing || (user.role !== "admin" && Number(existing.patientId) !== Number(user.patientId))) {
      fail(404, "NOT_FOUND", "Appointment could not be found.", requestId);
    }
    if (upperMethod === "GET") return ok(existing as T, requestId);
    if (upperMethod === "PUT") {
      if (existing.status === "Cancelled" || existing.status === "Completed") {
        fail(409, "INVALID_TRANSITION", "Completed or cancelled visits cannot be edited.", requestId);
      }
      const payload = (body ?? {}) as Partial<Visit>;
      const nextStatus = payload.status ?? existing.status;
      if (user.role !== "admin" && nextStatus === "Completed") {
        fail(403, "FORBIDDEN", "Only clinic staff can mark a visit completed.", requestId);
      }
      const nextDoctorId = Number(payload.doctorId ?? existing.doctorId);
      const nextStartAt = payload.startAt ?? existing.startAt;
      const nextEndAt = payload.endAt ?? existing.endAt;
      if (nextStatus === "Booked" && nextDoctorId && nextStartAt && nextEndAt) {
        const startMs = Date.parse(nextStartAt);
        const endMs = Date.parse(nextEndAt);
        const doctor = state.doctors.find((d) => d.id === nextDoctorId);
        if (!doctor) fail(404, "NOT_FOUND", "Clinician could not be found.", requestId);
        if (!fitsPublishedHours(startMs, endMs, state.availability[nextDoctorId] ?? [], doctor.timeZone || CLINIC_ZONE)) {
          fail(400, "DOCTOR_UNAVAILABLE", "This clinician is not available at that time.", requestId);
        }
        const clash = state.appointments.some(
          (a) =>
            a.id !== existing.id &&
            a.status !== "Cancelled" &&
            Number(a.doctorId) === nextDoctorId &&
            a.startAt &&
            a.endAt &&
            Date.parse(a.startAt) < endMs &&
            Date.parse(a.endAt) > startMs
        );
        if (clash) fail(409, "APPOINTMENT_CONFLICT", "The doctor already has an appointment in that time range.", requestId);
      }
      Object.assign(existing, {
        patientName: payload.patientName ?? existing.patientName,
        specialist: payload.specialist ?? existing.specialist,
        date: nextStartAt || payload.date || existing.date,
        status: nextStatus,
        notes: payload.notes !== undefined ? String(payload.notes).trim() : existing.notes,
        doctorId: nextDoctorId,
        startAt: nextStartAt,
        endAt: nextEndAt
      });
      const action = nextStatus === "Cancelled" ? "appointment.cancelled" : nextStatus === "Completed" ? "appointment.completed" : "appointment.updated";
      recordAudit(state, { action, result: "success", actor: user.email, actorRole: user.role, targetType: "appointment", targetId: String(existing.id) }, requestId, nowMs);
      saveState(state);
      return ok(existing as T, requestId);
    }
  }

  // Patients (admin only)
  if (upperMethod === "GET" && path === "/patients") {
    requireAdmin();
    const q = (params.get("q") ?? "").trim().toLowerCase();
    const sort = params.get("sort") ?? "nameAsc";
    let items = [...state.patients];
    if (q) items = items.filter((p) => `${p.fullName} ${p.email} ${p.phone}`.toLowerCase().includes(q));
    items.sort((a, b) => (sort === "nameDesc" ? b.fullName.localeCompare(a.fullName) : a.fullName.localeCompare(b.fullName)));
    const { slice, pagination } = paginate(items, params.get("page"), params.get("pageSize"));
    return ok(slice as T, requestId, pagination);
  }

  if (upperMethod === "POST" && path === "/patients") {
    const admin = requireAdmin();
    const payload = (body ?? {}) as Partial<Patient>;
    const fullName = String(payload.fullName ?? "").trim();
    const email = String(payload.email ?? "").trim().toLowerCase();
    if (!fullName || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      fail(400, "VALIDATION_ERROR", "Full name and a valid email address are required.", requestId);
    }
    if (state.patients.some((p) => p.email === email)) {
      fail(409, "PATIENT_EXISTS", "A patient with that email already exists.", requestId);
    }
    const created: Patient = {
      id: state.nextIds.patient++,
      fullName,
      email,
      phone: String(payload.phone ?? "").trim(),
      dateOfBirth: String(payload.dateOfBirth ?? "").trim(),
      notes: String(payload.notes ?? "").trim()
    };
    state.patients.push(created);
    recordAudit(state, { action: "patient.created", result: "success", actor: admin.email, actorRole: admin.role, targetType: "patient", targetId: String(created.id) }, requestId, nowMs);
    saveState(state);
    return ok(created as T, requestId);
  }

  // Audit events (admin only)
  if (upperMethod === "GET" && path === "/audit-events") {
    requireAdmin();
    let items = [...state.auditEvents];
    const action = params.get("action");
    const result = params.get("result");
    const actorFilter = (params.get("actor") ?? "").trim().toLowerCase();
    const targetType = params.get("targetType");
    if (action) items = items.filter((e) => e.action === action);
    if (result) items = items.filter((e) => e.result === result);
    if (actorFilter) items = items.filter((e) => (e.actor ?? "").toLowerCase().includes(actorFilter));
    if (targetType) items = items.filter((e) => e.targetType === targetType);
    const { slice, pagination } = paginate(items, params.get("page"), params.get("pageSize"));
    return ok(slice as T, requestId, pagination);
  }

  fail(404, "NOT_FOUND", `Demo endpoint not implemented: ${upperMethod} ${path}`, requestId);
}
