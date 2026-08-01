import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const testDirectory = path.dirname(fileURLToPath(import.meta.url));
const repositoryRoot = path.resolve(testDirectory, "..", "..");

function readRepositoryFile(...segments) {
  return fs.readFileSync(path.join(repositoryRoot, ...segments), "utf8");
}

test("Compose runs migrations as a one-shot dependency instead of inside the API process", () => {
  const compose = readRepositoryFile("docker-compose.yaml");
  assert.match(
    compose,
    /appointment-migrate:\s+build:\s+context: \.\/appointment-service/s,
  );
  assert.match(compose, /restart: "no"/);
  assert.match(compose, /command: \["node", "src\/cli\/migrate\.js"\]/);
  assert.match(
    compose,
    /appointment-migrate:\s+condition: service_completed_successfully/s,
  );
  assert.match(compose, /MIGRATE_ON_STARTUP: "false"/);
});

test("Kubernetes migration Jobs are bounded, hardened, and use the API image", () => {
  for (const [directory, filename, image] of [
    [
      "cloud-deployment/gke",
      "08-migrate-job.yaml",
      "docker.io/REPLACE_DOCKERHUB_USER/appointment-service:v1",
    ],
    ["k8s", "appointment-migrate-job.yaml", "appointment-service:latest"],
  ]) {
    const job = readRepositoryFile(directory, filename);
    assert.match(job, /kind: Job/);
    assert.match(job, /backoffLimit: 3/);
    assert.match(job, /activeDeadlineSeconds: 300/);
    assert.match(job, /ttlSecondsAfterFinished: 86400/);
    assert.match(
      job,
      new RegExp(`image: ${image.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`),
    );
    assert.match(job, /command: \["node", "src\/cli\/migrate\.js"\]/);
    assert.match(job, /automountServiceAccountToken: false/);
    assert.match(job, /readOnlyRootFilesystem: true/);
    assert.match(job, /MIGRATE_ON_STARTUP\s+value: "false"/s);
  }
});

test("migration Jobs retain the explicit PostgreSQL network path while API pods skip startup migrations", () => {
  const gkeNetworkPolicy = readRepositoryFile(
    "cloud-deployment",
    "gke",
    "03-network-policies.yaml",
  );
  const localNetworkPolicy = readRepositoryFile(
    "k8s",
    "networkpolicy-appointment-to-postgres.yaml",
  );
  const gkeDeployment = readRepositoryFile(
    "cloud-deployment",
    "gke",
    "09-appointment.yaml",
  );
  const localDeployment = readRepositoryFile(
    "k8s",
    "appointment-deployment.yaml",
  );
  assert.match(gkeNetworkPolicy, /app: appointment-migrate/);
  assert.match(localNetworkPolicy, /app: appointment-migrate/);
  assert.match(gkeDeployment, /MIGRATE_ON_STARTUP\s+value: "false"/s);
  assert.match(localDeployment, /MIGRATE_ON_STARTUP\s+value: "false"/s);
});
