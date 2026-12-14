# Design

## Context

See proposal.md for motivation and specs/baseline-evidence/spec.md for the evidence contract. The current clean worktrees use fetched TalentOS `6572c7f9` and worker `0a92e89`; original local roots contain unrelated edits. The dated plan references older heads and migration numbering.

## Goals / Non-Goals

**Goals:** collect attributable current-head evidence and carry project context across both repositories. Keep this cross-repository verification workflow portable and reviewable.

**Non-Goals:** product fixes, production configuration, database migrations, lab enrollment, final submission automation and OD-1 through OD-13 choices. Those decisions do not block recording baseline evidence.

## Decisions

- Use isolated current-source worktrees and preserve existing local edits; testing dirty older roots would obscure provenance.
- Preserve owner snapshots byte-for-byte and link them from project guidance; rewriting them would erase dated evidence and blur approved goals with implementation facts.
- Keep C0.1 records separate by repository and report missing prerequisites explicitly; historical aggregate green counts cannot replace fresh gates.
- Keep framework skills project-scoped with pinned source metadata; their successful installation is not an application readiness signal.

## Risks / Trade-offs

- [Missing local DB, Bash, network or lab access] -> record the specific blocked command; do not point tests at production or bypass a gate.
- [Tests reveal older source drift] -> cite the current path/behavior and retain the failed baseline; propose a later bounded fix.
- [Framework runtime setup incomplete] -> retain its truthful pending state independently of the source checks.

## Migration Plan

No product deployment or data migration. Review and retain the repository guidance/evidence artifacts. Rollback removes only these development artifacts; it does not reset existing work or production state.

## Owner-authorized release verification follow-up

After Day1–2 engineering, the owner explicitly requested publishing the verified changes while keeping automation off. A pre-existing test combined13realDOM semantic scenarios and browser lifecycle into one30second deadline; two merged runs reached that deadline despite an unchanged isolated pass. Test-only parameterization preserves all13fixture tuples, JavaScript-disabled page and classification assertions with bounded30second lifecycle/cases. No runtime, public behavior or CI change. Focused19tests pass with0skips, but full CI remains the production publication gate. See ../../../../talentos-docs/RELEASE_VERIFICATION_2026-12-14.md. This does not rewrite dated C0.1 evidence, close unrelated qualifications, enable any feature or resolve OD choices.
