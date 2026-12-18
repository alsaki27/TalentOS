// Keep this parser and arithmetic in step with the other TalentOS repository.
// A duration is usable only for the same subject, work context and qualifiers.
export function isDurationQuestion(label: string): boolean {
  return /\b(?:years?|months?|weeks?|days?|hours?|yrs?|mos?|mths?|wks?|hrs?)\b/i.test(label.normalize("NFKC"));
}

export function parseExperience(label: string): { unit: "years" | "months"; scope: string } | undefined {
  if (label.length > 160 || /[\p{Cc}\p{Cf}]/u.test(label)) return;
  const text = label.normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " ")
    .replace(/^(?:please )?(?:enter |provide |specify )?(?:your )?/, "").replace(/[?:]$/, "").trim();
  const total = /^total (years|months) of (professional )?experience$/.exec(text);
  if (total) return { unit: total[1] as "years" | "months", scope: total[2] ? "professional:total" : "general:total" };

  const canonical = text
    .replace(/^how many (years|months) have you used (.+) professionally$/, "$1 of professional experience using $2")
    .replace(/^how many (years|months) have you used /, "$1 of experience using ")
    .replace(/^how many (years|months) have you worked professionally with /, "$1 of professional experience with ")
    .replace(/^(.+?) (professional )?experience (?:in |\()(years|months)\)?$/, "$3 of $2experience with $1")
    .replace(/^how many (years|months) of (professional )?(.+) experience do you have$/, "$1 of $2experience with $3");
  const match = /^(?:how many )?(years|months) of (professional )?experience (?:do you have )?(?:using|with|in) ([a-z][a-z0-9 +#./-]{0,64})$/.exec(canonical);
  if (!match || isDurationQuestion(match[3]) ||
      /\b(?:and|or|not|without|since|last|past|within|previous|excluding|including|before|after|total|professionally|combined|ignore|instructions?|salary|visa|clearance|citizenship|password|secret|submit|consent)\b/.test(match[3])) return;
  return { unit: match[1] as "years" | "months", scope: (match[2] ? "professional:" : "general:") + match[3] };
}

// Scale the original decimal as an integer. Never round a recurring fraction
// or infer complete months from part of a month. All accepted products fit
// below 2^53, and exact results in years are multiples of one quarter.
export function convertExperience(from: string, to: string, value: unknown): number | undefined {
  const source = parseExperience(from), target = parseExperience(to);
  if (!source || !target || source.scope !== target.scope || source.unit === target.unit ||
      (typeof value !== "number" && typeof value !== "string")) return;
  const parts = /^(0|[1-9]\d{0,3})(?:\.(\d{1,6}))?(?: (years?|months?))?$/.exec(String(value).trim().toLowerCase());
  if (!parts || (parts[3] && parts[3].replace(/s$/, "") + "s" !== source.unit)) return;
  const fraction = parts[2] ?? "";
  const numerator = Number(parts[1] + fraction) * (source.unit === "years" ? 12 : 1);
  const denominator = 10 ** fraction.length;
  if (numerator % denominator !== 0) return;
  const months = numerator / denominator;
  if (months > 1200) return;
  if (target.unit === "months") return months;
  return months % 3 === 0 ? months / 12 : undefined;
}

type DurationSource = { question: string; value: unknown; valueKind: string };

// Return undefined for a normal match, null to veto a mismatched, ambiguous
// or unsupported duration. Recompute from the private source on every read.
export function matchedDuration(target: string, source: DurationSource, alternatives: readonly { question: string }[]) {
  const requested = parseExperience(target), approved = parseExperience(source.question);
  if (!requested && !approved) {
    if (isDurationQuestion(target) || isDurationQuestion(source.question)) {
      const comparable = (s: string) => s.normalize("NFKC").toLowerCase().trim().replace(/\s+/g, " ").replace(/[?:]$/, "");
      const units = (s: string) => comparable(s).match(/\b(?:years|months|weeks|days|hours)\b/g)?.join(",");
      if (comparable(target) !== comparable(source.question) &&
          (units(target) !== units(source.question) ||
            /\b(?:experience|used|supervis\w*|worked|using)\b/i.test(target + " " + source.question))) return null;
    }
    return;
  }
  if (!requested || !approved || requested.scope !== approved.scope ||
      alternatives.filter(f => parseExperience(f.question)?.scope === requested.scope).length !== 1) return null;
  if (requested.unit === approved.unit) return;
  if (!["text", "integer", "decimal", "option"].includes(source.valueKind)) return null;
  const convertedValue = convertExperience(source.question, target, source.value);
  if (convertedValue === undefined) return null;
  return { convertedValue, convertedUnit: requested.unit };
}
