// Makes the two people the film needs, in the README's own throwaway stack.
//   node scripts/readme/people.mjs <env-file> <people.env>
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";

const [envFile, out] = process.argv.slice(2);
const word = () => randomBytes(24).toString("base64url");
const [staff, patient] = [{ email: "desk@example.test", password: word() }, { email: "robin@example.test", password: word(), fullName: "Robin Sample" }];
execFileSync("docker", ["compose", "-p", "harbour-drills", "--env-file", envFile, "-f", "docker-compose.yaml", "-f", "scripts/readme/drills/compose.yaml", "exec", "-T", "-e", "ADMIN_EMAIL", "-e", "ADMIN_PASSWORD", "appointment-service", "node", "src/cli/create-admin.js"], { env: { ...process.env, ADMIN_EMAIL: staff.email, ADMIN_PASSWORD: staff.password }, stdio: "ignore" });
const made = await fetch("http://localhost:31080/api/auth/register", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(patient) });
if (!made.ok) throw new Error(`The patient was refused: ${made.status}`);
writeFileSync(out, `STAFF_EMAIL=${staff.email}\nSTAFF_PASSWORD=${staff.password}\nPATIENT_EMAIL=${patient.email}\nPATIENT_PASSWORD=${patient.password}\n`, { mode: 0o600 });
console.log("Two people made. Their passwords are in", out);
