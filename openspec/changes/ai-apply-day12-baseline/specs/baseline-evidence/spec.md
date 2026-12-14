# Spec Delta

## Purpose

Make repository readiness auditable through the owner's approved C0.1 baseline-evidence workflow. This capability governs development verification records, not application runtime behavior.

## ADDED Requirements

### Requirement: Fresh baseline provenance
The baseline record SHALL identify the tested repository commit, verification date, command, exit result and observed outcome for each required check.

#### Scenario: Current-head command result
- **WHEN** a required baseline command finishes at the verified head
- **THEN** the record includes its fresh output and commit identity rather than substituting a historical test count

### Requirement: Incomplete checks remain explicit
The baseline record SHALL distinguish passed, failed, skipped and blocked checks, and SHALL remain incomplete while any required check lacks passing evidence.

#### Scenario: Local database unavailable
- **WHEN** a required database suite cannot run against a disposable local database
- **THEN** the record states the blocker or skip and does not describe that suite or C0.1 as passing

### Requirement: Baseline failures preserve current behavior
Baseline collection SHALL record failures as blockers without changing application behavior or resolving unanswered architecture decisions in C0.1.

#### Scenario: Existing check fails
- **WHEN** current-source verification exposes a failure or a conflict with the dated plan
- **THEN** the failure and source evidence are recorded for a separate dependency-aware fix rather than silently changing a gate or enabling automation

### Requirement: Cross-repository evidence remains attributable
The readiness summary SHALL distinguish TalentOS evidence from browser-worker evidence and SHALL not equate framework installation with runtime or pilot readiness.

#### Scenario: Framework installation succeeds
- **WHEN** project framework skills install while source tests or lab checks are incomplete
- **THEN** the summary reports installation separately and preserves unresolved test, lab and owner-decision dependencies

### Requirement: Existing architecture is preserved
The baseline workflow SHALL preserve the existing working TalentOS design and workflows, with subsequent enhancements bounded to the saved Auto Apply plan rather than a whole-system redesign or rewrite.

#### Scenario: Verification identifies an improvement
- **WHEN** baseline evidence reveals a focused improvement to the existing system
- **THEN** the record identifies a bounded follow-up chunk while preserving the current working architecture and all unaffected workflows
