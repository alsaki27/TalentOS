import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { parse } from "yaml";
import { checkProductionHead } from "../../scripts/check-cloudflare-release.mjs";

const ref = "refs/heads/neon-cloudflare-migration";
const old = "6".repeat(40);
const current = "c".repeat(40);
const git = (checkout: string, output: string) => vi.fn()
  .mockReturnValueOnce(checkout + "\n")
  .mockReturnValueOnce(output);

describe("Cloudflare release order", () => {
  it("permits the tested commit when it is still the branch tip", () => {
    const read = git(current, current + "\t" + ref + "\n");
    expect(checkProductionHead(current, read)).toBe(true);
    expect(read.mock.calls).toEqual([["rev-parse", "HEAD"], ["ls-remote", "--exit-code", "--refs", "origin", ref]]);
  });

  it("skips a late older build, including a retry after the newer release", () => {
    for (const sha of [current, old, old]) {
      expect(checkProductionHead(sha, git(sha, current + "\t" + ref))).toBe(sha === current);
    }
  });

  it("rechecks the remote when a push lands during the build", () => {
    expect(checkProductionHead(old, git(old, old + "\t" + ref))).toBe(true);
    expect(checkProductionHead(old, git(old, current + "\t" + ref))).toBe(false);
  });

  it("rejects a checkout other than the selected commit", () => {
    expect(() => checkProductionHead(old, git(current, current + "\t" + ref))).toThrow();
    expect(() => checkProductionHead("", git("", ""))).toThrow();
  });

  it.each(["", "no-commit", current + "\trefs/heads/main", current + "\t" + ref + "\n" + old + "\t" + ref])(
    "fails closed on a missing, ambiguous or invalid remote response %s", (result) => {
      expect(() => checkProductionHead(current, git(current, result))).toThrow();
    },
  );

  it("does not deploy if the remote cannot be contacted", () => {
    const read = vi.fn().mockReturnValueOnce(current).mockImplementationOnce(() => { throw new Error("offline"); });
    expect(() => checkProductionHead(current, read)).toThrow("offline");
  });

  it("serializes publication, checks the push, and gates both upload and live verification", () => {
    const workflow = parse(readFileSync(".github/workflows/deploy.yml", "utf8"));
    expect(workflow.concurrency).toEqual({group:"talentos-production-deploy", "cancel-in-progress":false, queue:"max"});
    const job = workflow.jobs["build-and-deploy"];
    expect(job.if).toContain("github.event.workflow_run.conclusion == 'success'");
    expect(job.if).toContain("github.event.workflow_run.event == 'push'");
    expect(job.if).toContain("github.event.workflow_run.head_sha == github.sha");
    expect(job.if).toContain("github.event.workflow_run.head_repository.full_name == github.repository");
    const steps = job.steps;
    const build = steps.findIndex((s:any) => s.run === "npm run cf:build");
    const upload = steps.findIndex((s:any) => s.run?.includes("wrangler deploy --secrets-file"));
    const verify = steps.findIndex((s:any) => s.run?.includes("npm run cf:verify-live"));
    const check = steps.findIndex((s:any) => s.id === "release");
    expect(build).toBeGreaterThan(0);
    expect(check).toBeGreaterThan(build);
    expect(steps[check].run).toContain("node scripts/check-cloudflare-release.mjs");
    expect(steps[check].env.RELEASE_SHA).toBe(steps[0].with.ref);
    expect(steps[check].env.RELEASE_SHA).toContain("github.event.workflow_run.head_sha || github.sha");
    expect(upload).toBe(check+1);
    expect(verify).toBeGreaterThan(upload);
    for (const idx of [upload,verify]) expect(steps[idx].if).toBe("steps.release.outputs.current == 'true'");
    const migration = steps.find((s:any) => s.name?.includes("SQL migrations"));
    expect(migration.if).toContain("github.event_name == 'workflow_dispatch'");
    expect(steps.indexOf(migration)).toBeLessThan(check);
  });
});
