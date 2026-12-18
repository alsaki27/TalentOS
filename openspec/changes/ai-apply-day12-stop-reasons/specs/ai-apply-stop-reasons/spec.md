## ADDED Requirements

### Requirement: Known preparation stops have specific guidance

The system SHALL show a specific human-readable explanation for each terminal preparation reason in the dated audited producer inventory.

#### Scenario: Known producer reason
- **WHEN** a current preparation result contains a reason in the audited inventory
- **THEN** the display provides its specific explanation instead of the unclassified-issue fallback

### Requirement: Explanation changes preserve existing staff paths

The system SHALL retain existing category, manual-fallback and protected takeover rules when displaying reason guidance.

#### Scenario: Protected or submission-related outcome
- **WHEN** a protected, stale or pending-submission result is rendered
- **THEN** the new explanation does not expose a manual takeover action that existing guards prohibit

### Requirement: Unknown reasons remain visible

The system SHALL retain generic guidance and the raw reason for an unknown terminal reason without broadening action eligibility.

#### Scenario: Future unknown reason
- **WHEN** an unknown terminal code is rendered
- **THEN** its code and generic guidance remain visible and existing staff-action guards still apply
