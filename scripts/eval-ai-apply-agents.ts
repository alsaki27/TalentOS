import fs from "node:fs";
import path from "node:path";

const fixtureRoot = path.join(process.cwd(), "src/test/fixtures/ai-apply-agents");
const files = fs.existsSync(fixtureRoot)
  ? walk(fixtureRoot).filter(file => file.endsWith(".json"))
  : [];
const live = process.env.RUN_LIVE_AI_EVALS === "true";

if (live) {
  throw new Error("Live AI evaluations are not run by the agent harness. Use an owner-approved runbook and never put credentials in this environment.");
}
if (files.length === 0) {
  console.log("Offline AI Apply evaluation: no agent fixtures yet (0 fixtures checked). No provider calls made.");
  process.exit(0);
}

let checked = 0;
for (const file of files) {
  const fixture = JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, unknown>;
  if (!fixture || typeof fixture !== "object" || !("input" in fixture) || !("expected" in fixture)) {
    throw new Error(`Invalid evaluation fixture shape: ${path.relative(process.cwd(), file)}`);
  }
  checked++;
}
console.log(`Offline AI Apply evaluation: fixture shape validated for ${checked} fixture(s). No provider calls made.`);

function walk(directory: string): string[] {
  return fs.readdirSync(directory).flatMap(name => {
    const file = path.join(directory, name);
    return fs.statSync(file).isDirectory() ? walk(file) : [file];
  });
}
