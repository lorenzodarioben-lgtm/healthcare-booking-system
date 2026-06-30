# GKE Migration Notes

This document summarizes the changes needed to move the local Docker Desktop Kubernetes deployment to Google Kubernetes Engine.

## Image Registry

The local manifests use images such as:

- `appointment-service:latest`
- `healthcare-frontend:latest`
- `notification-service:latest`

That works locally because Docker Desktop Kubernetes can see locally built images and the manifests use `imagePullPolicy: Never`.

For GKE, push images to a registry, for example:

- `australia-southeast1-docker.pkg.dev/<project>/<repo>/appointment-service:<tag>`
- `australia-southeast1-docker.pkg.dev/<project>/<repo>/healthcare-frontend:<tag>`
- `australia-southeast1-docker.pkg.dev/<project>/<repo>/notification-service:<tag>`

The cloud manifests should use `imagePullPolicy: IfNotPresent` or `Always`.

## External Access

The local stack uses NodePort for predictable local access:

- frontend: `localhost:30080`
- backend: `localhost:30007`

On GKE, expose the frontend through an Ingress backed by a Google Cloud HTTP load balancer. Backend API routes can be served through the same host or through a separate API host.

## Storage

The local PostgreSQL PVC uses Docker Desktop storage. On GKE, the PostgreSQL StatefulSet binds to a StorageClass backed by persistent disks. `cloud-deployment/gke/00-namespace-and-storageclass.yaml` defines the `healthcare-hdd` StorageClass used by the cloud package.

For a production healthcare system, Cloud SQL would often be preferable to self-managed PostgreSQL in Kubernetes. Keeping PostgreSQL as a StatefulSet here keeps the project self-contained and demonstrates stateful Kubernetes workloads.

## Security

The local project applies RBAC for the appointment service. The GKE package also uses a dedicated namespace and NetworkPolicies. A production cloud deployment should further revisit:

- Workload Identity.
- Secret management.
- NetworkPolicy enforcement with a supported CNI.
- TLS termination at the Ingress or load balancer.
- Separate namespaces for environments.

## Cost Controls

Cloud cost controls include:

- Small node pools for demos.
- Autoscaling limits.
- Standard persistent disks where appropriate.
- Removing unused resources promptly.
- Avoiding large monitoring stacks unless needed.

## Production Hardening

Before real use, add TLS/custom domain support, managed secret storage, backup and restore, alerting, stronger authentication rules, log retention, and capacity planning.
