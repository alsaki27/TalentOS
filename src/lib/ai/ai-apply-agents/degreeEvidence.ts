import { normalizeApplicationQuestion } from "@/lib/candidateApplicationFacts";

const degreeTerms: Record<string, string> = {
  bs: "bachelor of science", bsc: "bachelor of science", ba: "bachelor of arts", beng: "bachelor of engineering",
  ms: "master of science", msc: "master of science", ma: "master of arts", meng: "master of engineering",
  btech: "bachelor of technology", mtech: "master of technology", bba: "bachelor of business administration",
  mba: "master of business administration", as: "associate of science", aa: "associate of arts",
  phd: "doctor of philosophy",
};
function degreeKey(value: string) {
  const plain = normalizeApplicationQuestion(value);
  const short = plain.replace(/[. ]/g, "");
  if (Object.hasOwn(degreeTerms, short)) return degreeTerms[short];
  return plain.replace(/^(bachelor|master|associate)(?:'s|s)?(?: degree)?$/, "$1")
    .replace(/^(?:doctorate|doctoral degree|doctorate degree)$/, "doctor");
}

/** Split "Master of Science, Civil Engineering" or "BSc in Physics". Unknown or unfinished degrees stay whole. */
export function splitDegree(value: string): { degree: string; subject?: string } {
  const parts = /^(.+?)(?:,| in| [-–]) ([\p{L}&,/ -]+)$/u.exec(value.trim());
  if (!parts || /\b(?:progress|expected|candidate|pursuing|incomplete|minor)\b/i.test(parts[2])) return { degree: value };
  const known = degreeKey(parts[1]);
  return Object.values(degreeTerms).includes(known) || ["bachelor", "master", "associate", "doctor"].includes(known)
    ? { degree: parts[1], subject: parts[2].trim() } : { degree: value };
}

/** Rank a recognized qualification so a résumé's highest one can be found. */
export function degreeLevel(value: string): number | undefined {
  const known = degreeKey(splitDegree(value).degree);
  if (/^(?:high school(?: diploma)?|ged)$/.test(known)) return 0;
  if (!Object.values(degreeTerms).includes(known) && !["bachelor", "master", "associate", "doctor"].includes(known)) return;
  return ["associate", "bachelor", "master", "doctor"].indexOf(known.split(" ")[0]) + 1;
}

// A specific qualification can support a broader site option, never vice versa.
export function degreeSupportsOption(approved: string, displayed: string): boolean {
  const plain = splitDegree(approved);
  if (plain.subject && degreeSupportsOption(plain.degree, displayed)) return true;
  const credential = degreeKey(approved), option = degreeKey(displayed);
  return credential === option || (Object.values(degreeTerms).includes(credential) &&
    ["bachelor", "master", "associate", "doctor"].includes(option) && credential.startsWith(option + " of "));
}

export function equivalentDegreeField(saved: string | undefined, displayed: string) {
  const field = (value: string) => normalizeApplicationQuestion(value).replace(/[*?: ]+$/, "")
    .replace(/^(?:(?:please )?(?:enter|select|provide|specify|choose) |what is )?(?:your )?/, "")
    .replace(/^(?:degree type|type of degree)$/, "degree");
  const label = field(displayed);
  return !!saved && field(saved) === label &&
    /^(?:degree|degree level|degree earned|highest degree(?: earned| completed)?|highest (?:education level|level of education(?: completed)?))$/.test(label);
}
