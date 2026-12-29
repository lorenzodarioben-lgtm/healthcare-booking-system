# API reference

The local API base URL is `http://localhost:30007`. The Nginx gateway serves the same routes under `/api`, locally at `http://localhost:30080/api`. All JSON errors use a stable shape:

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Request validation failed",
    "fields": {}
  }
}
```

Every response carries an `X-Request-Id`, and the same value appears as `error.requestId` in error bodies. Supply your own with the `X-Request-Id` request header to correlate a call across the API, the notification outbox, and the worker: it is accepted when it is 8–128 characters of `A–Z a–z 0–9 _ -`, and otherwise replaced with a generated id. The Nginx gateway always sets its own id, so a caller's value only survives when the service is called directly.

`/live` confirms that the process is running. `/ready` and `/health` also check PostgreSQL; a database failure returns `503 DATABASE_UNAVAILABLE` without driver or credential detail, and updates the database connectivity metric to `0`.

Browser clients may send `Authorization`, `Content-Type`, `Idempotency-Key`, and `X-Request-Id`. CORS responses expose `X-Request-Id`, `X-Pagination`, `X-Cache`, and `Idempotency-Replayed` so a browser can show request and pagination state without inferring it from response bodies.

Production requires `JWT_SECRET`; requests then use `Authorization: Bearer <token>`. Patient tokens are scoped to the patient record created at registration. Administrator tokens are created out of band with `node src/cli/create-admin.js`.

## Identity

| Method | Path             | Access    | Purpose                                                                      |
| ------ | ---------------- | --------- | ---------------------------------------------------------------------------- |
| `POST` | `/auth/register` | Public    | Create a patient account and return a bearer token.                          |
| `POST` | `/auth/login`    | Public    | Sign in with email and password.                                             |
| `GET`  | `/auth/me`       | Signed in | Return the caller's email, role and, for patients, patient ID and full name. |
| `GET`  | `/auth/verify`   | Signed in | Verify the current bearer token.                                             |
| `POST` | `/auth/logout`   | Signed in | Revoke the token session when Redis sessions are enabled.                    |
| `GET`  | `/auth/status`   | Public    | Return whether local authentication is configured; never returns secrets.    |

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

| Method | Path                        | Access        | Purpose                                                                                                                                        |
| ------ | --------------------------- | ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`  | `/doctors`                  | Public        | List clinicians. Supports `page`, `pageSize`, `q`, `specialty` and `sort` (`nameAsc` or `nameDesc`). Pagination is returned in `X-Pagination`. |
| `GET`  | `/doctors/:id`              | Public        | Read one clinician. Staff also receive `notes`.                                                                                                |
| `GET`  | `/doctors/:id/availability` | Public        | Read the weekly hours.                                                                                                                         |
| `GET`  | `/doctors/:id/openings`     | Public        | Free times for one clinician, day by day.                                                                                                      |
| `GET`  | `/openings`                 | Public        | The next few free times for up to 30 clinicians.                                                                                               |
| `POST` | `/doctors`                  | Administrator | Add a clinician.                                                                                                                               |
| `PUT`  | `/doctors/:id/availability` | Administrator | Replace the weekly hours.                                                                                                                      |
| `GET`  | `/specialists`              | Public        | Simplified directory projection for discovery UI.                                                                                              |

Availability uses `dayOfWeek` (`0` Sunday through `6` Saturday) and `HH:MM` start/end values. All write payloads are validated and malformed IDs or payloads return `400`.

The hours are written in the clinician's own clock, given by `timeZone` on the clinician. Seeded clinicians use `Australia/Melbourne`. A clinician created before time zones were recorded stays on `UTC` until an administrator says otherwise. Internal `notes` are never sent to patients or anonymous callers.

### Free times

`GET /doctors/:id/openings` applies the rules the booking itself applies, so a time it returns can be booked unless someone takes it first.

| Parameter              | Meaning                                                                                                                 |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `from`, `to`           | Calendar dates (`YYYY-MM-DD`) at the clinic, both inclusive, at most 42 days. Default: today and the six days after it. |
| `duration`             | 15 to 120 minutes in steps of 15. Default 30.                                                                           |
| `excludeAppointmentId` | Ignore this visit, to offer times for moving it. Needs its patient's token or an administrator's.                       |

```json
{
  "doctorId": 1,
  "timeZone": "Australia/Melbourne",
  "today": "2027-06-06",
  "durationMinutes": 30,
  "cadenceMinutes": 15,
  "hoursPublished": true,
  "days": [
    {
      "date": "2027-06-07",
      "status": "open",
      "slots": [
        {
          "startAt": "2027-06-06T23:00:00.000Z",
          "endAt": "2027-06-06T23:30:00.000Z"
        }
      ]
    }
  ]
}
```

A day is `open`, `full` (hours exist but nothing of this length is free), `closed` (no hours) or `past`. The response never says who holds a time or that any particular visit exists.

`GET /openings?doctorIds=3,1&duration=30&perDoctor=3` returns, in the order asked for, up to `perDoctor` (1 to 12) free times for each clinician within the next 42 days. An optional `from` is an RFC 3339 instant. Unknown clinicians are left out.

Neither response is cached.

### Clinician availability integrity

`PUT /doctors/:id/availability` replaces a clinician's weekly schedule. Each
window must use 15-minute boundaries, finish after it starts, and must not
overlap another window on the same day. The API sorts accepted windows and
returns `404` when the clinician no longer exists, rather than accepting an
orphan schedule. The optional query `?timeZone=Australia/Melbourne` also sets
the clock the hours are written in. Visits already confirmed are kept when hours
change. Two simultaneous replacements are applied one after the other and the
later one stands.

## Appointments

| Method   | Path                | Access        | Purpose                                                                                                      |
| -------- | ------------------- | ------------- | ------------------------------------------------------------------------------------------------------------ |
| `GET`    | `/appointments`     | Signed in     | List appointments. Patients receive only their own history; administrators receive the operational list.     |
| `GET`    | `/appointments/:id` | Signed in     | Read one appointment, subject to the same role boundary.                                                     |
| `POST`   | `/appointments`     | Signed in     | Book an available future slot. A patient ID is inferred for patients; administrators supply `patientId`.     |
| `PUT`    | `/appointments/:id` | Signed in     | Move, edit, cancel or complete a visible appointment. Send only what changes, or the whole record.           |
| `DELETE` | `/appointments/:id` | Administrator | Erase an appointment. Patients cancel instead, with a status update to `Cancelled`, which keeps the history. |

The list accepts `page`, `pageSize`, `status=Booked|Completed|Cancelled`, `doctorId`, `q`, `from`, `to`, and `sort=scheduledAtAsc|scheduledAtDesc`. `X-Pagination` is a JSON object. Times in every response are UTC instants; convert them with the clinician's `timeZone` to show clinic time.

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

Slots must be in the future, start on a quarter hour, last 15–120 minutes in 15-minute steps, lie inside the clinician's published hours, and be free of an active overlapping appointment. The first three return `400 SCHEDULING_RULE_VIOLATION`; the others return `409 DOCTOR_UNAVAILABLE` and `409 APPOINTMENT_CONFLICT`.

For a scheduled visit the API stores the patient's own name and the clinician's specialty, whatever `patientName`, `specialist` and `date` say. Those three fields are still required on `POST`. A patient's booking is always filed under that patient.

### Editing

Every appointment carries a `version`. Send back the one you read and the edit is refused with `409 APPOINTMENT_STALE` if anyone changed the visit since: load it again and show the difference. Without a `version`, only edits that overlap in time are refused.

Fields left out keep their value, so `{"status":"Cancelled","version":3}` cancels a visit. Cancelling or completing changes the status and notes only. It works after the clinician's hours have changed, and other fields in the same request are ignored. A move that is refused leaves the original visit untouched.

Scheduled appointments begin as `Booked`. `Cancelled` and `Completed` records are terminal and cannot be reopened or edited; patients may cancel their own bookings but cannot mark an appointment as completed. Invalid transitions return `409 APPOINTMENT_LIFECYCLE_INVALID`.

`POST /appointments` accepts an optional `Idempotency-Key` request header of 8–128 characters from `A–Z a–z 0–9 _ . : -`. Anything else returns `400 IDEMPOTENCY_KEY_INVALID`. Keys are scoped to a hash of the authenticated account and to this operation, so one account can never observe or replay another's result.

| Situation                                      | Response                                                         |
| ---------------------------------------------- | ---------------------------------------------------------------- |
| First use of the key                           | The booking is performed normally.                               |
| Repeat with the identical request              | The original status and body, plus `Idempotency-Replayed: true`. |
| Same key, different request body               | `409 IDEMPOTENCY_KEY_REUSED`.                                    |
| Same key while the first call is still running | `409 IDEMPOTENCY_REQUEST_IN_PROGRESS`.                           |

The outcome is stored in the transaction that creates the visit, so it can be replayed even if the API stopped before answering, and by any instance. While a request is still running its copies receive `409 IDEMPOTENCY_REQUEST_IN_PROGRESS`; send the same key again a moment later. A request that stalls can be taken over after 60 seconds, and can no longer book.

Only successful responses are replayable. Validation failures, booking conflicts, authorization failures, and unexpected errors release the key so the request can be retried safely. Stored keys expire after `IDEMPOTENCY_TTL_SECONDS` (default 24 hours, bounded to 60–86400), which keeps the table from growing without limit.

Overlap protection is enforced by the database, not only by the pre-check. Creation and rescheduling run in a transaction that takes a clinician-scoped advisory lock and re-tests the slot, and migrations `004` and `013` add a PostgreSQL exclusion constraint over `(doctor_id, [start_at, end_at))` for active bookings. Two concurrent requests for the same clinician and slot therefore produce exactly one booking; the loser receives `409 APPOINTMENT_CONFLICT` with the same body regardless of which layer rejected it, and no constraint, table, or SQL detail is returned.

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

Roles are checked by the API. A patient token cannot read `/patients`, change clinicians or hours, or see another patient's visit, which answers `404` as if it did not exist. The `doctor` role exists in the accounts table but has no visit access and receives `403`.

## Error codes

| Status | Codes                                                                                                                                                                                               |
| ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `400`  | `VALIDATION_ERROR` (see `fields`), `BAD_JSON`, `SCHEDULING_RULE_VIOLATION`, `SCHEDULING_INPUT_INVALID`, `PATIENT_REQUIRED`, `IDEMPOTENCY_KEY_INVALID`                                               |
| `401`  | `UNAUTHORIZED`, `INVALID_CREDENTIALS`                                                                                                                                                               |
| `403`  | `FORBIDDEN`                                                                                                                                                                                         |
| `404`  | `NOT_FOUND`                                                                                                                                                                                         |
| `409`  | `APPOINTMENT_CONFLICT`, `DOCTOR_UNAVAILABLE`, `APPOINTMENT_STALE`, `APPOINTMENT_LIFECYCLE_INVALID`, `IDEMPOTENCY_KEY_REUSED`, `IDEMPOTENCY_REQUEST_IN_PROGRESS`, `CONFLICT`, `REFERENCE_CONSTRAINT` |
| `429`  | `RATE_LIMITED`, with `Retry-After` in seconds                                                                                                                                                       |
| `500`  | `INTERNAL_ERROR`                                                                                                                                                                                    |
| `503`  | `DATABASE_UNAVAILABLE`, `SESSION_UNAVAILABLE` (Redis), `AUTH_DISABLED`, `ACCOUNT_STORE_UNAVAILABLE`                                                                                                 |

### Audit search

`GET /audit-events` returns security audit events, newest first. It requires an administrator token; the check runs at the API and does not depend on any interface. Unauthenticated callers receive `401` and patient tokens receive `403`, and the denial is itself audited.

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
