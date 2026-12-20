// The existing claim query binds $1 to the authenticated credential hash
// and "changed" to the row just leased, in the same transaction snapshot.
export const reviewedLabWorkerSql = `EXISTS (
  SELECT 1 FROM browser_worker_queue_workers lab
  WHERE lab.id=changed.worker_id AND lab.credential_hash=$1 AND lab.revoked_at IS NULL
    AND lab.label='Skarion Lab - 1 VM HOST'
    AND NOT EXISTS (SELECT 1 FROM browser_worker_queue_workers other_lab
      WHERE other_lab.id<>lab.id AND other_lab.revoked_at IS NULL
      AND lower(btrim(other_lab.label))=lower(lab.label)))`;

// Exact, reviewed LinkedIn postings only. A pin covers the ticket, candidate,
// job, registered profile version and canonical URL, in that order. Never
// derive a destination from a redirect, a query parameter or a job-board label.
export const reviewedLinkedInEmployers: ReadonlyMap<string, {
  readonly digest: string;
  readonly landingUrl: string | null;
}> = new Map([
  ["https://www.linkedin.com/jobs/view/4504513032", {
    digest: "eebe74e8c7ae7f026bf36a3e0884b25df8e028311e613224e30c13db54905da4",
    landingUrl: null, // Inspection only. No permission to prepare a form.
  }],
  ["https://www.linkedin.com/jobs/view/4488424973", {
    digest: "e3645a1709794b4cb0e5a5db29c48dada304775942f675738299c079f668a972",
    landingUrl: "https://jobs.bunge.com/job/Avondale-Operations-Engineering-Trainee-IA-51503-6593/1432087633/",
  }],
  ["https://www.linkedin.com/jobs/view/4485847703", {
    digest: "8ee9f3eb71c8c90e83f457af5d9d2b82fe84a541082a91e812a944af00e26ba5",
    landingUrl: "https://careers.cargill.com/en/job/-/-/23251/100045697408",
  }],
  ["https://www.linkedin.com/jobs/view/4471171571", {
    digest: "edf4e59fa0ee30d313012513af952c2cff6544e1bd79190fe1764ce022ff53bb",
    landingUrl: "https://parkercareers.ttcportals.com/jobs/18274859-manufacturing-engineer-value-stream-engineer",
  }],
]);
