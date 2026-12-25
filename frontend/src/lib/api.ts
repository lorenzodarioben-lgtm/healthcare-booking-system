import type { Account, AuditEvent, Clinician, NextOpenings, Openings, Pagination, Patient, Visit, WeeklyWindow } from "./types";
import { handleDemoRequest } from "./demo-api";

export const IS_DEMO_MODE = import.meta.env.VITE_DEMO_MODE === "true";

export class ApiError extends Error {
  status: number;
  code: string;
  fields: Record<string, string>;
  requestId: string | null;

  constructor(message: string, { status, code, fields, requestId }: { status: number; code: string; fields?: Record<string, string>; requestId?: string | null }) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.fields = fields ?? {};
    this.requestId = requestId ?? null;
  }
}

export interface ApiResult<T> {
  data: T;
  pagination: Pagination | null;
  requestId: string | null;
  replayed: boolean;
}

export interface Session {
  token: string;
  account: Account;
}

const API_BASE = "/api";

function parsePagination(header: string | null): Pagination | null {
  if (!header) return null;
  try {
    return JSON.parse(header) as Pagination;
  } catch {
    return null;
  }
}

export function createSessionStorage(storageKey: string) {
  return {
    read(): Session | null {
      try {
        const raw = window.sessionStorage.getItem(storageKey);
        if (!raw) return null;
        const parsed = JSON.parse(raw) as Session;
        return parsed?.token && parsed?.account?.email ? parsed : null;
      } catch {
        return null;
      }
    },
    write(session: Session | null) {
      try {
        if (!session) window.sessionStorage.removeItem(storageKey);
        else window.sessionStorage.setItem(storageKey, JSON.stringify(session));
      } catch {
        // Private browsing or storage quota errors do not break in-memory sessions.
      }
    }
  };
}

export interface BookingIntent {
  key: string;
  fingerprint: string;
  accountEmail: string;
  createdAt: number;
}

const INTENT_KEY = "harbour.booking.intent";

export function bookingFingerprint(payload: { doctorId: number; startAt: string; endAt: string; notes: string }) {
  return `${payload.doctorId}|${payload.startAt}|${payload.endAt}|${payload.notes.trim()}`;
}

export function randomIdempotencyKey() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `hb-${crypto.randomUUID()}`;
  }
  const bytes = new Uint8Array(16);
  if (typeof crypto !== "undefined" && crypto.getRandomValues) crypto.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  return `hb-${Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")}`;
}

// One random key per deliberate create intent, scoped to the signed-in account and the
// exact immutable booking payload. Retrying an uncertain request reuses the same key;
// deliberately changing the slot or notes produces a new key.
export function resolveBookingIntent(accountEmail: string, payload: { doctorId: number; startAt: string; endAt: string; notes: string }): BookingIntent {
  const fingerprint = bookingFingerprint(payload);
  try {
    const raw = window.sessionStorage.getItem(INTENT_KEY);
    if (raw) {
      const existing = JSON.parse(raw) as BookingIntent;
      if (existing.accountEmail === accountEmail && existing.fingerprint === fingerprint && existing.key) {
        return existing;
      }
    }
  } catch {
    // Fallback to fresh intent
  }
  const fresh: BookingIntent = { key: randomIdempotencyKey(), fingerprint, accountEmail, createdAt: Date.now() };
  try {
    window.sessionStorage.setItem(INTENT_KEY, JSON.stringify(fresh));
  } catch {
    // Ignore storage unavailability
  }
  return fresh;
}

export function clearBookingIntent() {
  try {
    window.sessionStorage.removeItem(INTENT_KEY);
  } catch {
    // Ignore
  }
}

export function createApiClient(getToken: () => string | null, onUnauthorized?: () => void) {
  async function request<T>(
    path: string,
    {
      method = "GET",
      body,
      headers = {},
      signal,
      auth = true
    }: { method?: string; body?: unknown; headers?: Record<string, string>; signal?: AbortSignal; auth?: boolean } = {}
  ): Promise<ApiResult<T>> {
    const token = auth ? getToken() : null;

    if (IS_DEMO_MODE) {
      if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
      try {
        return await handleDemoRequest<T>(path, { method, body, headers, token });
      } catch (err) {
        if (err instanceof ApiError && err.status === 401 && token && path !== "/auth/logout" && onUnauthorized) {
          onUnauthorized();
        }
        throw err;
      }
    }

    const reqHeaders: Record<string, string> = { Accept: "application/json", ...headers };
    if (body !== undefined) reqHeaders["Content-Type"] = "application/json";
    if (token) reqHeaders.Authorization = `Bearer ${token}`;

    let response: Response;
    try {
      response = await fetch(`${API_BASE}${path}`, {
        method,
        headers: reqHeaders,
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal
      });
    } catch (error) {
      if ((error as Error)?.name === "AbortError") throw error;
      throw new ApiError("Could not reach Harbour Health. Check your connection and try again.", {
        status: 0,
        code: "NETWORK_ERROR"
      });
    }

    const requestId = response.headers.get("X-Request-Id");
    const pagination = parsePagination(response.headers.get("X-Pagination"));
    const replayed = response.headers.get("Idempotency-Replayed") === "true";

    if (response.status === 204) {
      return { data: undefined as T, pagination, requestId, replayed };
    }

    const text = await response.text();
    let parsed: unknown = null;
    if (text) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = null;
      }
    }

    if (!response.ok) {
      const errObj = (parsed && typeof parsed === "object" && "error" in parsed ? (parsed as { error: Record<string, unknown> }).error : null) ?? {};
      const code = typeof errObj.code === "string" ? errObj.code : `HTTP_${response.status}`;
      const message = typeof errObj.message === "string" ? errObj.message : defaultErrorMessage(response.status);
      const fields = errObj.fields && typeof errObj.fields === "object" ? (errObj.fields as Record<string, string>) : {};
      const bodyReqId = typeof errObj.requestId === "string" ? errObj.requestId : requestId;
      if (response.status === 401 && token && path !== "/auth/logout" && onUnauthorized) onUnauthorized();
      throw new ApiError(message, { status: response.status, code, fields, requestId: bodyReqId });
    }

    return { data: parsed as T, pagination, requestId, replayed };
  }

  function qs(params: Record<string, string | number | undefined | null>) {
    const search = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== null && v !== "") search.set(k, String(v));
    }
    const str = search.toString();
    return str ? `?${str}` : "";
  }

  return {
    request,

    // Auth
    login: (email: string, password: string) =>
      request<{ token: string; tokenType: "Bearer"; expiresIn: string; user: { email: string; role: Account["role"] } }>("/auth/login", {
        method: "POST",
        body: { email, password },
        auth: false
      }),
    register: (payload: { fullName: string; email: string; password: string; phone: string; dateOfBirth: string }) =>
      request<{ token: string; tokenType: "Bearer"; expiresIn: string; user: { email: string; role: Account["role"] } }>("/auth/register", {
        method: "POST",
        body: payload,
        auth: false
      }),
    me: (tokenOverride?: string) =>
      request<Account>("/auth/me", {
        headers: tokenOverride ? { Authorization: `Bearer ${tokenOverride}` } : {},
        auth: !tokenOverride
      }),
    logout: () => request<void>("/auth/logout", { method: "POST" }),

    // Clinicians & openings
    listDoctors: (params: { page?: number; pageSize?: number; specialty?: string; q?: string; sort?: "nameAsc" | "nameDesc" } = {}, signal?: AbortSignal) =>
      request<Clinician[]>(`/doctors${qs(params)}`, { signal }),
    getDoctor: (id: number, signal?: AbortSignal) => request<Clinician>(`/doctors/${id}`, { signal }),
    createDoctor: (payload: { fullName: string; specialty: string; location: string; availableDays: string[]; notes: string }) =>
      request<Clinician>("/doctors", { method: "POST", body: payload }),
    nextOpenings: (params: { doctorIds: number[]; duration?: number; from?: string; perDoctor?: number }, signal?: AbortSignal) =>
      request<NextOpenings[]>(`/openings${qs({ ...params, doctorIds: params.doctorIds.join(",") })}`, { signal, auth: false }),
    doctorOpenings: (
      doctorId: number,
      params: { from?: string; to?: string; duration?: number; excludeAppointmentId?: number },
      signal?: AbortSignal
    ) => request<Openings>(`/doctors/${doctorId}/openings${qs(params)}`, { signal, auth: Boolean(params.excludeAppointmentId) }),
    getAvailability: (doctorId: number, signal?: AbortSignal) => request<WeeklyWindow[]>(`/doctors/${doctorId}/availability`, { signal }),
    replaceAvailability: (doctorId: number, windows: WeeklyWindow[], timeZone = "Australia/Melbourne") =>
      request<WeeklyWindow[]>(`/doctors/${doctorId}/availability${qs({ timeZone })}`, { method: "PUT", body: windows }),

    // Appointments
    listAppointments: (
      params: { page?: number; pageSize?: number; status?: string; doctorId?: number; q?: string; sort?: "scheduledAtAsc" | "scheduledAtDesc"; from?: string; to?: string } = {},
      signal?: AbortSignal
    ) => request<Visit[]>(`/appointments${qs(params)}`, { signal }),
    getAppointment: (id: number, signal?: AbortSignal) => request<Visit>(`/appointments/${id}`, { signal }),
    createAppointment: (
      payload: {
        patientName: string;
        specialist: string;
        date: string;
        status: "Booked";
        notes: string;
        patientId?: number;
        doctorId: number;
        startAt: string;
        endAt: string;
      },
      idempotencyKey?: string
    ) =>
      request<Visit>("/appointments", {
        method: "POST",
        body: payload,
        headers: idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}
      }),
    updateAppointment: (
      id: number,
      payload: {
        patientName: string;
        specialist: string;
        date: string;
        status: Visit["status"];
        notes: string;
        patientId?: number;
        doctorId?: number;
        startAt?: string;
        endAt?: string;
      }
    ) => request<Visit>(`/appointments/${id}`, { method: "PUT", body: payload }),

    // Patients (admin)
    listPatients: (params: { page?: number; pageSize?: number; q?: string; sort?: "nameAsc" | "nameDesc" } = {}, signal?: AbortSignal) =>
      request<Patient[]>(`/patients${qs(params)}`, { signal }),
    createPatient: (payload: { fullName: string; email: string; phone: string; dateOfBirth: string; notes: string }) =>
      request<Patient>("/patients", { method: "POST", body: payload }),

    // Operations (admin)
    auditEvents: (
      params: { page?: number; pageSize?: number; action?: string; result?: string; actor?: string; targetType?: string; from?: string; to?: string } = {},
      signal?: AbortSignal
    ) => request<AuditEvent[]>(`/audit-events${qs(params)}`, { signal }),
    health: (signal?: AbortSignal) =>
      request<{
        status: string;
        appName: string;
        environment: string;
        database: string;
        redis: string;
        messaging: string;
        outbox: { enabled: boolean; pending: number | null; failed: number | null };
      }>("/health", { signal, auth: false }),
    stats: (signal?: AbortSignal) =>
      request<{ total: number; booked: number; completed: number; cancelled: number }>("/stats", { signal, auth: false })
  };
}

function defaultErrorMessage(status: number) {
  if (status === 401) return "Your session has expired. Please sign in again.";
  if (status === 403) return "You do not have permission for this action.";
  if (status === 404) return "That record could not be found.";
  if (status === 409) return "That appointment time is no longer available.";
  if (status === 429) return "Too many requests in a short time. Please wait a moment and try again.";
  if (status >= 500) return "The booking service is temporarily unavailable. Please try again shortly.";
  return "Something went wrong with that request.";
}

export function humaneError(error: unknown): { message: string; code: string; requestId: string | null; fields: Record<string, string> } {
  if (error instanceof ApiError) {
    let message = error.message;
    if (error.code === "APPOINTMENT_CONFLICT") message = "That time has just been taken.";
    else if (error.code === "DOCTOR_UNAVAILABLE") message = "This clinician is not available at that time.";
    else if (error.code === "IDEMPOTENCY_REQUEST_IN_PROGRESS") message = "Your booking is already being processed. Please wait a moment before checking your visits.";
    else if (error.code === "IDEMPOTENCY_KEY_REUSED") message = "This booking request changed after an earlier attempt. Please review the details and confirm again.";
    else if (error.code === "RATE_LIMITED") message = "Too many attempts right now. Please pause for a moment and try again.";
    return { message, code: error.code, requestId: error.requestId, fields: error.fields };
  }
  return { message: "Something went wrong. Please try again.", code: "UNKNOWN", requestId: null, fields: {} };
}
