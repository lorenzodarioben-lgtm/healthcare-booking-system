# Deployment guide

## Local Docker Compose

1. Run `npm run local:env` to write a `.env` with random credentials, or copy `.env.example` and replace each placeholder. `ENV` must be `development`, `test`, or `production`. For production mode, the API rejects placeholder/short database credentials and missing/short JWT secrets.
2. Run `docker compose up --build --detach --wait`. Outside production the API migrates and seeds itself at startup.
3. Run `npm run local:access` for a synthetic staff and patient account.
4. Verify `http://localhost:30007/ready` and, through the gateway, `http://localhost:30080/api/ready`. The gateway's own root is a plain health response; no site is served yet.

Compose starts PostgreSQL, Redis, RabbitMQ, the notification worker, API, and frontend. App images are non-root and use a read-only root filesystem. Do not treat the checked-in `.env.example` placeholders as usable credentials.

## Kubernetes

`k8s/` contains local Docker Desktop-oriented manifests; `cloud-deployment/gke/` contains a GKE-oriented package. Build/push application images and substitute registry names and secret values before applying either environment. The frontend container listens on 8080, while the Kubernetes Service intentionally exposes port 80 and forwards it to 8080.

Kubernetes readiness checks require the appointment service to query PostgreSQL. The local network-policy file is explicitly prepared guidance only; apply it only with an enforcing CNI and staged traffic validation. The GKE package includes default-deny ingress and allow rules, but needs cluster-specific DNS, load-balancer, observability, and egress review.

## Continuous integration

The CI workflow installs locked dependencies, runs lint/format checks, operational script safety tests, API and notification tests, integration tests against a PostgreSQL 16 service, a gateway configuration check, dependency audits, Compose configuration rendering, Kubernetes schema validation, image builds, and critical container scans. These are important gates, but they do not prove a deployed Kubernetes environment, real notification delivery, backup recovery, accessibility with assistive technologies, or clinical suitability.

[Verification](verification.md) lists every command and maps behaviours to the tests that prove them.

## Monitoring

`k8s/prometheus-configmap.yaml` holds both the scrape configuration and `alerts.yml`, mounted separately into the Prometheus container. The rules cover availability, server-error ratio, latency, outbox backlog and permanent failures, booking-conflict ratio, and sign-in/authorization anomalies. Each alert annotation names the [runbook](runbook.md) section for it.

There is no Alertmanager in this project, so rules evaluate and display in the Prometheus UI only. Routing, silencing, escalation, and paging are deployment concerns and are not implemented. Every threshold is a starting point chosen for a local stack, and should be re-based against real traffic before it is relied on.

`k8s/grafana-dashboard-configmap.yaml` covers request rate, per-route p95 latency, server-error ratio, booking-conflict ratio, outbox delivery outcomes and backlog, and audit activity. Every panel expression uses a metric the service actually exports; confirm with `curl -s http://localhost:30007/metrics | grep '^# HELP healthcare_'`.

## Rollout order

1. Apply database migrations before deploying replicas that need the new schema. Migrations `004` through `010` add the overlap exclusion constraint, idempotency keys, the notification outbox and its delivery lifecycle, event correlation, and the audit trail with its search indexes.
2. Migration `004` needs the `btree_gist` extension, which requires a role permitted to run `CREATE EXTENSION`. It also fails if overlapping non-cancelled appointments already exist for a clinician; resolve those first.
3. Roll out the notification worker before depending on event delivery.
4. Deploy the appointment service. Each instance runs the outbox dispatcher; claims are transaction-scoped, so running several replicas is safe and a restart cannot strand an event.
5. Test the full role-separated patient and administrator flow against the target environment.

## Operational checks

- `/live`: process liveness.
- `/ready`: PostgreSQL readiness.
- `/health`: service/database status.
- `/metrics`: Prometheus metrics, including outbox and audit signals.
- `/audit-events`: administrator-only audit search.
- `/queue/status` is not provided by the appointment API; use RabbitMQ operational tooling, the outbox metrics, and dead-letter monitoring instead.

Before relying on backups in any environment, run the restore drill: `npm run verify:backup-restore`. See [Backup and restore](backup-restore.md) for what it does and does not cover.
