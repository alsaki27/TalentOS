import { expect, test } from "@playwright/test";

// The disposable fixture server also accepts browser HTTP proxy requests for localhost:3000.
// Chromium sends loopback traffic through that proxy only in this isolated test browser.
const fixturePort = Number(process.env.TEST_TEAM_FIXTURE_PROXY_PORT);
const candidate = process.env.TEST_TEAM_FIXTURE_CANDIDATE ?? "";
const password = process.env.TEST_TEAM_FIXTURE_PASSWORD ?? "";
const origin = "http://localhost:3000";
const email = "team-staff@example.invalid";
const enabled = Number.isInteger(fixturePort) && fixturePort > 1023 && fixturePort <= 65535 &&
  fixturePort !== 3000 && /^[a-f0-9-]{36}$/.test(candidate) && Boolean(password);

test.use({
  baseURL: origin,
  launchOptions: enabled ? { proxy: { server: `http://127.0.0.1:${fixturePort}`, bypass: "<-loopback>" } } : {},
  serviceWorkers: "block",
});

test("staff save a candidate's application manager and two grunters through the profile", async ({ page }) => {
  test.skip(!enabled, "Requires the disposable loopback candidate-team fixture and its synthetic staff account.");
  const profilePath = `/candidates/${candidate}`;
  const overview = profilePath + "?tab=Profile%20Overview";
  const teamPath = `/api${profilePath}/application-team`;
  page.on("pageerror", error => console.error("Browser exception:", error.message));

  // Check the fixture's random candidate marker before entering even the disposable credentials.
  const marker = await page.goto(`${origin}/__candidate_team_fixture__`);
  expect(marker?.status()).toBe(200);
  expect(await marker?.text()).toBe(candidate);

  await page.route("**/api/**", async route => {
    const path = new URL(route.request().url()).pathname;
    if (["/api/signin", "/api/bootstrap", `/api${profilePath}`, teamPath].includes(path)) {
      return route.continue();
    }
    let result: unknown = [];
    if (path === "/api/notifications") result = { notifications: [], total: 0,
      queue: { overdue: 0, pendingReview: 0, urgent: 0 }, followUps: { due: 0 } };
    if (path.endsWith("/opt-status")) result = { data: {} };
    if (path.endsWith("/application-facts")) result = { facts: [], missingQuestions: [] };
    return route.fulfill({ json: result });
  });

  await page.goto(`/login?next=${encodeURIComponent(overview)}`);
  await page.locator('input[name="email"]').fill(email);
  await page.locator('input[name="password"]').fill(password);
  const [login, profile] = await Promise.all([
    page.waitForResponse(r => new URL(r.url()).pathname === "/api/signin" && r.request().method() === "POST"),
    page.waitForResponse(r => new URL(r.url()).pathname === `/api${profilePath}`),
    page.getByRole("button", { name: "Sign in", exact: true }).click(),
  ]);
  expect(login.status()).toBe(200);
  expect((await login.json()).user.email).toBe(email);
  expect(profile.status()).toBe(200);
  expect((await profile.json()).name).toBe("Fixture Candidate");
  await expect(page).toHaveURL(origin + overview);
  const team = page.getByRole("region", { name: "Application team", exact: true });
  await expect(team.getByText("Unassigned", { exact: true })).toHaveCount(2);
  await team.getByRole("button", { name: "Edit assignments" }).click();
  const manager = team.getByRole("combobox", { name: "Application Manager", exact: true });
  const grunterA = team.getByRole("checkbox", { name: "Fixture Grunter A", exact: true });
  const grunterB = team.getByRole("checkbox", { name: "Fixture Grunter B", exact: true });
  await manager.selectOption({ label: "Fixture Manager" });
  await grunterA.check();
  await grunterB.check();
  await expect(team.getByRole("checkbox", { name: "Fixture Inactive Grunter" })).toHaveCount(0);
  const [save] = await Promise.all([
    page.waitForResponse(r => new URL(r.url()).pathname === teamPath && r.request().method() === "PUT"),
    team.getByRole("button", { name: "Save assignments" }).click(),
  ]);
  expect(save.status()).toBe(200);
  await expect(team.getByText("Application team saved.", { exact: true })).toBeVisible();
  await expect(team.getByText("Fixture Grunter A, Fixture Grunter B", { exact: true })).toBeVisible();

  const [reload] = await Promise.all([
    page.waitForResponse(r => new URL(r.url()).pathname === teamPath && r.request().method() === "GET"),
    page.reload(),
  ]);
  expect(reload.status()).toBe(200);
  await expect(team.getByText("Fixture Manager", { exact: true })).toBeVisible();
  await expect(team.getByText("Fixture Grunter A, Fixture Grunter B", { exact: true })).toBeVisible();
  await team.getByRole("button", { name: "Edit assignments" }).click();
  await expect(manager.locator("option:checked")).toHaveText("Fixture Manager");
  await expect(grunterA).toBeChecked();
  await expect(grunterB).toBeChecked();
});
