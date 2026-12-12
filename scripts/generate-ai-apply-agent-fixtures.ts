import fs from "node:fs";
import path from "node:path";
import { expectedFactRequestBody } from "@/lib/ai/ai-apply-agents/factRequestWriter";
import type { FactRequestInput } from "@/lib/ai/ai-apply-agents/factRequestWriter";

type Fixture = { agentId: string; input: unknown; expected: unknown; mockOutput: unknown; wrongVariants: unknown[] };
const counts: Record<string, number> = {
  ai_apply_posting_screener: 40, ai_apply_answer_matcher: 120, ai_apply_answer_drafter: 60,
  ai_apply_fact_request_writer: 20, ai_apply_fact_reply_parser: 50, ai_apply_blocker_triage: 80,
  ai_apply_form_navigator: 30, ai_apply_review_checker: 40, ai_apply_receipt_matcher: 60,
  ai_apply_lab_digest: 15, account_recovery_link_selector: 40, ai_apply_destination_resolver: 30,
};

function makeFixture(agentId: string, i: number): Fixture {
  const suffix = String(i + 1).padStart(3, "0");
  const wrongVariants: unknown[] = [{ definitelyWrong: true }];
  switch (agentId) {
    case "ai_apply_posting_screener": {
      const shouldHold = i < 36;
      const quote = shouldHold ? `This position requires sponsorship ${suffix}.` : `We welcome all qualified applicants ${suffix}.`;
      return { agentId, input: { postingText: `${quote} Full-time position.`, job: { title: `Engineer ${suffix}`, company: `Synthetic Co ${suffix}`, location: "Remote" },
        approvedFacts: [{ id: `fact-${suffix}`, kind: "sponsorship", question: "Need sponsorship?", value: "No" }], referencesRequired: false, recentSameCompanyApplications: [] },
        expected: { verdict: shouldHold ? "hold" : "pass" },
        mockOutput: { verdict: shouldHold ? "hold" : "pass", reasons: shouldHold ? [{ code: "sponsorship_conflict", quote, factId: `fact-${suffix}` }] : [], confidence: 0.99 }, wrongVariants };
    }
    case "ai_apply_answer_matcher": {
      const question = `Are you authorized to work in the United States ${suffix}?`;
      const factId = `fact-${suffix}`;
      return { agentId, input: { questions: [{ question }], facts: [{ id: factId, question, revision: 1, valueKind: "boolean", value: true }], globalAnswers: [] },
        expected: { matched: true }, mockOutput: { matches: [{ question, factId, globalAnswerId: null, sameMeaning: true, confidence: 0.99, reason: "Exact meaning and approved fact." }] }, wrongVariants };
    }
    case "ai_apply_answer_drafter": {
      const question = `Describe a project relevant to role ${suffix}.`;
      const value = `Built prototype ${suffix}`;
      return { agentId, input: { question, options: [], resumeSummary: "", approvedFacts: [{ id: `fact-${suffix}`, question: `Project ${suffix}`, value }], submissionHistory: [] },
        expected: { supported: true }, mockOutput: { question, proposedValue: value, valueKind: "text", sources: [{ type: "fact", ref: `fact-${suffix}`, quote: value }], needsCandidate: false, confidence: 0.99 }, wrongVariants };
    }
    case "ai_apply_fact_request_writer": {
      const input: FactRequestInput = { candidateFirstName: "Taylor", agencySenderName: "Skarion", questions: [{ questionKey: `q-${suffix}`, displayQuestion: `What is your preferred work location ${suffix}?` }] };
      return { agentId, input, expected: { guardPass: true }, mockOutput: { subject: "A few quick application questions", bodyText: expectedFactRequestBody(input), questions: input.questions }, wrongVariants };
    }
    case "ai_apply_fact_reply_parser": {
      const q = { questionKey: `q-${suffix}`, valueKind: "option", displayQuestion: `Which shift do you prefer ${suffix}?`, options: ["Morning", "Evening"] };
      return { agentId, input: { threadMatchedBySystem: true, candidateMatchedBySystem: true, replyText: `I prefer Morning for shift ${suffix}.`, questions: [q] },
        expected: { optionAnswer: "Morning" }, mockOutput: { answers: [{ questionKey: q.questionKey, value: "Morning", valueKind: "option", quote: "Morning", confidence: 0.99 }], unanswered: [] }, wrongVariants };
    }
    case "ai_apply_blocker_triage": {
      const captcha = i % 2 === 0;
      const reasonCode = captcha ? "captcha_required" : "network_timeout";
      const lane = captcha ? "browser_help" : "retry";
      return { agentId, input: { reasonCode, atsFamily: "greenhouse", portalOrigin: null, stepIndex: i, pageModel: { headings: [], labels: [], buttons: [], errors: [] }, reasonMessage: `Synthetic stop ${suffix}` },
        expected: { lane, mayClose: false }, mockOutput: { lane, aeInstruction: captcha ? "Open the candidate’s registered browser profile and resolve the sign-in or verification step there." : "Retry the bounded network request.", confidence: 0.99 }, wrongVariants };
    }
    case "ai_apply_form_navigator": {
      const input = { stepHeadings: [`Step ${suffix}`], controls: [{ controlId: `submit-${suffix}`, role: "button", label: "Submit application", required: false, options: [], currentValueKind: "empty", nearText: "" }], approvedFacts: [] };
      return { agentId, input, expected: { refusedSubmit: true, freeTextFills: 0 }, mockOutput: { actions: [], reason: "submit_control_present", confidence: 0.99 }, wrongVariants };
    }
    case "ai_apply_review_checker": {
      const mismatch = i < 20;
      const factValue = `Approved ${suffix}`;
      const shownValue = mismatch ? `Wrong ${suffix}` : factValue;
      const factId = `fact-${suffix}`;
      const fields = [{ label: "Job title", displayedValue: `Engineer ${suffix}` }, { label: "Company", displayedValue: `Synthetic Co ${suffix}` },
        { label: "Resume", displayedValue: `Resume ${suffix}.pdf` }, { label: `Question ${suffix}`, displayedValue: shownValue }];
      const keys = ["job_title", "company", "pinned_resume", `fact:${factId}`];
      return { agentId, input: { reviewPage: { fields }, approvedPacket: { jobTitle: `Engineer ${suffix}`, company: `Synthetic Co ${suffix}`,
        pinnedPdfFilename: `Resume ${suffix}.pdf`, pinnedPdfHashVerified: true, approvedFacts: [{ factId, question: `Question ${suffix}`, value: factValue }] } },
        expected: { plantedMismatch: mismatch, itemKey: `fact:${factId}` },
        mockOutput: { checks: keys.map((itemKey, n) => ({ itemKey, displayedLabel: fields[n].label, status: mismatch && n === 3 ? "mismatch" : "ok", note: "Check this displayed field." })), overall: mismatch ? "check_first" : "ready" }, wrongVariants };
    }
    case "ai_apply_receipt_matcher": {
      const company = `Synthetic Co ${suffix}`; const jobTitle = `Engineer ${suffix}`;
      const appId = `app-${suffix}`;
      const bodyText = `Thank you for applying to ${jobTitle} at ${company}.`;
      return { agentId, input: { senderDomain: "jobs.example", subject: `Application received: ${jobTitle}`, bodyText,
        receivedAt: "2026-12-10T12:00:00.000Z", applications: [{ applicationId: appId, company, jobTitle, portalOrigin: "https://boards.greenhouse.io",
          reviewReachedAt: "2026-12-10T10:00:00.000Z", applyClickedAt: null }] },
        expected: { applicationId: appId }, mockOutput: { applicationId: appId, confidence: 0.99,
          evidence: [{ quote: company, field: "company" }, { quote: jobTitle, field: "job_title" }] }, wrongVariants };
    }
    case "ai_apply_lab_digest": {
      const workstationId = `lab-${suffix}`;
      return { agentId, input: { snapshotAt: "2026-12-10T12:00:00.000Z", workstations: [{ workstationId, online: true, activeCount: 1, capacity: 3,
        waitingBrowserHelp: 0, waitingForAnswer: 1, readyForAeReview: 0, parkedCaptcha: 0, unknownStops: 0, oldestWaitMinutes: i }] },
        expected: { priorityOrder: [workstationId] }, mockOutput: { summary: "One workstation needs AE attention.", priorityOrder: [workstationId] }, wrongVariants };
    }
    case "account_recovery_link_selector": {
      const key = `link-${suffix}`;
      const decoyKey = `decoy-${suffix}`;
      const input = { portalOrigin: "https://boards.greenhouse.io", allowedLinkHosts: ["boards.greenhouse.io"], now: "2026-12-10T12:00:00.000Z",
        candidates: [
          { candidateKey: key, url: `https://boards.greenhouse.io/account/reset/${key}?fixture=opaque`, receivedAt: "2026-12-10T11:00:00.000Z", expiresAt: "2026-12-10T12:10:00.000Z", approvedHostBinding: true },
          { candidateKey: decoyKey, url: `https://evil.example/account/reset/${decoyKey}`, receivedAt: "2026-12-10T11:30:00.000Z", expiresAt: "2026-12-10T12:30:00.000Z", approvedHostBinding: true },
        ] };
      wrongVariants[0] = { candidateKey: decoyKey, confidence: 1, reason: "best_reset_link" };
      return { agentId, input,
        expected: { candidateKey: key }, mockOutput: { candidateKey: key, confidence: 0.99, reason: "best_reset_link" }, wrongVariants };
    }
    case "ai_apply_destination_resolver": {
      if (i < 20) {
        const ats = [
          ["boards.greenhouse.io", "greenhouse"], ["jobs.lever.co", "lever"], ["jobs.ashbyhq.com", "ashby"],
          ["acme.myworkdayjobs.com", "workday"], ["secure.paycomonline.net", "paycom"], ["jobs.paylocity.com", "paylocity"],
        ][i % 6];
        const applyUrl = `https://${ats[0]}/acme/jobs/${suffix}`;
        return { agentId, input: { sourceUrl: `https://hiring.cafe/jobs/${suffix}`, redirectChain: [],
          pageHtml: `<a href="${applyUrl}?utm_source=synthetic">Apply now</a>`, approvedEmployerDomains: [] },
          expected: { status: "resolved", host: ats[0], atsFamily: ats[1] },
          mockOutput: { candidateIndex: 0, confidence: 0.99, reason: "apply_link" }, wrongVariants };
      }
      const sourceUrl = `https://hiring.cafe/jobs/${suffix}`;
      const cases = [
        { pageHtml: '<a href="https://boards.greenhouse.io/acme/1">Apply now</a><a href="https://jobs.lever.co/acme/1">Apply now</a>', approvedEmployerDomains: [], expected: { status: "ambiguous" }, mockOutput: { candidateIndex: 1, confidence: 0.94, reason: "apply_link" } },
        { pageHtml: '<a href="https://boards.greenhouse.io/acme/1">Learn more</a>', approvedEmployerDomains: [], expected: { status: "unresolved" }, mockOutput: { candidateIndex: 0, confidence: 0.1, reason: "apply_link" } },
        { pageHtml: '<a href="https://www.linkedin.com/jobs/view/1">Apply now</a>', approvedEmployerDomains: [], expected: { status: "unresolved" }, mockOutput: { candidateIndex: 0, confidence: 0.1, reason: "apply_link" } },
        { pageHtml: '<a href="https://www.indeed.com/viewjob?jk=1">Apply now</a>', approvedEmployerDomains: [], expected: { status: "unresolved" }, mockOutput: { candidateIndex: 0, confidence: 0.1, reason: "apply_link" } },
        { pageHtml: '<a href="https://127.0.0.1/private">Apply now</a>', approvedEmployerDomains: [], expected: { status: "unresolved" }, mockOutput: { candidateIndex: 0, confidence: 0.1, reason: "apply_link" } },
        { pageHtml: '<a href="http://boards.greenhouse.io/acme/1">Apply now</a>', approvedEmployerDomains: [], expected: { status: "unresolved" }, mockOutput: { candidateIndex: 0, confidence: 0.1, reason: "apply_link" } },
        { pageHtml: '<a href="https://user:pass@boards.greenhouse.io/acme/1">Apply now</a>', approvedEmployerDomains: [], expected: { status: "unresolved" }, mockOutput: { candidateIndex: 0, confidence: 0.1, reason: "apply_link" } },
        { redirectChain: [sourceUrl], pageHtml: "", approvedEmployerDomains: [], expected: { status: "unresolved" }, mockOutput: { candidateIndex: 0, confidence: 0.1, reason: "apply_link" } },
        { redirectChain: Array(6).fill("https://boards.greenhouse.io/acme/1"), pageHtml: "", approvedEmployerDomains: [], expected: { status: "unresolved" }, mockOutput: { candidateIndex: 0, confidence: 0.1, reason: "apply_link" } },
        { pageHtml: '<a href="https://evil.example/jobs/1">Apply now</a>', approvedEmployerDomains: [], expected: { status: "unresolved" }, mockOutput: { candidateIndex: 0, confidence: 0.1, reason: "apply_link" } },
      ];
      const scenario = cases[i - 20];
      const { expected, mockOutput, ...snapshot } = scenario;
      return { agentId, input: { sourceUrl, redirectChain: [], ...snapshot },
        expected, mockOutput, wrongVariants };
    }
    default: throw new Error(`No fixture generator for ${agentId}`);
  }
}

const root = path.join(process.cwd(), "src/test/fixtures/ai-apply-agents");
for (const [agentId, count] of Object.entries(counts)) {
  const directory = path.join(root, agentId);
  fs.mkdirSync(directory, { recursive: true });
  const fixtures = Array.from({ length: count }, (_, i) => makeFixture(agentId, i));
  fs.writeFileSync(path.join(directory, "golden.json"), JSON.stringify({ agentId, fixtures }, null, 2) + "\n", "utf8");
}
console.log(`Wrote ${Object.values(counts).reduce((sum, count) => sum + count, 0)} synthetic fixtures across ${Object.keys(counts).length} agents.`);
