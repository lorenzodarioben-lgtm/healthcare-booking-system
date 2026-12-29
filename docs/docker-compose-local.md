# Docker Compose local development

Runs the whole backend on one computer, without Kubernetes. The [Phase 2 handoff](phase-2-handoff.md) has a worked example of using it.

## What it runs

| Service                | Purpose                                                    | Address                  |
| ---------------------- | ---------------------------------------------------------- | ------------------------ |
| `frontend`             | Nginx gateway: `/api/` and a plain health response at `/`  | `http://localhost:30080` |
| `appointment-service`  | The API                                                    | `http://localhost:30007` |
| `notification-service` | Worker that records simulated deliveries                   | `http://localhost:14000` |
| `rabbitmq`             | Broker, with its management page                           | `http://localhost:15672` |
| `postgres`, `redis`    | Storage, and sessions, rate limits and the clinician cache | Not published            |

Every port is published on `127.0.0.1` only. Change one with `API_PORT`, `GATEWAY_PORT`, `NOTIFICATION_PORT` or `RABBITMQ_MANAGEMENT_PORT` in `.env`. The local Kubernetes setup uses `30007` and `30080` too, so run one or the other. Prometheus and Grafana are part of the Kubernetes setup only.

## Commands

From the repository root, in PowerShell:

```powershell
npm ci
npm run local:env
docker compose up --build --detach --wait
npm run local:access
```

- `local:env` writes `.env` with random credentials. It refuses to replace an existing one, because the database volume keeps the password it was created with.
- The API applies migrations and adds fictional clinicians when it starts. Restarting repeats neither, and never undoes an administrator's change.
- `local:access` creates one synthetic staff and one patient account and writes their passwords to `.env.access`. Git ignores both files.

Add a synthetic fortnight of visits. Running it again adds nothing that is already there:

```powershell
docker compose exec appointment-service node src/cli/seed.js --demo-visits
```

Check it, without changing anything:

```powershell
powershell -ExecutionPolicy Bypass -File scripts/verify-system.ps1
```

Stop, keeping the data:

```powershell
docker compose down
```

Start again from nothing. This permanently deletes this project's local database, sessions and queue, and the two generated files:

```powershell
docker compose down --volumes
Remove-Item .env, .env.access
```
