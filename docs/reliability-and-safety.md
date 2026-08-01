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
- The administrator UI may send an appointment `id` while editing a rendered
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
  clinician.
- Migration `011_appointment_schedule_consistency.sql` permits either a fully
  unscheduled legacy row or a complete positive clinician time range. It is
  introduced as `NOT VALID`, so a deployment can clean historic data before
  validating it, while every new or changed row is protected immediately.

Apply the one-shot migration workload and wait for it to succeed before deploying
replicas that depend on it. Production API pods reject implicit startup migrations;
do not remove the constraint to resolve a booking conflict—correct the source data
or choose a different slot instead.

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

Handled failures write a structured `http_request_failed` log record. It
contains the normalized request/correlation ID, HTTP method, route template,
status code, and stable error code. Raw errors, headers, bodies, validation
fields, and patient details are deliberately excluded.

## Deployment lifecycle

Compose runs a one-shot migration workload before the API and sets
`MIGRATE_ON_STARTUP=false` on the long-running process. Kubernetes and GKE use an
equivalent Job with bounded retries, an active deadline, and the minimum database
network permission. Application deployments use startup probes before liveness
checks and allow 30 seconds for graceful termination. This gives the outbox
dispatcher a chance to stop between passes; its transaction-scoped claims also
roll back safely if a pod exits mid-pass.

Validate rendered Compose configuration before deployment:

```bash
docker compose --env-file .env.example config --quiet
```

Use `kubeconform` in CI or a staged cluster-specific validation process for the
Kubernetes packages. A manifest that is valid for Docker Desktop may still need
registry, storage class, namespace, CNI, and ingress changes for a managed
cluster.

## Optional PostgreSQL integration test

The regular unit suite does not need a database. To execute SQL constraints and
migrations against PostgreSQL, provide a disposable database URL:

```bash
TEST_DATABASE_URL=postgres://user:password@localhost:5432/healthcare_test npm run test:integration --prefix appointment-service
```

The test creates a random schema, applies the migrations there, verifies the
overlap and schedule-consistency constraints, then drops that schema. The
database role needs permission to create schemas and the `btree_gist` extension.
Never point `TEST_DATABASE_URL` at a shared or production database.
