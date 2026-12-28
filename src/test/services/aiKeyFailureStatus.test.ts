import { describe, expect, it, vi } from "vitest";

const { execute } = vi.hoisted(() => ({ execute: vi.fn() }));
vi.mock("@/server/db/neon", () => ({ execute, query: vi.fn(), queryOne: vi.fn() }));

import { recordAiKeyFailure } from "@/server/repositories/aiKeyRepository";

describe("AI key failure status", () => {
  it.each([
    ["OpenCode Messages request timed out after 4014ms", "failing"],
    ["request timed out after 14290ms", "failing"],
    ["OpenCode API error (401): denied", "invalid_credential"],
    ["OpenCode API error (429): slow down", "rate_limited"],
  ])("reads %s as %s", async (error, status) => {
    execute.mockClear();
    await recordAiKeyFailure("k1", error);
    expect(execute.mock.calls[0][1][0]).toBe(status);
  });
});
