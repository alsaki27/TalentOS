import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";
import * as route from "@/app/api/job-ceo/clear/route";

const mocks = vi.hoisted(() => ({ execute: vi.fn(), requireCurrentUser: vi.fn() }));
vi.mock("@/server/db/neon", () => ({ execute: mocks.execute }));
vi.mock("@/lib/auth", () => ({ requireCurrentUser: mocks.requireCurrentUser }));

beforeEach(() => vi.resetAllMocks());

describe("clearing imported jobs", () => {
  it("cannot be run by opening the address", () => {
    expect("GET" in route).toBe(false);
  });

  it("is refused to anyone but an admin, and deletes nothing", async () => {
    mocks.requireCurrentUser.mockResolvedValue({ response: NextResponse.json({}, { status: 403 }) });
    expect((await route.POST()).status).toBe(403);
    expect(mocks.requireCurrentUser).toHaveBeenCalledWith(["admin"]);
    expect(mocks.execute).not.toHaveBeenCalled();
  });

  it("still works for an admin", async () => {
    mocks.requireCurrentUser.mockResolvedValue({ response: null });
    expect((await route.POST()).status).toBe(200);
    expect(mocks.execute).toHaveBeenCalledTimes(4);
  });
});
