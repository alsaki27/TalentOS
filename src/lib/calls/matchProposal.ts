// Proposes which candidate a call is about, from names alone and without a model,
// so no candidate's data leaves the server. An admin confirms every match.

export interface NamedCandidate { id: string; name: string }
export interface Attendee { name: string; attendance: "actual" | "invited" | "unknown" }

function words(value: string) {
  return value.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}

/** The single best candidate, or null when nobody or more than one person fits equally well. */
export function proposeCandidate(candidates: NamedCandidate[], title: string, attendees: Attendee[]) {
  const phrase = ` ${words(title).join(" ")} `;
  const people = attendees.map((a) => ({ words: new Set(words(a.name)), attendance: a.attendance }));
  let best: { candidateId: string; score: number; reason: string } | null = null;
  let tied = false;
  for (const candidate of candidates) {
    const name = words(candidate.name);
    // A first name alone is too weak to point at anyone.
    if (name.length < 2) continue;
    const attended = people.filter((p) => name.every((word) => p.words.has(word)));
    const present = attended.some((p) => p.attendance === "actual");
    const inTitle = phrase.includes(` ${name.join(" ")} `);
    const score = (present ? 4 : attended.length ? 2 : 0) + (inTitle ? 1 : 0);
    if (!score) continue;
    const reason = [present ? "Name is among the attendees" : attended.length ? "Name is among the invitees" : "",
      inTitle ? "Name is in the call title" : ""].filter(Boolean).join(". ");
    if (!best || score > best.score) { best = { candidateId: candidate.id, score, reason }; tied = false; }
    else if (score === best.score) tied = true;
  }
  return best && !tied ? { candidateId: best.candidateId, reason: best.reason } : null;
}
