import { beforeEach, describe, expect, it, vi } from "vitest";
import { bankQuestionSort, unansweredBankQuestions } from "@/lib/questionBank";
// @ts-expect-error plain script without types
import { readQuestionBank } from "../../scripts/import-question-bank.mjs";

const mocks = vi.hoisted(() => ({ query: vi.fn(), facts: vi.fn(), shared: vi.fn(), create: vi.fn(), role: { current: "admin" } }));
vi.mock("@/server/db/neon", () => ({ query: mocks.query }));
vi.mock("@/server/services/candidateApplicationFactsService", () => ({
  listCandidateApplicationFacts: mocks.facts, listGlobalApplicationAnswers: mocks.shared,
  createApplicationFactDraft: mocks.create,
}));
vi.mock("@/app/api/browser-worker/v2/_http", () => ({ assertStaffOperatorOrigin: vi.fn() }));
vi.mock("@/lib/auth", () => ({
  APPLICATION_WORKER_ROLES: ["admin", "manager", "application_engineer"],
  MASTER_DATA_MANAGER_ROLES: ["admin", "manager"],
  hasRole: (profile: { role: string }, roles: string[]) => roles.includes(profile.role),
  requireCurrentUser: async () => ({
    context: { user: { id: "user-1" }, profile: { user_id: "user-1", role: mocks.role.current } }, response: null,
  }),
}));

import { GET, POST } from "@/app/api/ae-assist/question-bank/route";

const candidate = "11111111-1111-4111-8111-111111111111";
const questionId = "22222222-2222-4222-8222-222222222222";
const row = (question: string, forms: number, sort = "general", choices: string[] = []) =>
  ({ id: questionId, question, choices, sort, forms });
const url = `http://test/api/ae-assist/question-bank?candidateId=${candidate}`;
const post = (value: unknown, valueKind = "boolean") => POST(new Request(url, {
  method: "POST", body: JSON.stringify({ candidateId: candidate, questionId, valueKind, value }),
}));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.role.current = "admin";
  mocks.facts.mockResolvedValue([]);
  mocks.shared.mockResolvedValue([]);
  mocks.create.mockResolvedValue({ id: "fact" });
});

const database = (bank: unknown[] | Error) => mocks.query.mockImplementation(async (sql: string) => {
  if (!sql.includes("application_question_bank")) return [{ id: candidate, name: "Synthetic Person" }];
  if (bank instanceof Error) throw bank;
  return bank;
});

describe("question bank rules", () => {
  it("offers only answers that can apply to every job", () => {
    expect(bankQuestionSort("Are you authorized to work in the United States?", "general")).toBe("general");
    expect(bankQuestionSort("OFCCP - Veteran Status", "general")).toBe("self-identification");
    expect(bankQuestionSort("EEO - Gender & Ethnicity", "general")).toBe("self-identification");
    expect(bankQuestionSort("Have you applied for a job with us before?", "general")).toBe("about the employer");
    expect(bankQuestionSort("Company name", "general")).toBe("history");
    expect(bankQuestionSort("Reference name", "general")).toBe("reference");
    expect(bankQuestionSort("I agree", "consent")).toBe("consent");
  });

  it("lists unanswered questions most asked first and never gives self-identification choices", () => {
    const { open, selfIdentify } = unansweredBankQuestions([
      row("Desired salary", 5), row("Phone number", 50), row("Do you have a forklift certificate?", 9),
      row("Gender", 7, "self-identification", ["A", "B"]),
    ], ["phone"]);
    expect(open.map(item => item.question)).toEqual(["Do you have a forklift certificate?", "Desired salary"]);
    expect(selfIdentify).toEqual([expect.objectContaining({ question: "Gender", choices: [] })]);
  });

  it("rejects extra fields and merges repeated wordings in the import file", () => {
    const item = { question: "Desired  salary", choices: [], sort: "general", forms: 2 };
    expect(readQuestionBank({ questions: [item, { ...item, question: "desired salary", forms: 9 }] }))
      .toEqual([expect.objectContaining({ key: "desired salary", forms: 9 })]);
    expect(() => readQuestionBank({ questions: [{ ...item, candidate: "x" }] })).toThrow("unexpected field");
  });
});

describe("question bank route", () => {
  it("is empty before the migration is applied", async () => {
    database(Object.assign(new Error("missing"), { code: "42P01" }));
    const response = await GET(new Request(url));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ready: false, questions: [], total: 0 });
  });

  it("lets a manager approve", async () => {
    database([row("Do you have a valid driver's license?", 3)]);
    const response = await post(true);
    expect(response.status).toBe(201);
    expect(mocks.create).toHaveBeenCalledWith(candidate, expect.objectContaining({ value: true }), "user-1", true);
  });

  it("saves an engineer's answer as a draft, for their own candidates only", async () => {
    mocks.role.current = "application_engineer";
    database([row("Do you have a valid driver's license?", 3)]);
    expect((await post(false)).status).toBe(201);
    expect(mocks.create.mock.calls[0]).toHaveLength(3);

    mocks.query.mockResolvedValue([]);
    expect((await post(false)).status).toBe(403);
    expect((await GET(new Request(url))).status).toBe(403);
  });

  it("does not add a second answer or accept self-identification", async () => {
    database([row("Desired salary", 3)]);
    mocks.facts.mockResolvedValue([{ question: "Desired salary", section: "Screening", reviewState: "draft" }]);
    expect((await post("90000", "text")).status).toBe(409);
    database([row("Gender", 3, "self-identification")]);
    expect((await post("x", "text")).status).toBe(400);
    expect(mocks.create).not.toHaveBeenCalled();
  });
});
