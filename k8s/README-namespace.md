# Namespace Isolation Note

`namespace.yaml` defines a prepared `healthcare` namespace for isolating this project from other workloads.

The current Docker Desktop Kubernetes scripts deploy into the `default` namespace to keep local NodePorts, PVC names, and helper scripts simple.

For a fresh-cluster deployment, the namespace migration path would be:

1. Apply `k8s/namespace.yaml`.
2. Add `metadata.namespace: healthcare` to every project manifest or deploy with `kubectl -n healthcare`.
3. Recreate Secrets, ConfigMaps, Services, Deployments, StatefulSets, HPA, PDBs, and RBAC in that namespace.
4. Create or migrate the PostgreSQL PVC deliberately.
5. Update verification scripts to include `-n healthcare`.

The namespace object can be applied by itself, but moving a StatefulSet/PVC between namespaces is not an in-place operation.
