// Turns the agreement's hard-wrapped plain text into headings, clauses and
// paragraphs for the signed PDF. It only moves line and block boundaries: every
// word the candidate accepted is printed, in order, with its bold and italics.
import { agreementMarkup, type AgreementRun } from "@/lib/candidateAgreementTerms";

type Kind = "title" | "section" | "subsection" | "clause" | "note" | "paragraph";
type Segment = { text: string; start: number; end: number };
type Block = { kind: Kind; start: number; end: number };

const SECTION = /^(\d{1,2})\.\s+\S/;
const SUBSECTION = /^\d{1,2}\.\d{1,2}\s+\S/;
const MARKER = /^(?:[a-z]\.|\([a-z0-9]{1,3}\)|[•–*-]|\d{1,2}\.)(?=\s)/;
// Headings that share a line with their first sentence in the standard agreement.
const RUN_IN_TITLE = /^\d{1,2}\.\s+(?:Purpose of Agreement|Attorney[’']s Fees and Costs|Notices)(?=\s+\S)/;
/** A line this long was wrapped because the next word did not fit. */
const WRAP_WIDTH = 90;

const piece = (line: Segment, from: number, to = line.text.length): Segment => {
  const raw = line.text.slice(from, to);
  const text = raw.trim();
  const start = line.start + from + (raw.length - raw.trimStart().length);
  return { text, start, end: start + text.length };
};

/** Trimmed lines, also breaking where the next numbered section starts mid-line. */
function segments(text: string): Segment[] {
  const result: Segment[] = [];
  let offset = 0;
  let section = 0;
  for (const raw of text.split("\n")) {
    const line = piece({ text: raw, start: offset, end: offset + raw.length }, 0);
    offset += raw.length + 1;
    section = Number(SECTION.exec(line.text)?.[1] ?? section);
    let from = 0;
    for (const match of Array.from(line.text.matchAll(/(?<=[.:]\s)(\d{1,2})\.\s+(?=[A-Z])/g))) {
      if (Number(match[1]) !== section + 1) continue;
      result.push(piece(line, from, match.index));
      from = match.index!;
      section++;
    }
    result.push(piece(line, from));
  }
  return result;
}

function continues(previous: string, next: string) {
  if (!/[.:;!?]$/.test(previous) && /^[a-z(]/.test(next)) return true;
  return previous.length + 1 + next.split(/\s/)[0].length > WRAP_WIDTH;
}

function blocks(text: string): Block[] {
  const result: Block[] = [];
  let open: Block | null = null;
  let previous = "";
  const add = (kind: Kind, part: Segment) => {
    const block = { kind, start: part.start, end: part.end };
    result.push(block);
    // Headings are complete on their own line.
    open = kind === "clause" || kind === "paragraph" ? block : null;
    previous = part.text;
  };
  for (const part of segments(text)) {
    const line = part.text;
    const runIn = RUN_IN_TITLE.exec(line);
    if (!line) open = null;
    else if (!result.length && line.length < 120 && !/[a-z]/.test(line)) add("title", part);
    else if (SUBSECTION.test(line)) add(line.length <= 80 ? "subsection" : "clause", part);
    else if (runIn) {
      add("section", piece(part, 0, runIn[0].length));
      add("paragraph", piece(part, runIn[0].length));
    } else if (SECTION.test(line) && line.length <= 80 && !/[.;:,]$/.test(line)) add("section", part);
    else if (MARKER.test(line)) add("clause", part);
    else if (line.startsWith("{")) add("note", part);
    else if (open && continues(previous, line)) {
      (open as Block).end = part.end;
      previous = line;
    } else add("paragraph", part);
  }
  return result;
}

function slice(runs: AgreementRun[], start: number, end: number) {
  const result: AgreementRun[] = [];
  let position = 0;
  for (const run of runs) {
    const text = run.text.slice(Math.max(start - position, 0), Math.max(end - position, 0));
    if (text) result.push({ ...run, text });
    position += run.text.length;
  }
  return result;
}

export function layoutAgreement(runs: AgreementRun[]) {
  const text = runs.map((run) => run.text).join("");
  // Rejoin words the source wrapped at a hyphen, such as "re-\nenrollment".
  const markup = (start: number, end: number) =>
    agreementMarkup(slice(runs, start, end)).replace(/([A-Za-z]-)[ \t]*\r?\n[ \t]*(?=[a-z])/g, "$1");
  let title: string | null = null;
  const body = blocks(text)
    .map(({ kind, start, end }) => {
      if (kind === "title") {
        title = markup(start, end);
        return "";
      }
      if (kind === "section") return `<h2>${markup(start, end)}</h2>`;
      if (kind === "subsection") return `<h3>${markup(start, end)}</h3>`;
      if (kind === "note") return `<p class="note">${markup(start, end)}</p>`;
      const marker = kind === "clause" ? MARKER.exec(text.slice(start, end))?.[0] : undefined;
      if (!marker) return `<p>${markup(start, end)}</p>`;
      return `<div class="clause"><span>${markup(start, start + marker.length)}</span><p>${markup(start + marker.length, end)}</p></div>`;
    })
    .join("");
  return { title: title as string | null, body };
}
