const compensationPrompt = /\b(?:compensation|salary|wages?|pay rate|rate of pay|(?:desired|expected|target|minimum|ideal|preferred) pay|pay (?:expectation|range))\b/i;

function periods(text: string) {
  return [
    /\b(?:annual(?:ly)?|yearly|per year|per annum)\b|\/\s*(?:year|yr)\b/i.test(text) && "annual",
    /\b(?:hourly|per hour)\b|\/\s*(?:hour|hr)\b/i.test(text) && "hourly",
    /\b(?:monthly|per month)\b|\/\s*(?:month|mo)\b/i.test(text) && "monthly",
  ].filter(Boolean);
}

export function compensationPeriodRequested(question: string): boolean {
  return compensationPrompt.test(question) && periods(question).length > 1;
}

export function compensationAnswerIssue(question: string, answer: unknown): string | undefined {
  if (!compensationPrompt.test(question) || (typeof answer !== "string" && typeof answer !== "number") || !/\d/.test(String(answer))) return;
  const supplied = periods(String(answer));
  const required = periods(question);
  if (supplied.length > 1) return "Use one compensation period for this amount or range.";
  if (required.length > 1 && !supplied.length)
    return "Specify whether this compensation is hourly, annual or otherwise as requested by the employer. Keep both ends of an approved range.";
  if (required.length && supplied.length && !required.includes(supplied[0]))
    return "The compensation period differs from the question. Confirm the candidate’s amount in the requested period.";
}
