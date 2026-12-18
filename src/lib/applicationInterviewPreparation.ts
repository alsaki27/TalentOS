export const MAX_PREPARATION_FILE_BYTES = 20 * 1024 * 1024;
export const MAX_INTERVIEW_AUDIO_MB = 300;
export const AUDIO_SIZE_ERROR = `Recordings must be ${MAX_INTERVIEW_AUDIO_MB} MB or smaller.`;
export const MAX_INTERVIEW_AUDIO_BYTES = MAX_INTERVIEW_AUDIO_MB * 1024 * 1024;
// Microsoft Graph requires non-final fragments to be multiples of 320 KiB.
export const INTERVIEW_AUDIO_CHUNK_BYTES = 16 * 320 * 1024;

export const INTERVIEW_ROUND_TYPES = {
  screening: "Screening Round",
  interview: "Interview Round",
} as const;
export type InterviewRoundType = keyof typeof INTERVIEW_ROUND_TYPES;

// Keep round_number as the stable, application-wide storage reference. The
// number shown to people starts at 1 independently for each round type.
export function numberInterviewStagesByType<T extends { round_number: number; round_type?: InterviewRoundType | null }>(
  stages: readonly T[],
): (T & { type_round_number: number })[] {
  const counts = { screening: 0, interview: 0 };
  const positions = new Map<T, number>();
  for (const stage of [...stages].sort((left, right) => left.round_number - right.round_number)) {
    const type = stage.round_type === "screening" ? "screening" : "interview";
    positions.set(stage, ++counts[type]);
  }
  return stages.map((stage) => ({ ...stage, type_round_number: positions.get(stage)! }));
}

export function sortInterviewStages<T extends { scheduled_at: string | null; round_number: number }>(stages: T[], now = Date.now()): T[] {
  return [...stages].sort((a, b) => {
    const left = a.scheduled_at ? Date.parse(a.scheduled_at) : NaN;
    const right = b.scheduled_at ? Date.parse(b.scheduled_at) : NaN;
    const group = (time: number) => !Number.isFinite(time) ? 2 : time >= now ? 0 : 1;
    const order = group(left) - group(right);
    if (order) return order;
    if (Number.isFinite(left) && left !== right) return left >= now ? left - right : right - left;
    return a.round_number - b.round_number;
  });
}

export const INTERVIEW_STAGE_STATUS: Record<string, string> = {
  planned: "Planned",
  scheduled: "Scheduled",
  in_progress: "In progress",
  completed: "Completed",
  cancelled: "Cancelled",
  no_show: "No show",
};

export interface InterviewPreparationFile {
  id: string;
  schedule_id: string | null;
  filename: string;
  content_type: string;
  size_bytes: number;
  visible_to_candidate: boolean;
}

export interface ApplicationInterviewStage {
  id: string;
  round_number: number;
  round_name: string;
  round_type?: InterviewRoundType;
  type_round_number?: number;
  scheduled_at: string | null;
  time_zone: string | null;
  duration_minutes: number | null;
  status: string | null;
  interview_format: "online" | "onsite" | null;
  location: string | null;
  meeting_link: string | null;
  notes: string | null;
  preparation_notes: string | null;
  rescheduled_at: string | null;
  previous_scheduled_at: string | null;
  previous_time_zone: string | null;
  mock_interview_taken: boolean | null;
}

export function isInterviewAudio(file: InterviewPreparationFile) {
  return file.content_type.startsWith("audio/");
}

export function safeMeetingUrl(value: string | null | undefined) {
  if (!value) return null;
  try {
    const url = new URL(value);
    return (url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password
      ? url.href
      : null;
  } catch {
    return null;
  }
}
