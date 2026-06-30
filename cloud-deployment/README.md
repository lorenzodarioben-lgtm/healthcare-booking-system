# GKE Cloud Deployment

This folder contains the migration notes and Kubernetes artifacts for running the Healthcare Appointment Booking System on Google Kubernetes Engine.

## Deployment Scope

- Local runtime: Docker Desktop Kubernetes.
- Cloud target: Google Kubernetes Engine.
- Local image policy: `imagePullPolicy: Never`.
- Cloud image policy: registry-qualified images with `imagePullPolicy: Always`.
- Local external access: NodePort Services on `30080`, `30007`, `30090`, `30300`, and `31672`.
- Cloud external access: GKE Ingress backed by a Google Cloud HTTP load balancer.
- Stateful data: PostgreSQL and RabbitMQ StatefulSets with persistent disks.
- Observability: backend `/metrics`, plus Prometheus/Grafana in the local stack.

## Cloud Migration Changes

For GKE or a similar managed Kubernetes service, the main changes are:

- Push images to Docker Hub, Google Artifact Registry, or GitHub Container Registry.
- Replace local image names with registry-qualified image names.
- Replace NodePort-first access with Ingress or LoadBalancer access.
- Use a cloud StorageClass for persistent volumes.
- Keep real secrets out of source control.
- Enforce NetworkPolicies with a supported CNI.
- Decide whether PostgreSQL should stay in-cluster or move to a managed database such as Cloud SQL.
- Add production monitoring, alerting, backups, and TLS if the system is promoted beyond demo scope.

## Included Files

- `gke/` - ordered GKE manifest set with namespace, StorageClass, RBAC, config/secrets, NetworkPolicies, PostgreSQL, Redis, RabbitMQ, notification service, BackendConfig, backend, frontend, HPA, PDBs, and Ingress.
- `gke/deploy-gke.ps1` - documented deployment helper.
- `gke/README.md` - GKE package details.
- `gke-notes.md` - practical migration checklist and risk notes.

## Region Note

For an Australian healthcare scenario, `australia-southeast1` is a reasonable starting point for latency and data-location discussion. For real workloads, choose regions based on legal, privacy, latency, cost, and availability requirements.

## Important

The GKE files contain placeholders. Replace image names, domain names, and secret values before deploying. Do not commit real credentials, live project IDs, or public endpoint details.
