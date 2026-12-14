## ADDED Requirements

### Requirement: Preserve the established queue result invariant
The migration SHALL remove only the exact obsolete queue result CHECK when the exact parked-aware replacement exists and is validated, preserving every row and every other schema guard.

#### Scenario: Historical checks coexist
- **WHEN** the original queued/leased CHECK and the validated queued/leased/parked CHECK coexist
- **THEN** only the original CHECK is removed and a parked row may retain NULL completion/result fields

#### Scenario: Valid and invalid results
- **WHEN** queue rows use queued, leased, parked or terminal states after repair
- **THEN** empty active results and complete terminal results remain valid, inconsistent results and invalid snapshots remain refused

### Requirement: Refuse schema drift and unsafe replay
The migration SHALL refuse unexpected constraint definitions, a missing or unvalidated replacement, and partition/inheritance layouts without changing schema or rows.

#### Scenario: Legacy check is already absent
- **WHEN** the exact validated replacement remains and the obsolete CHECK is absent
- **THEN** repeating the migration succeeds without another schema change

#### Scenario: Constraint or table layout differs
- **WHEN** either definition is unexpected, the replacement is missing/unvalidated, or the table inherits or is inherited
- **THEN** the transaction refuses the repair and preserves the pre-state

### Requirement: Bound lock contention and preserve operational scope
The migration SHALL bound lock and statement waits and SHALL change no business rows, controls, indexes, functions, triggers, recruiting stages or final-action permissions.

#### Scenario: Another transaction holds the table lock
- **WHEN** the table cannot be locked within three seconds
- **THEN** the migration times out and rolls back without changing the constraints

#### Scenario: Main-database application
- **WHEN** the coordinating operator applies the verified repair to main
- **THEN** the affected portion has a verified backup first and post-state evidence records the exact constraint delta without enabling features
