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

## Quick start

1. Copy `.env.example` to `.env` and replace every `replace-with-*` value. Use a unique JWT secret of at least 32 characters and a strong PostgreSQL password.
2. Start the local stack:

   ```powershell
   docker compose up --build
   ```

3. Create the database schema and seed non-sensitive sample directory data:

   ```powershell
   docker compose exec appointment-service node src/cli/migrate.js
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

## API and operations

- [API reference](docs/api-reference.md)
- [OpenAPI description](docs/openapi.yaml)
- [Deployment guide](docs/deployment.md)
- [Security model and limits](docs/security.md)
- [Backup and restore](docs/backup-restore.md)

`/health`, `/ready`, `/live`, and `/metrics` support runtime monitoring. `/cache/status` and `/rate-limit/status` show bounded operational state without returning credentials. Notification delivery is simulated: the worker records events and does not send email or SMS.

## Repository layout

| Path                    | Purpose                                                                                                          |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `frontend/`             | Patient UI, separately mounted admin UI, and Nginx same-origin API proxy.                                        |
| `appointment-service/`  | Express API, role authorization, migrations, PostgreSQL repositories, and tests.                                 |
| `notification-service/` | AMQP consumer with retry, dead-letter, and idempotency behaviour.                                                |
| `k8s/`                  | Local Kubernetes examples with probes, resource limits, runtime hardening, and prepared network-policy examples. |
| `cloud-deployment/gke/` | GKE-oriented manifests with Ingress, HPA, PDB, and namespace-scoped policy examples.                             |
| `docs/`                 | Architecture, deployment, security, and API documentation.                                                       |

## Scope and limitations

- This project is not a medical record, clinical decision, billing, reminder, or real-message-delivery system.
- Secret manifests contain placeholders only. Use a managed secret solution and rotate credentials before any real deployment.
- Kubernetes manifests have been statically checked but not deployed to a real cluster in this change; network policies must be staged with the selected CNI.
- Production use requires an independent threat model, privacy/legal review, audited backups and restore testing, TLS, alerting, availability testing, and formal accessibility evaluation.
