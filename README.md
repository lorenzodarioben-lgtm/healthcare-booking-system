# Healthcare Appointment Booking System

A containerized healthcare booking demo that runs across Docker Compose, local Kubernetes, and a Google Kubernetes Engine manifest set. The project is structured to show a realistic multi-service application: a static frontend, an Express appointment API, PostgreSQL persistence, Redis caching and rate limiting, RabbitMQ-backed notification events, and Prometheus/Grafana observability.

## Highlights

- Appointment, patient, and doctor registry APIs built with Node.js and Express.
- PostgreSQL StatefulSet with persistent storage for application data.
- Redis for optional specialist caching, fail-open rate limiting, and demo admin sessions.
- RabbitMQ queue path for appointment confirmation events, with HTTP fallback.
- Internal notification service that records simulated confirmation events.
- Nginx-hosted frontend for booking, editing, filtering, and deleting appointments.
- Kubernetes manifests for Deployments, Services, ConfigMaps, Secrets, RBAC, HPA, PDBs, StatefulSets, and health probes.
- Local Prometheus and Grafana stack for backend metrics.
- GKE-ready manifest package with namespace isolation, cloud storage, NetworkPolicies, BackendConfig, HPA, PDBs, and Ingress.
- GitHub Actions workflow for dependency install, service tests, and configuration validation.

## Architecture

```text
Browser
  -> Nginx frontend
  -> appointment-service
       -> PostgreSQL
       -> Redis
       -> RabbitMQ
       -> notification-service

Prometheus -> appointment-service /metrics
Grafana    -> Prometheus
```

The appointment service remains stateless. Persistent data lives in PostgreSQL, cached data and sessions live in Redis, and asynchronous notification work is passed through RabbitMQ.

## Repository Layout

| Path | Purpose |
| --- | --- |
| `appointment-service/` | Express backend, database setup, auth/session scaffold, API tests. |
| `notification-service/` | Internal Express service for simulated appointment confirmations. |
| `frontend/` | Static HTML/CSS/JavaScript UI served by Nginx. |
| `k8s/` | Local Docker Desktop Kubernetes manifests. |
| `cloud-deployment/gke/` | GKE-oriented manifests and deployment helper. |
| `docs/` | API reference, OpenAPI spec, and local Docker Compose notes. |
| `scripts/` | Build, deploy, smoke-test, verification, and safe CRUD helpers. |
| `.github/workflows/ci.yml` | CI workflow for tests and config validation. |

## Local Run With Docker Compose

Docker Compose is the quickest way to run the full stack locally:

```powershell
docker compose --env-file .env.example up --build
```

Useful local URLs:

| Service | URL |
| --- | --- |
| Frontend | `http://localhost:30080` |
| Backend health | `http://localhost:30007/health` |
| Backend API | `http://localhost:30007/appointments` |
| Prometheus | `http://localhost:30090` |
| Grafana | `http://localhost:30300` |
| RabbitMQ management | `http://localhost:15672` |

Stop without deleting volumes:

```powershell
docker compose down
```

Remove local Compose data deliberately:

```powershell
docker compose down -v
```

## Local Kubernetes

The Kubernetes manifests are designed for Docker Desktop Kubernetes and local images. Build images first:

```powershell
.\scripts\build-images.ps1
```

Apply the current stack in a safe order:

```powershell
.\scripts\deploy-current-stack.ps1
```

Run a quick runtime check:

```powershell
.\scripts\smoke-test.ps1
```

Run the fuller read-only verification script:

```powershell
.\scripts\verify-system.ps1
```

Local Kubernetes URLs:

| Service | URL |
| --- | --- |
| Frontend | `http://localhost:30080` |
| Backend | `http://localhost:30007` |
| Prometheus | `http://localhost:30090` |
| Grafana | `http://localhost:30300` |
| RabbitMQ management | `http://localhost:31672` |

The local manifests use `imagePullPolicy: Never` for locally built application images. External images such as Redis, RabbitMQ, Prometheus, and Grafana are pulled normally.

## API Surface

Primary backend endpoints:

| Method | Endpoint | Purpose |
| --- | --- | --- |
| `GET` | `/live` | Liveness probe. |
| `GET` | `/ready` | Readiness probe with PostgreSQL check. |
| `GET` | `/health` | Runtime status and database connectivity. |
| `GET` | `/appointments` | List appointments. |
| `POST` | `/appointments` | Create an appointment. |
| `GET` | `/appointments/:id` | Fetch one appointment. |
| `PUT` | `/appointments/:id` | Update an appointment. |
| `DELETE` | `/appointments/:id` | Delete an appointment. |
| `GET` | `/patients` | List patient records. |
| `GET` | `/doctors` | List doctor records. |
| `GET` | `/specialists` | Return the cached specialist list. |
| `GET` | `/cache/status` | Redis cache status. |
| `GET` | `/rate-limit/status` | Redis-backed rate limiter status. |
| `GET` | `/queue/status` | RabbitMQ publishing status. |
| `GET` | `/metrics` | Prometheus text metrics. |
| `GET` | `/stats` | Dashboard statistics. |
| `GET` | `/load` | Bounded CPU load endpoint for HPA testing. |

See [docs/api-reference.md](docs/api-reference.md) and [docs/openapi.yaml](docs/openapi.yaml) for the full contract.

## Tests

Install and run backend tests:

```powershell
cd appointment-service
npm.cmd ci
npm.cmd test
cd ..
```

Install and run notification-service tests:

```powershell
cd notification-service
npm.cmd ci
npm.cmd test
cd ..
```

The tests import the Express apps directly and use fixtures/mocks where needed, so they do not require a live Kubernetes cluster.

## CI

The GitHub Actions workflow in `.github/workflows/ci.yml` runs:

- `npm ci` and `npm test` for `appointment-service`.
- `npm ci` and `npm test` for `notification-service`.
- `docker compose config`.
- A manifest listing check for `k8s/*.yaml`.

## Cloud Deployment

The `cloud-deployment/gke/` folder contains an ordered GKE manifest package. It adapts the local stack for a managed Kubernetes cluster by adding namespace isolation, cloud persistent disks, Ingress, BackendConfig, GKE-enforced NetworkPolicies, registry-hosted images, HPA, and PDBs.

Before applying the cloud package, replace placeholder image names and secret values. Real credentials, project IDs, and public IPs should not be committed.

## Scope Notes

- The notification service simulates confirmations and does not send real email or SMS.
- Demo credentials and Kubernetes Secret values are placeholders only.
- The local Ingress and local hardening NetworkPolicy manifests are included as prepared examples, but the local Docker Desktop runtime uses NodePort access.
- Production hardening would need TLS, managed secret storage, stronger auth policies, alerting, backup/restore planning, and capacity sizing.
