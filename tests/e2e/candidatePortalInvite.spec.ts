import { expect, test } from "@playwright/test";

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

test("mobile invite explains validation failures and accepts autofill without change events", async ({ page }) => {
  const token = "11111111-1111-4111-8111-111111111111";
  const email = "portal@example.test";
  const api = `/api/portal/invite/${token}`;
  const submissions: unknown[] = [];
  await page.route(api, (route) => route.fulfill({ json: { name: "Portal QA", email, alreadyClaimed: false } }));
  await page.route(api + "/complete", async (route) => {
    submissions.push(route.request().postDataJSON());
    await route.fulfill({ json: { ok: true, candidateId: "fixture" } });
  });
  // Isolate the browser handoff. Server tests verify the session cookie and login.
  await page.route("/portal", (route) => route.fulfill({ contentType: "text/html", body: "<h1>Overview</h1>" }));
  await page.goto(`/portal/invite/${token}`);

  const password = page.getByLabel("Password", { exact: true });
  const confirm = page.getByLabel("Confirm password");
  const create = page.getByRole("button", { name: "Create account" });
  await password.fill("short");
  await confirm.fill("short");
  await create.tap();
  await expect(page.locator(".portal-error")).toContainText("at least 8 characters");
  await password.fill("test-password");
  await create.tap();
  await expect(page.locator(".portal-error")).toContainText("Passwords do not match");
  expect(submissions).toHaveLength(0);

  await page.locator('input[type="password"]').evaluateAll((inputs: HTMLInputElement[]) => {
    for (const input of inputs) input.value = "autofilled-password";
  });
  await create.tap();
  await expect(page.getByRole("heading", { name: "Overview" })).toBeVisible();
  expect(submissions).toEqual([{ email, password: "autofilled-password", confirmPassword: "autofilled-password" }]);
});
