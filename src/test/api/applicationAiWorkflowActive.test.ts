import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({ query: vi.fn(), requireCurrentUser: vi.fn() }));

vi.mock("@/server/db/neon", () => ({ query: mocks.query }));
vi.mock("@/lib/auth", () => ({
  APPLICATION_WORKER_ROLES: ["admin"],
  requireCurrentUser: mocks.requireCurrentUser,
}));
vi.mock("@/server/repositories/aiRuntimeConfigRepository", () => ({
  getAiRuntimeConfig: vi.fn().mockResolvedValue({}),
  resumePipelineSettings: () => ({ staleHeartbeatSeconds: 120 }),
}));

import { GET } from "@/app/api/application-ai-workflows/active/route";

describe("active application workflow dispatch signal", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireCurrentUser.mockResolvedValue({ response: null });
  });

  it.each([
    { session: "read-only", dispatchableCount: 0, needsDispatch: false },
    { session: "writable", dispatchableCount: 1, needsDispatch: true },
  ])("keeps queued workflow status visible on a $session session", async ({ dispatchableCount, needsDispatch }) => {
    const queuedWorkflow = { id: "queued-workflow", status: "queued", current_stage: 0 };
    mocks.query.mockResolvedValueOnce([queuedWorkflow]).mockResolvedValueOnce([{ n: dispatchableCount }]);

    const response = await GET(new NextRequest("https://talentos.test/api/application-ai-workflows/active?view=application-queue"));

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ workflows: [queuedWorkflow], needsDispatch });
    expect(mocks.query).toHaveBeenNthCalledWith(2, expect.stringMatching(
      /WHERE current_setting\('transaction_read_only'\) = 'off'\s+AND \(status = 'queued'\s+OR \(status = 'running'/,
    ));
  });
});
