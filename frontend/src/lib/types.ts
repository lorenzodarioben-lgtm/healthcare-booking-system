export type Role = "patient" | "doctor" | "admin";
export type VisitStatus = "Booked" | "Completed" | "Cancelled";

export interface Clinician {
  id: number;
  fullName: string;
  specialty: string;
  location: string;
  availableDays: string[];
  timeZone: string;
  notes?: string;
}

export interface Opening { startAt: string; endAt: string }

export interface OpeningsDay { date: string; status: "open" | "full" | "closed" | "past"; slots: Opening[] }

export interface Openings {
  doctorId: number;
  timeZone: string;
  today: string;
  durationMinutes: number;
  cadenceMinutes: number;
  hoursPublished: boolean;
  days: OpeningsDay[];
}

export interface NextOpenings { doctorId: number; timeZone: string; hoursPublished: boolean; horizonDays: number; next: Opening[] }

export interface Visit {
  id: number;
  patientName: string;
  specialist: string;
  date: string;
  status: VisitStatus;
  notes: string;
  patientId?: number | null;
  doctorId?: number | null;
  startAt?: string | null;
  endAt?: string | null;
}

export interface Patient { id: number; fullName: string; email: string; phone: string; dateOfBirth: string; notes: string }

export interface WeeklyWindow { dayOfWeek: number; startTime: string; endTime: string }

export interface Pagination { page: number; pageSize: number; total: number; totalPages: number }

export interface Account { email: string; role: Role; patientId: number | null; fullName: string | null }

export interface AuditEvent {
  id: number;
  occurredAt: string;
  action: string;
  result: "success" | "failure" | "denied";
  actor: string | null;
  actorRole: string;
  targetType: string | null;
  targetId: string | null;
  correlationId: string | null;
}
