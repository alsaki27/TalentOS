## ADDED Requirements

### Requirement: Pause preserves queued AI work

The system SHALL issue no new AI Apply lease while Pause all is enabled and SHALL preserve an unleased queued AI request without incrementing its attempt or marking it failed solely because of pause.

#### Scenario: Pause and resume before pickup
- **GIVEN** an eligible queued AI request
- **WHEN** a worker polls during Pause all
- **THEN** it receives no lease and the queued request remains unchanged
- **WHEN** pause is lifted
- **THEN** the eligible request can receive its normal first lease

### Requirement: Pause permits scoped existing leased results

The system SHALL accept an otherwise valid pre-existing leased result during pause, while retaining worker authentication, active lease/token/expiry, READY/BOUND and actual enrollment authorization.

#### Scenario: DB-only pilot result during pause
- **GIVEN** an active DB-pilot candidate with an existing valid lease
- **WHEN** Pause all is enabled and the worker reports its result from a fresh request
- **THEN** the result is accepted without changing the recruiting stage

#### Scenario: Enrollment is revoked during pause
- **GIVEN** a previously leased DB-only-pilot request
- **WHEN** membership, the DB switch, the environment ceiling or required controls are withdrawn
- **THEN** pause does not restore authorization and its result is rejected

### Requirement: Pause retains existing core queue semantics

The system SHALL preserve manual-lane pickup/result behavior and normal expired-lease settlement. Missing controls SHALL read off and not paused.

#### Scenario: Manual flow with pause or missing controls
- **GIVEN** an eligible explicitly queued manual request
- **WHEN** Pause all is enabled or the controls table is absent
- **THEN** core manual pickup and its valid leased result retain their existing behavior

#### Scenario: Expired AI lease while paused
- **GIVEN** an expired AI lease
- **WHEN** a worker polls during pause
- **THEN** normal expiry settlement occurs without granting a new lease
