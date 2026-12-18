import { expect, it } from "vitest";
import { NextRequest } from "next/server";
import { middleware } from "@/middleware";

const job = "10000000-0000-4000-8000-000000000001";
const machinePaths = ["portal-profiles/cases", `jobs/${job}/navigator`];
const check = (path: string, method: string) => middleware(
  new NextRequest("https://talent.skarion.com/api/browser-worker/v3/" + path, { method }),
);

it.each(machinePaths)("passes only the worker POST for %s to the lease-authenticated handler", async path => {
  const post = await check(path, "POST");
  expect(post.headers.get("x-middleware-next")).toBe("1");
  for (const method of ["GET", "PUT", "DELETE"]) expect((await check(path, method)).status).toBe(401);
  expect((await check(path + "/other", "POST")).status).toBe(401);
});

it("keeps staff portal settings and non-job routes behind staff authentication", async () => {
  for (const path of ["portal-profiles", "portal-profiles/approve", "jobs/not-a-job/navigator"])
    expect((await check(path, "POST")).status).toBe(401);
});
