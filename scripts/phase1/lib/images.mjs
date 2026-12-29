// Scans exactly the images the live suites ran, with the scanner version and policy
// that CI uses. The scanner reads a saved archive and never sees the Docker socket.
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { run } from "./process.mjs";

// The version aquasecurity/trivy-action v0.36.0 installs in CI, fixed by digest.
export const TRIVY =
  "ghcr.io/aquasecurity/trivy:0.70.0@sha256:be1190afcb28352bfddc4ddeb71470835d16462af68d310f9f4bca710961a41e";
const KUBECONFORM =
  "ghcr.io/yannh/kubeconform:v0.6.7@sha256:0925177fb05b44ce18574076141b5c3d83235e1904d3f952182ac99ddc45762c";
const SERVICES = ["appointment-service", "notification-service", "frontend"];

export async function scanImages(stack) {
  const archives = join(stack.directory, "images");
  const cache = `${stack.project}-trivy-cache`;
  mkdirSync(archives, { recursive: true });
  const labels = ["--label", `harbour.phase1=${stack.project}`];
  const trivy = (args, timeoutMs = 300000) =>
    run(
      "docker",
      [
        "run",
        "--rm",
        ...labels,
        "--security-opt",
        "no-new-privileges",
        "--volume",
        `${cache}:/root/.cache/trivy`,
        "--volume",
        `${archives}:/images:ro`,
        TRIVY,
        ...args,
      ],
      { timeoutMs },
    );
  try {
    const volume = await run("docker", ["volume", "create", ...labels, cache]);
    if (!volume.ok) throw new Error(volume.output);
    const [database, ...saved] = await Promise.all([
      trivy(["image", "--download-db-only", "--quiet"]),
      ...SERVICES.map((service) =>
        run(
          "docker",
          [
            "image",
            "save",
            "--output",
            join(archives, `${service}.tar`),
            `${stack.project}-${service}`,
          ],
          { timeoutMs: 180000 },
        ),
      ),
    ]);
    if (!database.ok)
      return {
        ok: false,
        observation: "",
        problem: `BLOCKED: the vulnerability database could not be downloaded\n${database.output.slice(-800)}`,
      };
    const failed = saved.find((result) => !result.ok);
    if (failed) throw new Error(failed.output);
    const lines = [];
    const problems = [];
    for (const service of SERVICES) {
      const scan = await trivy([
        "image",
        "--input",
        `/images/${service}.tar`,
        "--skip-db-update",
        "--severity",
        "CRITICAL",
        "--ignore-unfixed",
        "--exit-code",
        "1",
        "--format",
        "json",
        "--quiet",
      ]);
      let report = null;
      try {
        report = JSON.parse(scan.stdout);
      } catch {
        /* reported below */
      }
      const found = (report?.Results ?? []).flatMap(
        (item) => item.Vulnerabilities ?? [],
      );
      // A clean exit without a list of examined packages is not a scan.
      const examined = (report?.Results ?? []).map((item) => item.Type);
      if (!scan.ok || !examined.length || found.length)
        problems.push(
          `${service}: ${found.map((item) => `${item.VulnerabilityID} ${item.PkgName}`).join(", ") || scan.output.slice(-600) || "nothing was examined"}`,
        );
      lines.push(
        `${service} 0 critical (${[...new Set(examined)].join(", ")})`,
      );
    }
    return {
      ok: problems.length === 0,
      observation: problems.length ? "" : `Trivy 0.70.0: ${lines.join("; ")}`,
      problem: problems.join("\n") || undefined,
    };
  } finally {
    await run("docker", ["volume", "rm", "--force", cache]);
    rmSync(archives, { recursive: true, force: true });
  }
}

export async function checkManifests(root, project) {
  const result = await run(
    "docker",
    [
      "run",
      "--rm",
      "--label",
      `harbour.phase1=${project}`,
      "--volume",
      `${join(root, "k8s")}:/work/k8s:ro`,
      "--volume",
      `${join(root, "cloud-deployment", "gke")}:/work/gke:ro`,
      KUBECONFORM,
      "-summary",
      "-output",
      "text",
      "-ignore-missing-schemas",
      "-ignore-filename-pattern",
      ".*\\.(md|sh|ps1|json)$",
      "/work/k8s",
      "/work/gke",
    ],
    { timeoutMs: 180000 },
  );
  const summary = result.output.match(/Summary: .*/)?.[0] ?? "";
  const valid = Number(summary.match(/Valid: (\d+)/)?.[1] ?? 0);
  return {
    ok: result.ok && valid > 0,
    observation: result.ok && valid > 0 ? `kubeconform: ${summary}` : "",
    problem: result.ok && valid > 0 ? undefined : result.output.slice(-1500),
  };
}
