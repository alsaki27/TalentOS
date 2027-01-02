// Loads application_question_bank (migration 234) from a JSON file.
//
//   node scripts/import-question-bank.mjs <file.json>           # dry run, no database
//   DATABASE_URL=... node scripts/import-question-bank.mjs <file.json> --apply
//
// File: { "questions": [{ "question": "...", "choices": ["..."], "sort": "general", "forms": 12 }] }
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const allowed = ["question", "choices", "sort", "forms"];
// Matches normalizeApplicationQuestion in src/lib/candidateApplicationFacts.ts.
const keyOf = question => question.normalize("NFKC").replace(/[‘’]/g, "'").replace(/[“”]/g, '"')
  .trim().replace(/\s+/g, " ").toLowerCase();

export function readQuestionBank(data) {
  if (!Array.isArray(data?.questions)) throw new Error('The file needs a "questions" array.');
  const byKey = new Map();
  data.questions.forEach((row, index) => {
    const at = `Question ${index + 1}`;
    const extra = Object.keys(row ?? {}).filter(field => !allowed.includes(field));
    if (extra.length) throw new Error(`${at}: unexpected field ${extra.join(", ")}.`);
    const question = typeof row?.question === "string" ? row.question.trim() : "";
    if (!question || question.length > 400) throw new Error(`${at}: the question must be 1 to 400 characters.`);
    if (typeof row.sort !== "string" || !row.sort) throw new Error(`${at}: sort is required.`);
    if (!Number.isInteger(row.forms) || row.forms < 0) throw new Error(`${at}: forms must be a whole number.`);
    const choices = row.choices ?? [];
    if (!Array.isArray(choices) || choices.some(choice => typeof choice !== "string" || !choice)) {
      throw new Error(`${at}: choices must be a list of text.`);
    }
    const key = keyOf(question);
    const previous = byKey.get(key);
    if (!previous || row.forms > previous.forms) byKey.set(key, { key, question, choices, sort: row.sort, forms: row.forms });
  });
  return [...byKey.values()];
}

async function main() {
  const args = process.argv.slice(2);
  const file = args.find(arg => !arg.startsWith("--"));
  if (!file || args.some(arg => arg.startsWith("--") && arg !== "--apply")) {
    throw new Error("Usage: node scripts/import-question-bank.mjs <file.json> [--apply]");
  }
  const rows = readQuestionBank(JSON.parse(readFileSync(file, "utf8")));
  console.log(`${rows.length} questions in the file.`);
  if (!args.includes("--apply")) {
    console.log("Dry run. Nothing was written. Add --apply to load them.");
    return;
  }
  if (!process.env.DATABASE_URL) throw new Error("Set DATABASE_URL to use --apply.");
  const { default: pg } = await import("pg");
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      `INSERT INTO application_question_bank (question_key, question, choices, sort, forms_asking)
       SELECT r.key, r.question, r.choices, r.sort, r.forms
         FROM jsonb_to_recordset($1::jsonb) AS r(key text, question text, choices jsonb, sort text, forms integer)
       ON CONFLICT (question_key) DO UPDATE SET question = EXCLUDED.question, choices = EXCLUDED.choices,
         sort = EXCLUDED.sort, forms_asking = EXCLUDED.forms_asking, updated_at = now()`,
      [JSON.stringify(rows)]);
    await client.query("COMMIT");
    console.log(`Loaded ${rows.length} questions.`);
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    await client.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
