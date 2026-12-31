import { beforeEach, describe, expect, it, vi } from "vitest";

const repo = vi.hoisted(() => ({
  listEnabledAiKeys: vi.fn(), getAiKeyWithDecryptedKey: vi.fn(), recordAiKeyFailure: vi.fn(), recordAiKeySuccess: vi.fn(),
}));
const db = vi.hoisted(() => ({ query: vi.fn(), queryOne: vi.fn(), execute: vi.fn() }));
vi.mock("@/server/db/neon", () => db);
vi.mock("@/server/repositories/aiKeyRepository", async (original) => ({ ...(await original<object>()), ...repo }));

import { NextRequest } from "next/server";
import { POST } from "@/app/api/integrations/crm/ai/chat/completions/route";
import { usedPercent } from "@/server/services/crmAiGateway";

const FUTURE = new Date(Date.now() + 86_400_000).toISOString();
const PAST = new Date(Date.now() - 60_000).toISOString();
const key = (id: string, weekly: number | null, extra: Record<string, unknown> = {}) => ({
  id, provider: "opencode", label: id, is_enabled: true, status: "working", base_url: null, chat_endpoint: null,
  provider_config: weekly === null ? {} : { go_usage: { windows: { weekly: { usedPercent: weekly, resetsAt: FUTURE } } } },
  ...extra,
});
const answer = (content = "hi") =>
  Response.json({ choices: [{ message: { content } }], usage: { prompt_tokens: 7, completion_tokens: 3 } });
const refused = (status: number, body = "no") => new Response(body, { status });

const fetchMock = vi.fn();
const usedKeys = () => fetchMock.mock.calls.map((call) => call[1].headers.Authorization.replace("Bearer secret-", ""));
const events = () => db.queryOne.mock.calls.filter((call) => String(call[0]).includes("INSERT INTO ai_usage_events")).map((call) => call[1]);

function pool(...keys: ReturnType<typeof key>[]) {
  repo.listEnabledAiKeys.mockResolvedValue(keys);
  repo.getAiKeyWithDecryptedKey.mockImplementation(async (id: string) => {
    const row = keys.find((entry) => entry.id === id);
    return row ? { ...row, decrypted_key: `secret-${id}` } : null;
  });
}
function call(body: unknown = { model: "glm-5.3-flash", messages: [{ role: "user", content: "private text" }] }, secret = "crm-secret") {
  return POST(new NextRequest("https://talentos.test/api/integrations/crm/ai/chat/completions", {
    method: "POST", body: JSON.stringify(body),
    headers: { authorization: `Bearer ${secret}`, "x-opencode-session": "skarion-crm-lead-intake" },
  }));
}

describe("CRM use of TalentOS OpenCode accounts", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubEnv("CRM_INTEGRATION_SECRET", "crm-secret");
    vi.stubGlobal("fetch", fetchMock);
    db.queryOne.mockResolvedValue(null);
    repo.recordAiKeyFailure.mockResolvedValue(undefined);
    repo.recordAiKeySuccess.mockResolvedValue(undefined);
  });

  it("refuses a wrong secret and an unusable request before touching an account", async () => {
    pool(key("a", 0));
    expect((await call(undefined, "wrong")).status).toBe(401);
    expect((await call({ model: "glm-5.3-flash", messages: [] })).status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("uses the account with the most allowance left and passes the answer through", async () => {
    pool(key("nearly", 90), key("fresh", 10), key("half", 50));
    fetchMock.mockResolvedValue(answer("from pool"));
    const response = await call();
    expect((await response.json()).choices[0].message.content).toBe("from pool");
    expect(usedKeys()).toEqual(["fresh"]);
    expect(fetchMock.mock.calls[0][0]).toBe("https://opencode.ai/zen/go/v1/chat/completions");
    expect(fetchMock.mock.calls[0][1].headers["x-opencode-session"]).toBe("skarion-crm-lead-intake");
    expect(repo.recordAiKeySuccess).toHaveBeenCalledWith("fresh");
    expect(events()[0]).toEqual(expect.arrayContaining(["crm_ai_gateway", "fresh", "success", 7, 3]));
    expect(JSON.stringify(db.queryOne.mock.calls)).not.toContain("private text");
  });

  it("never sends to a used-up, cooling, invalid, foreign or non-OpenCode account", async () => {
    pool(
      key("used", 100), key("cooling", 0, { status: "rate_limited", cooldown_until: FUTURE }),
      key("bad", 0, { status: "invalid_credential" }), key("foreign", 0, { base_url: "https://example.com/v1" }),
      key("vertex", 0, { provider: "google_vertex_proxy" }),
    );
    const response = await call();
    expect(response.status).toBe(503);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("respects an account's own request limit", async () => {
    pool(key("capped", 0, { daily_request_limit: 5 }), key("open", 20));
    db.queryOne.mockImplementation(async (sql: string) => sql.includes("CURRENT_DATE") ? { count: 5 } : null);
    fetchMock.mockResolvedValue(answer());
    await call();
    expect(usedKeys()).toEqual(["open"]);
  });

  it("moves on when an account hits its limit, and records the cooldown", async () => {
    pool(key("a", 10), key("b", 20));
    fetchMock.mockResolvedValueOnce(refused(429, '{"limitName":"weekly"}')).mockResolvedValueOnce(answer());
    expect((await call()).status).toBe(200);
    expect(usedKeys()).toEqual(["a", "b"]);
    expect(repo.recordAiKeyFailure).toHaveBeenCalledWith("a", expect.stringContaining('(429): {"limitName":"weekly"}'));
  });

  it("does not blame the account when only the model is unavailable", async () => {
    pool(key("a", 10), key("b", 20));
    fetchMock.mockResolvedValueOnce(refused(403, "Model access is disabled")).mockResolvedValueOnce(answer());
    expect((await call()).status).toBe(200);
    expect(repo.recordAiKeyFailure).not.toHaveBeenCalled();
  });

  it("returns a bad request at once, without the credential", async () => {
    pool(key("a", 10), key("b", 20));
    fetchMock.mockResolvedValue(refused(400, "bad field for secret-a"));
    const response = await call();
    expect(response.status).toBe(400);
    expect(await response.text()).not.toContain("secret-a");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(repo.recordAiKeyFailure).not.toHaveBeenCalled();
  });

  it("stops after two server errors", async () => {
    pool(key("a", 1), key("b", 2), key("c", 3));
    fetchMock.mockImplementation(async () => refused(500));
    expect((await call()).status).toBe(502);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("streams an answer through", async () => {
    pool(key("a", 1));
    fetchMock.mockResolvedValue(new Response("data: one\n\n", { headers: { "Content-Type": "text/event-stream" } }));
    const response = await call({ model: "glm-5.3-flash", messages: [{ role: "user", content: "x" }], stream: true });
    expect(response.headers.get("content-type")).toBe("text/event-stream");
    expect(await response.text()).toBe("data: one\n\n");
  });

  it("counts a window that has already reset as empty", () => {
    const windows = { weekly: { usedPercent: 100, resetsAt: PAST }, monthly: { usedPercent: 30, resetsAt: FUTURE } };
    expect(usedPercent({ provider_config: { go_usage: { windows } } })).toBe(30);
    expect(usedPercent({ provider_config: {} })).toBe(50);
  });
});
