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

Production requires `JWT_SECRET`; requests then use `Authorization: Bearer <token>`. Patient tokens are scoped to the patient record created at registration. Administrator tokens are created out of band with `node src/cli/create-admin.js`.

## Identity

| Method | Path             | Access    | Purpose                                                                   |
| ------ | ---------------- | --------- | ------------------------------------------------------------------------- |
| `POST` | `/auth/register` | Public    | Create a patient account and return a bearer token.                       |
| `POST` | `/auth/login`    | Public    | Sign in with email and password.                                          |
| `GET`  | `/auth/me`       | Signed in | Return the caller role and, for patients, their patient ID.               |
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

| Method | Path                        | Access        | Purpose                                                                           |
| ------ | --------------------------- | ------------- | --------------------------------------------------------------------------------- | ---------------------------------------------------- |
| `GET`  | `/doctors`                  | Public        | List clinicians; supports `page`, `pageSize`, `q`, `specialty`, and `sort=nameAsc | nameDesc`. Pagination is returned in `X-Pagination`. |
| `GET`  | `/doctors/:id`              | Public        | Read one clinician.                                                               |
| `GET`  | `/doctors/:id/availability` | Public        | Read weekly availability slots.                                                   |
| `POST` | `/doctors`                  | Administrator | Add a clinician.                                                                  |
| `PUT`  | `/doctors/:id/availability` | Administrator | Replace a clinician's weekly availability slots.                                  |
| `GET`  | `/specialists`              | Public        | Simplified directory projection for discovery UI.                                 |

Availability uses `dayOfWeek` (`0` Sunday through `6` Saturday) and `HH:MM` start/end values. All write payloads are validated and malformed IDs or payloads return `400`.

## Appointments

| Method   | Path                | Access    | Purpose                                                                                                             |
| -------- | ------------------- | --------- | ------------------------------------------------------------------------------------------------------------------- |
| `GET`    | `/appointments`     | Signed in | List appointments. Patients receive only their own history; administrators receive the operational list.            |
| `GET`    | `/appointments/:id` | Signed in | Read one appointment, subject to the same role boundary.                                                            |
| `POST`   | `/appointments`     | Signed in | Book an available future slot. A patient ID is inferred for patients; administrators supply `patientId`.            |
| `PUT`    | `/appointments/:id` | Signed in | Reschedule or update a visible appointment. Supply the complete appointment request.                                |
| `DELETE` | `/appointments/:id` | Signed in | Remove an appointment. Normal patient cancellation in the UI is a status update to `Cancelled`, preserving history. |

The list accepts `page`, `pageSize`, `status=Booked|Completed|Cancelled`, `doctorId`, `q`, and `sort=scheduledAtAsc|scheduledAtDesc`. `X-Pagination` is a JSON object.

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

## Administrator operations

| Method | Path                                  | Access        | Purpose                                      |
| ------ | ------------------------------------- | ------------- | -------------------------------------------- |
| `GET`  | `/patients`                           | Administrator | List patient records.                        |
| `GET`  | `/patients/:id`                       | Administrator | Read a patient record.                       |
| `POST` | `/patients`                           | Administrator | Create a patient record without credentials. |
| `GET`  | `/stats`                              | Public        | Return appointment counts by status.         |
| `GET`  | `/health`, `/ready`, `/live`          | Public        | Health probes.                               |
| `GET`  | `/cache/status`, `/rate-limit/status` | Public        | Low-sensitivity integration status.          |
| `GET`  | `/metrics`                            | Public        | Prometheus-format metrics.                   |

The UI keeps administration at `/admin.html` and API role checks prevent a patient token from reading `/patients` or changing clinicians/availability. Do not infer authorization solely from this browser separation.
