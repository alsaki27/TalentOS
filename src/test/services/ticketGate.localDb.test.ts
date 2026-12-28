import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { assertTicketAllowed, recordTicketOverride, TicketWarningError } from "@/server/services/ticketGate";
import { addVeryLargeCompany, isVeryLargeCompany, removeVeryLargeCompany } from "@/server/services/veryLargeCompanyService";

const db = vi.hoisted(() => ({ client: null as Client | null }));
vi.mock("@/server/db/neon", () => ({
  query: async (s: string, v: unknown[]) => (await db.client!.query(s, v)).rows,
  queryOne: async (s: string, v: unknown[]) => (await db.client!.query(s, v)).rows[0] ?? null,
  execute: async (s: string, v: unknown[]) => db.client!.query(s, v),
}));

const url = process.env.AI_APPLY_TICKET_TEST_DB;
describe.skipIf(!url)("ticket gate in PostgreSQL", () => {
  const schema = "gate_" + randomUUID().replaceAll("-", "");
  const candidate = randomUUID(), other = randomUUID(), user = randomUUID();
  const q = async (text: string, values: unknown[] = []) => (await db.client!.query(text, values)).rows;
  const job = async (company: string, title: string, description: string | null) => {
    const id = randomUUID();
    await q("INSERT INTO jobs(id,company,title,description_text) VALUES($1,$2,$3,$4)", [id, company, title, description]);
    return id;
  };
  const gate = (jobId: string, signature?: string, candidates = [candidate]) =>
    assertTicketAllowed({ candidateIds: candidates, jobId, signer: "Rafi Ahmed", signature });

  beforeAll(async () => {
    db.client = new Client({ connectionString: url });
    await db.client.connect();
    await db.client.query(`CREATE SCHEMA ${schema}`);
    await db.client.query(`SET search_path TO ${schema}`);
    await db.client.query(`
      CREATE TABLE candidates(id uuid PRIMARY KEY, name text);
      CREATE TABLE jobs(id uuid PRIMARY KEY, company text, title text, description_text text);
      CREATE TABLE applications(id uuid PRIMARY KEY, candidate_id uuid, job_id uuid, app_number int,
        status text, application_stage text, ae_stage text);
      CREATE TABLE audit_logs(actor_user_id uuid, actor_email text, action text, entity_type text, entity_id uuid, metadata jsonb);
      CREATE TABLE application_events(application_id uuid, from_status text, to_status text, note text);`);
    await db.client.query(await readFile("sql/neon_fixes/226_very_large_companies.sql", "utf8"));
    await q("INSERT INTO candidates VALUES($1,'Nila'),($2,'Omar')", [candidate, other]);
    await q("INSERT INTO applications VALUES($1,$2,$3,101,'applied','applied','applied')",
      [randomUUID(), candidate, await job("Acme", "Help Desk", "Fix laptops and printers.")]);
  });
  afterAll(async () => {
    await db.client?.query(`DROP SCHEMA ${schema} CASCADE`);
    await db.client?.end();
  });

  it("asks for the signer's own name for a copy of an opening the candidate already has", async () => {
    const copy = await job(" acme ", "Help desk", "Fix laptops  and printers.\n");
    const error = await gate(copy).catch((e) => e);
    expect(error).toBeInstanceOf(TicketWarningError);
    expect(error.body()).toMatchObject({ code: "ticket_warning", signer: "Rafi Ahmed", largeCompany: null,
      duplicates: [{ appNumber: 101, candidateName: "Nila", stage: "applied" }] });
    await expect(gate(copy, "Someone Else")).rejects.toBeInstanceOf(TicketWarningError);
    await expect(assertTicketAllowed({ candidateIds: [candidate], jobId: copy, signer: null, signature: "" }))
      .rejects.toThrow("A person has to add it in TalentOS");
    await expect(gate(copy, "  rafi   AHMED ")).resolves.toMatchObject({ duplicates: [{ appNumber: 101 }] });
    await expect(gate(copy, undefined, [other])).resolves.toEqual({ duplicates: [], largeCompany: null });
  });

  it("leaves a different opening with the same title alone", async () => {
    await expect(gate(await job("Acme", "Help Desk", "Night shift on the server floor."))).resolves.toMatchObject({ duplicates: [] });
  });

  it("warns for a very large company by its whole name only", async () => {
    await expect(gate(await job("Amazon.com Services LLC", "Engineer", "x"))).rejects.toThrow("very large company");
    await expect(gate(await job("Meta Fabrication", "Engineer", "x"))).resolves.toMatchObject({ largeCompany: null });
  });

  it("follows the list staff edit", async () => {
    await addVeryLargeCompany("Initech, Inc.", user);
    expect(await isVeryLargeCompany("INITECH")).toBe(true);
    await removeVeryLargeCompany("Initech");
    expect(await isVeryLargeCompany("Initech")).toBe(false);
  });

  it("saves who signed, for what and when", async () => {
    const jobId = await job("Google", "Engineer", "x"), applicationId = randomUUID();
    const warnings = await gate(jobId, "Rafi Ahmed");
    await recordTicketOverride({ warnings, candidateId: candidate, jobId, applicationId,
      actor: { userId: user }, signature: "Rafi Ahmed", via: "applications" });
    const [audit] = await q("SELECT * FROM audit_logs");
    expect(audit).toMatchObject({ actor_user_id: user, action: "application.warning_override",
      metadata: { signature: "Rafi Ahmed", very_large_company: "Google" } });
    expect(audit.metadata.signed_at).toBeTruthy();
    expect((await q("SELECT note FROM application_events"))[0].note).toContain("Signed: Rafi Ahmed");
  });
});
