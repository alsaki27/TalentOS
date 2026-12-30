import { expect, it } from "vitest";
import { confirmsPosting } from "@/server/services/browserWorkerReviewSubmitted";

const id = "126b897b-064c-42e0-b699-ecbf6851c4f6";
it.each([
  ["https://job-boards.greenhouse.io/acme/jobs/123", "https://job-boards.greenhouse.io/acme/jobs/123/confirmation", true],
  ["https://boards.greenhouse.io/acme/jobs/123?gh_src=x", "https://job-boards.greenhouse.io/Acme/jobs/123/confirmation?a=1", true],
  ["https://job-boards.greenhouse.io/acme/jobs/123", "https://job-boards.greenhouse.io/acme/jobs/124/confirmation", false],
  ["https://job-boards.greenhouse.io/acme/jobs/123", "https://job-boards.greenhouse.io/acme/jobs/123", false],
  ["https://job-boards.greenhouse.io/acme/jobs/123", "http://job-boards.greenhouse.io/acme/jobs/123/confirmation", false],
  ["https://www.linkedin.com/jobs/view/5550002/", "https://www.linkedin.com/jobs/view/5550002/", true],
  ["https://www.linkedin.com/jobs/view/5550002/", "https://www.linkedin.com/jobs/view/5550003/", false],
  ["https://www.linkedin.com/jobs/view/5550002/", "https://linkedin.example/jobs/view/5550002/", false],
  [`https://jobs.lever.co/acme/${id}/apply`, `https://jobs.lever.co/acme/${id}/thanks`, true],
  [`https://jobs.lever.co/acme/${id}`, `https://jobs.lever.co/other/${id}/thanks`, false],
  [`https://jobs.lever.co/acme/${id}`, `https://jobs.eu.lever.co/acme/${id}/thanks`, false],
  [`https://jobs.ashbyhq.com/acme/${id}`, `https://jobs.ashbyhq.com/acme/${id}/application`, true],
  [`https://jobs.ashbyhq.com/acme/${id}`, "https://jobs.ashbyhq.com/acme", false],
  ["https://careers.example.com/123", "https://careers.example.com/123/confirmation", false],
])("binds a confirmation page to its posting: %s %s", (job, page, expected) => {
  expect(confirmsPosting(job, page)).toBe(expected);
});
