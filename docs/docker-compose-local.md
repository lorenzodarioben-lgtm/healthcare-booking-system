# Docker Compose Local Development

Docker Compose provides a fast local runtime for the full stack without requiring Kubernetes.

## What It Runs

`docker-compose.yaml` starts (all host ports bound to loopback `127.0.0.1` only):

- `frontend` - Nginx static frontend, mapped to `127.0.0.1:30080`.
- `appointment-service` - Node.js backend, mapped to `127.0.0.1:30007`.
- `notification-service` - RabbitMQ notification worker, mapped to `127.0.0.1:14000` for local `/queue/status` diagnostics.
- `postgres` - PostgreSQL 16 with a named volume.
- `redis` - Redis 7 with a named volume for clinician caching, rate limiting, and token-session revocation.
- `rabbitmq` - RabbitMQ with the management plugin, mapped to `127.0.0.1:15672` for local queue inspection.

Prometheus and Grafana reference manifests live in `k8s/` rather than `docker-compose.yaml`.

## Safety Note

Do not run Docker Compose at the same time as the Docker Desktop Kubernetes stack or `scripts/local-preview.mjs` if another process is already using ports `30007` or `30080`. Stop one runtime before starting the other.

## Commands

1. Copy `.env.example` to `.env` and replace every `replace-with-*` value with real local credentials (the API refuses placeholder `DB_PASSWORD` and `JWT_SECRET` values).
2. Start the stack:

```powershell
docker compose up --build
```

Stop the stack without deleting volumes:

```powershell
docker compose down
```

Remove Compose-created local data deliberately:

```powershell
docker compose down -v
```

## Scope

Docker Compose is useful for local development and quick review. Create an administrator account explicitly after startup; no committed demo administrator credential exists. See the root README and [deployment guide](deployment.md) for the full setup sequence.
