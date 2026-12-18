#!/usr/bin/env bash
set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
set_wslenv_flag() {
  local wanted="$1" flags="$2" current="" entry name
  local -a entries
  IFS=: read -r -a entries <<< "${WSLENV:-}"
  for entry in "${entries[@]}"; do
    [[ -z "$entry" ]] && continue
    name="${entry%%/*}"
    [[ "$name" == "$wanted" ]] && continue
    current="${current:+$current:}$entry"
  done
  export WSLENV="${current:+$current:}${wanted}${flags}"
}
if [[ -n "${WSL_DISTRO_NAME:-}" ]]; then
  # Paths are normalized below before Node.exe launches. Keep their final
  # Windows spelling intact rather than applying WSL path conversion twice.
  set_wslenv_flag AI_APPLY_TICKET_TEST_DB /u
  set_wslenv_flag DATABASE_URL /u
  set_wslenv_flag RUN_LOCAL_HANDOFF_DB_TESTS /u
  set_wslenv_flag AI_APPLY_WORKER_TEST_ROOT /u
fi
# In WSL on a Windows checkout, the Windows Node executable may be visible as
# node.exe but not node. Keep the verifier portable across Git Bash and WSL.
if ! command -v node >/dev/null 2>&1 && [[ -x "/mnt/c/Program Files/nodejs/node.exe" ]]; then
  export PATH="/mnt/c/Program Files/nodejs:$PATH"
  node() { command node.exe "$@"; }
fi
RUN_ID="$(date -u +%Y%m%dT%H%M%SZ)"
RUN_DIR="$ROOT/docs/ai-apply-agents/goal-runs"
mkdir -p "$RUN_DIR"
SUMMARY="$RUN_DIR/$RUN_ID.txt"
DETAILS="$RUN_DIR/$RUN_ID"
DETAILS="$RUN_DIR/${RUN_ID}-details"
mkdir -p "$DETAILS"
exec > >(tee "$SUMMARY") 2>&1
DB_SETUP_ERROR=""
WORKER_SETUP_ERROR=""
LOCAL_TEST_DATABASE_URL="${AI_APPLY_TICKET_TEST_DB:-${DATABASE_URL:-}}"
if [[ -z "$LOCAL_TEST_DATABASE_URL" ]]; then
  DB_SETUP_ERROR="set AI_APPLY_TICKET_TEST_DB or DATABASE_URL to disposable loopback PostgreSQL"
elif ! node -e 'const u=new URL(process.argv[1]); const host=u.hostname.replace(/^\[|\]$/g, "").toLowerCase(); if(!["localhost","127.0.0.1","::1"].includes(host)) process.exit(2)' "$LOCAL_TEST_DATABASE_URL"; then
  DB_SETUP_ERROR="database URL must be loopback-only"
else
  # All database integration tests use one explicitly local disposable database.
  export AI_APPLY_TICKET_TEST_DB="$LOCAL_TEST_DATABASE_URL" DATABASE_URL="$LOCAL_TEST_DATABASE_URL" RUN_LOCAL_HANDOFF_DB_TESTS=true
  # Windows Node invoked from WSL only inherits variables named in WSLENV.
  # Update the flags after normalizing both path-valued variables below.
  if [[ -n "${WSL_DISTRO_NAME:-}" ]]; then
    set_wslenv_flag AI_APPLY_TICKET_TEST_DB /u
    set_wslenv_flag DATABASE_URL /u
    set_wslenv_flag RUN_LOCAL_HANDOFF_DB_TESTS /u
  fi
  mapfile -t db_settings < <(node -e 'const u=new URL(process.argv[1]); for (const x of [u.hostname,u.port||"5432",decodeURIComponent(u.username),decodeURIComponent(u.password),decodeURIComponent(u.pathname.slice(1))]) console.log(x)' "$LOCAL_TEST_DATABASE_URL")
  export AI_APPLY_TEST_PG_HOST="${db_settings[0]}" AI_APPLY_TEST_PG_PORT="${db_settings[1]}"
  export AI_APPLY_TEST_PG_USER="${db_settings[2]}" AI_APPLY_TEST_PG_PASSWORD="${db_settings[3]}"
  export AI_APPLY_TEST_PG_DATABASE="${db_settings[4]}"
  if [[ -z "${AI_APPLY_WORKER_TEST_ROOT:-}" ]]; then
    for candidate in \
      "$HOME/.codex/worktrees/ai-agents-worker-20261212/talent-os-ai" \
      "$ROOT/../talent-os-ai" "$ROOT/../../talent-os-ai"; do
      if [[ -f "$candidate/package.json" ]]; then AI_APPLY_WORKER_TEST_ROOT="$candidate"; break; fi
    done
  fi
  worker_root_native="${AI_APPLY_WORKER_TEST_ROOT:-}"
  worker_root_windows="$worker_root_native"
  if [[ "$worker_root_native" =~ ^/mnt/[a-z]/ ]] && command -v wslpath >/dev/null 2>&1; then
    worker_root_windows="$(wslpath -w "$worker_root_native")"
  elif [[ "$worker_root_native" =~ ^/[a-zA-Z]/ ]] && command -v cygpath >/dev/null 2>&1; then
    worker_root_windows="$(cygpath -w "$worker_root_native")"
  fi
  if [[ "$worker_root_native" =~ ^[A-Za-z]:\\ ]] && command -v wslpath >/dev/null 2>&1; then
    worker_root_native="$(wslpath -u "$worker_root_native")"
  elif [[ "$worker_root_native" =~ ^[A-Za-z]:\\ ]] && command -v cygpath >/dev/null 2>&1; then
    worker_root_native="$(cygpath -u "$worker_root_native")"
  fi
  if [[ -z "$worker_root_native" || ! -f "$worker_root_native/package.json" ]]; then
    WORKER_SETUP_ERROR="worker checkout is required to run every PostgreSQL suite without skips"
  else
    export AI_APPLY_WORKER_TEST_ROOT="$worker_root_windows"
    if [[ -n "${WSL_DISTRO_NAME:-}" ]]; then set_wslenv_flag AI_APPLY_WORKER_TEST_ROOT /u; fi
    if [[ -z "${BROWSER_EXECUTABLE_PATH:-}" ]]; then
      worker_playwright="$worker_root_native/node_modules/playwright"
      if command -v wslpath >/dev/null 2>&1; then worker_playwright="$(wslpath -w "$worker_playwright")"; fi
      if command -v cygpath >/dev/null 2>&1; then worker_playwright="$(cygpath -w "$worker_playwright")"; fi
      BROWSER_EXECUTABLE_PATH="$(node -e 'try { process.stdout.write(require(process.argv[1]).chromium.executablePath()) } catch {}' "$worker_playwright")"
    fi
    browser_path_native="${BROWSER_EXECUTABLE_PATH:-}"
    if [[ "$browser_path_native" =~ ^[A-Za-z]:\\ ]] && command -v wslpath >/dev/null 2>&1; then
      browser_path_native="$(wslpath -u "$browser_path_native")"
    elif [[ "$browser_path_native" =~ ^[A-Za-z]:\\ ]] && command -v cygpath >/dev/null 2>&1; then
      browser_path_native="$(cygpath -u "$browser_path_native")"
    fi
    if [[ -z "$browser_path_native" || ! -f "$browser_path_native" ]]; then
      WORKER_SETUP_ERROR="worker Playwright browser is missing; database suite would skip browser checks"
    else
      export BROWSER_EXECUTABLE_PATH
    fi
  fi
fi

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
  if [[ -n "$DB_SETUP_ERROR" ]]; then echo "$DB_SETUP_ERROR"; return 1; fi
  if [[ -n "$WORKER_SETUP_ERROR" ]]; then echo "$WORKER_SETUP_ERROR"; return 1; fi
  local report="$DETAILS/db-report.json"
  local suites=() test_files=()
  # Discover every suite explicitly bound to the dedicated loopback test DB.
  # This keeps newly added PostgreSQL suites from silently escaping the goal run.
  mapfile -d '' -t test_files < <(find src/test -type f \( -name '*.test.ts' -o -name '*.test.tsx' \) -print0)
  for test_file in "${test_files[@]}"; do
    if grep -q 'AI_APPLY_TICKET_TEST_DB' "$test_file"; then suites+=("$test_file"); fi
  done
  # This handoff integration is enabled by DATABASE_URL instead of the dedicated
  # variable, which this script sets to the same loopback database above.
  [[ -f src/test/services/browserHandoffLocalDb.test.ts ]] && suites+=(src/test/services/browserHandoffLocalDb.test.ts)
  if [[ "${#suites[@]}" -eq 0 ]]; then echo "no database-backed suites discovered"; return 1; fi
  npx vitest run "${suites[@]}" --reporter=json --outputFile.json="$report" || return $?
  node -e 'const r=require(process.argv[1]); const f=r.testResults||[]; if(!f.length||(r.numFailedTests||0)||(r.numPendingTests||0)||r.numTotalTests!==r.numPassedTests||f.some(x=>x.status!=="passed")) { console.error(JSON.stringify({files:f.map(x=>({name:x.name,status:x.status,skipped:x.assertionResults?.filter(t=>t.status==="skipped").map(t=>t.fullName)})),total:r.numTotalTests,passed:r.numPassedTests,failed:r.numFailedTests,pending:r.numPendingTests})); process.exit(1) }' "$report"
}
check_t4() { npx vitest run src/test/ai-apply-agents/ticketEventsFlagOffSql.test.ts src/test/ai-apply-agents/ticketEventsAvailability.test.ts src/test/services/aiApplyRoutingLocalDb.test.ts; }
check_t5() { node scripts/check-ai-apply-agent-wiring.mjs && npx vitest run src/test/ai-apply-agents/subscriptions.test.ts; }
check_t6() { node scripts/check-ai-apply-agent-fixture-counts.mjs && npx tsx scripts/eval-ai-apply-agents.ts; }
check_t7() {
  npx vitest run src/test/ai-apply-agents/accountRecoveryBroker.localDb.test.ts \
    src/test/ai-apply-agents/recovery.localDb.test.ts \
    src/test/ai-apply-agents/recoveryLinkSelector.test.ts \
    src/test/services/accountRecoveryOrchestrator.test.ts \
    src/test/services/accountRecoveryEmailContent.test.ts \
    src/test/services/employerAccountRecoveryEmailLocator.test.ts && \
    bash scripts/secret-scan-ai-agents.sh
}
check_t8() { npx vitest run src/test/services/employerAccountRecoveryEmailLocator.test.ts src/test/api/employerAccounts.test.ts; }
check_t9() { npx vitest run src/test/ai-apply-agents/suggestionDesk.test.ts src/test/ai-apply-agents/suggestionDestination.localDb.test.ts src/test/api/aeAssistSuggestionRoute.test.ts src/test/services/aiApplyTicketAnswersLocalDb.test.ts src/test/services/aiApplyRoutingLocalDb.test.ts; }
check_t10() { npx vitest run src/test/ai-apply-agents/finalApplyInvariant.test.ts && bash scripts/secret-scan-ai-agents.sh; }
check_t11() { node scripts/test-scheduled-logging-cron.mjs; }
check_t12() { npx vitest run src/test/ai-apply-agents/migrations.localDb.test.ts; }
check_t13() {
  local head pr_number pr_metadata remote_head remote_base remote_state gh_command git_windows
  pr_number="$(printenv AI_APPLY_M3_PR_NUMBER || true)"
  if [[ ! "$pr_number" =~ ^[0-9]+$ ]]; then
    echo "Set AI_APPLY_M3_PR_NUMBER to the open M3 pull request number"
    return 2
  fi
  if command -v gh >/dev/null 2>&1; then gh_command="$(command -v gh)"
  elif command -v gh.exe >/dev/null 2>&1; then gh_command="$(command -v gh.exe)"
  elif [[ -x "/mnt/c/Program Files/GitHub CLI/gh.exe" ]]; then gh_command="/mnt/c/Program Files/GitHub CLI/gh.exe"
  else return 127; fi
  if git_windows="$(command -v git.exe 2>/dev/null)"; then :
  elif [[ -x "/mnt/c/Program Files/Git/cmd/git.exe" ]]; then git_windows="/mnt/c/Program Files/Git/cmd/git.exe"
  else return 127; fi
  head="$("$git_windows" -C "$(wslpath -w "$ROOT")" rev-parse HEAD | tr -d '\r')" || return $?
  pr_metadata="$("$gh_command" pr view "$pr_number" --repo alsaki27/TalentOS --json headRefOid,baseRefName,state --jq '[.headRefOid,.baseRefName,.state] | @tsv')" || return $?
  IFS=$'\t' read -r remote_head remote_base remote_state <<< "$pr_metadata"
  [[ "$remote_state" == "OPEN" && "$remote_base" == "neon-cloudflare-migration" ]] || {
    echo "PR #$pr_number must be open against neon-cloudflare-migration (state=$remote_state base=$remote_base)"
    return 1
  }
  [[ -n "$head" && "$head" == "$remote_head" ]] || { echo "PR #$pr_number head $remote_head does not match local $head"; return 1; }
  "$gh_command" pr checks "$pr_number" --repo alsaki27/TalentOS
}
check_t14() {
  node -e 'const fs=require("node:fs"); const p=fs.readFileSync("docs/ai-apply-agents/PROGRESS.md","utf8"); process.exit(fs.existsSync("docs/ai-apply-agents/BLOCKERS.md") && p.includes("Goal-loop checkpoint") && p.includes("W8 90-day ATS-family counts:") ? 0 : 1)'
}

check_t15() {
  node scripts/check-ai-apply-agent-fixture-quality.mjs || return $?
  local evaluation_log="$DETAILS/T15-eval.log"
  if ! npx tsx scripts/eval-ai-apply-agents.ts >"$evaluation_log" 2>&1; then
    cat "$evaluation_log"
    return 1
  fi
  cat "$evaluation_log"
  node scripts/check-ai-apply-agent-eval-output.mjs "$evaluation_log"
}
check_t16() {
  local head
  head="$(git rev-parse HEAD)" || return $?
  node scripts/check-ai-apply-m2-evidence.mjs "$head"
}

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
check T15 "golden fixture quality and per-category offline eval" check_t15
check T16 "full local lab evidence for current HEAD" check_t16
if [[ "$FAILURES" -gt 0 ]]; then printf 'GOAL FAIL: %s/16 checks failed; output %s\n' "$FAILURES" "$SUMMARY"; exit 1; fi
printf 'GOAL PASS: all 16 checks passed; output %s\n' "$SUMMARY"
