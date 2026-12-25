# API reference

The local API base URL is `http://localhost:30007`. Frontend deployments outside localhost use same-origin `/api` through Nginx. All JSON errors use a stable shape:

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Request validation failed",
    "fields": {}
  }
}
```

Every response carries an `X-Request-Id`, and the same value appears as `error.requestId` in error bodies. Supply your own with the `X-Request-Id` request header to correlate a call across the API, the notification outbox, and the worker: it is accepted when it is 8–128 characters of `A–Z a–z 0–9 _ -`, and otherwise replaced with a generated id.

`/live` confirms that the process is running. `/ready` and `/health` also check PostgreSQL; a database failure returns `503 DATABASE_UNAVAILABLE` without driver or credential detail, and updates the database connectivity metric to `0`.

Browser clients may send `Authorization`, `Content-Type`, `Idempotency-Key`, and `X-Request-Id`. CORS responses expose `X-Request-Id`, `X-Pagination`, `X-Cache`, and `Idempotency-Replayed` so a browser can show request and pagination state without inferring it from response bodies.

Production requires `JWT_SECRET`; requests then use `Authorization: Bearer <token>`. Patient tokens are scoped to the patient record created at registration. Administrator tokens are created out of band with `node src/cli/create-admin.js`.

## Identity

| Method | Path             | Access    | Purpose                                                                   |
| ------ | ---------------- | --------- | ------------------------------------------------------------------------- |
| `POST` | `/auth/register` | Public    | Create a patient account and return a bearer token.                       |
| `POST` | `/auth/login`    | Public    | Sign in with email and password.                                          |
| `GET`  | `/auth/me`       | Signed in | Return the caller email, role, scoped patient ID, and full name.          |
| `GET`  | `/auth/verify`   | Signed in | Verify the current bearer token.                                          |
| `POST` | `/auth/logout`   | Signed in | Revoke the token session when Redis sessions are enabled.                 |
| `GET`  | `/auth/status`   | Public    | Return whether local authentication is configured; never returns secrets. |

Registration body:

```json
{
  "fullName": "Jordan Patel",
  "email": "jordan@example.test",
  "password": "at-least-twelve-characters",
  "phone": "+61 400 000 001",
  "dateOfBirth": "1990-05-14"
}
```

## Clinician directory and availability

| Method | Path                        | Access        | Purpose                                                                                                                                   |
| ------ | --------------------------- | ------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`  | `/doctors`                  | Public        | List clinicians; supports `page`, `pageSize`, `q`, `specialty`, and `sort=nameAsc \| nameDesc`. Pagination is returned in `X-Pagination`. |
| `GET`  | `/doctors/:id`              | Public        | Read one clinician (staff notes included for administrators only).                                                                        |
| `GET`  | `/doctors/:id/availability` | Public        | Read weekly availability slots.                                                                                                           |
| `GET`  | `/doctors/:id/openings`     | Public / Auth | List real bookable slots over a bounded date range (`from`, `to`, `duration`, optional `excludeAppointmentId`).                           |
| `GET`  | `/openings`                 | Public        | Return the next real openings across up to 30 clinicians (`doctorIds`, `duration`, `from`, `perDoctor`).                                  |
| `POST` | `/doctors`                  | Administrator | Add a clinician.                                                                                                                          |
| `PUT`  | `/doctors/:id/availability` | Administrator | Replace a clinician's weekly availability slots (accepts optional `timeZone` IANA query parameter).                                       |
| `GET`  | `/specialists`              | Public        | Simplified directory projection for discovery UI.                                                                                         |

Availability uses `dayOfWeek` (`0` Sunday through `6` Saturday) and `HH:MM` start/end values. All write payloads are validated and malformed IDs or payloads return `400`.

### Clinician availability integrity

`PUT /doctors/:id/availability` replaces a clinician's weekly schedule. Each
window must use 15-minute boundaries, finish after it starts, and must not
overlap another window on the same day. The API sorts accepted windows and
returns `404` when the clinician no longer exists, rather than accepting an
orphan schedule.

## Appointments

| Method   | Path                | Access        | Purpose                                                                                                                            |
| -------- | ------------------- | ------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `GET`    | `/appointments`     | Signed in     | List appointments. Patients receive only their own history; administrators receive the operational list.                           |
| `GET`    | `/appointments/:id` | Signed in     | Read one appointment, subject to the same role boundary.                                                                           |
| `POST`   | `/appointments`     | Signed in     | Book an available future slot. A patient ID is inferred for patients; administrators supply `patientId`.                           |
| `PUT`    | `/appointments/:id` | Signed in     | Reschedule, update, or cancel a visible appointment. Supply the complete appointment request.                                      |
| `DELETE` | `/appointments/:id` | Administrator | Hard-delete an appointment record. Patient cancellation in the UI is a `PUT` status transition to `Cancelled`, preserving history. |

The list accepts `page`, `pageSize`, `status=Booked|Completed|Cancelled`, `doctorId`, `q`, `from`, `to`, and `sort=scheduledAtAsc|scheduledAtDesc`. `X-Pagination` is a JSON object.

Booking example:

```json
{
  "patientName": "Jordan Patel",
  "specialist": "General practice",
  "date": "2027-06-07T09:00:00.000Z",
  "doctorId": 1,
  "startAt": "2027-06-07T09:00:00.000Z",
  "endAt": "2027-06-07T09:30:00.000Z",
  "status": "Booked",
  "notes": ""
}
```

Slots must be in the future, 15–120 minutes, in 15-minute increments, inside configured clinician availability, and free of an active overlapping appointment. Violations return `409` with `DOCTOR_UNAVAILABLE` or `APPOINTMENT_CONFLICT` where applicable.

Scheduled appointments begin as `Booked`. `Cancelled` and `Completed` records are terminal and cannot be reopened or edited; patients may cancel their own bookings but cannot mark an appointment as completed. Invalid transitions return `409 APPOINTMENT_LIFECYCLE_INVALID`.

`POST /appointments` accepts an optional `Idempotency-Key` request header of 8–128 characters from `A–Z a–z 0–9 _ . : -`. Anything else returns `400 IDEMPOTENCY_KEY_INVALID`. Keys are scoped to a hash of the authenticated account and to this operation, so one account can never observe or replay another's result.

| Situation                                      | Response                                                         |
| ---------------------------------------------- | ---------------------------------------------------------------- |
| First use of the key                           | The booking is performed normally.                               |
| Repeat with the identical request              | The original status and body, plus `Idempotency-Replayed: true`. |
| Same key, different request body               | `409 IDEMPOTENCY_KEY_REUSED`.                                    |
| Same key while the first call is still running | `409 IDEMPOTENCY_REQUEST_IN_PROGRESS`.                           |

Only successful responses are replayable. Validation failures, booking conflicts, authorization failures, and unexpected errors release the key so the request can be retried safely. Stored keys expire after `IDEMPOTENCY_TTL_SECONDS` (default 24 hours, bounded to 60–86400), which keeps the table from growing without limit.

Overlap protection is enforced by the database, not only by the pre-check. Creation and rescheduling run in a transaction that takes a clinician-scoped advisory lock and re-tests the slot, and migration `004` adds a PostgreSQL exclusion constraint over `(doctor_id, [start_at, end_at))` for active bookings. Two concurrent requests for the same clinician and slot therefore produce exactly one booking; the loser receives `409 APPOINTMENT_CONFLICT` with the same body regardless of which layer rejected it, and no constraint, table, or SQL detail is returned.

## Administrator operations

| Method | Path                                  | Access        | Purpose                                                                                                        |
| ------ | ------------------------------------- | ------------- | -------------------------------------------------------------------------------------------------------------- |
| `GET`  | `/patients`                           | Administrator | List patient records; supports bounded `page`, `pageSize`, `q`, and `sort`, with pagination in `X-Pagination`. |
| `GET`  | `/patients/:id`                       | Administrator | Read a patient record.                                                                                         |
| `POST` | `/patients`                           | Administrator | Create a patient record without credentials.                                                                   |
| `GET`  | `/stats`                              | Public        | Return appointment counts by status.                                                                           |
| `GET`  | `/health`, `/ready`, `/live`          | Public        | Health probes.                                                                                                 |
| `GET`  | `/cache/status`, `/rate-limit/status` | Public        | Low-sensitivity integration status.                                                                            |
| `GET`  | `/metrics`                            | Public        | Prometheus-format metrics.                                                                                     |

The UI keeps administration at `/admin.html` and API role checks prevent a patient token from reading `/patients` or changing clinicians/availability. Do not infer authorization solely from this browser separation.

### Audit search

`GET /audit-events` returns security audit events, newest first. It requires an administrator token; the check runs at the API and does not depend on the admin UI. Unauthenticated callers receive `401` and patient tokens receive `403`, and the denial is itself audited.

| Filter       | Accepted values                                                                    |
| ------------ | ---------------------------------------------------------------------------------- |
| `page`       | `1`–`200` (default `1`)                                                            |
| `pageSize`   | `1`–`100` (default `25`)                                                           |
| `action`     | One of the recorded action names, exact match                                      |
| `result`     | `success`, `failure`, `denied`                                                     |
| `actor`      | Full account identifier, exact match, 3–320 characters                             |
| `targetType` | `account`, `session`, `appointment`, `clinician`, `patient`, `route`               |
| `from`, `to` | RFC 3339 timestamps; `from` must precede `to` and the range must be within 90 days |

All filters are exact-match or range comparisons on indexed columns. There is no wildcard, prefix, free-text, or caller-supplied ordering, so a query cannot be widened into a table scan. Unknown values return `400 VALIDATION_ERROR`. Pagination is returned in `X-Pagination`, and each event contains only `id`, `occurredAt`, `action`, `result`, `actor`, `actorRole`, `targetType`, `targetId`, and `correlationId`.
