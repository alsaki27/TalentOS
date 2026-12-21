export function aiApplyTicketAnswerNotice(
  result: { globalApplied?: unknown; globalConflict?: unknown; globalUnavailable?: unknown },
  requestedGlobal: boolean,
): string {
  if (result.globalUnavailable === true) {
    return "Answer saved for this candidate. Global reuse is currently unavailable, so this answer was not shared with other candidates.";
  }
  if (result.globalConflict === true) {
    return "Answer learned for this candidate but not shared globally because an organization-wide answer already conflicts. An admin must resolve that shared answer.";
  }
  if (result.globalApplied === true) {
    return "Answer learned for this candidate and saved for reuse across candidates. Only this ticket can resume automatically. The last required approval gives it priority without a reset.";
  }
  if (requestedGlobal) {
    return "Answer learned for this candidate, but global reuse was not confirmed. It was not reported as shared.";
  }
  return "Answer learned for this candidate. Future tickets reuse it automatically when the question and choices match. Only this ticket can resume automatically. The last required approval gives it priority without a reset.";
}
