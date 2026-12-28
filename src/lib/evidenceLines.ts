// Numbered lines let the model point at evidence instead of retyping it.

/** Sentences or lines of 20 to 300 characters, in order, covering the whole text. */
export function evidenceLines(text: string): string[] {
  const pieces = text.split(/\n+|\\n|(?<=[.!?;])\s+|(?<=",)/).map((piece) => piece.trim()).filter(Boolean);
  const lines: string[] = [];
  let pending = "";
  for (let piece of pieces) {
    piece = pending ? `${pending} ${piece}` : piece;
    pending = "";
    while (piece.length > 300) {
      const cut = piece.lastIndexOf(" ", 300);
      const at = cut > 20 ? cut : 300;
      lines.push(piece.slice(0, at).trim());
      piece = piece.slice(at).trim();
    }
    if (piece.length < 20) pending = piece;
    else lines.push(piece);
  }
  if (pending) {
    const last = lines.pop();
    lines.push(last && last.length + pending.length < 300 ? `${last} ${pending}` : pending);
  }
  return lines;
}

export const numbered = (lines: string[], prefix: string): string => lines.map((line, i) => `${prefix}${i + 1}: ${line}`).join("\n");

/** Turns line numbers in an answer back into the quotes the checks expect. */
export function quoteLines(answer: string, job: string[], resume: string[]): string {
  const parsed = JSON.parse(answer.trim().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/i, ""));
  const requirements = parsed?.assessment?.requirements;
  if (Array.isArray(requirements)) {
    parsed.assessment.requirements = requirements.map((item: Record<string, unknown>) => ({
      requirement: item?.requirement, assessment: item?.assessment,
      jd_quote: job[Number(item?.jd_line) - 1] ?? "", resume_quote: resume[Number(item?.resume_line) - 1] ?? "",
    }));
  }
  return JSON.stringify(parsed);
}
