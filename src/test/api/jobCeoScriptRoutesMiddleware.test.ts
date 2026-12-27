import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { middleware } from "@/middleware";

// Scheduled scripts have no session cookie. A script route missing from the
// middleware allowlist answers 401 before its own secret check runs.
describe("Job CEO script routes pass the middleware with the ingest secret", () => {
  const previous = process.env.JOB_CEO_INGEST_SECRET;
  beforeEach(() => { process.env.JOB_CEO_INGEST_SECRET = "test-secret"; });
  afterEach(() => { process.env.JOB_CEO_INGEST_SECRET = previous; });

  const call = (path: string, token: string) =>
    middleware(new NextRequest(`https://talent.skarion.com${path}`, { headers: { authorization: `Bearer ${token}` } }));

  for (const path of ["effective-keywords", "seen-external-ids", "target-companies"]) {
    it(path, async () => {
      expect((await call(`/api/job-ceo/${path}`, "test-secret")).status).toBe(200);
      expect((await call(`/api/job-ceo/${path}`, "wrong")).status).toBe(401);
    });
  }
});
