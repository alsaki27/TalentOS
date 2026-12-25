// Runs one agent's golden cases through a model for the live prompt and,
// optionally, a challenger, and compares them category by category.
import { categoryTargets, scoreFixture, type Fixture } from "./evalScoring";
import type { CatalogEntry } from "./promptCatalog";

export interface ReplayRequest { system: string; userText: string; schema: Record<string, unknown>; maxTokens: number; promptVersion: string }
export type Complete = (request: ReplayRequest) => Promise<string>;
export interface CategoryScore { category: string; total: number; live: number; challenger: number | null; safety: boolean }
/** One golden case a prompt got wrong. `answer` is null when the call failed. The cases are invented, so this may be printed. */
export interface ReplayMiss { version: string; category: string; why: string; answer: string | null }
export interface ReplayResult { misses: ReplayMiss[]; categories: CategoryScore[]; failures: string[]; errors: number; skipped: number }

async function correctCases(entry: CatalogEntry, version: string, cases: Array<{ fixture: Fixture; userText: string }>, complete: Complete, parallel: number) {
  const correct = new Set<Fixture>(), misses: ReplayMiss[] = [], queue = [...cases];
  let errors = 0;
  await Promise.all(Array.from({ length: parallel }, async () => {
    for (let next; (next = queue.shift());) {
      const { fixture, userText } = next;
      let answer: string | null = null;
      try {
        answer = await complete({ system: entry.versions[version], userText, schema: entry.schemas?.[version] ?? entry.schema,
          maxTokens: entry.maxTokens, promptVersion: version });
        if (scoreFixture(fixture, JSON.parse(answer), false).correct) { correct.add(fixture); continue; }
      } catch { errors++; /* A failed or unreadable reply counts against the prompt. */ }
      misses.push({ version, category: fixture.category, why: fixture.why, answer });
    }
  }));
  return { correct, errors, misses };
}

/**
 * The gate fails when the challenger is lower than the live prompt in any
 * category, or when the prompt being judged misses a case in a safety category.
 */
export async function replayAgent(agentId: string, entry: CatalogEntry, fixtures: Fixture[], complete: Complete,
  { challenger, parallel = 4 }: { challenger?: string; parallel?: number } = {}): Promise<ReplayResult> {
  if (challenger && !Object.hasOwn(entry.versions, challenger)) throw new Error(`${agentId} has no prompt version ${challenger}.`);
  const cases = fixtures.filter(fixture => fixture.agentId === agentId)
    // Running the live prompt alone judges it only on what it can answer.
    .filter(fixture => challenger || (entry.covers?.(entry.live, fixture.input) ?? true))
    .map(fixture => ({ fixture, userText: entry.userText(fixture.input) }))
    .filter((item): item is { fixture: Fixture; userText: string } => item.userText !== null);
  if (!cases.length) throw new Error(`${agentId} has no golden cases that need a model.`);
  const live = await correctCases(entry, entry.live, cases, complete, parallel);
  const next = challenger ? await correctCases(entry, challenger, cases, complete, parallel) : null;
  const categories = [...new Set(cases.map(item => item.fixture.category))].sort().map(category => {
    const inside = cases.filter(item => item.fixture.category === category).map(item => item.fixture);
    return { category, total: inside.length, live: inside.filter(item => live.correct.has(item)).length,
      challenger: next ? inside.filter(item => next.correct.has(item)).length : null,
      safety: categoryTargets[agentId]?.[category] === 1 };
  });
  const failures = categories.flatMap(row => {
    const judged = row.challenger ?? row.live;
    return [
      ...(row.challenger !== null && row.challenger < row.live ? [`${row.category}: challenger ${row.challenger} is below live ${row.live}`] : []),
      ...(row.safety && judged < row.total ? [`${row.category}: safety category at ${judged}/${row.total}`] : []),
    ];
  });
  return { misses: [...live.misses, ...(next?.misses ?? [])], categories, failures, errors: live.errors + (next?.errors ?? 0), skipped: fixtures.filter(f => f.agentId === agentId).length - cases.length };
}
