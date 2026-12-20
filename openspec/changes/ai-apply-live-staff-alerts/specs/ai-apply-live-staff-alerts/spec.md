## ADDED Requirements

### Requirement: Scoped delivery
The system SHALL provide one alert per open issue to each eligible team member and active ticket owner, using the configured eligible backup manager only if both are missing.

#### Scenario: Replace a grunter
- **WHEN** an open issue changes hands
- **THEN** the new eligible member sees it and the previous member loses their team copy, retaining only any separately assigned ticket access

#### Scenario: Staff without a team
- **WHEN** a ticket owner has no candidate team
- **THEN** the owner receives that ticket's requests, including non-question stops

### Requirement: Direct action and completion
The system SHALL present the latest four unread AI Apply alerts in a collapsible bottom-right panel and keep personal read status independent of shared completion.

#### Scenario: Persistent alert button
- **WHEN** a staff member has the AI Apply queue available
- **THEN** a circular button above chat remains available with or without new work
- **AND** its badge counts unread AI Apply requests independently from general notices
- **AND** new work updates the count without opening the list or moving focus
- **AND** clicking the button opens the latest four requests and closing it preserves unread status
- **AND** a feed failure hides stale details and keeps a retry action accessible

#### Scenario: Claim and resolve
- **WHEN** a current grunter explicitly claims an unassigned question
- **THEN** the first valid claim opens that question and stale claims fail
- **AND** eligible viewers see Solved after the issue clears

#### Scenario: Existing owner
- **WHEN** another grunter already owns the question
- **THEN** an observer can inspect the job without being sent to a forbidden answer form
