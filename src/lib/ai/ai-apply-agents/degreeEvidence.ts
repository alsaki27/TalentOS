import { normalizeApplicationQuestion } from "@/lib/candidateApplicationFacts";

const degreeTerms: Record<string, string> = {
  bs: "bachelor of science", bsc: "bachelor of science", ba: "bachelor of arts", beng: "bachelor of engineering",
  ms: "master of science", msc: "master of science", ma: "master of arts", meng: "master of engineering",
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

// A specific qualification can support a broader site option, never vice versa.
export function degreeSupportsOption(approved: string, displayed: string) {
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
