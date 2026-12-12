#!/usr/bin/env bash
# Applies the AI Apply release migrations to the database in DATABASE_URL, in
# order, stopping at the first failure, then verifies the expected tables.
# Every file is additive (CREATE ... IF NOT EXISTS, widened CHECK constraints,
# seeded rows), so the currently deployed web build keeps working on the new
# schema. Run with --check to print the inventory without changing anything.
set -euo pipefail

MODE="${1:-apply}"
if [ -z "${DATABASE_URL:-}" ]; then
  echo "::error::DATABASE_URL is not set." >&2
  exit 1
fi
cd "$(dirname "$0")/../.."

MIGRATIONS=(
  163_candidate_employer_account_ledger
  164_candidate_account_mail_events
  165_ae_live_browser_handoff
  166_candidate_employer_account_ticket_reviews
  167_ats_preparation_worker_origins
  168_candidate_employer_credentials
  169_global_application_answers
  170_parked_browser_handoffs
  171_ae_employer_credential_versions
  172_ae_credential_capture_rate_limits
  173_ai_apply_agents_catalog
  174_ai_apply_agent_runtime
  175_ai_apply_ticket_timeline_outbox
  176_ai_apply_agent_hourly_caps
  177_employer_account_recovery
  178_ai_apply_destination_resolver
  179_ai_apply_candidate_question_threads
  180_ai_apply_ticket_event_idempotency
  181_ai_apply_answer_match_decisions
  182_automation_controls
)

EXPECTED_TABLES=(
  candidate_employer_accounts candidate_employer_account_events browser_handoff_tickets
  candidate_employer_credentials global_application_answers candidate_employer_credential_versions
  ai_apply_agent_settings ai_apply_agent_runs ai_apply_agent_suggestions
  ai_apply_ticket_events ai_apply_outbox employer_account_recovery_requests automation_controls
)

if ! psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -qAtc 'select 1' >/dev/null 2>&1; then
  echo "::error::Cannot reach the database. Run from a host the database firewall allows." >&2
  exit 1
fi

for name in "${MIGRATIONS[@]}"; do
  if [ ! -f "sql/neon_fixes/${name}.sql" ]; then
    echo "::error::Missing migration file sql/neon_fixes/${name}.sql" >&2
    exit 1
  fi
done

inventory() {
  for t in "${EXPECTED_TABLES[@]}"; do
    present=$(psql "$DATABASE_URL" -qAtc "select to_regclass('public.${t}') is not null")
    echo "  ${t}: $([ "$present" = "t" ] && echo present || echo missing)"
  done
}

echo "Inventory before:"
inventory
if [ "$MODE" = "--check" ]; then
  exit 0
fi

for name in "${MIGRATIONS[@]}"; do
  echo "::group::Applying ${name}"
  if ! psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q -f "sql/neon_fixes/${name}.sql"; then
    echo "::endgroup::"
    echo "::error::Migration ${name} failed. Later migrations were not applied." >&2
    exit 1
  fi
  echo "  OK"
  echo "::endgroup::"
done

echo "Inventory after:"
inventory
missing=0
for t in "${EXPECTED_TABLES[@]}"; do
  present=$(psql "$DATABASE_URL" -qAtc "select to_regclass('public.${t}') is not null")
  [ "$present" = "t" ] || missing=1
done
if [ "$missing" -ne 0 ]; then
  echo "::error::Some expected tables are still missing after the migrations." >&2
  exit 1
fi
echo "AI Apply release schema applied and verified."
