# Architecture

## Product boundary

The frontend has two intentional entry points:

- `/` is the patient self-service workspace: registration, sign-in, clinician discovery, availability, booking, rescheduling, cancellation, and history.
- `/admin.html` is the administrator workspace: clinician and availability management, patient list access, appointment operations, and runtime status.

This is a UX boundary, not the sole security control. The backend places the patient ID in the signed token at registration and filters appointment reads and writes against that identity. Administrator-only routes require the `admin` role.

## Runtime components

| Component            | Responsibility                                                                          | Persistence / failure posture                                                                               |
| -------------------- | --------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Nginx frontend       | Serve static patient/admin interfaces and proxy same-origin `/api`.                     | Stateless; non-root image listens on 8080.                                                                  |
| Appointment service  | Auth, validation, scheduling rules, role authorization, directory, health, and metrics. | PostgreSQL is required for readiness.                                                                       |
| PostgreSQL           | Patients, accounts, clinicians, availability, appointments, migration history.          | Persistent volume; migrations are versioned and transactional.                                              |
| Redis                | Optional clinician-directory cache, rate-limit counters, and token-session revocation.  | Cache/rate limit fail open; configured session validation fails closed.                                     |
| RabbitMQ             | Durable topic exchange for appointment events, fed from the PostgreSQL outbox.          | Publisher confirms; undelivered events stay pending in the outbox and deployment must monitor dead letters. |
| Notification service | Consume, retry, dead-letter, deduplicate, and record simulated notification events.     | In-memory delivery recording; no actual email/SMS provider.                                                 |
| Prometheus/Grafana   | Metrics scrape and operational dashboard examples.                                      | Local/reference configuration only.                                                                         |

## Booking flow

```text
Patient browser -> register/login -> signed patient token
Patient browser -> GET doctors / availability
Patient browser -> POST appointment
Appointment service -> validate request, future duration, clinician availability, conflict
Appointment service -> PostgreSQL transaction: clinician advisory lock, re-check,
                       appointment row and pending outbox event committed together
PostgreSQL -> exclusion constraint rejects any overlap the application missed
Outbox dispatcher -> RabbitMQ appointment.created -> notification worker
Patient browser -> GET appointments (filtered by token patientId)
```

An administrator uses the same API through a distinct UI, but receives administrator permissions only after an account is explicitly created with the bootstrap CLI. There is no committed default administrator password.

## Data and migration design

The application repository is layered:

- `src/http/` owns HTTP transport, schema validation, public error contracts, and routes.
- `src/application/` owns scheduling, listing, directory, and authentication use cases.
- `src/domain/` owns field validation and normalization.
- `src/data/` owns PostgreSQL access, migrations, seed data, and repository mappings.
- `src/integrations/` owns Redis and AMQP boundaries.

Migrations are numbered and recorded in `schema_migrations`; the migration CLI applies them in order. Seed data creates directory fixtures only, so it does not establish a privileged account.

## Observability and reliability

Every request receives an `X-Request-Id`; structured logs redact common credential fields. `/ready` fails if PostgreSQL cannot be queried, while `/live` only reflects process liveness. `/metrics` exposes process, HTTP, database, and notification-outbox signals for Prometheus. The provided Grafana content is a starting point and does not constitute alerting or an operations runbook.

### Notification outbox delivery

A background pass claims pending events with `SELECT ... FOR UPDATE SKIP LOCKED`, so several API instances can drain the outbox concurrently without any of them publishing the same event. Claims are transaction-scoped row locks rather than a stored `claimed_by` flag, which means a crash, restart, or `SIGTERM` releases them automatically and no event can be left stuck as claimed.

A publish failure schedules an exponential retry (`OUTBOX_RETRY_BASE_SECONDS` doubling to `OUTBOX_RETRY_MAX_SECONDS`). After `OUTBOX_MAX_ATTEMPTS` the event becomes `failed` and stops being retried, but stays in `appointment_events` so it can be inspected. `healthcare_outbox_events_total{outcome}` and `healthcare_outbox_events{status}` report delivery outcomes using fixed label vocabularies only.

Stored and reported failure reasons are reduced to fixed tokens (`unavailable`, `unreachable`, `rejected_credentials`, `disabled`). Broker driver messages are never persisted, logged, or returned, because they are unbounded and can embed the broker URL and its credentials.
