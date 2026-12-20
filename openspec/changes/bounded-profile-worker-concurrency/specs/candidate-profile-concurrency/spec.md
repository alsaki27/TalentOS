## ADDED Requirements

### Requirement: AI Apply worker leases respect configured capacity
TalentOS SHALL maintain a per-worker AI Apply concurrency limit from 1 through 5, default existing worker registrations to 1, and permit a worker to advertise a valid configured limit.

#### Scenario: Worker requests a claim below capacity
- **WHEN** a registered worker reports capacity N and has fewer than N unexpired AI Apply leases
- **THEN** TalentOS may lease one eligible AI Apply job for a candidate profile not already active on that worker

#### Scenario: Worker capacity is full
- **WHEN** a registered worker has N unexpired AI Apply leases
- **THEN** TalentOS returns no additional AI Apply claim

#### Scenario: Same candidate is already active
- **WHEN** a worker has a live AI Apply lease for a candidate
- **THEN** TalentOS does not lease another AI Apply job for that same candidate to the worker

#### Scenario: Claim requests arrive concurrently
- **WHEN** multiple claim requests use the same worker credential at once
- **THEN** TalentOS serializes the worker capacity check and claim so the live lease count cannot exceed the configured limit

#### Scenario: Legacy queue lane behavior
- **WHEN** a non-AI queue lane has an active lease or an AI Apply lease is active
- **THEN** TalentOS preserves the one-active-job-per-worker rule for non-AI work and does not overlap it with AI Apply

### Requirement: Skip busy profiles without dropping registrations
The claim API SHALL keep the full worker roster and exclude bindings marked busy from selection, including a second selection after checking for newly answered tickets.

#### Scenario: The first profile is unavailable
- **WHEN** the oldest queued ticket belongs to a busy profile and another registered candidate is available
- **THEN** only the available candidate can be leased and both remain registered
