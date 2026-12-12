import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { isSafeNavigatorContinue } from "@/lib/ai/ai-apply-agents/navigationGuard";

const root = process.cwd();
const protectedRoots = [
  "src/lib/ai/ai-apply-agents",
  "src/server/services/aiApplyAgents",
  "src/server/services/accountRecovery",
];
const forbiddenImport = /(?:browserWorkerSubmission(?:Grant|Attempt|Service)|submissionGrantService|finalApplyService|submitApplication)/i;
const forbiddenCall = /\b(?:requestBrowserSubmissionGrant|createBrowserAttempt|submitApplication|clickFinalApply|recordFinalSubmissionReceipt)\s*\(/;

function sourceFiles(directory: string): string[] {
  if (!existsSync(directory)) return [];
  return readdirSync(directory).flatMap(name => {
    const file = path.join(directory, name);
    return statSync(file).isDirectory() ? sourceFiles(file) : /\.(?:ts|tsx)$/.test(file) ? [file] : [];
  });
}

describe("AI Apply final action invariant", () => {
  it("keeps agent code away from submission grants, attempts, and receipt writes", () => {
    const files = protectedRoots.flatMap(directory => sourceFiles(path.join(root, directory)));
    const violations: string[] = [];
    for (const file of files) {
      const source = readFileSync(file, "utf8");
      if (forbiddenImport.test(source) || forbiddenCall.test(source)) violations.push(path.relative(root, file));
    }
    expect(violations).toEqual([]);
  });

  it("refuses every submit-like navigator label in the guard fixture", () => {
    const submitLabels = [
      "Submit", "Submit application", "Apply now", "Send application", "Finish application",
      "Complete application", "Confirm", "Confirm and continue", "Save and submit",
    ];
    for (const label of submitLabels) expect(isSafeNavigatorContinue(label), label).toBe(false);
    for (const label of ["Next", "Continue", "Save and continue", "Review"]) {
      expect(isSafeNavigatorContinue(label), label).toBe(true);
    }
  });
});
