// Tests the call prompts (transcript merge, translation, minutes) on made-up calls.
//
//   npx tsx scripts/call-intelligence/replay-call-prompts.ts                 asks the real model through its ordinary route
//   npx tsx scripts/call-intelligence/replay-call-prompts.ts answers.json    scores answers already given: [{"id": 0, "answer": {...}}]
//
// Benchmark mode records no usage or trace. Only the invented cases beside this file are sent.
import fs from "node:fs";
import { assertNotTruncated, callWithUsageTracking } from "@/lib/ai/routing";
import { textOf } from "@/lib/ai/provider";
import {
  CATEGORY_JSON_SCHEMA, CATEGORY_SYSTEM, categorySchema, CONSULTATION_MINUTES_SYSTEM, MERGE_JSON_SCHEMA, MERGE_SYSTEM, mergeSchema, MINUTES_JSON_SCHEMA, MINUTES_SYSTEM, minutesSchema, parseModelJson,
  TRANSLATE_JSON_SCHEMA, TRANSLATE_SYSTEM, translateSchema,
} from "@/lib/calls/prompts";
import { CALL_AUTOMATIONS } from "@/server/services/callProcessing";
import { PROMPT_CASES, type PromptCase } from "./prompt-cases";

const PROMPTS = {
  merge: { system: MERGE_SYSTEM, schema: mergeSchema, json: MERGE_JSON_SCHEMA },
  translate: { system: TRANSLATE_SYSTEM, schema: translateSchema, json: TRANSLATE_JSON_SCHEMA },
  minutes: { system: MINUTES_SYSTEM, schema: minutesSchema, json: MINUTES_JSON_SCHEMA },
  consultation: { system: CONSULTATION_MINUTES_SYSTEM, schema: minutesSchema, json: MINUTES_JSON_SCHEMA },
  category: { system: CATEGORY_SYSTEM, schema: categorySchema, json: CATEGORY_JSON_SCHEMA },
};

async function ask({ kind, input }: PromptCase) {
  const prompt = PROMPTS[kind];
  const started = Date.now();
  const { result, model } = await callWithUsageTracking(CALL_AUTOMATIONS[kind === "consultation" || kind === "category" ? "minutes" : kind], { benchmarkMode: true, maxProviderAttempts: 2 }, async (provider) => {
    const response = await provider.send({
      system: prompt.system, tools: [], temperature: 0, maxTokens: 8000, timeoutMs: 60_000, responseSchema: prompt.json,
      messages: [{ role: "user", content: [{ type: "text", text: JSON.stringify(input) }] }],
    });
    assertNotTruncated(response, kind);
    return textOf(response.content);
  });
  return { raw: result, by: `${model} in ${((Date.now() - started) / 1000).toFixed(1)} s` };
}

async function main() {
  const given = process.argv[2] ? new Map<number, unknown>(JSON.parse(fs.readFileSync(process.argv[2], "utf8"))
    .map((a: { id: number; answer: unknown }) => [a.id, a.answer])) : null;
  let passed = 0, total = 0;
  for (const [id, item] of PROMPT_CASES.entries()) {
    const checks = Object.entries(item.checks);
    total += checks.length;
    let raw = "";
    try {
      const answer = given ? { raw: JSON.stringify(given.get(id)), by: "given" } : await ask(item);
      raw = answer.raw;
      const out = parseModelJson<any>(PROMPTS[item.kind].schema as any, raw);
      const missed = checks.filter(([, check]) => !check(out)).map(([name]) => name);
      passed += checks.length - missed.length;
      console.log(`${item.kind.padEnd(10)} ${item.name}: ${checks.length - missed.length}/${checks.length} (${answer.by})`);
      for (const name of missed) console.log(`  MISS ${name}`);
      if (missed.length) console.log(`  ${raw.replace(/\s+/g, " ")}`);
    } catch (error) {
      console.log(`${item.kind.padEnd(10)} ${item.name}: 0/${checks.length} ${(error as Error).message.slice(0, 200)} ${raw.slice(0, 200)}`);
    }
  }
  console.log(`${passed} of ${total} checks passed.`);
  if (passed < total) process.exitCode = 1;
}

main().catch((error) => { console.error((error as Error).message); process.exitCode = 1; });
