import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";

const { requireCurrentUser, downloadFile } = vi.hoisted(() => ({ requireCurrentUser: vi.fn(), downloadFile: vi.fn() }));
vi.mock("@/lib/auth", () => ({ APPLICATION_WORKER_ROLES: ["admin"], requireCurrentUser }));
vi.mock("@/server/storage/storageApi", () => ({ downloadFile }));

import { GET } from "@/app/api/files/route";
import { proofHref } from "@/lib/proofFiles";

const KEY = "application-proofs/08a5773b-646c-4cd3-80ea-04d4de9356ce/1798274380446-receipt.png";
const get = (key: string) => GET(new NextRequest(`https://talent.example/api/files?key=${encodeURIComponent(key)}`));

beforeEach(() => {
  requireCurrentUser.mockReset().mockResolvedValue({ context: {}, response: null });
  downloadFile.mockReset().mockResolvedValue(new Blob(["x"], { type: "image/png" }));
});

describe("proof files", () => {
  it("turns a saved bucket address into the signed-in route and leaves other links alone", () => {
    expect(proofHref(`https://pub-abc.r2.dev/${KEY}`)).toBe(`/api/files?key=${encodeURIComponent(KEY)}`);
    expect(proofHref("https://example.com/application-proofs/x")).toBe("https://example.com/application-proofs/x");
    expect(proofHref(null)).toBeNull();
  });

  it("reads nothing without a staff session", async () => {
    requireCurrentUser.mockResolvedValue({ context: null, response: NextResponse.json({}, { status: 401 }) });
    expect((await get(KEY)).status).toBe(401);
    expect(downloadFile).not.toHaveBeenCalled();
  });

  it("serves only proof files", async () => {
    for (const key of ["backups/2026.json", "application-proofs/../backups/x", `${KEY}/more`]) {
      expect((await get(key)).status).toBe(404);
    }
    expect(downloadFile).not.toHaveBeenCalled();
  });

  it("shows images and downloads anything that could run as a page", async () => {
    const image = await get(KEY);
    expect(image.headers.get("content-type")).toBe("image/png");
    expect(image.headers.get("content-disposition")).toMatch(/^inline/);
    downloadFile.mockResolvedValue(new Blob(["<script>"], { type: "text/html" }));
    const page = await get(KEY);
    expect(page.headers.get("content-type")).toBe("application/octet-stream");
    expect(page.headers.get("content-disposition")).toMatch(/^attachment/);
  });
});
