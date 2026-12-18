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

### Requirement: Credential transport remains compatible across worker upgrades
The system SHALL preserve a retrieved credential's stable version identity while allowing older v3 workers to consume legacy worker-signup credentials. Internal credential provenance and current lease retrieval audit MUST remain intact.

#### Scenario: Older worker receives a legacy worker credential
- **WHEN** TalentOS returns a pending or confirmed credential materialized from the legacy worker vault
- **THEN** the response retains versionId and omits the optional worker_signup source field, while storage and audit retain worker_signup provenance

#### Scenario: AE credential is returned
- **WHEN** a pending credential captured by ae_signup, ae_reset or ae_login is retrieved
- **THEN** the response preserves its source so the existing AE promotion path remains available

#### Scenario: Updated worker receives explicit worker provenance
- **WHEN** the worker receives the supported string source worker_signup
- **THEN** it accepts the credential; unknown or non-string sources and malformed version, site or credential fields are still rejected

#### Scenario: Exact older transport consumes the corrected response
- **WHEN** the exact pinned 0a92e89 public transport and current transport consume actual synthetic API-service responses
- **THEN** both accept pending and confirmed legacy credentials and send the same version-bound outcome, while the old transport still rejects the original incompatible source label as a regression control
