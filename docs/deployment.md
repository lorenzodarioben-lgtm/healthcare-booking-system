# Deployment guide

## Local Docker Compose

1. Copy `.env.example` to `.env`; replace each placeholder. `ENV` must be `development`, `test`, or `production`. For production mode, the API rejects placeholder/short database credentials and missing/short JWT secrets.
2. Run `docker compose up --build`.
3. Run migrations, seeds, and administrator bootstrap as described in the root README.
4. Verify `http://localhost:30007/ready`, then use the patient UI at `http://localhost:30080`.

Compose starts PostgreSQL, Redis, RabbitMQ, the notification worker, API, and frontend. App images are non-root and use a read-only root filesystem. Do not treat the checked-in `.env.example` placeholders as usable credentials.

## Kubernetes

`k8s/` contains local Docker Desktop-oriented manifests; `cloud-deployment/gke/` contains a GKE-oriented package. Build/push application images and substitute registry names and secret values before applying either environment. The frontend container listens on 8080, while the Kubernetes Service intentionally exposes port 80 and forwards it to 8080.

Kubernetes readiness checks require the appointment service to query PostgreSQL. The local network-policy file is explicitly prepared guidance only; apply it only with an enforcing CNI and staged traffic validation. The GKE package includes default-deny ingress and allow rules, but needs cluster-specific DNS, load-balancer, observability, and egress review.

## Continuous integration

The CI workflow installs locked dependencies, runs lint/format checks, API and notification tests, frontend accessibility smoke checks, dependency audits, Compose configuration rendering, Kubernetes schema validation, image builds, and critical container scans. These are important gates, but they do not prove a deployed Kubernetes environment, real notification delivery, backup recovery, accessibility with assistive technologies, or clinical suitability.

## Operational checks

- `/live`: process liveness.
- `/ready`: PostgreSQL readiness.
- `/health`: service/database status.
- `/metrics`: Prometheus metrics.
- `/queue/status` is not provided by the production API; use RabbitMQ operational tooling and dead-letter metrics instead.

Run database migrations before deploying application replicas that need the new schema. Roll out the notification worker before depending on event delivery, and test the full role-separated patient/admin flow against the target environment.
