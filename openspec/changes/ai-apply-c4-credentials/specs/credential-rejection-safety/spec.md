## ADDED Requirements

### Requirement: Explicit rejection invalidates only a retrieved credential
The system SHALL accept invalid_password only for a pending or confirmed version bound to the current candidate, portal and active worker request's retrieval evidence.

#### Scenario: Confirmed AE or worker password is rejected
- **WHEN** an explicit rejection page follows use of a retrieved version
- **THEN** that version becomes invalid, its matching legacy mirror is removed, and the run stops with stored_password_failed for AE attention

#### Scenario: Challenge or timeout
- **WHEN** a CAPTCHA or timeout prevents sign-in verification
- **THEN** no invalid_password outcome is sent and the stored credential remains valid

#### Scenario: Version was not retrieved or belongs elsewhere
- **WHEN** a worker attempts an outcome for an unreturned version or another candidate or portal
- **THEN** the outcome is rejected without credential mutation

### Requirement: Retrieval preserves an auditable version identity
The system SHALL provide a stable legacy worker version identity and SHALL fail closed before decryption when the selected version disappears or becomes invalid before audit.

#### Scenario: Historical confirmed versions exist
- **WHEN** the currently selected legacy credential is materialized
- **THEN** retention keeps the latest confirmed version and two other versions; stale legacy retrieval returns a controlled conflict before decryption instead of deleting newer confirmed history

#### Scenario: Verified reset conflicts with legacy vault
- **WHEN** an older legacy credential is retrieved after a newer confirmed worker reset with a completed recovery link exists
- **THEN** the reset credential and recovery link remain unchanged, and stale legacy retrieval returns a controlled conflict before decryption

#### Scenario: Version removed before retrieval audit
- **WHEN** concurrent history pruning deletes the selected version
- **THEN** retrieval returns a controlled conflict instead of an unaudited password or foreign-key failure

### Requirement: Account stops preserve the application boundary
The system SHALL project each existing EC-51 account reason and stored_password_failed into AE attention without changing recruiting stage or creating a submission.

#### Scenario: Account prerequisite stops preparation
- **WHEN** a leased ATS job reports an existing account prerequisite reason
- **THEN** the exact reason is visible in its needs_human activity and Applied fields remain empty
