# =====================================================================
# GKE deployment helper for the Healthcare Appointment Booking System.
#
# This helper documents repeatable steps to deploy to Google Kubernetes Engine.
# It requires a Google
# Cloud account with billing enabled and the gcloud + kubectl + docker CLIs.
#
# Review every variable before running. Running this WILL incur GCP charges.
# Tear down afterwards with: kubectl delete namespace healthcare; gcloud container clusters delete ...
# =====================================================================

$ErrorActionPreference = "Stop"

# ---- Configuration (EDIT THESE) ----
$ProjectId    = "REPLACE_GCP_PROJECT_ID"
$Region       = "australia-southeast1"
$Zone         = "australia-southeast1-a"
$ClusterName  = "healthcare-cluster"
$DockerHubUser = "REPLACE_DOCKERHUB_USER"
$Tag          = "v1"
$ManifestDir  = $PSScriptRoot

Write-Host "== 1. Authenticate and select project =="
# gcloud auth login
# gcloud config set project $ProjectId

Write-Host "== 2. Create a VPC-native GKE cluster with NetworkPolicy enforcement =="
# A small node pool keeps cost down. Dataplane V2 (or --enable-network-policy) is
# required for the NetworkPolicies in 03-network-policies.yaml to be ENFORCED.
# gcloud container clusters create $ClusterName `
#   --zone $Zone `
#   --num-nodes 2 `
#   --machine-type e2-small `
#   --enable-ip-alias `
#   --enable-dataplane-v2 `
#   --release-channel regular

# gcloud container clusters get-credentials $ClusterName --zone $Zone

Write-Host "== 3. Build and push images to Docker Hub =="
$root = Resolve-Path (Join-Path $ManifestDir "..\..")
# docker build -t "$DockerHubUser/appointment-service:$Tag" (Join-Path $root "appointment-service")
# docker build -t "$DockerHubUser/notification-service:$Tag" (Join-Path $root "notification-service")
# docker build -t "$DockerHubUser/healthcare-frontend:$Tag" (Join-Path $root "frontend")
# docker push "$DockerHubUser/appointment-service:$Tag"
# docker push "$DockerHubUser/notification-service:$Tag"
# docker push "$DockerHubUser/healthcare-frontend:$Tag"

Write-Host "== 4. Substitute the image placeholder in the manifests =="
# Replaces REPLACE_DOCKERHUB_USER in the GKE manifests with your Docker Hub user.
# Writes rendered copies into a .rendered folder so the source manifests stay clean.
$rendered = Join-Path $ManifestDir ".rendered"
New-Item -ItemType Directory -Force -Path $rendered | Out-Null
Get-ChildItem -Path $ManifestDir -Filter "*.yaml" | ForEach-Object {
  (Get-Content -Raw $_.FullName).Replace("REPLACE_DOCKERHUB_USER", $DockerHubUser) |
    Set-Content -Encoding utf8 (Join-Path $rendered $_.Name)
}
Write-Host "Rendered manifests written to $rendered"
Write-Host "NOTE: also set real Secret values in 02-config-and-secrets.yaml (or create Secrets out-of-band) before applying."

Write-Host "== 5. Apply manifests in order =="
# kubectl apply -f (Join-Path $rendered "00-namespace-and-storageclass.yaml")
# kubectl apply -f (Join-Path $rendered "01-rbac.yaml")
# kubectl apply -f (Join-Path $rendered "02-config-and-secrets.yaml")
# kubectl apply -f (Join-Path $rendered "03-network-policies.yaml")
# kubectl apply -f (Join-Path $rendered "04-postgres.yaml")
# kubectl delete -f (Join-Path $rendered "08-migrate-job.yaml") --ignore-not-found
# kubectl apply -f (Join-Path $rendered "08-migrate-job.yaml")
# kubectl -n healthcare wait --for=condition=complete job/appointment-migrate --timeout=300s
# kubectl apply -f (Join-Path $rendered "05-redis.yaml")
# kubectl apply -f (Join-Path $rendered "06-rabbitmq.yaml")
# kubectl apply -f (Join-Path $rendered "07-notification.yaml")
# kubectl apply -f (Join-Path $rendered "08-backendconfig.yaml")
# kubectl apply -f (Join-Path $rendered "09-appointment.yaml")
# kubectl apply -f (Join-Path $rendered "10-frontend.yaml")
# kubectl apply -f (Join-Path $rendered "11-hpa.yaml")
# kubectl apply -f (Join-Path $rendered "12-pdb.yaml")
# kubectl apply -f (Join-Path $rendered "13-ingress.yaml")

Write-Host "== 6. Wait for rollout and read the public Ingress IP =="
# kubectl -n healthcare rollout status deployment/appointment-service --timeout=180s
# kubectl -n healthcare rollout status deployment/healthcare-frontend --timeout=180s
# kubectl -n healthcare get ingress healthcare-ingress   # ADDRESS column = public IP

Write-Host "== 7. Verify =="
# kubectl -n healthcare get pods,svc,hpa,pdb,networkpolicy
# kubectl -n healthcare get pvc

Write-Host "Done. Remember to delete unused cloud resources to avoid ongoing charges."
