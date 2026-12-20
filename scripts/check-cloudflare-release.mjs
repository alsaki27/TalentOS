import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const productionRef = "refs/heads/neon-cloudflare-migration";
const fullSha = /^[0-9a-f]{40}$/;
const git = (...args) => execFileSync("git", args, { encoding: "utf8", timeout: 30_000 });

// Compare the exact CI checkout with GitHub, never the checkout's local tracking ref.
// An unreachable or malformed remote must fail the job, even on manual deployments.
export function checkProductionHead(expected, readGit = git) {
  if (!fullSha.test(expected) || readGit("rev-parse", "HEAD").trim() !== expected) {
    throw new Error("Release checkout does not match the selected commit.");
  }
  const [sha, ref, ...extra] = readGit("ls-remote", "--exit-code", "--refs", "origin", productionRef)
    .trim().split(/\s+/);
  if (!fullSha.test(sha) || ref !== productionRef || extra.length) {
    throw new Error("Could not establish a single production branch tip.");
  }
  if (sha !== expected) {
    console.log(`::notice::Skipping superseded commit ${expected}. Production branch is now ${sha}.`);
    return false;
  }
  console.log(`Verified current production commit ${sha}.`);
  return true;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const current = checkProductionHead(process.env.RELEASE_SHA);
  if (!current && process.env.GITHUB_EVENT_NAME === "workflow_dispatch") {
    throw new Error("Manual release is out of date. Review the current commit before dispatching again.");
  }
  appendFileSync(process.env.GITHUB_OUTPUT, `current=${current}\n`);
}
