# AI Apply goal blockers

This is a live blocker register, not a completion report. Technical work remains in progress; do not treat an item as owner-blocked until the corresponding implementation and local checks have been attempted.

## W8 — 90-day ATS-family counts

- **Status:** waiting on data source/authorization decision after the connected TalentOS MCP schema audit.
- **Evidence:** the approved MCP reports **11,155** application rows in the 90-day window beginning 2026-09-13 and more than **700 distinct job IDs**. Reads are capped at 100 groups per page; `applications` and `jobs` are exposed separately, with no join, batch-ID filter, or arbitrary SQL. Mapping every job ID to ATS families would require 700+ individual job reads and could not provide a reliable complete aggregate. The active goal allows production reads only for a schema-only dump, so a direct production data query is out of scope.
- **Needed from owner:** provide a sanitized read-only aggregate export with application date, job ID and apply/source URL (no candidate identifiers), or explicitly authorize a bounded read-only aggregate query on the production database. Do not proceed with either until the owner chooses.
- **Next attempt:** MCP pagination/filter limits have been exhausted; no local sanitized snapshot contains the needed application-to-job mapping. Keep W8 blocked until the owner provides the sanitized aggregate or explicitly authorizes the bounded read-only production aggregate.
