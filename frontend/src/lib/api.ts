// The typed edge of the application. Screens never see fetch, headers or status codes
// they did not ask about, and every failure arrives as one ApiError with a stable code.

export interface Doctor {
  id: number;
  fullName: string;
  specialty: string;
  location: string;
  availableDays: string[];
  timeZone: string;
  notes?: string;
}
export interface Slot {
  startAt: string;
  endAt: string;
}
export type DayStatus = "open" | "full" | "closed" | "past";
export interface OpeningDay {
  date: string;
  status: DayStatus;
  slots: Slot[];
}
export interface Openings {
  doctorId: number;
  timeZone: string;
  today: string;
  durationMinutes: number;
  cadenceMinutes: number;
  hoursPublished: boolean;
  days: OpeningDay[];
}
export interface NextOpenings {
  doctorId: number;
  timeZone: string;
  hoursPublished: boolean;
  horizonDays: number;
  next: Slot[];
}
export type VisitStatus = "Booked" | "Completed" | "Cancelled";
export interface Visit {
  id: number;
  version?: number;
  patientId?: number | null;
  patientName: string;
  doctorId?: number | null;
  specialist: string;
  date: string;
  startAt?: string | null;
  endAt?: string | null;
  status: VisitStatus;
  notes: string;
}
export interface Patient {
  id: number;
  fullName: string;
  email: string;
  phone: string;
  dateOfBirth: string;
  notes: string;
}
export interface HoursWindow {
  dayOfWeek: number;
  startTime: string;
  endTime: string;
}
export interface AuditEvent {
  id: number;
  occurredAt: string;
  action: string;
  result: string;
  actor: string;
  actorRole: string | null;
  targetType: string | null;
  targetId: string | null;
  correlationId: string | null;
}
export interface Me {
  email: string;
  role: "patient" | "admin" | "doctor";
  patientId: number | null;
  fullName: string | null;
}
export interface Page<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

/** NO_ANSWER means the request left and nothing came back: the outcome is unknown. */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly fields: Record<string, unknown>;
  readonly retryAfter: number | null;
  constructor(
    status: number,
    code: string,
    message: string,
    fields: Record<string, unknown> = {},
    retryAfter: number | null = null,
  ) {
    super(message);
    this.status = status;
    this.code = code;
    this.fields = fields;
    this.retryAfter = retryAfter;
  }
}
export const isAbort = (error: unknown) =>
  error instanceof DOMException && error.name === "AbortError";
export const codeOf = (error: unknown) =>
  error instanceof ApiError ? error.code : "UNEXPECTED";

interface Options {
  method?: string;
  body?: unknown;
  token?: string | null;
  key?: string;
  signal?: AbortSignal;
  timeoutMs?: number;
}

export interface Answer<T> {
  data: T;
  headers: Headers;
}

export async function request<T>(
  path: string,
  options: Options = {},
): Promise<Answer<T>> {
  const {
    method = "GET",
    body,
    token,
    key,
    signal,
    timeoutMs = 15_000,
  } = options;
  const headers: Record<string, string> = { Accept: "application/json" };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (token) headers.Authorization = `Bearer ${token}`;
  if (key) headers["Idempotency-Key"] = key;
  const timer = new AbortController();
  const timeout = setTimeout(() => timer.abort(), timeoutMs);
  const cancel = () => timer.abort();
  signal?.addEventListener("abort", cancel, { once: true });
  try {
    let response: Response;
    let text: string;
    try {
      response = await fetch(`/api${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: timer.signal,
        cache: "no-store",
        credentials: "omit",
      });
      text = response.status === 204 ? "" : await response.text();
    } catch {
      if (signal?.aborted) throw new DOMException("Cancelled", "AbortError");
      throw new ApiError(0, "NO_ANSWER", "No answer from the clinic");
    }
    let data: unknown = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        // A proxy page instead of JSON. The service may or may not have been reached.
        throw new ApiError(response.status, "NO_ANSWER", "Unreadable answer");
      }
    }
    if (!response.ok) {
      const detail = (
        data as {
          error?: {
            code?: string;
            message?: string;
            fields?: Record<string, unknown>;
          };
        }
      )?.error;
      const wait = Number(response.headers.get("Retry-After"));
      throw new ApiError(
        response.status,
        detail?.code ?? (response.status >= 500 ? "NO_ANSWER" : "UNEXPECTED"),
        detail?.message ?? "The request was not accepted",
        detail?.fields ?? {},
        Number.isFinite(wait) && wait > 0 ? wait : null,
      );
    }
    return { data: data as T, headers: response.headers };
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener("abort", cancel);
  }
}

const query = (values: Record<string, string | number | undefined | null>) => {
  const search = new URLSearchParams();
  for (const [name, value] of Object.entries(values))
    if (value !== undefined && value !== null && value !== "")
      search.set(name, String(value));
  const text = search.toString();
  return text ? `?${text}` : "";
};

async function page<T>(
  path: string,
  token: string | null,
  signal?: AbortSignal,
): Promise<Page<T>> {
  const { data, headers } = await request<T[]>(path, { token, signal });
  const about = JSON.parse(headers.get("X-Pagination") ?? "{}");
  return {
    items: data,
    page: about.page ?? 1,
    pageSize: about.pageSize ?? data.length,
    total: about.total ?? data.length,
    totalPages: about.totalPages ?? 1,
  };
}

export interface VisitQuery {
  page?: number;
  pageSize?: number;
  status?: VisitStatus;
  doctorId?: number;
  q?: string;
  from?: string;
  to?: string;
  sort?: "scheduledAtAsc" | "scheduledAtDesc";
}
export interface VisitChange {
  version?: number;
  status?: VisitStatus;
  notes?: string;
  doctorId?: number;
  startAt?: string;
  endAt?: string;
}
export interface NewVisit {
  patientName: string;
  specialist: string;
  date: string;
  doctorId: number;
  startAt: string;
  endAt: string;
  patientId?: number;
  notes?: string;
}

export const api = {
  doctors: (
    values: {
      q?: string;
      specialty?: string;
      page?: number;
      pageSize?: number;
    } = {},
    signal?: AbortSignal,
  ) =>
    page<Doctor>(
      `/doctors${query({ pageSize: 100, ...values })}`,
      null,
      signal,
    ),
  doctor: (id: number, token: string | null = null, signal?: AbortSignal) =>
    request<Doctor>(`/doctors/${id}`, { token, signal }).then((a) => a.data),
  hours: (id: number, signal?: AbortSignal) =>
    request<HoursWindow[]>(`/doctors/${id}/availability`, { signal }).then(
      (a) =>
        // Stored times carry seconds. Everything here speaks in quarter hours.
        a.data.map(({ dayOfWeek, startTime, endTime }) => ({
          dayOfWeek,
          startTime: startTime.slice(0, 5),
          endTime: endTime.slice(0, 5),
        })),
    ),
  openings: (
    id: number,
    values: {
      from: string;
      to: string;
      duration: number;
      excludeAppointmentId?: number;
    },
    token: string | null = null,
    signal?: AbortSignal,
  ) =>
    request<Openings>(`/doctors/${id}/openings${query(values)}`, {
      token,
      signal,
    }).then((a) => a.data),
  next: (ids: number[], perDoctor = 1, duration = 30, signal?: AbortSignal) =>
    request<NextOpenings[]>(
      `/openings${query({ doctorIds: ids.join(","), perDoctor, duration })}`,
      { signal },
    ).then((a) => a.data),

  login: (email: string, password: string) =>
    request<{ token: string }>("/auth/login", {
      method: "POST",
      body: { email, password },
    }).then((a) => a.data),
  register: (body: { fullName: string; email: string; password: string }) =>
    request<{ token: string }>("/auth/register", { method: "POST", body }).then(
      (a) => a.data,
    ),
  me: (token: string, signal?: AbortSignal) =>
    request<Me>("/auth/me", { token, signal }).then((a) => a.data),
  logout: (token: string) =>
    request<null>("/auth/logout", { method: "POST", token }),

  visits: (values: VisitQuery, token: string, signal?: AbortSignal) =>
    page<Visit>(`/appointments${query({ ...values })}`, token, signal),
  visit: (id: number, token: string, signal?: AbortSignal) =>
    request<Visit>(`/appointments/${id}`, { token, signal }).then(
      (a) => a.data,
    ),
  book: async (body: NewVisit, key: string, token: string) => {
    const { data, headers } = await request<Visit>("/appointments", {
      method: "POST",
      body,
      key,
      token,
    });
    return {
      visit: data,
      replayed: headers.get("Idempotency-Replayed") === "true",
    };
  },
  change: (id: number, body: VisitChange, token: string) =>
    request<Visit>(`/appointments/${id}`, { method: "PUT", body, token }).then(
      (a) => a.data,
    ),

  patients: (
    values: { q?: string; page?: number; pageSize?: number },
    token: string,
    signal?: AbortSignal,
  ) => page<Patient>(`/patients${query(values)}`, token, signal),
  patient: (id: number, token: string, signal?: AbortSignal) =>
    request<Patient>(`/patients/${id}`, { token, signal }).then((a) => a.data),
  addPatient: (body: Partial<Patient>, token: string) =>
    request<Patient>("/patients", { method: "POST", body, token }).then(
      (a) => a.data,
    ),
  addDoctor: (
    body: {
      fullName: string;
      specialty: string;
      location: string;
      availableDays: string[];
      notes: string;
    },
    token: string,
  ) =>
    request<Doctor>("/doctors", { method: "POST", body, token }).then(
      (a) => a.data,
    ),
  saveHours: (
    id: number,
    timeZone: string,
    windows: HoursWindow[],
    token: string,
  ) =>
    request<HoursWindow[]>(
      `/doctors/${id}/availability${query({ timeZone })}`,
      { method: "PUT", body: windows, token },
    ).then((a) => a.data),
  audit: (
    values: Record<string, string | number | undefined>,
    token: string,
    signal?: AbortSignal,
  ) => page<AuditEvent>(`/audit-events${query(values)}`, token, signal),
  health: (signal?: AbortSignal) =>
    request<{
      status: string;
      database: string;
      redis: string;
      messaging: string;
      outbox: {
        enabled: boolean;
        pending: number | null;
        failed: number | null;
      };
    }>("/health", { signal }).then((a) => a.data),
};
