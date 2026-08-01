import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const testDirectory = path.dirname(fileURLToPath(import.meta.url));
const repositoryRoot = path.resolve(testDirectory, "..", "..");

function readGkeManifest(filename) {
  return fs.readFileSync(
    path.join(repositoryRoot, "cloud-deployment", "gke", filename),
    "utf8",
  );
}

test("GKE frontend and API keep capacity during a bounded rolling rollout", () => {
  for (const filename of ["09-appointment.yaml", "10-frontend.yaml"]) {
    const manifest = readGkeManifest(filename);
    assert.match(manifest, /replicas: 2/);
    assert.match(manifest, /minReadySeconds: 10/);
    assert.match(manifest, /progressDeadlineSeconds: 300/);
    assert.match(manifest, /maxUnavailable: 0/);
    assert.match(manifest, /maxSurge: 1/);
    assert.match(manifest, /topologyKey: kubernetes\.io\/hostname/);
    assert.match(manifest, /whenUnsatisfiable: DoNotSchedule/);
    assert.match(manifest, /topologyKey: topology\.kubernetes\.io\/zone/);
    assert.match(manifest, /whenUnsatisfiable: ScheduleAnyway/);
  }
});

test("GKE autoscaling avoids rapid scale-down after a load spike", () => {
  const hpa = readGkeManifest("11-hpa.yaml");
  assert.match(hpa, /minReplicas: 2/);
  assert.match(hpa, /scaleDown:\s+stabilizationWindowSeconds: 300/s);
  assert.match(hpa, /type: Pods\s+value: 1\s+periodSeconds: 60/s);
});

test("the single notification worker also uses a no-gap rolling strategy", () => {
  const notification = readGkeManifest("07-notification.yaml");
  assert.match(notification, /replicas: 1/);
  assert.match(notification, /maxUnavailable: 0/);
  assert.match(notification, /maxSurge: 1/);
});
