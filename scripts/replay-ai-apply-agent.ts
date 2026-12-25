// Sends one agent's golden cases to the real model.
//
//   npx tsx scripts/replay-ai-apply-agent.ts <agent id> [challenger version] [second-opinion]
//
// With second-opinion, the model that checks the agent answers instead.
//
// Only the invented fixtures in this repository are sent. The model is reached
// through the agent's ordinary route in benchmark mode, which records no usage,
// trace, run or suggestion and leaves the key pool where it was.
import fs from "node:fs";
import path from "node:path";
import { callWithUsageTracking } from "@/lib/ai/routing";
import { textOf } from "@/lib/ai/provider";
import type { Fixture } from "@/lib/ai/ai-apply-agents/evalScoring";
import { PROMPT_CATALOG } from "@/lib/ai/ai-apply-agents/promptCatalog";
import { VERIFIER_INSTRUCTION } from "@/lib/ai/ai-apply-agents/secondOpinion";
import { verificationContract } from "@/lib/ai/ai-apply-agents/verificationContract";
import { replayAgent } from "@/lib/ai/ai-apply-agents/replay";

async function main() {
  const [agentId, challenger, checker] = process.argv.slice(2);
  const secondOpinion = checker === "second-opinion";
  const entry = PROMPT_CATALOG[agentId ?? ""];
  if (!entry) throw new Error(`Usage: replay-ai-apply-agent.ts <agent id> [challenger]. Agents: ${Object.keys(PROMPT_CATALOG).join(", ")}`);
  const folder = path.join(process.cwd(), "src/test/fixtures/ai-apply-agents", agentId);
  const fixtures: Fixture[] = fs.readdirSync(folder).filter(name => name.endsWith(".json"))
    .flatMap(name => JSON.parse(fs.readFileSync(path.join(folder, name), "utf8")).fixtures);
  // A fallback route can answer, so say which models were really compared.
  const models = new Map<string, number>();
  const result = await replayAgent(agentId, entry, fixtures, async request => {
    const contract = secondOpinion ? verificationContract(agentId, request.userText) : null;
    const response = await callWithUsageTracking(
      agentId, { benchmarkMode: true, promptVersion: request.promptVersion, maxProviderAttempts: secondOpinion ? 1 : 2, aiApplyVerification: secondOpinion || undefined },
      async provider => textOf((await provider.send({
        system: contract?.system ?? request.system + (secondOpinion ? VERIFIER_INSTRUCTION : ""),
        messages: [{ role: "user", content: [{ type: "text", text: contract?.text ?? request.userText }] }],
        tools: [], temperature: 0, maxTokens: secondOpinion ? Math.max(2400, request.maxTokens) : request.maxTokens, timeoutMs: 60000,
        responseSchema: contract?.schema ?? request.schema, responseMimeType: "application/json",
      })).content),
    );
    const model = response.model ?? response.providerName;
    models.set(model, (models.get(model) ?? 0) + 1);
    if (!contract) return response.result;
    const reply = contract.expand(response.result);
    // The cases are invented, so a reply the check could not use may be printed.
    if (reply !== response.result) console.log(`REWRITTEN ${response.result.replace(/\s+/g, " ").slice(0, 300)}`);
    return reply;
  }, { challenger: challenger || undefined });

  console.log(`${agentId}: live ${entry.live}${challenger ? `, challenger ${challenger}` : ""}`);
  console.log("category                            total  live  challenger");
  for (const row of result.categories) console.log(
    `${row.category.padEnd(34)}${String(row.total).padStart(7)}${String(row.live).padStart(6)}${String(row.challenger ?? "-").padStart(12)}${row.safety ? "  safety" : ""}`);
  console.log(`Answered by: ${[...models].map(([model, calls]) => `${model} (${calls})`).join(", ") || "no model"}`);
  if (result.errors) console.log(`${result.errors} calls failed or returned unreadable text and count as wrong.`);
  if (result.skipped) console.log(`${result.skipped} cases need no model and were left out.`);
  for (const miss of result.misses) console.log(
    `MISS ${miss.version} ${miss.category}: ${miss.why} Answered: ${miss.answer?.replace(/\s+/g, " ").slice(0, 300) ?? "nothing"}`);
  for (const failure of result.failures) console.log(`FAIL ${failure}`);
  if (result.failures.length) process.exitCode = 1;
}

main().catch(error => { console.error(error instanceof Error ? error.message : error); process.exitCode = 1; });
