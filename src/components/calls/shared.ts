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
  category?: string | null;
  proposedCategory?: string | null;
}

export function formatOffset(ms: number) {
  const seconds = Math.floor(ms / 1000);
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = String(seconds % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}

export function formatLength(ms: number) {
  const minutes = Math.round(ms / 60_000);
  if (minutes < 1) return "Under 1 min";
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

export const formatCallDate = (value: string | null) => (value
  ? new Date(value).toLocaleString(undefined, { weekday: "short", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" })
  : "Date unknown");

type Status = { label: string; tone: "" | "badge-warning" | "badge-danger" };

export const isWorking = (state: string) => state === "receiving" || state === "queued" || state === "processing";

/** Null when there is nothing to say: the call is ready. */
export function processingStatus(state: string, error?: string | null): Status | null {
  if (state === "receiving") return { label: "Uploading", tone: "badge-warning" };
  if (state === "queued" || state === "processing") return { label: "Being written up", tone: "badge-warning" };
  if (state === "failed") return { label: "Could not be written up", tone: "badge-danger" };
  if (error?.includes("no speech")) return { label: "No speech found", tone: "badge-warning" };
  if (error?.startsWith("needs_review")) return { label: "No minutes", tone: "badge-warning" };
  return null;
}

export function emailStatus(state?: string | null): Status {
  switch (state) {
    case "sent": return { label: "Sent", tone: "" };
    case "pending": case "sending": return { label: "Waiting to send", tone: "badge-warning" };
    case "failed": return { label: "Failed", tone: "badge-danger" };
    default: return { label: "Not sent", tone: "" };
  }
}

/** The error text of a failed request, or `fallback`. */
export async function errorText(res: Response, fallback: string) {
  const error = (await res.json().catch(() => null))?.error;
  return typeof error === "string" ? error : fallback;
}
