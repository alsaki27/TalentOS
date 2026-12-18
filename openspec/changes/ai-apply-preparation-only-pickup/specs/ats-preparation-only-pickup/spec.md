## ADDED Requirements

### Requirement: Preparation-only polling is explicit and compatible

The system SHALL accept an explicit optional atsPreparationOnly boolean. Omitted/false SHALL preserve existing behavior; true SHALL require advertised ATS origins. Invalid types SHALL be rejected.

#### Scenario: Existing manual worker
- **WHEN** an existing worker omits the option or explicitly sends false
- **THEN** its existing manual pickup behavior is preserved

#### Scenario: Explicit mode has no ATS origins
- **WHEN** preparation-only is true without advertised ATS origins
- **THEN** the invalid configuration/request is rejected without a legacy fallback

### Requirement: Opt-in selection excludes legacy work before mutation

An opt-in poll SHALL select only eligible AI-lane requests with current ats_preparation policy and an exact advertised ATS origin. It SHALL preserve excluded queued and expired requests and SHALL scope poll-triggered recovery/discovery to that boundary.

#### Scenario: Excluded queued jobs precede a supported ATS job
- **GIVEN** excluded queued legacy jobs and a supported eligible ATS request
- **WHEN** the worker polls with preparation-only enabled
- **THEN** only the ATS request can be leased and excluded queue rows remain unchanged

#### Scenario: Excluded expired lease retains the single-lease guard
- **GIVEN** an excluded expired legacy lease on the PC
- **WHEN** an opt-in worker polls
- **THEN** it receives no excluded work, the lease remains unchanged, and no second lease bypasses the existing guard

### Requirement: Worker rejects excluded server responses

An opt-in worker SHALL locally verify the returned ATS policy, supported portal and exact bound URL/origin before accessing facts/artifacts or preparing a browser. It SHALL never retry the poll in legacy mode automatically.

#### Scenario: Older server returns manual LinkedIn work
- **WHEN** an older server ignores the option and returns a NULL-policy LinkedIn claim
- **THEN** the worker rejects it before preparation or artifact/fact access

#### Scenario: Forged or mismatched ATS policy
- **WHEN** a returned ATS policy names an excluded/unadvertised origin or mismatched portal/URL
- **THEN** the worker rejects it before application preparation

#### Scenario: Supported bound ATS claim
- **WHEN** a valid current ATS claim matches the advertised origin and candidate/profile binding
- **THEN** normal preparation remains available and existing human final-Apply behavior is preserved

### Requirement: Canonical routing retains the poll scope

The system SHALL recheck the opt-in ATS scope under the application/posting locks before stale cleanup and all routing writes.

#### Scenario: Posting changes after fallback selection
- **GIVEN** reset or discovery selected an allowed ATS posting
- **WHEN** its posting changes to an excluded route before canonical routing
- **THEN** canonical routing makes no further queue, cleanup, audit, history or notice changes for that selection
