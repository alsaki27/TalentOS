import type { ReportedQuestionChoices } from "@/lib/applicationQuestionChoices";
import type { AiApplyAnswerMatchSuggestion } from "@/lib/aiApplyAnswerMatcher";
import type { ReusableTicketAnswer } from "@/lib/globalApplicationAnswers";

export type AutomationRole = "admin" | "manager" | "application_engineer" | string;

export function canWrite(role: AutomationRole | null | undefined): boolean {
  return role === "admin" || role === "manager";
}

export function readable(value: string): string {
  return value.replaceAll("_", " ");
}

export function formatTime(value: string | null | undefined): string {
  if (!value) return "Never";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Unknown" : date.toLocaleString();
}

export const REASON_MIN = 3;
export const REASON_MAX = 300;
export function reasonProblem(reason: string): string | null {
  const length = reason.trim().length;
  if (length < REASON_MIN) return `Reason must be at least ${REASON_MIN} characters.`;
  if (length > REASON_MAX) return `Reason must be at most ${REASON_MAX} characters.`;
  return null;
}

/** Same shapes as src/app/ae-assist/page.tsx (GET /api/ae-assist). */
export type Handoff = {
  id: string; phase: "gate"; reason: string; origin: string;
  status: string; ae_user_id: string | null; ae_name: string | null;
  ae_lease_expires_at: string | null; deadline_at: string; created_at: string;
  verification_note: string | null; application_id: string; candidate_id: string;
  candidate_name: string; job_title: string; company_name: string;
  worker_label: string; app_number: number | null;
};
export type ReviewTicket = {
  application_id: string; app_number: number | null; ae_stage: string;
  candidate_id: string; candidate_name: string; job_title: string; company_name: string;
};
export type AnswerTicket = {
  application_id: string; app_number: number | null; candidate_id: string;
  candidate_name: string; job_title: string; company_name: string;
  assigned_to_user_id: string | null; assignee_name?: string | null; questions?: string[];
  questionIndices?: number[];
  runId?: string; missingQuestionChoices?: ReportedQuestionChoices[];
  answerMatches?: AiApplyAnswerMatchSuggestion[];
  reusableAnswers?: ReusableTicketAnswer[];
};
export type AgentSuggestion = {
  batch_ready?: boolean;
  id: string; automation_id: string; agent_label: string; kind: string;
  payload: Record<string, unknown>; evidence: Record<string, unknown>; created_at: string;
  application_id: string; app_number: number | null; candidate_id: string; candidate_name: string;
  job_title: string; company_name: string;
};
export type Desk = {
  enabled: boolean; viewerId: string; canManageAssignments: boolean;
  handoffs: Handoff[]; reviewTickets: ReviewTicket[]; answerTickets: AnswerTicket[];
};

/** Inline reason prompt state shared by every write action on the page. */
export type PromptState = { id: string; reason: string; error: string; busy: boolean };
export interface PromptProps {
  prompt: PromptState | null;
  onOpen: (id: string) => void;
  onReason: (reason: string) => void;
  onCancel: () => void;
  onConfirm: () => void;
}
