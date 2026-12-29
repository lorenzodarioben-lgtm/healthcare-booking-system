# Reliability and safety contract

This document records the boundaries that keep appointment writes predictable in
development and production. It complements the [API reference](api-reference.md),
[deployment guide](deployment.md), and [verification guide](verification.md).

## Request and scheduling boundaries

- Appointment, patient, doctor, login, route-parameter, and list-query objects
  use strict allowlists. Unknown fields receive a `VALIDATION_ERROR` instead of
  being silently accepted.
- A scheduled appointment supplies `doctorId`, `startAt`, and `endAt` together.
  The end must be later than the start. The service then enforces future,
  15-minute slots between 15 and 120 minutes, clinician availability, and the
  caller's patient identity.
- Hours and free times are computed in the clinician's own time zone, so the two
  daylight-saving Sundays offer exactly the times that exist. The list of free
  times and the booking check share one implementation.
- An editor may send an appointment `id` along with a rendered
  record. It is an explicit compatibility field; update authorization and the
  persisted target always come from the URL parameter, not this body field.

`GET /appointments` accepts `from` and `to` RFC 3339 timestamps. `from` is
inclusive and `to` is exclusive, so adjacent windows do not duplicate an
appointment. When both are provided, the window must be ordered and no longer
than 366 days. Filtering runs before pagination, search, and sorting results are
returned with the normal `X-Pagination` header.

## Storage guarantees

Application checks give callers useful errors, but PostgreSQL remains the
authority when requests race or maintenance scripts bypass HTTP:

- Migration `004_appointment_conflict_guard.sql` uses an advisory lock and an
  exclusion constraint to prevent active appointments from overlapping for one
  clinician. It looked for its constraint by name alone, so another schema in the
  same database could make it skip the protection. `013` puts that right, and
  stops with an explanation if visits already overlap.
- Migration `011_appointment_schedule_consistency.sql` permits either a fully
  unscheduled legacy row or a complete positive clinician time range. It is
  introduced as `NOT VALID`, so a deployment can clean historic data before
  validating it, while every new or changed row is protected immediately.

- Migration `014_appointment_versions.sql` adds the `version` that lets an edit be
  refused when it was made from an old copy.
- Migration `015_idempotency_reservations.sql` lets a replayable outcome commit in
  the same transaction as its visit, and lets another instance take over a request
  that stalled.

A booking and a change of hours both lock the clinician's row, so whichever comes
second sees the first. Migrations run under an advisory lock: several instances
can start together and each file is applied once, in one transaction with its
record.

Apply migrations before deploying replicas that depend on them. Do not remove
the constraint to resolve a booking conflict; correct the source data or choose
a different slot instead.

## Runtime signals

Use the endpoints for distinct decisions:

| Endpoint   | Meaning                                                           | Operational use              |
| ---------- | ----------------------------------------------------------------- | ---------------------------- |
| `/live`    | The Node.js process can answer HTTP.                              | Liveness probe only.         |
| `/ready`   | PostgreSQL is reachable; the API can serve appointment traffic.   | Load-balancer readiness.     |
| `/health`  | Database plus bounded Redis, messaging, and outbox state.         | Diagnostics and dashboards.  |
| `/metrics` | Prometheus process, request, database, outbox, and audit metrics. | Alerting and trend analysis. |

Redis and RabbitMQ report only `disabled`, `connected`, or `degraded` in health
responses. Outbox counts are diagnostic: RabbitMQ unavailability does not undo a
committed booking because events are delivered asynchronously from PostgreSQL.

What happens when a part is missing:

| Missing    | Effect                                                                                                                  |
| ---------- | ----------------------------------------------------------------------------------------------------------------------- |
| RabbitMQ   | Bookings succeed. Events wait in PostgreSQL and are retried a bounded number of times, then marked `failed`.            |
| Worker     | Bookings succeed. Messages wait in the durable queue.                                                                   |
| Redis      | Public reads continue without a cache and without rate limits. Sign-in and every signed-in route answer `503`.          |
| PostgreSQL | `/live` stays `200`, `/ready` and data routes answer `503`. The API reconnects by itself. Retry a booking with its key. |

Delivery is at least once. The worker remembers event ids in memory only, so it
accepts a repeated event again after a restart. It records a simulated delivery;
nothing is sent to anyone.

Handled failures write a structured `http_request_failed` log record. It
contains the normalized request/correlation ID, HTTP method, route template,
status code, and stable error code. Raw errors, headers, bodies, validation
fields, and patient details are deliberately excluded.

## Deployment lifecycle

Compose application services use a small init process, restart policy, startup
grace period, and explicit CPU/memory limits and reservations. Kubernetes and
GKE application deployments use startup probes before liveness checks and allow
30 seconds for graceful termination. This gives the outbox dispatcher a chance
to stop between passes; its transaction-scoped claims also roll back safely if a
pod exits mid-pass.

Validate rendered Compose configuration before deployment:

```bash
docker compose --env-file .env.example config --quiet
```

Use `kubeconform` in CI or a staged cluster-specific validation process for the
Kubernetes packages. A manifest that is valid for Docker Desktop may still need
registry, storage class, namespace, CNI, and ingress changes for a managed
cluster.

## PostgreSQL integration tests

The unit suite does not need a database. The integration suite does, and fails
rather than skips without one:

```bash
TEST_DATABASE_URL=postgres://user:password@localhost:5432/postgres npm run test:integration --prefix appointment-service
```

Each file creates its own database with a random name, applies the migrations
there and drops it afterwards. The role needs permission to create databases and
the `btree_gist` extension. Never point `TEST_DATABASE_URL` at a shared or
production server. `npm run verify:phase1` provides a disposable one.
