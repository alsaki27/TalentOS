import { expect, test, type Page } from "@playwright/test";
import { buildSync } from "esbuild";

// Mount just the real panel in a disposable page. No dev server, account, or database.
test.use({ launchOptions: { executablePath: process.env.BROWSER_EXECUTABLE_PATH } });
const origin = "https://candidate-profile.invalid";
const factsPath = "/api/candidates/fixture/application-facts";
const history = {
  historical: true, jobId: "past-job", jobTitle: "Previous role", detectedAt: "2026-12-17T00:00:00Z",
  question: "Which shift can you work?", choices: ["Day", "Night"], ambiguousChoices: ["Night"],
};

let panel: string;
test.beforeAll(() => {
  panel = buildSync({
    bundle: true, write: false, outdir: "memory", jsx: "automatic", loader: { ".css": "local-css" },
    define: { "process.env.NODE_ENV": '"production"', "process.env": "{}" },
    stdin: { loader: "tsx", resolveDir: process.cwd(), contents: `
      import { createRoot } from "react-dom/client";
      import { CandidateApplicationFactsPanel } from "@/components/candidates/CandidateApplicationFactsPanel";
      createRoot(document.getElementById("root")).render(<CandidateApplicationFactsPanel
        candidateId="fixture" canManage profile={{}} hasPrimaryResume jobs={[]} />);
    ` },
  }).outputFiles.find(file => file.path.endsWith(".js"))!.text;
});

async function mount(page: Page, missingQuestions: object[], facts: object[] = []) {
  const writes: { path: string; method: string; body: unknown }[] = [];
  await page.route("**/*", route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === "/") return route.fulfill({ contentType: "text/html", body: '<div id="root"></div>' });
    if (request.method() === "GET") return url.pathname === factsPath
      ? route.fulfill({ json: { facts, missingQuestions } }) : route.abort();
    const body = request.postDataJSON();
    writes.push({ path: url.pathname, method: request.method(), body });
    if (url.pathname !== factsPath) return route.fulfill({ json: { approved: true } });
    const fact = { id: "answer", revision: 1, candidateId: "fixture", sourceRef: "staff-entry:fixture",
      ...(body.draft ?? body), reviewState: body.approve ? "approved" : "draft" };
    facts = [fact];
    missingQuestions = [];
    return route.fulfill({ json: { fact } });
  });
  await page.goto(origin);
  await page.addScriptTag({ content: panel });
  expect(await page.pageErrors()).toEqual([]);
  return writes;
}

test("earlier options save an approved candidate answer, even if stale ticket IDs are present", async ({ page }) => {
  const writes = await mount(page, [{ ...history, applicationId: "stale-ticket", runId: "stale-run" }]);
  await expect(page.getByText(/Earlier application · Detected while preparing Previous role/)).toBeVisible();
  await page.getByRole("button", { name: "Answer for future applications" }).click();
  await expect(page.getByRole("link", { name: "View AI run" })).toHaveCount(0);
  await expect(page.getByLabel("Question", { exact: true })).toHaveJSProperty("readOnly", true);
  await expect(page.getByLabel("Value type")).toBeDisabled();
  await expect(page.getByRole("option", { name: "Night" })).toHaveJSProperty("disabled", true);
  const approve = page.getByRole("button", { name: "Save and approve" });
  await expect(approve).toBeDisabled();
  await page.getByLabel("Answer", { exact: true }).selectOption("Day");
  await approve.click();
  await expect(page.getByText("Approved", { exact: true })).toBeVisible();
  expect(writes).toEqual([{ path: factsPath, method: "POST", body: { question: history.question, value: "Day",
    valueKind: "option", section: "Screening", sourceKind: "document", jobId: null, expiresAt: null,
    disposition: "known", approve: true } }]);
});

test("an earlier question without a ticket accepts a candidate answer", async ({ page }) => {
  const writes = await mount(page, [{ ...history, choices: undefined, ambiguousChoices: undefined }]);
  await page.getByRole("button", { name: "Answer for future applications" }).click();
  await page.getByLabel("Answer", { exact: true }).fill("Weekday mornings");
  await page.getByRole("button", { name: "Save and approve" }).click();
  await expect(page.getByText("Answer approved.")).toBeVisible();
  expect(writes).toMatchObject([{ path: factsPath, method: "POST", body: { jobId: null, question: history.question,
    valueKind: "text", value: "Weekday mornings", approve: true } }]);
});

test("indistinguishable options stay visible without supplying an answer", async ({ page }) => {
  const writes = await mount(page, [{ ...history, ambiguousChoices: history.choices }]);
  await page.getByRole("button", { name: "Answer for future applications" }).click();
  await expect(page.getByText(/Earlier options · Day · Night/)).toBeVisible();
  await expect(page.getByLabel("Answer", { exact: true })).toHaveValue("");
  await expect(page.getByLabel("Value type")).toHaveValue("text");
  await expect(page.getByRole("option", { name: "Exact option label" })).toHaveJSProperty("disabled", true);
  expect(writes).toEqual([]);
});

test("an existing draft is revised separately and kept for approval", async ({ page }) => {
  const writes = await mount(page, [history], [{ id: "old", revision: 3, candidateId: "fixture",
    question: history.question, value: "Night", section: "Screening", valueKind: "option", reviewState: "draft",
    disposition: "known", sourceKind: "document", sourceRef: "staff-entry:fixture", expiresAt: null }]);
  await page.getByRole("button", { name: "Review saved answer" }).click();
  await expect(page.getByLabel("Answer", { exact: true })).toHaveValue("");
  await page.getByLabel("Answer", { exact: true }).selectOption("Day");
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByRole("button", { name: "Approve answer" })).toBeVisible();
  expect(writes).toMatchObject([{ path: factsPath, method: "PATCH", body: { operation: "revise", factId: "old",
    expectedRevision: 3, draft: { jobId: null, question: history.question, value: "Day", valueKind: "option" } } }]);
});

test("a current ticket still uses its exact application and run when an earlier question has the same wording", async ({ page }) => {
  const writes = await mount(page, [history, { ...history, historical: false, detectedAt: "2026-12-16T00:00:00Z",
    applicationId: "current-ticket", runId: "current-run", jobId: "current-job", jobTitle: "Current role" }]);
  await expect(page.getByRole("button", { name: "Answer for future applications" })).toBeVisible();
  await page.getByRole("button", { name: "View job site options" }).click();
  await page.getByLabel("Answer", { exact: true }).selectOption("Day");
  await page.getByRole("button", { name: "Save and approve" }).click();
  await expect(page.getByText("Answer approved.")).toBeVisible();
  expect(writes).toEqual([{ path: "/api/applications/current-ticket/ai-apply-answer", method: "POST",
    body: { question: history.question, valueType: "option", answer: "Day", runId: "current-run" } }]);
});
