#!/usr/bin/env bash
set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
if [[ -z "${AI_APPLY_TICKET_TEST_DB:-}" ]]; then
  echo "FAIL T3: set AI_APPLY_TICKET_TEST_DB to disposable loopback PostgreSQL"
  exit 1
fi
if ! node -e 'const u=new URL(process.argv[1]); if(!["localhost","127.0.0.1","::1"].includes(u.hostname)) process.exit(2)' "$AI_APPLY_TICKET_TEST_DB"; then
  echo "FAIL T3: database URL must be loopback-only"
  exit 1
fi

RUN_ID="$(date -u +%Y%m%dT%H%M%SZ)"
RUN_DIR="$ROOT/docs/ai-apply-agents/goal-runs"
mkdir -p "$RUN_DIR"
SUMMARY="$RUN_DIR/$RUN_ID.txt"
DETAILS="$RUN_DIR/$RUN_ID"
mkdir -p "$DETAILS"
exec > >(tee "$SUMMARY") 2>&1
export DATABASE_URL="$AI_APPLY_TICKET_TEST_DB" RUN_LOCAL_HANDOFF_DB_TESTS=true
mapfile -t db_settings < <(node -e 'const u=new URL(process.argv[1]); for (const x of [u.hostname,u.port||"5432",decodeURIComponent(u.username),decodeURIComponent(u.password),decodeURIComponent(u.pathname.slice(1))]) console.log(x)' "$AI_APPLY_TICKET_TEST_DB")
export AI_APPLY_TEST_PG_HOST="${db_settings[0]}" AI_APPLY_TEST_PG_PORT="${db_settings[1]}"
export AI_APPLY_TEST_PG_USER="${db_settings[2]}" AI_APPLY_TEST_PG_PASSWORD="${db_settings[3]}"
export AI_APPLY_TEST_PG_DATABASE="${db_settings[4]}"

FAILURES=0
check() {
  local id="$1" description="$2"; shift 2
  local detail="$DETAILS/$id.log"
  if "$@" >"$detail" 2>&1; then printf 'PASS %s: %s\n' "$id" "$description"
  else local code=$?; printf 'FAIL %s: %s (exit %s; see %s)\n' "$id" "$description" "$code" "${detail#$ROOT/}"; FAILURES=$((FAILURES+1)); fi
}
check_t1() { npm run typecheck -- --pretty false && npm run lint; }
check_t2() { npx vitest run; }
check_t3() {
  local report="$DETAILS/db-report.json"
  local suites=(src/test/services/browserHandoffLocalDb.test.ts src/test/services/browserWorkerSubmission.test.ts src/test/services/aiApplyRoutingLocalDb.test.ts src/test/services/aiApplyTicketAnswersLocalDb.test.ts src/test/services/browserWorkerCredentialLocalDb.test.ts)
  shopt -s nullglob
  local agent_suites=(src/test/ai-apply-agents/*.localDb.test.ts)
  suites+=("${agent_suites[@]}")
  npx vitest run "${suites[@]}" --reporter=json --outputFile.json="$report" || return $?
  node -e 'const r=require(process.argv[1]); const f=r.testResults||[]; if(!f.length||(r.numFailedTests||0)||(r.numPendingTests||0)||f.some(x=>x.status!=="passed")) process.exit(1)' "$report"
}
check_t4() { npx vitest run src/test/ai-apply-agents/ticketEventsFlagOffSql.test.ts src/test/ai-apply-agents/ticketEventsAvailability.test.ts src/test/services/aiApplyRoutingLocalDb.test.ts; }
check_t5() { node scripts/check-ai-apply-agent-wiring.mjs && npx vitest run src/test/ai-apply-agents/subscriptions.test.ts; }
check_t6() { node scripts/check-ai-apply-agent-fixture-counts.mjs && npx tsx scripts/eval-ai-apply-agents.ts; }
check_t7() { npx vitest run src/test/ai-apply-agents/resetWorkflow.test.ts src/test/ai-apply-agents/accountOrchestrator.test.ts src/test/ai-apply-agents/emailCodeReader.test.ts; }
check_t8() { npx vitest run src/test/services/employerAccountRecoveryEmailLocator.test.ts src/test/api/employerAccounts.test.ts; }
check_t9() { npx vitest run src/test/ai-apply-agents/suggestionDesk.test.ts src/test/services/aiApplyTicketAnswersLocalDb.test.ts; }
check_t10() { npx vitest run src/test/ai-apply-agents/finalApplyInvariant.test.ts && bash scripts/secret-scan-ai-agents.sh; }
check_t11() { node scripts/test-scheduled-logging-cron.mjs; }
check_t12() { npx vitest run src/test/ai-apply-agents/migrations.localDb.test.ts; }
check_t13() {
  local head count failures
  command -v gh >/dev/null 2>&1 || return 127
  head="$(git rev-parse HEAD)"
  gh api "repos/alsaki27/TalentOS/commits/$head/check-runs" >"$DETAILS/T13-check-runs.json" || return $?
  read -r count failures < <(node -e 'const a=require(process.argv[1]).check_runs||[]; console.log(a.length,a.filter(x=>x.conclusion!=="success").length)' "$DETAILS/T13-check-runs.json")
  [[ "$count" -gt 0 && "$failures" -eq 0 ]]
}
check_t14() { test -f docs/ai-apply-agents/BLOCKERS.md && rg -q 'Goal-loop checkpoint' docs/ai-apply-agents/PROGRESS.md && rg -q 'W8 90-day ATS-family counts:' docs/ai-apply-agents/PROGRESS.md; }

check T1 "typecheck and lint" check_t1
check T2 "full Vitest suite" check_t2
check T3 "loopback DB suites with zero skips" check_t3
check T4 "event flag off parity and missing-table integration" check_t4
check T5 "agent callers and required subscriptions" check_t5
check T6 "N2 fixture counts and offline targets" check_t6
check T7 "reset bot, account orchestrator, and email-code tests" check_t7
check T8 "forwarded mail portal binding" check_t8
check T9 "suggestion action, idempotency, and authorization" check_t9
check T10 "final-Apply invariant and secret scan" check_t10
check T11 "outbox and recovery-expiry scheduler fixture" check_t11
check T12 "migration sequence applied twice on a clean schema" check_t12
check T13 "GitHub CI green for this pushed HEAD" check_t13
check T14 "goal output, W8 counts, and blockers record" check_t14
if [[ "$FAILURES" -gt 0 ]]; then printf 'GOAL FAIL: %s/14 checks failed; output %s\n' "$FAILURES" "$SUMMARY"; exit 1; fi
printf 'GOAL PASS: all 14 checks passed; output %s\n' "$SUMMARY"
