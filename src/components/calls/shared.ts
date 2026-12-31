export interface CallSummary {
  id: string;
  title: string;
  startedAt: string | null;
  durationMs: number;
  processingState: string;
  candidateId: string | null;
  candidateName: string | null;
  // Admin responses only.
  kind?: string;
  matchState?: string;
  matchReason?: string | null;
  processingError?: string | null;
  proposedCandidateId?: string | null;
  proposedCandidateName?: string | null;
  emailState?: string | null;
}

export function formatOffset(ms: number) {
  const seconds = Math.floor(ms / 1000);
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = String(seconds % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}

export const formatCallDate = (value: string | null) => (value ? new Date(value).toLocaleString() : "Date unknown");
