# Docker Compose Local Development

Docker Compose provides a fast local runtime for the full stack without requiring Kubernetes.

## What It Runs

`docker-compose.yaml` starts:

- `frontend` - Nginx static frontend, mapped to `localhost:30080`.
- `appointment-service` - Node.js backend, mapped to `localhost:30007`.
- `appointment-migrate` - one-shot schema migration workload that must finish before the API starts.
- `notification-service` - internal notification worker with no browser-facing host port.
- `postgres` - PostgreSQL 16 with a named volume.
- `redis` - Redis 7 with a named volume for clinician caching, rate limiting, and token-session revocation.
- `rabbitmq` - RabbitMQ with the management plugin, mapped to `localhost:15672` for local queue inspection.
- `prometheus` - scrapes backend `/metrics`, mapped to `localhost:30090`.
- `grafana` - preconfigured dashboard service, mapped to `localhost:30300`.

The frontend and backend ports match the local Kubernetes NodePort setup.

## Safety Note

Do not run Docker Compose at the same time as the Docker Desktop Kubernetes stack if Kubernetes is already using ports `30007`, `30080`, `30090`, `30300`, or `31672`. Stop one runtime before starting the other.

## Commands

Start the stack:

```powershell
docker compose --env-file .env.example up --build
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

Docker Compose is useful for local development and quick review. The API has `MIGRATE_ON_STARTUP=false`; Compose runs the isolated `appointment-migrate` workload first. Create an administrator account explicitly after startup; no committed demo administrator credential exists. See the root README and [deployment guide](deployment.md) for the full setup sequence.
