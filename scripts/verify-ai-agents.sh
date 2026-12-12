#!/usr/bin/env bash
set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
status=0

if [[ -n "${AI_APPLY_TICKET_TEST_DB:-}" ]]; then
  if ! node -e 'const u=new URL(process.argv[1]); if(!["localhost","127.0.0.1","::1"].includes(u.hostname)) process.exit(2)' "$AI_APPLY_TICKET_TEST_DB"; then
    printf 'FAIL: AI_APPLY_TICKET_TEST_DB must be loopback only\n'
    exit 1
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

if [[ -n "${AI_APPLY_TICKET_TEST_DB:-}" ]]; then
  printf 'INFO: loopback database configured; DB integration tests ran in agent-tests\n'
else
  printf 'SKIP: local-database-agent-tests (AI_APPLY_TICKET_TEST_DB is unset)\n'
fi

run secret-scan bash scripts/secret-scan-ai-agents.sh
exit "$status"
