import { expect, test, type BrowserContext, type Page, type Route } from "@playwright/test";
import { createJWT } from "../../src/server/auth/jwt";
import type { AiApplyQueueTicket } from "../../src/lib/aiApplyQueueDisplay";

const staff = { id: "071c1e47-7bd7-4870-a719-1a3d192fb339", email: "staff@example.test", display_name: "Queue test staff", role: "admin" };
const candidate = { id: "486056cc-6496-4b49-a649-f76733cb55d2", name: "Queue test candidate" };
const runId = "0c178980-157c-4465-8409-db10ea40fff4";
const nextRunId = "99c4a291-6367-4595-b258-c0bdb29ac740";
const createdAt = "2026-12-10T12:00:00.000Z";
const original: AiApplyQueueTicket = {
  id: "8c8b540a-2c00-4267-b21d-ca09638649aa", app_number: 42, candidates: candidate,
  jobs: { id: "26293921-71d6-425d-a9c4-59dc875cd9c1", title: "Fixture engineering position", company: "Local test employer", source: "linkedin" },
  effective_application_stage: "ready_for_application",
  ai_apply: {
    requestId: runId, status: "needs_human", reason: "linkedin_sign_in_required", missingQuestions: [],
    workerId: null, workerLabel: "Fixture PC", workerLastSeenAt: null, requestedBy: staff.id, requestedByName: staff.display_name,
    createdAt, startedAt: createdAt, completedAt: createdAt, attempt: 1,
  },
};

test.use({ serviceWorkers: "block", channel: process.env.AI_QUEUE_TEST_BROWSER_CHANNEL || undefined });

test("calendar date follows all three tabs and persists until cleared", async ({ context, page, baseURL }) => {
  const reads: URLSearchParams[] = [];
  const { unexpectedWrites } = await mockQueue(context, page, baseURL, async (route, url) => {
    if (url.pathname !== "/api/application-queue" || route.request().method() !== "GET") return false;
    const options = url.searchParams.has("options");
    if (!options) reads.push(url.searchParams);
    await route.fulfill({ json: options ? [candidate] : list(original) });
    return true;
  });
  const date = page.getByLabel("Activity date");
  const timeline = page.getByLabel("Timeline");
  const day = "2026-12-10";
  const zone = await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone);
  await timeline.selectOption("7d");
  await date.fill(day);
  await expect(timeline).toHaveValue("");
  await expect.poll(() => reads.at(-1)?.get("activityZone")).toBe(zone);
  for (const [label, view] of [["In progress", "ai_apply"], ["Needs attention", "ai_apply_attention"], ["All activity", "ai_apply_history"]]) {
    await page.getByRole("link", { name: label, exact: true }).click();
    await expect.poll(() => reads.at(-1)?.get("view")).toBe(view);
    expect(reads.at(-1)?.get("activityDate")).toBe(day);
    await expect(date).toHaveValue(day);
  }
  await page.reload();
  await expect(date).toHaveValue(day);
  await page.goto("/ai-apply-queue");
  await expect(date).toHaveValue(day);
  await page.getByText("Clear filters", { exact: true }).click();
  await expect(date).toHaveValue("");
  await page.goto("/ai-apply-queue");
  await expect(date).toHaveValue("");
  await date.fill(day);
  await timeline.selectOption("24h");
  await expect(date).toHaveValue("");
  await expect.poll(() => reads.at(-1)?.get("timeline")).toBe("24h");
  expect(reads.at(-1)?.has("activityDate")).toBe(false);
  expect(unexpectedWrites).toEqual([]);
});

function gate() {
  let enter!: () => void;
  let release!: () => void;
  let finish!: () => void;
  const entered = new Promise<void>(resolve => { enter = resolve; });
  const held = new Promise<void>(resolve => { release = resolve; });
  const finished = new Promise<void>(resolve => { finish = resolve; });
  return { enter, entered, held, release, finish, finished };
}

async function fulfillAfter(route: Route, pending: ReturnType<typeof gate>, json: unknown) {
  pending.enter();
  await pending.held;
  try {
    await route.fulfill({ json });
  } finally {
    pending.finish();
  }
}

function list(ticket: AiApplyQueueTicket, total = 1) {
  return { aiApplyEnabled: true, easyApplyTagsEnabled: true, items: [ticket], total };
}

function rename(title: string) {
  return { ...original, jobs: { ...original.jobs!, title } };
}

async function mockQueue(context: BrowserContext, page: Page, baseURL: string | undefined, handle: (route: Route, url: URL) => Promise<boolean>) {
  // Start a disposable loopback TalentOS process with this test-only JWT secret.
  // Browser middleware checks the synthetic session, but every API is intercepted before reaching the server.
  test.skip(!baseURL || !["localhost", "127.0.0.1", "[::1]"].includes(new URL(baseURL).hostname) ||
    !process.env.JWT_SECRET?.startsWith("ai-queue-playwright-"), "Requires a disposable loopback TalentOS process and an ai-queue-playwright- JWT_SECRET.");
  const origin = new URL(baseURL!).origin;
  const token = await createJWT({ user_id: staff.id, email: staff.email, role: staff.role });
  await context.addCookies([{ name: "skarion_access_token", value: token, url: origin, httpOnly: true }]);
  const unexpectedWrites: string[] = [];
  await context.route("**/*", async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== origin) return route.abort();
    const method = request.method();
    if (url.pathname.startsWith("/api/") && await handle(route, url)) return;
    if (method !== "GET" && method !== "HEAD") {
      unexpectedWrites.push(`${method} ${url.pathname}`);
      return route.abort();
    }
    if (!url.pathname.startsWith("/api/")) return route.continue();
    if (url.pathname === "/api/bootstrap" || url.pathname === "/api/session") {
      return route.fulfill({ json: { user: staff, profile: staff } });
    }
    if (url.pathname === "/api/notifications") return route.fulfill({ json: { queue: {}, followUps: {} } });
    return route.fulfill({ json: [] });
  });

  await page.goto("/ai-apply-queue?tab=all-activity");
  await expect(page.getByRole("row", { name: /A#42/ })).toBeVisible();
  const queueNavigations: string[] = [];
  page.on("request", request => {
    const url = new URL(request.url());
    if (url.pathname === "/ai-apply-queue" && (request.isNavigationRequest() || url.searchParams.has("_rsc") || request.headers().rsc)) {
      queueNavigations.push(request.url());
    }
  });
  return { queueNavigations, unexpectedWrites };
}

test("refresh and reset update the existing queue table without a reload", async ({ context, page, baseURL }) => {
  let nextRead: ReturnType<typeof gate> | undefined;
  let current = original;
  let candidateReads = 0;
  const resetBodies: unknown[] = [];
  const bulkResetQueries: string[] = [];
  const { queueNavigations, unexpectedWrites } = await mockQueue(context, page, baseURL, async (route, url) => {
    const method = route.request().method();
    if (method === "GET" && url.pathname === "/api/application-queue") {
      if (url.searchParams.has("options")) {
        candidateReads += 1;
        await route.fulfill({ json: [candidate] });
      } else if (nextRead) {
        const pending = nextRead;
        nextRead = undefined;
        await fulfillAfter(route, pending, list(current));
      } else await route.fulfill({ json: list(current) });
      return true;
    }
    if (method === "POST" && url.pathname === `/api/ai-apply-queue/${original.id}/reset`) {
      resetBodies.push(route.request().postDataJSON());
      current = { ...current, ai_apply: { ...current.ai_apply, requestId: nextRunId, status: "queued", reason: null } };
      await route.fulfill({ json: { status: "queued", requestId: nextRunId, reason: null } });
      return true;
    }
    if (method === "POST" && url.pathname === "/api/ai-apply-queue/reset-all") {
      bulkResetQueries.push(url.searchParams.toString());
      await route.fulfill({ json: { resetCount: 0, skippedCount: 1, failedCount: 0, nextCursor: null } });
      return true;
    }
    return false;
  });

  const row = page.getByRole("row", { name: /A#42/ });
  const refresh = page.getByRole("button", { name: /refresh/i }).first();
  const reload = gate();
  nextRead = reload;
  current = rename("Updated engineering position");
  await refresh.click();
  try {
    await reload.entered;
    await expect(row).toContainText("Fixture engineering position");
    await expect(page.getByText("Loading tickets…")).toHaveCount(0);
  } finally {
    reload.release();
  }
  await expect(row).toContainText("Updated engineering position");
  const readsAfterRefresh = candidateReads;

  const postReset = gate();
  nextRead = postReset;
  await row.getByRole("button", { name: "Reset A#42" }).click();
  try {
    await postReset.entered;
    await expect(row).toBeVisible();
  } finally {
    postReset.release();
  }
  await expect(row).toContainText("Waiting for worker");
  expect(resetBodies).toEqual([{ runId, createdAt, workerId: null }]);

  const postBulkReset = gate();
  nextRead = postBulkReset;
  page.once("dialog", dialog => void dialog.accept());
  await page.getByRole("button", { name: "Reset all", exact: true }).click();
  try {
    await postBulkReset.entered;
    await expect(row).toBeVisible();
  } finally {
    postBulkReset.release();
  }
  await expect(page.getByRole("status").filter({ hasText: "1 skipped" })).toBeVisible();
  expect(bulkResetQueries).toEqual(["view=ai_apply_history"]);
  expect(candidateReads).toBe(readsAfterRefresh);
  expect(queueNavigations).toEqual([]);
  expect(unexpectedWrites).toEqual([]);
});

test("tabs, filters, paging, and exact run history stay local while stale reads are ignored", async ({ context, page, baseURL }) => {
  const slowSearch = gate();
  const handoffRead = gate();
  const handoffs: unknown[] = [];
  let staffActionRecorded = false;
  let delayOldSearch = true;
  let holdHandoffRead = true;
  const { queueNavigations, unexpectedWrites } = await mockQueue(context, page, baseURL, async (route, url) => {
    const method = route.request().method();
    if (method === "GET" && url.pathname === `/api/ai-apply-queue/${original.id}/account-review`) {
      // An incomplete secondary panel must not take down the run or its links.
      await route.fulfill({ json: { portal: null } });
      return true;
    }
    if (method === "GET" && url.pathname === "/api/application-queue") {
      if (url.searchParams.has("options")) await route.fulfill({ json: [candidate] });
      else if (delayOldSearch && url.searchParams.get("search") === "outdated") {
        delayOldSearch = false;
        await fulfillAfter(route, slowSearch, list(rename("Obsolete response"), 26));
      } else {
        const isSecondPage = url.searchParams.get("page") === "2";
        const ticket = url.searchParams.get("search") === "current" ? rename(isSecondPage ? "Page two position" : "Current search position") : original;
        await route.fulfill({ json: list(ticket, 26) });
      }
      return true;
    }
    if (method === "GET" && url.pathname === `/api/ai-apply-queue/runs/${runId}`) {
      const json = { ...original, current: !staffActionRecorded, currentRunId: staffActionRecorded ? nextRunId : runId };
      if (staffActionRecorded && holdHandoffRead) {
        holdHandoffRead = false;
        await fulfillAfter(route, handoffRead, json);
      } else await route.fulfill({ json });
      return true;
    }
    if (method === "GET" && url.pathname === `/api/ai-apply-queue/runs/${nextRunId}`) {
      await route.fulfill({ json: { ...original, current: true, currentRunId: nextRunId,
        ai_apply: { ...original.ai_apply, status: "queued", requestId: nextRunId, reason: null } } });
      return true;
    }
    if (method === "POST" && url.pathname === `/api/ai-apply-queue/runs/${runId}/handoff`) {
      handoffs.push(route.request().postDataJSON());
      staffActionRecorded = true;
      await route.fulfill({ json: { status: "queued", requestId: nextRunId } });
      return true;
    }
    return false;
  });

  const tabs = page.getByRole("navigation", { name: "AI Apply Queue views" });
  await tabs.getByRole("link", { name: "Needs attention" }).click();
  await expect(tabs.getByRole("link", { name: "Needs attention" })).toHaveAttribute("aria-current", "page");
  const search = page.getByRole("searchbox", { name: "Search" });
  await search.fill("outdated");
  try {
    await slowSearch.entered;
    await search.fill("current");
    await expect(page.getByText("Current search position")).toBeVisible();
  } finally {
    slowSearch.release();
  }
  await slowSearch.finished;
  await expect(page.getByText("Obsolete response")).toHaveCount(0);
  await page.getByLabel("Job source").selectOption("linkedin");
  await expect(page).toHaveURL(/source=linkedin/);
  await expect(search).toHaveValue("current");
  await page.getByRole("link", { name: "Next", exact: true }).click();
  await expect(page.getByText("Page two position")).toBeVisible();
  await page.evaluate(() => history.back());
  await expect(page.getByText("Current search position")).toBeVisible();
  await page.evaluate(() => history.forward());
  await expect(page.getByText("Page two position")).toBeVisible();

  await page.getByRole("link", { name: "AI run details", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Fixture engineering position" });
  await expect(dialog.getByText("Fixture PC", { exact: true })).toBeVisible();
  await expect(dialog.getByText(/Account review data is incomplete/)).toBeVisible();
  await dialog.getByRole("button", { name: "Sign-in completed" }).click();
  try {
    await handoffRead.entered;
    await expect(dialog.getByText("Fixture PC", { exact: true })).toBeVisible();
    await expect(dialog.getByRole("heading", { name: "Run information" })).toBeVisible();
  } finally {
    handoffRead.release();
  }
  await dialog.getByRole("link", { name: "View current activity" }).click();
  await expect(dialog.getByText("Waiting for worker", { exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: "Close", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  for (const [key, value] of [["tab", "needs-attention"], ["page", "2"], ["source", "linkedin"], ["search", "current"]]) {
    expect(new URL(page.url()).searchParams.get(key)).toBe(value);
  }
  expect(handoffs).toEqual([{ action: "sign_in_completed" }]);
  expect(queueNavigations).toEqual([]);
  expect(unexpectedWrites).toEqual([]);
});

test("all queue tabs retain candidate, date, status, source, and search filters", async ({ context, page, baseURL }) => {
  const queues = [
    { label: "In progress", tab: "in-progress", view: "ai_apply", status: "leased" },
    { label: "Needs attention", tab: "needs-attention", view: "ai_apply_attention", status: "needs_human" },
    { label: "All activity", tab: "all-activity", view: "ai_apply_history", status: "needs_human" },
  ];
  const listQueries: URLSearchParams[] = [];
  const { queueNavigations, unexpectedWrites } = await mockQueue(context, page, baseURL, async (route, url) => {
    if (route.request().method() !== "GET" || url.pathname !== "/api/application-queue") return false;
    if (url.searchParams.has("options")) {
      await route.fulfill({ json: [candidate] });
      return true;
    }
    listQueries.push(url.searchParams);
    const queue = queues.find(item => item.view === url.searchParams.get("view"));
    if (queue?.tab === "in-progress" && url.searchParams.get("action") === "needs_attention") {
      await route.fulfill({ json: { ...list(original, 0), items: [] } });
      return true;
    }
    const ticket = rename(`${queue?.label} position`);
    if (url.searchParams.get("method") === "native") {
      ticket.jobs!.easy_apply = { platform: "linkedin", mode: "native", checkedAt: createdAt };
    }
    if (queue?.tab === "in-progress") {
      ticket.ai_apply = { ...ticket.ai_apply, status: queue.status, reason: null, completedAt: null };
    }
    await route.fulfill({ json: list(ticket) });
    return true;
  });

  const fields = [
    ["Candidate", "candidateId", candidate.id], ["Timeline", "timeline", "7d"],
    ["Action status", "action", "needs_attention"], ["Job source", "source", "linkedin"],
    ["Application method", "method", "native"], ["Issue", "blocker", "access"],
  ] as const;
  for (const [label, key, value] of fields) {
    await page.getByLabel(label, { exact: true }).selectOption(value);
    await expect.poll(() => new URL(page.url()).searchParams.get(key)).toBe(value);
  }
  const search = page.getByRole("searchbox", { name: "Search" });
  await search.fill("Local test employer");
  await page.getByLabel("Worker PC", { exact: true }).fill("Fixture PC");
  await expect.poll(() => new URL(page.url()).searchParams.get("worker")).toBe("Fixture PC");
  await expect.poll(() => new URL(page.url()).searchParams.get("search")).toBe("Local test employer");

  const tabs = page.getByRole("navigation", { name: "AI Apply Queue views" });
  await expect(tabs.getByRole("link")).toHaveText(["All activity", "In progress", "Needs attention", "Workers"]);
  await expect(tabs.getByRole("link", { name: /^(All activity|In progress|Needs attention)$/ })).toHaveCount(3);
  const row = page.getByRole("row", { name: /A#42/ });
  const resetAll = page.getByRole("button", { name: "Reset all", exact: true });
  for (const queue of queues) {
    const tab = tabs.getByRole("link", { name: queue.label, exact: true });
    await tab.click();
    await expect(tab).toHaveAttribute("aria-current", "page");
    const params = new URL(page.url()).searchParams;
    expect(params.get("tab")).toBe(queue.tab);
    for (const [label, key, value] of fields) {
      expect(params.get(key)).toBe(value);
      await expect(page.getByLabel(label, { exact: true })).toHaveValue(value);
    }
    await expect(search).toHaveValue("Local test employer");
    await expect.poll(() => listQueries.some(query => query.get("view") === queue.view && query.get("worker") === "Fixture PC" && query.get("search") === "Local test employer" &&
      fields.every(([, key, value]) => query.get(key) === value))).toBe(true);

    const reset = row.getByRole("button", { name: "Reset A#42" });
    if (queue.tab === "in-progress") {
      await expect(page.getByText("No tickets match these filters.")).toBeVisible();
      const status = page.getByLabel("Action status", { exact: true });
      await status.selectOption("");
      await expect(row).toContainText("Worker preparing application");
      await expect(reset).toBeDisabled();
      await expect(resetAll).toBeDisabled();
      await status.selectOption("needs_attention");
      await expect.poll(() => new URL(page.url()).searchParams.get("action")).toBe("needs_attention");
    } else {
      await expect(row).toContainText(`${queue.label} position`);
      await expect(reset).toBeEnabled();
      await expect(resetAll).toBeEnabled();
    }
    if (queue.tab !== "in-progress") await expect(row.getByText("Easy Apply", { exact: true })).toBeVisible();
  }

  await page.getByRole("link", { name: "Clear filters" }).click();
  await expect.poll(() => new URL(page.url()).search).toBe("?tab=all-activity");
  for (const [label] of fields) await expect(page.getByLabel(label, { exact: true })).toHaveValue("");
  await expect(search).toHaveValue("");
  await expect(page.getByLabel("Worker PC", { exact: true })).toHaveValue("");
  await expect.poll(() => {
    const request = listQueries.at(-1);
    return request?.get("view") === "ai_apply_history" && !request.has("search") && fields.every(([, key]) => !request.has(key));
  }).toBe(true);
  expect(queueNavigations).toEqual([]);
  expect(unexpectedWrites).toEqual([]);
});

test("live reads, linked tickets and legacy Easy Apply bookmarks preserve the right scope", async ({ context, page, baseURL }) => {
  let liveTitle = "First state";
  const reads: URLSearchParams[] = [];
  const { unexpectedWrites } = await mockQueue(context, page, baseURL, async (route, url) => {
    if (route.request().method() !== "GET" || url.pathname !== "/api/application-queue") return false;
    if (url.searchParams.has("options")) {
      await route.fulfill({ json: [candidate] });
      return true;
    }
    reads.push(url.searchParams);
    const ticket = rename(liveTitle);
    if (url.searchParams.get("view") === "ai_apply") {
      ticket.ai_apply = { ...ticket.ai_apply, status: "leased", reason: null, completedAt: null, workerLastSeenAt: createdAt };
    }
    await route.fulfill({ json: list(ticket) });
    return true;
  });
  const row = page.getByRole("row", { name: /A#42/ });
  await expect(row.getByRole("link", { name: "First state" })).toHaveAttribute("href", `/jobs/${original.jobs!.id}`);
  await expect(row.getByRole("link", { name: "A#42" })).toHaveAttribute("href", `/application-queue?applicationId=${original.id}`);
  const tabs = page.getByRole("navigation", { name: "AI Apply Queue views" });
  for (const label of ["In progress", "Needs attention", "All activity"]) {
    await tabs.getByRole("link", { name: label, exact: true }).click();
    await expect(row).toContainText(liveTitle);
    if (label === "In progress") {
      await expect(row).toContainText("PC last seen");
      await expect(row.getByRole("link", { name: "A#42" })).toHaveAttribute("href", `/ai-apply-queue?tab=all-activity&applicationId=${original.id}`);
    }
    liveTitle = "Updated " + label;
    await expect(row).toContainText(liveTitle);
  }
  await page.goto(`/ai-apply-queue?tab=easy-apply&applicationId=${original.id}`);
  await expect(page.getByLabel("Application method")).toHaveValue("native");
  await expect(row).toContainText(liveTitle);
  await expect(page.getByRole("button", { name: "Reset all" })).toBeDisabled();
  await page.getByLabel("Issue", { exact: true }).selectOption("resume");
  await expect.poll(() => new URL(page.url()).searchParams.get("blocker")).toBe("resume");
  await expect.poll(() => reads.at(-1)?.get("blocker")).toBe("resume");
  expect(reads.at(-1)?.get("applicationId")).toBe(original.id);
  expect(reads.at(-1)?.get("method")).toBe("native");
  expect(reads.at(-1)?.get("view")).toBe("ai_apply_history");
  liveTitle = "After review signal";
  await page.evaluate(() => {
    const channel = new BroadcastChannel("talentos-ai-apply-changed");
    channel.postMessage("refresh");
    channel.close();
  });
  await expect(row).toContainText(liveTitle, { timeout: 2500 });
  expect(unexpectedWrites).toEqual([]);
});

test("Reset recovers from a stale run and a lost response without resending automatically", async ({ context, page, baseURL }) => {
  const nextCreatedAt = "2026-12-10T12:00:13.457791Z";
  const queuedRunId = "20b9fb28-d06d-4bb6-9216-0d31b9d49096";
  let current = original;
  const resetBodies: unknown[] = [];
  const { queueNavigations, unexpectedWrites } = await mockQueue(context, page, baseURL, async (route, url) => {
    const method = route.request().method();
    if (method === "GET" && url.pathname === "/api/application-queue") {
      await route.fulfill({ json: url.searchParams.has("options") ? [candidate] : list(current) });
      return true;
    }
    if (method !== "POST" || url.pathname !== `/api/ai-apply-queue/${original.id}/reset`) return false;
    resetBodies.push(route.request().postDataJSON());
    if (resetBodies.length === 1) {
      const recent = rename("Current worker attempt");
      current = { ...recent, ai_apply: { ...recent.ai_apply, requestId: nextRunId, createdAt: nextCreatedAt, attempt: 2 } };
      await route.fulfill({ status: 409, json: { error: "This activity changed. Refresh before resetting it." } });
    } else {
      current = { ...current, ai_apply: { ...current.ai_apply, requestId: queuedRunId, status: "queued", reason: null } };
      await route.abort("failed");
    }
    return true;
  });

  const row = page.getByRole("row", { name: /A#42/ });
  const reset = row.getByRole("button", { name: "Reset A#42" });
  await reset.click();
  await expect(page.getByText(/activity changed|newer activity|latest activity|ticket.*updated/i)).toBeVisible();
  await expect(row).toContainText("Current worker attempt");
  await expect(reset).toBeEnabled();
  expect(resetBodies).toEqual([{ runId, createdAt, workerId: null }]);

  await reset.click();
  await expect(row).toContainText("Waiting for worker");
  await expect(reset).toBeDisabled();
  expect(resetBodies).toEqual([
    { runId, createdAt, workerId: null }, { runId: nextRunId, createdAt: nextCreatedAt, workerId: null },
  ]);
  expect(queueNavigations).toEqual([]);
  expect(unexpectedWrites).toEqual([]);
});

test("Reset controls distinguish a disabled pilot from a non-enrolled ticket", async ({ context, page, baseURL }) => {
  const blockedMessage = "Reset is unavailable because no AI Apply enrollment is configured for this environment.";
  const nonEnrolledTicket = { ...original, ai_apply_enrolled: false };
  let pilotConfigured = false;
  const { queueNavigations, unexpectedWrites } = await mockQueue(context, page, baseURL, async (route, url) => {
    if (route.request().method() !== "GET" || url.pathname !== "/api/application-queue") return false;
    const response = url.searchParams.has("options") ? [candidate] : pilotConfigured
      ? list(nonEnrolledTicket)
      : { ...list(original), aiApplyResetBlockedReason: "pilot_not_configured" };
    await route.fulfill({ json: response });
    return true;
  });

  const reset = page.getByRole("button", { name: "Reset A#42" });
  const resetAll = page.getByRole("button", { name: "Reset all", exact: true });
  const guidance = page.getByText(blockedMessage, { exact: true });
  await expect(guidance).toBeVisible();
  await expect(reset).toBeDisabled();
  await expect(resetAll).toBeDisabled();

  pilotConfigured = true;
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await expect(guidance).toHaveCount(0);
  await expect(reset).toBeDisabled();
  await expect(resetAll).toBeEnabled();
  expect(queueNavigations).toEqual([]);
  expect(unexpectedWrites).toEqual([]);
});
