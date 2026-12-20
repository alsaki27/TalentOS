import { expect, test, type Page } from "@playwright/test";
import { buildSync } from "esbuild";

test.use({ launchOptions: { executablePath: process.env.BROWSER_EXECUTABLE_PATH } });

const origin = "https://training-audit.invalid";
const auditPath = "/api/candidates/fixture/student-audit";
const team = [
  { user_id: "co-manager", display_name: "Sam Ellis", role_label: "Co-Manager", is_active: true },
  { user_id: "inactive", display_name: "Former Staff", role_label: "Manager", is_active: false },
  { user_id: "reviewer", display_name: "Alex Naveed", role_label: "Application Engineer (Reviewer)", is_active: true },
];
const session = {
  id: "existing",
  session_date: "2026-12-17",
  feedback_summary: "Existing feedback",
  created_by: "Former Staff",
  overall_score: 8,
};

let panel: string;
test.beforeAll(() => {
  panel = buildSync({
    bundle: true,
    write: false,
    outdir: "memory",
    jsx: "automatic",
    define: { "process.env.NODE_ENV": '"production"', "process.env": "{}" },
    loader: { ".css": "local-css" },
    stdin: {
      loader: "tsx",
      resolveDir: process.cwd(),
      contents: `
        import { createRoot } from "react-dom/client";
        import { TrainingAuditPanel } from "@/components/candidates/TrainingAuditPanel";
        createRoot(document.getElementById("root")).render(<TrainingAuditPanel candidateId="fixture" />);
      `,
    },
  }).outputFiles.find((file) => file.path.endsWith(".js"))!.text;
});

async function mount(page: Page, failFirstRoster = false) {
  const writes: { method: string; path: string; body: unknown }[] = [];
  let rosterRequests = 0;
  await page.route("**/*", (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === "/") return route.fulfill({ contentType: "text/html", body: '<div id="root"></div>' });
    if (url.pathname === "/api/users") {
      rosterRequests++;
      return failFirstRoster && rosterRequests === 1
        ? route.fulfill({ status: 503, json: { error: "Unavailable" } })
        : route.fulfill({ json: team });
    }
    if (url.pathname === auditPath) {
      return route.fulfill({ json: {
        linked: true,
        student: { name: "Fixture Candidate", rating: "good", progress: 10, mock_interviews: 1 },
        stickyNotes: [],
        mockSessions: [session],
      } });
    }
    if (request.method() === "GET") return route.abort();
    writes.push({ method: request.method(), path: url.pathname, body: request.postDataJSON() });
    return route.fulfill({ json: { session } });
  });
  await page.goto(origin);
  await page.addScriptTag({ content: panel });
  return writes;
}

test("both new records use the active staff roster and save the selected name", async ({ page }) => {
  const writes = await mount(page);
  const expected = ["Select a team member", "Alex Naveed — Application Engineer (Reviewer)", "Sam Ellis — Co-Manager"];
  const evaluator = page.getByLabel("Evaluator", { exact: true });
  await expect(evaluator.locator("option")).toHaveText(expected);
  await page.getByPlaceholder("Record candidate observation, mock interview feedback or attendance alert…").fill("Observation fixture");
  const saveLog = page.getByRole("button", { name: "Save Log" });
  await expect(saveLog).toBeDisabled();
  await evaluator.selectOption("reviewer");
  await saveLog.click();
  await expect.poll(() => writes.length).toBe(1);
  expect(writes[0]).toMatchObject({ method: "POST", path: `${auditPath}/sticky-notes`, body: { author: "Alex Naveed" } });

  await page.getByRole("button", { name: "+ Log Mock Interview" }).click();
  const interviewer = page.getByLabel("Interviewer / Evaluator");
  await expect(interviewer.locator("option")).toHaveText(expected);
  await page.getByPlaceholder(/Record interviewer observations/).fill("Mock feedback fixture");
  const saveMock = page.getByRole("button", { name: "Save Mock Record" });
  await expect(saveMock).toBeDisabled();
  await interviewer.selectOption("co-manager");
  await saveMock.click();
  await expect.poll(() => writes.length).toBe(2);
  expect(writes[1]).toMatchObject({ method: "POST", path: `${auditPath}/mock-sessions`, body: { created_by: "Sam Ellis" } });
});

test("a failed roster can be retried and an existing evaluator is preserved until replaced", async ({ page }) => {
  const writes = await mount(page, true);
  await expect(page.getByText("Could not load team members.", { exact: false })).toBeVisible();
  await expect(page.getByLabel("Evaluator", { exact: true })).toBeDisabled();
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(page.getByLabel("Evaluator", { exact: true })).toBeEnabled();

  await page.getByRole("button", { name: "Edit", exact: true }).click();
  const interviewer = page.getByLabel("Interviewer / Evaluator");
  await expect(interviewer.locator("option:checked")).toHaveText("Former Staff (saved evaluator)");
  await page.getByRole("button", { name: "Save Changes" }).click();
  await expect.poll(() => writes.length).toBe(1);
  expect(writes[0]).toMatchObject({ method: "PUT", path: `${auditPath}/mock-sessions/existing` });
  expect(writes[0].body).not.toHaveProperty("created_by");

  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await interviewer.selectOption("reviewer");
  await page.getByRole("button", { name: "Save Changes" }).click();
  await expect.poll(() => writes.length).toBe(2);
  expect(writes[1]).toMatchObject({ method: "PUT", path: `${auditPath}/mock-sessions/existing`, body: { created_by: "Alex Naveed" } });
});
