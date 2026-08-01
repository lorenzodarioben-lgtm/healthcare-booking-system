# Healthcare Booking System

A patient-first appointment-booking application with a deliberately separate administrator workspace. It is a working engineering reference, not a production clinical system.

Patients can register, sign in, browse clinicians, inspect availability, book, reschedule, cancel, and review their own appointment history. Administrators use `/admin.html` to manage clinicians, availability, patient records, appointments, and runtime status. Patient screens do not render administrative controls, and the API separately enforces patient and administrator roles.

The product direction is calm, clinically trustworthy, and efficient: restrained colour, legible type, clear booking status, generous spacing, explicit form feedback, keyboard navigation, visible focus treatment, semantic HTML, live-region feedback, and reduced-motion support. The implementation targets WCAG 2.2 AA practices; it has **not** received a formal accessibility certification or assistive-technology audit.

## Architecture

```text
Browser
  -> Nginx frontend (/ patient workspace, /admin.html administrator workspace)
  -> Express appointment API
       -> PostgreSQL (appointments, accounts, availability)
       -> Redis (optional cache, rate limits, token session revocation)
       -> RabbitMQ topic exchange -> notification worker

Prometheus -> /metrics <- Grafana
```

See [Architecture](docs/architecture.md) for module and data-flow detail.

Project participation and reporting policies are in [Contributing](CONTRIBUTING.md),
[Governance](GOVERNANCE.md), [Code of Conduct](CODE_OF_CONDUCT.md), and the
[Security policy](SECURITY.md).

## Quick start

1. Copy `.env.example` to `.env` and replace every `replace-with-*` value. Use a unique JWT secret of at least 32 characters and a strong PostgreSQL password.
2. Start the local stack:

   ```powershell
   docker compose up --build
   ```

3. The one-shot `appointment-migrate` workload creates the database schema before the API starts. Seed only the non-sensitive sample directory data:

   ```powershell
   docker compose exec appointment-service node src/cli/seed.js
   ```

4. Create a local administrator account (this is intentionally not a demo credential):

   ```powershell
   docker compose exec -e ADMIN_EMAIL=admin@example.test -e ADMIN_PASSWORD='use-a-long-unique-local-password' appointment-service node src/cli/create-admin.js
   ```

5. Open the patient experience at `http://localhost:30080` or the dedicated administrator workspace at `http://localhost:30080/admin.html`.

The backend is available at `http://localhost:30007`; RabbitMQ management is `http://localhost:15672`. The notification container has no host port because it is an internal worker.

Use `docker compose down` to stop the stack. `docker compose down -v` also removes local database and message-broker data.

## Development and verification

```powershell
cd appointment-service
npm.cmd ci
npm.cmd test
cd ../notification-service
npm.cmd ci
npm.cmd test
cd ..
.\scripts\test-frontend.ps1
```

The appointment service suite includes unit tests, HTTP integration tests, and a browser-equivalent patient journey that registers an account, books, reschedules, cancels, reviews history, and verifies that a patient cannot access administration. It does not require a live Docker or Kubernetes runtime.

[Verification](docs/verification.md) lists the complete command set, including lint, formatting, dependency audits, Compose and Kubernetes validation, and a table mapping each behaviour to the test that proves it.

Two drills need Docker and are run on demand rather than in the unit suite:

```powershell
npm.cmd run verify:backup-restore
k6 run -e BASE_URL=http://localhost:30007 load-tests/booking-load.js
```

## Reliability design

Three properties are worth knowing before reading the code:

- **Double booking is prevented by the database, not just by a check.** Creation and rescheduling take a clinician-scoped advisory lock and re-test the slot inside the transaction, and a PostgreSQL exclusion constraint rejects any overlap that reaches storage by another route.
- **A confirmed booking cannot lose its notification.** The appointment row and its pending event are written in one transaction to an outbox. A separate pass publishes with bounded retry and backoff, claiming rows with `FOR UPDATE SKIP LOCKED` so several instances can drain it concurrently. Events carry identifiers only — never patient names, contact details, or clinical notes.
- **A request can be followed across services.** A validated correlation id travels from the request through the outbox row and AMQP metadata into the notification worker's logs, and comes back as `X-Request-Id` and `error.requestId`.

## API and operations

- [API reference](docs/api-reference.md)
- [OpenAPI description](docs/openapi.yaml)
- [Deployment guide](docs/deployment.md)
- [Security model and limits](docs/security.md)
- [Verification](docs/verification.md)
- [Reliability and safety contract](docs/reliability-and-safety.md)
- [Troubleshooting runbook](docs/runbook.md)
- [Backup and restore](docs/backup-restore.md)
- [Load testing](load-tests/README.md)

`/health`, `/ready`, `/live`, and `/metrics` support runtime monitoring. `/cache/status` and `/rate-limit/status` show bounded operational state without returning credentials. `/audit-events` gives administrators a bounded, filtered view of the security audit trail. Notification delivery is simulated: the worker records events and does not send email or SMS.

Prometheus scrapes HTTP, database, outbox, and audit metrics; `k8s/prometheus-configmap.yaml` carries example alerting rules and `k8s/grafana-dashboard-configmap.yaml` a dashboard covering latency, failures, booking conflicts, outbox delivery, and audit activity. Every alert links to a section of the [runbook](docs/runbook.md).

## Repository layout

| Path                    | Purpose                                                                                                          |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `frontend/`             | Patient UI, separately mounted admin UI, and Nginx same-origin API proxy.                                        |
| `appointment-service/`  | Express API, role authorization, migrations, PostgreSQL repositories, and tests.                                 |
| `notification-service/` | AMQP consumer with retry, dead-letter, and idempotency behaviour.                                                |
| `k8s/`                  | Local Kubernetes examples with probes, resource limits, runtime hardening, and prepared network-policy examples. |
| `cloud-deployment/gke/` | GKE-oriented manifests with Ingress, HPA, PDB, and namespace-scoped policy examples.                             |
| `docs/`                 | Architecture, deployment, security, API, verification, runbook, and backup documentation.                        |
| `load-tests/`           | Bounded k6 workload with safety limits and its shared plan helpers.                                              |
| `scripts/`              | Repository checks, backup and restore tooling, and their unit tests.                                             |

## Scope and limitations

- This project is not a medical record, clinical decision, billing, reminder, or real-message-delivery system.
- The audit trail, alerting rules, runbook, and backup tooling are engineering artefacts for a reference stack. They are not a compliance programme, and no HIPAA, Australian Privacy Act, SOC 2, or WCAG certification is claimed or implied.
- Alert thresholds and the latency numbers in the load-test documentation come from a local developer machine. They are starting points and measurements of that environment, not performance claims or production baselines.
- Secret manifests contain placeholders only. Use a managed secret solution and rotate credentials before any real deployment.
- Kubernetes manifests have been statically checked but not deployed to a real cluster in this change; network policies must be staged with the selected CNI.
- Production use requires an independent threat model, privacy/legal review, audited backups and restore testing, TLS, alerting, availability testing, and formal accessibility evaluation.
