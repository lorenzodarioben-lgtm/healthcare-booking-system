# GKE Deployment Package

This folder is an ordered Kubernetes manifest set for deploying the Healthcare Appointment Booking System to Google Kubernetes Engine.

## What This Package Contains

| File                                 | Purpose                                                                                          |
| ------------------------------------ | ------------------------------------------------------------------------------------------------ |
| `00-namespace-and-storageclass.yaml` | `healthcare` namespace isolation and `healthcare-hdd` StorageClass.                              |
| `01-rbac.yaml`                       | Least-privilege ServiceAccount, Role, and RoleBinding.                                           |
| `02-config-and-secrets.yaml`         | ConfigMap and placeholder Secrets. Replace values before applying.                               |
| `03-network-policies.yaml`           | Default-deny ingress and selective allow rules for a GKE cluster with NetworkPolicy enforcement. |
| `04-postgres.yaml`                   | PostgreSQL StatefulSet and Service on the cloud StorageClass.                                    |
| `05-redis.yaml`                      | Redis cache Deployment and Service.                                                              |
| `06-rabbitmq.yaml`                   | RabbitMQ StatefulSet and Service for async messaging.                                            |
| `07-notification.yaml`               | Notification worker Deployment and Service.                                                      |
| `08-backendconfig.yaml`              | GKE load-balancer health-check configuration.                                                    |
| `08-migrate-job.yaml`                | One-shot PostgreSQL migration Job that completes before the API rollout.                         |
| `09-appointment.yaml`                | Backend Deployment and Service using registry-hosted images.                                     |
| `10-frontend.yaml`                   | Frontend Deployment and Service using registry-hosted images.                                    |
| `11-hpa.yaml`                        | HorizontalPodAutoscaler for the backend.                                                         |
| `12-pdb.yaml`                        | PodDisruptionBudgets for availability during voluntary disruptions.                              |
| `13-ingress.yaml`                    | GKE Ingress for external HTTP access.                                                            |
| `deploy-gke.ps1`                     | Documented deployment helper.                                                                    |

## Key Differences From Local Kubernetes

| Concern                | Local Docker Desktop                        | GKE Package                                         |
| ---------------------- | ------------------------------------------- | --------------------------------------------------- |
| Namespace              | default namespace                           | dedicated `healthcare` namespace                    |
| Images                 | local image names, `imagePullPolicy: Never` | registry images, `imagePullPolicy: Always`          |
| External access        | NodePort                                    | GKE Ingress and HTTP load balancer                  |
| Storage                | Docker Desktop hostpath-backed PVCs         | persistent disks through `healthcare-hdd`           |
| NetworkPolicy          | prepared local examples                     | enforced policies when the cluster supports them    |
| Backend replicas / HPA | local demo sizing                           | cloud-oriented replica and autoscaling settings     |
| RabbitMQ management UI | NodePort locally                            | internal only; use `kubectl port-forward` if needed |

## Deployment Summary

See `deploy-gke.ps1` for the exact command sequence. High level:

1. Authenticate with `gcloud` and select your project.
2. Create a VPC-native GKE cluster with NetworkPolicy support.
3. Build and push the three application images to a registry.
4. Replace `REPLACE_DOCKERHUB_USER`, domain placeholders, and Secret values.
5. Apply the migration Job and wait for it to complete before rolling out the API.
6. Check rollout status and read the Ingress address.
7. Tear down unused cloud resources to control cost.

## Production Considerations

- The frontend uses same-origin `/api` routing outside localhost; its Nginx container proxies to the in-namespace appointment service.
- The `appointment-migrate` Job is the only production migration path; API pods set `MIGRATE_ON_STARTUP=false`.
- Frontend and API rollouts require a ready replacement before removing an old pod, spread replicas across nodes when capacity permits, and prefer zone spread without making a small single-zone cluster unschedulable.
- Placeholders only are committed for Secrets. Use Secret Manager, External Secrets, or a similar tool for real deployments.
- Use TLS and a custom domain for real traffic.
- Consider Cloud SQL instead of in-cluster PostgreSQL for production operations.
- Add backup/restore, alerting, log retention, and capacity planning before production use.
