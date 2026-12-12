/** Resolve a displayed pending question to its original worker-result array index. */
export function rawWorkerQuestionIndex(
  pendingQuestions: readonly string[],
  rawIndices: readonly number[],
  selectedQuestion: string,
): number | null {
  const visibleIndex = pendingQuestions.findIndex(question => question === selectedQuestion);
  if (visibleIndex < 0 || rawIndices.length !== pendingQuestions.length) return null;
  const rawIndex = rawIndices[visibleIndex];
  return Number.isSafeInteger(rawIndex) && rawIndex >= 0 ? rawIndex : null;
}
