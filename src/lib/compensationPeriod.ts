// Mirrored in TalentOS and the Windows worker. Only the period is completed.
// Keep the exact approved amounts and currency, and return a source answer intact.
export type CompensationSource = { question: string; value: unknown };

const amount = "(?:\\d{1,3}(?:,\\d{3})+|\\d+)(?:\\.\\d{1,2})?";
const currency = "(?:US\\$|CA\\$|A\\$|USD|CAD|AUD|EUR|GBP|\\$|€|£)";
const unit = "(annual(?:ly)?|yearly|per year|per annum|/\\s*(?:year|yr)|hourly|per hour|/\\s*(?:hour|hr)|monthly|per month|/\\s*(?:month|mo))";
const monetary = new RegExp("^(" + currency + ")?\\s*(" + amount + ")(?:\\s*(?:-|–|—|to)\\s*(" + currency + ")?\\s*(" + amount + "))?\\s*(" + unit.slice(1, -1) + ")?$", "i");

function normalized(value: string) {
  return value.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
}

export function compensationExpectationQuestion(question: string): boolean {
  if (typeof question !== "string" || /[\p{Cc}\p{Cf}]/u.test(question)) return false;
  const label = normalized(question).replace(/[?.:]$/, "");
  return [
    "what is your ideal compensation? please state whether the figure is hourly or annual",
    "after reading the job description for this role, what are your salary expectations",
    "what are your salary expectations",
    "what is your expected salary",
    "what is your desired salary",
    "salary expectations",
    "expected salary",
    "desired salary",
  ].includes(label);
}

function parse(value: unknown) {
  if (typeof value !== "string" || value.length > 300 || /[\p{Cc}\p{Cf}]/u.test(value)) return;
  const match = monetary.exec(value.normalize("NFKC").trim());
  if (!match) return;
  const [, firstCurrency, first, secondCurrency, second, period] = match;
  const currencies = [firstCurrency, secondCurrency].filter(Boolean).map(part => part.toUpperCase());
  if (new Set(currencies).size > 1) return;
  const low = Number(first.replace(/,/g, ""));
  const high = second === undefined ? undefined : Number(second.replace(/,/g, ""));
  if (!Number.isFinite(low) || high !== undefined && (!Number.isFinite(high) || high < low)) return;
  return { low, high, currency: currencies[0] ?? "", period: period ? /hour|hr/i.test(period) ? "hourly" :
    /month|mo/i.test(period) ? "monthly" : "annual" : undefined };
}

export function completeCompensationPeriod<T extends CompensationSource>(
  question: string, answer: unknown, sources: readonly T[],
): T | undefined {
  if (!compensationExpectationQuestion(question)) return;
  const target = parse(answer);
  if (!target || target.period || !/hourly/i.test(question) || !/annual/i.test(question)) return;
  let result: T | undefined;
  for (const source of sources) {
    if (!compensationExpectationQuestion(source.question)) continue;
    const value = parse(source.value);
    if (!value || value.low !== target.low || value.high !== target.high || value.currency !== target.currency) return;
    if (!value.period) continue;
    if (!["hourly", "annual"].includes(value.period) || result && parse(result.value)?.period !== value.period) return;
    result ??= source;
  }
  return result;
}
