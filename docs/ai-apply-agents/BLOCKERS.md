# AI Apply goal blockers

This is a live blocker register, not a completion report. Technical work remains in progress; do not treat an item as owner-blocked until the corresponding implementation and local checks have been attempted.

## W8 — 90-day ATS-family counts

- **Status:** waiting on data source/authorization decision after the connected TalentOS MCP schema audit.
- **Evidence:** the MCP exposes `applications` and `jobs` as separate approved tables, with reads capped at 100 rows and no join/arbitrary SQL operation. Counts by ATS family need at least an application-to-job join. The active goal allows production reads only for a schema-only dump, so a direct production data query is out of scope.
- **Needed from owner:** provide a sanitized read-only aggregate export with application date, job ID and apply/source URL (no candidate identifiers), or explicitly authorize a bounded read-only aggregate query on the production database. Do not proceed with either until the owner chooses.
- **Next attempt:** finish checking MCP pagination/filter support and any local sanitized snapshot before requesting this decision.
