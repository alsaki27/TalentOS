import { beforeEach, describe, expect, it, vi } from "vitest";

const { query, execute, decryptSecret } = vi.hoisted(() => ({ query: vi.fn(), execute: vi.fn(), decryptSecret: vi.fn() }));
vi.mock("@/server/db/neon", () => ({ query, execute }));
vi.mock("@/server/security/secretCrypto", () => ({ decryptSecret }));

import { belongsToOpenCode, checkOpenCodeUsage, parseUsageResponse, OPENCODE_USAGE_URL } from "@/server/services/openCodeUsageService";

const row = (extra: Record<string, unknown> = {}) => ({
  id: "k1", label: "Go 1", is_enabled: true, encrypted_key: "enc:x", base_url: null, chat_endpoint: null, provider_config: {}, ...extra,
});
const stored = () => JSON.parse(execute.mock.calls[0][1][0]);
const answer = { usage: {
  rolling: { status: "ok", percent: 4, resetsAt: "2026-12-28T23:00:00Z" },
  weekly: { status: "rate-limited", percent: 100, resetsAt: "2027-01-04T00:00:00Z" },
  monthly: { status: "ok", percent: 31 },
} };

describe("OpenCode usage", () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubGlobal("fetch", fetchMock);
    decryptSecret.mockResolvedValue("secret-key");
  });

  it("keeps every window that has a percentage, including a full one", () => {
    expect(parseUsageResponse(answer)).toEqual({
      rolling: { usedPercent: 4, resetsAt: "2026-12-28T23:00:00Z" },
      weekly: { usedPercent: 100, resetsAt: "2027-01-04T00:00:00Z" },
      monthly: { usedPercent: 31, resetsAt: null },
    });
    expect(parseUsageResponse(null)).toEqual({});
  });

  it("asks OpenCode with the key and saves the figures", async () => {
    query.mockResolvedValue([row()]);
    fetchMock.mockResolvedValue(new Response(JSON.stringify(answer)));
    expect(await checkOpenCodeUsage()).toEqual({ checked: 1, failed: 0 });
    expect(fetchMock).toHaveBeenCalledWith(OPENCODE_USAGE_URL, expect.objectContaining({
      headers: expect.objectContaining({ Authorization: "Bearer secret-key" }), redirect: "manual",
    }));
    expect(stored().windows.monthly.usedPercent).toBe(31);
    expect(stored().error).toBeNull();
  });

  it("keeps the last good figures when a check fails, and stores no response text", async () => {
    const windows = { weekly: { usedPercent: 50, resetsAt: null } };
    query.mockResolvedValue([row({ provider_config: { go_usage: { readAt: "2026-12-28T10:00:00Z", windows } } })]);
    fetchMock.mockResolvedValue(new Response("bad key secret-key", { status: 401 }));
    expect(await checkOpenCodeUsage()).toEqual({ checked: 1, failed: 1 });
    expect(stored()).toMatchObject({ readAt: "2026-12-28T10:00:00Z", windows, error: "OpenCode refused this key (HTTP 401)." });
    expect(execute.mock.calls[0][1][0]).not.toContain("secret-key");
  });

  it("reads a key whose chat endpoint is a path on an OpenCode base URL", () => {
    expect(belongsToOpenCode({ base_url: "https://opencode.ai/zen/go/v1", chat_endpoint: "/chat/completions" })).toBe(true);
    expect(belongsToOpenCode({ base_url: "https://example.com/v1", chat_endpoint: "/chat/completions" })).toBe(false);
    expect(belongsToOpenCode({ base_url: null, chat_endpoint: "//example.com/chat" })).toBe(false);
  });

  it("never sends a key saved for another host", async () => {
    query.mockResolvedValue([row({ base_url: "https://example.com/v1" })]);
    await checkOpenCodeUsage();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(stored().error).toContain("another host");
  });
});
