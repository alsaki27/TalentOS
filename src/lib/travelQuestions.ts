// Mirrored in the TalentOS and worker repositories. The full prompt must
// match an unqualified travel question. Keep willingness, ability and
// role-specific requirements distinct; never drop a percentage or schedule.
const roleNouns = ["role", "position", "job"];
const rolePrompts = (subject: string) => roleNouns.flatMap(role =>
  ["for", "of"].flatMap(relation => ["this", "the"].map(article =>
    "are you " + subject + " to meet the travel requirements " + relation + " " + article + " " + role)));
const families = [
  {
    label: "Are you willing and able to meet the travel requirements for this role?",
    prompts: [
      ...rolePrompts("willing and able"),
      ...roleNouns.map(role => "are you willing and able to travel as required for this " + role),
    ],
  },
  {
    label: "Are you willing to meet the travel requirements for this role?",
    prompts: [
      ...rolePrompts("willing"),
      ...roleNouns.map(role => "are you willing to travel as required for this " + role),
    ],
  },
  {
    label: "Are you willing to travel?",
    prompts: ["are you willing to travel", "willing to travel", "would you be willing to travel"],
  },
  {
    label: "Are you willing and able to travel?",
    prompts: ["are you willing and able to travel", "willing and able to travel"],
  },
] as const;

function normalize(question: string): string {
  return question.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
}

const groups = families.map(family => ({
  label: family.label,
  aliases: [...new Set([
    normalize(family.label),
    ...family.prompts.flatMap(prompt => [prompt + "?", prompt + " ?", prompt, prompt + "."]),
  ])],
}));

function group(question: string) {
  if (typeof question !== "string" || question.length > 400 || /[\p{Cc}\p{Cf}]/u.test(question)) return;
  const cleaned = normalize(question);
  return groups.find(item => item.aliases.includes(cleaned));
}

export const travelQuestionKey = (question: string) => group(question)?.aliases[0];
export const travelQuestionAliases = (question: string) => group(question)?.aliases;
export const travelQuestionLabel = (question: string) => group(question)?.label;

export function travelAnswerBit(value: unknown): boolean | undefined {
  if (value === true || value === false) return value;
  if (typeof value !== "string" || /[\p{Cc}\p{Cf}]/u.test(value)) return;
  const label = normalize(value);
  if (/^(?:yes|true)$/.test(label)) return true;
  if (/^(?:no|false)$/.test(label)) return false;
}

export function travelOptionAnswer(value: unknown, options: readonly string[]): string | undefined {
  const bit = travelAnswerBit(value);
  if (bit === undefined || !Array.isArray(options) || options.length > 20 ||
      options.some(option => typeof option !== "string" || /[\p{Cc}\p{Cf}]/u.test(option))) return;
  const meanings = options.map(travelAnswerBit);
  if (meanings.some((meaning, i) => meaning === undefined &&
      !/^(?:i )?(?:prefer not to (?:answer|say)|decline to answer)$/.test(normalize(options[i])))) return;
  if ([true, false].some(answer => meanings.filter(meaning => meaning === answer).length !== 1)) return;
  return options[meanings.indexOf(bit)];
}
