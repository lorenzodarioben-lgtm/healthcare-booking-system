# Apply the current local Kubernetes manifests in a safe order.
# This script does not delete resources, delete PVCs, prune images, or reset data.

$ErrorActionPreference = "Stop"
$ProjectRoot = Split-Path -Parent $PSScriptRoot
$K8sDir = Join-Path $ProjectRoot "k8s"

$Manifests = @(
  "appointment-configmap.yaml",
  "postgres-secret.yaml",
  "auth-secret.yaml",
  "rabbitmq-secret.yaml",
  "postgres-service.yaml",
  "postgres-statefulset.yaml",
  "rbac-appointment-read-config.yaml",
  "rabbitmq-service.yaml",
  "rabbitmq-management-service.yaml",
  "rabbitmq-statefulset.yaml",
  "notification-deployment.yaml",
  "notification-service.yaml",
  "redis-deployment.yaml",
  "redis-service.yaml",
  "prometheus-configmap.yaml",
  "prometheus-deployment.yaml",
  "prometheus-service.yaml",
  "grafana-datasource-configmap.yaml",
  "grafana-dashboard-configmap.yaml",
  "grafana-deployment.yaml",
  "grafana-service.yaml",
  "appointment-deployment.yaml",
  "appointment-service.yaml",
  "frontend-deployment.yaml",
  "frontend-service.yaml",
  "appointment-hpa.yaml",
  "appointment-pdb.yaml",
  "frontend-pdb.yaml",
  "notification-pdb.yaml",
  "rabbitmq-pdb.yaml"
)

Push-Location $K8sDir
try {
  foreach ($Manifest in $Manifests) {
    Write-Host "Applying $Manifest"
    kubectl apply -f $Manifest
    if ($LASTEXITCODE -ne 0) { throw "kubectl apply failed for $Manifest (exit $LASTEXITCODE)" }
  }
} finally {
  Pop-Location
}

Write-Host "Current local stack applied. Replace placeholder Secrets in postgres-secret/auth-secret/rabbitmq-secret before starting workloads."
