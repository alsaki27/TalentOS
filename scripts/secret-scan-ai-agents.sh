#!/usr/bin/env bash
set -uo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

roots=(src/lib/ai/ai-apply-agents src/server/services/aiApplyAgents src/server/services/accountRecovery src/test/ai-apply-agents src/test/fixtures/ai-apply-agents)
existing=()
for root in "${roots[@]}"; do [[ -e "$root" ]] && existing+=("$root"); done
if ((${#existing[@]} == 0)); then
  echo "Secret scan passed: no AI Apply agent files exist yet."
  exit 0
fi

patterns=(
  "Synthetic[!_-]?(Password|Secret|Token)"
  "(access|refresh|api)[_-]?token[[:space:]]*[:=][[:space:]]*[\"'][^\"']{8,}"
  "(^|[?&])(token|code|reset|key)=[^[:space:]\"'<>]+"
  'https://[^[:space:]"<>]+\?(token|code|reset|key|secret|password)='
  "enc:[A-Za-z0-9+/=_-]{12,}"
)
failed=0
for pattern in "${patterns[@]}"; do
  if grep -RInE --exclude='secret-scan-ai-agents.sh' "$pattern" "${existing[@]}"; then failed=1; fi
done
if ((failed)); then
  echo "Secret scan failed: review matched lines and remove any secret-bearing fixture or output."
  exit 1
fi
echo "Secret scan passed: no secret-like values in AI Apply agent source or fixtures."
