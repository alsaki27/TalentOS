# Spec Delta

## Purpose

Keep existing candidate-bound live browser assistance safe when automation is paused, switched off, expired or retried, without submitting applications or changing recruiting stages.

## ADDED Requirements

### Requirement: Pause blocks new handoff work

The system SHALL deny creation of new handoff gates, new AE claims and requeueing of parked tickets while Pause all is enabled or the feature environment ceiling or DB dial is off.

#### Scenario: New work during Pause all

- **WHEN** a worker reports a new gate, an AE claims a waiting gate, or an AE resumes a parked ticket while paused
- **THEN** no new handoff or browser work is authorized and a parked queue job remains parked

### Requirement: Existing owned work can finish during pause

The system SHALL keep current in-flight handoffs visible and permit authenticated worker polling and owned AE interactions during pause when the feature environment ceiling and DB dial remain enabled.

#### Scenario: Finish an already focused gate while paused

- **GIVEN** a current focused handoff owned by its AE with a valid bound worker lease
- **WHEN** Pause all is enabled
- **THEN** the AE can request verification and the worker can acknowledge resolution while new work stays blocked

### Requirement: Hard-off permits terminal cleanup only

The system SHALL allow authenticated current workers to close or park existing gates and authorized AEs to mark existing gates unresolved or cancel parked gates after feature-off, without renewing a lease or authorizing active browser actions.

#### Scenario: Feature switched off with a live CAPTCHA

- **WHEN** the environment ceiling or DB dial turns off for an existing valid handoff
- **THEN** worker polling stays disabled, terminal park clears the worker lease, and an authenticated duplicate park remains harmless

#### Scenario: Assigned AE cancels a parked ticket during hard-off

- **WHEN** the assigned AE cancels or marks an existing parked ticket unresolved while the feature is off
- **THEN** the job reaches needs_human with its named existing reason and no application stage changes

### Requirement: Existing ticket access stays bound and live

The system SHALL reject handoff mutations and active acknowledgments when worker identity, attempt, profile snapshot, token, deadline, worker lease or revocation no longer authorizes the ticket. Duplicate acknowledgments SHALL never revive an expired or foreign snapshot.

#### Scenario: Old ticket does not attach to a different snapshot

- **WHEN** a ticket worker, attempt or profile differs from its current queue snapshot, or the worker is revoked
- **THEN** polling, active AE interaction and worker mutation cannot revive that ticket or renew its queue lease

#### Scenario: Expired acknowledgment replay

- **WHEN** an acknowledgment is replayed after the worker lease or ticket deadline expires
- **THEN** the replay is rejected and no browser action or application stage change occurs

### Requirement: Expiry runs independently of new-work controls

The system SHALL continue authorized expiry cleanup during pause and feature-off, skip safely when the handoff schema is absent, and retain the independent three-park, 48-hour and ticket-deadline limits.

#### Scenario: Independent parked limits

- **WHEN** a parked gate reaches three recorded parks or 48 hours
- **THEN** its job ends needs_human with parked_gate_exhausted and its handoff expires

#### Scenario: Parked deadline

- **WHEN** a parked gate reaches its deadline before either exhaustion limit
- **THEN** its job ends needs_human with parked_gate_expired and its handoff expires

#### Scenario: Missing handoff migrations

- **WHEN** an authenticated scheduled cleanup runs before the handoff tables exist
- **THEN** cleanup returns a successful skipped response and issues no handoff expiry mutation

### Requirement: Handoffs do not submit or change recruiting stages

The system SHALL preserve recruiting stages and leave final Apply or Submit with the human AE throughout handoff creation, pause, completion, cancellation and expiry.

#### Scenario: Existing handoff finishes or parks

- **WHEN** a handoff resolves, parks, is cancelled or expires
- **THEN** the application stage and applied timestamps remain unchanged and no submission is issued
