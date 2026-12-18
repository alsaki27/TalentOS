#!/usr/bin/env bash
set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
status=0
db_configured=false

add_wslenv_flags() {
  local wanted="$1" add_flags="$2" entry name flags flag found=0
  local -a entries=() updated=()
  IFS=':' read -r -a entries <<< "${WSLENV:-}"
  for entry in "${entries[@]}"; do
    [[ -z "$entry" ]] && continue
    name="${entry%%/*}"
    if [[ "$name" == "$wanted" ]]; then
      found=1
      if [[ "$entry" == "$name" ]]; then
        entry="$name/w"
      else
        flags="${entry#*/}"
        for ((i=0; i<${#add_flags}; i++)); do
          flag="${add_flags:i:1}"
          [[ "$flags" == *"$flag"* ]] || flags="${flags}${flag}"
        done
        entry="$name/$flags"
      fi
    fi
    updated+=("$entry")
  done
  if [[ "$found" == 0 ]]; then updated+=("$wanted/$add_flags"); fi
  WSLENV="$(IFS=:; printf '%s' "${updated[*]}")"
  export WSLENV
}

add_wslenv_w() { add_wslenv_flags "$1" w; }

set_wslenv_flags() {
  local wanted="$1" new_flags="$2" entry name found=0
  local -a entries=() updated=()
  IFS=':' read -r -a entries <<< "${WSLENV:-}"
  for entry in "${entries[@]}"; do
    [[ -z "$entry" ]] && continue
    name="${entry%%/*}"
    if [[ "$name" == "$wanted" ]]; then
      entry="$name/$new_flags"
      found=1
    fi
    updated+=("$entry")
  done
  if [[ "$found" == 0 ]]; then updated+=("$wanted/$new_flags"); fi
  WSLENV="$(IFS=:; printf '%s' "${updated[*]}")"
  export WSLENV
}

if [[ -n "${AI_APPLY_TICKET_TEST_DB:-}" ]]; then
  if ! node -e 'const u=new URL(process.argv[1]); if(!["localhost","127.0.0.1","::1"].includes(u.hostname)) process.exit(2)' "$AI_APPLY_TICKET_TEST_DB"; then
    printf 'FAIL: AI_APPLY_TICKET_TEST_DB must be loopback only\n'
    exit 1
  fi
  db_configured=true
  export RUN_LOCAL_HANDOFF_DB_TESTS=true
  export DATABASE_URL="$AI_APPLY_TICKET_TEST_DB"

  # Keep the submission fixture variables in sync with the same disposable URL.
  mapfile -t db_settings < <(node -e '
    const u = new URL(process.argv[1]);
    for (const value of [u.hostname, u.port || "5432", decodeURIComponent(u.username),
      decodeURIComponent(u.password), decodeURIComponent(u.pathname.slice(1))]) console.log(value);
  ' "$AI_APPLY_TICKET_TEST_DB")
  export AI_APPLY_TEST_PG_HOST="${db_settings[0]}"
  export AI_APPLY_TEST_PG_PORT="${db_settings[1]}"
  export AI_APPLY_TEST_PG_USER="${db_settings[2]}"
  export AI_APPLY_TEST_PG_PASSWORD="${db_settings[3]}"
  export AI_APPLY_TEST_PG_DATABASE="${db_settings[4]}"
  if [[ -z "${AI_APPLY_WORKER_TEST_ROOT:-}" ]]; then
    for worker_candidate in \
      "$HOME/.codex/worktrees/ai-agents-worker-20261212/talent-os-ai" \
      "$ROOT/../talent-os-ai" \
      "$ROOT/../../talent-os-ai"; do
      if [[ -f "$worker_candidate/package.json" ]]; then
        export AI_APPLY_WORKER_TEST_ROOT="$worker_candidate"
        break
      fi
    done
  fi
  if [[ -n "${AI_APPLY_WORKER_TEST_ROOT:-}" ]]; then
    worker_root_wsl="$AI_APPLY_WORKER_TEST_ROOT"
    if [[ "$worker_root_wsl" =~ ^[A-Za-z]:\\ ]] && command -v wslpath >/dev/null 2>&1; then
      worker_root_wsl="$(wslpath -u "$worker_root_wsl")"
    fi
    worker_root_windows="$AI_APPLY_WORKER_TEST_ROOT"
    if command -v wslpath >/dev/null 2>&1; then worker_root_windows="$(wslpath -w "$worker_root_wsl")"; fi
    if [[ ! -f "$worker_root_wsl/package.json" ]]; then
      printf 'FAIL: AI_APPLY_WORKER_TEST_ROOT must point to the worker repository\n'
      exit 1
    fi
    if [[ -z "${BROWSER_EXECUTABLE_PATH:-}" ]]; then
      worker_browser_windows="$(node -e 'try { process.stdout.write(require(process.argv[1]).chromium.executablePath()) } catch {}' "$worker_root_windows/node_modules/playwright")"
      worker_browser_wsl="$worker_browser_windows"
      if [[ "$worker_browser_wsl" =~ ^[A-Za-z]:\\ ]] && command -v wslpath >/dev/null 2>&1; then
        worker_browser_wsl="$(wslpath -u "$worker_browser_wsl")"
      fi
      if [[ -f "$worker_browser_wsl" ]]; then export BROWSER_EXECUTABLE_PATH="$worker_browser_windows"; fi
    fi
    export AI_APPLY_WORKER_TEST_ROOT="$worker_root_wsl"
    worker_root_build="$worker_root_windows"
  fi
  for db_var in AI_APPLY_TICKET_TEST_DB DATABASE_URL RUN_LOCAL_HANDOFF_DB_TESTS \
    AI_APPLY_TEST_PG_HOST AI_APPLY_TEST_PG_PORT AI_APPLY_TEST_PG_USER \
    AI_APPLY_TEST_PG_PASSWORD AI_APPLY_TEST_PG_DATABASE; do
    add_wslenv_w "$db_var"
  done
  if [[ -n "${AI_APPLY_WORKER_TEST_ROOT:-}" ]]; then set_wslenv_flags AI_APPLY_WORKER_TEST_ROOT wp; fi
  if [[ -n "${BROWSER_EXECUTABLE_PATH:-}" ]]; then
    browser_path_windows="$BROWSER_EXECUTABLE_PATH"
    if [[ "$browser_path_windows" =~ ^[A-Za-z]:\\ ]] && command -v wslpath >/dev/null 2>&1; then
      BROWSER_EXECUTABLE_PATH="$(wslpath -u "$browser_path_windows")"
      export BROWSER_EXECUTABLE_PATH
    fi
    set_wslenv_flags BROWSER_EXECUTABLE_PATH wp
  fi
fi

run() {
  local name="$1"; shift
  printf '== %s ==\n' "$name"
  if "$@"; then
    printf 'PASS: %s\n' "$name"
  else
    local code=$?
    printf 'FAIL: %s (exit %s)\n' "$name" "$code"
    status=1
  fi
}

run typecheck npm run typecheck -- --pretty false
run lint npm run lint
run agent-tests npx vitest run src/test/ai-apply-agents
run scheduled-cron-fixture node scripts/test-scheduled-logging-cron.mjs
run offline-evaluation npx tsx scripts/eval-ai-apply-agents.ts

if [[ "$db_configured" == true ]]; then
  db_report="$(mktemp)"
  db_log="$(mktemp)"
  db_suites=(
    src/test/services/aiApplyRoutingLocalDb.test.ts
    src/test/services/browserWorkerSubmission.test.ts
    src/test/services/browserHandoffLocalDb.test.ts
    src/test/services/aiApplyTicketAnswersLocalDb.test.ts
    src/test/services/browserWorkerCredentialLocalDb.test.ts
  )
  shopt -s nullglob
  agent_db_suites=(src/test/ai-apply-agents/*.localDb.test.ts)
  db_suites+=("${agent_db_suites[@]}")
  printf '== local-database-suites ==\n'
  if [[ -n "${AI_APPLY_WORKER_TEST_ROOT:-}" ]]; then
    run worker-build npm --prefix "$worker_root_build" run build
  fi
  if npx vitest run "${db_suites[@]}" --reporter=json >"$db_report" 2>"$db_log"; then
    db_test_status=0
    printf 'PASS: local-database-suites\n'
  else
    db_test_status=$?
    printf 'FAIL: local-database-suites (exit %s)\n' "$db_test_status"
    tail -n 80 "$db_log"
    status=1
  fi
  if [[ ! -s "$db_report" ]]; then
    printf 'FAIL: local-database-suites produced no JSON test report\n'
    status=1
  else
    if [[ "$db_test_status" != 0 ]]; then
      db_failure_report="$(node -e '
        let input = "";
        process.stdin.setEncoding("utf8");
        process.stdin.on("data", chunk => input += chunk);
        process.stdin.on("end", () => {
          const report = JSON.parse(input);
          const lines = [];
          for (const file of report.testResults ?? []) {
            for (const test of file.assertionResults ?? []) {
              if (test.status !== "failed") continue;
              lines.push(`${file.name?.split(/[\\/]/).pop() ?? "unknown-file"}: ${test.fullName ?? test.title ?? "unnamed test"}`);
              for (const message of test.failureMessages ?? []) {
                lines.push(...message.split("\n").map(line => `  ${line}`));
              }
            }
            if (file.status === "failed" && file.message) {
              lines.push(`${file.name?.split(/[\\/]/).pop() ?? "unknown-file"}: file-level failure`);
              lines.push(...file.message.split("\n").map(line => `  ${line}`));
            }
          }
          process.stdout.write(lines.join("\n"));
        });
      ' <"$db_report")"
      if [[ -n "$db_failure_report" ]]; then
        printf 'Failed database tests:\n%s\n' "$db_failure_report"
      else
        printf 'INFO: Vitest JSON report contained no failed assertion details; see stderr above.\n'
      fi
    fi
    db_skip_report="$(node -e '
      let input = "";
      process.stdin.setEncoding("utf8");
      process.stdin.on("data", chunk => input += chunk);
      process.stdin.on("end", () => {
      const report = JSON.parse(input);
      const files = report.testResults ?? [];
      const submissionFile = "browserWorkerSubmission.test.ts";
      const databaseSuite = "submission lifecycle on disposable PostgreSQL";
      const submissionFileResult = files.find(file => file.name?.endsWith(submissionFile));
      const submissionTests = submissionFileResult?.assertionResults?.filter(test => test.ancestorTitles?.includes(databaseSuite)) ?? [];
      const relevant = files.flatMap(file => (file.assertionResults ?? [])
        .filter(test => !file.name?.endsWith(submissionFile) || test.ancestorTitles?.includes(databaseSuite))
        .map(test => ({ ...test, file: file.name?.split(/[\\/]/).pop() ?? "unknown-file" })));
      const skipped = relevant.filter(test => test.status === "skipped" || test.status === "pending");
      const missingSubmissionSuite = submissionTests.length === 0;
      const lines = [String(skipped.length + (missingSubmissionSuite ? 1 : 0))];
      for (const test of skipped) lines.push(`${test.file}: ${test.fullName ?? test.title ?? "unnamed test"}`);
      if (missingSubmissionSuite) lines.push(`${submissionFile}: required PostgreSQL suite was not reported`);
      process.stdout.write(lines.join("\n"));
      });
    ' <"$db_report")"
    db_skips="${db_skip_report%%$'\n'*}"
    printf 'INFO: local-database-suites skipped tests: %s\n' "$db_skips"
    if [[ "$db_skips" != 0 ]]; then
      printf 'Skipped database test names:\n%s\n' "${db_skip_report#*$'\n'}"
      printf 'FAIL: local-database-suites must not skip tests when a local database is configured\n'
      status=1
    fi
  fi
  rm -f "$db_report" "$db_log"
else
  printf 'SKIP: local-database-suites (AI_APPLY_TICKET_TEST_DB is unset)\n'
fi

run secret-scan bash scripts/secret-scan-ai-agents.sh
exit "$status"
