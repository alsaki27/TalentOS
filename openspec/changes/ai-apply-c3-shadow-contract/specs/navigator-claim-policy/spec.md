# Spec Delta

## Purpose

Bind navigator permission to the preparation claim while keeping missing settings, older servers and unresolved operational budgets safe by default.

## ADDED Requirements

### Requirement: Explicit claim permission

Every preparation claim SHALL include navigatorMode and navigatorBudget with maxRounds, maxMinutes and minConfidence. Only a current supported ATS AI claim with a readable shadow setting and the feature ceiling on SHALL carry shadow mode. Other claims SHALL carry off mode.

#### Scenario: Supported shadow setting

- **WHEN** a supported ATS AI claim is returned with the feature ceiling on and a valid shadow setting
- **THEN** it contains shadow mode and the disabled budget with zero rounds and zero minutes.

#### Scenario: Ineligible claim

- **WHEN** a claim is manual, unbound, unsupported or excluded from ATS preparation
- **THEN** navigation is off and preparation retains its existing claim/manifest behavior.

### Requirement: Settings and pause failures remain local

Missing, unreadable or malformed navigator settings, an absent feature ceiling, Pause all, and non-shadow modes SHALL produce off mode with a disabled budget. A navigator settings failure SHALL NOT hide unrelated queue failures.

#### Scenario: Settings read fails

- **WHEN** only the navigator settings read fails
- **THEN** a valid preparation claim remains usable with navigation off.

#### Scenario: Queue fails

- **WHEN** the queue itself fails
- **THEN** its existing failure propagates to the caller.

#### Scenario: Pause is effective

- **WHEN** Pause all is effective and a legacy claim is returned
- **THEN** its navigator mode is off.

### Requirement: Worker compatibility defaults to off

A worker SHALL keep navigation off for absent, malformed or non-shadow contracts and preserve core preparation. Rounds/minutes SHALL be finite nonnegative safe integers and confidence SHALL be null or a finite number from zero to one. A request SHALL require an ATS claim, local feature ceiling, shadow mode, positive rounds/minutes and a confidence threshold.

#### Scenario: Older server omits navigator fields

- **WHEN** an otherwise valid claim omits navigator fields
- **THEN** the worker makes no navigator request and can still retrieve approved facts.

#### Scenario: Zero sentinel budget

- **WHEN** a shadow contract contains zero rounds or minutes
- **THEN** the worker makes no navigator request.

#### Scenario: Invalid or unsupported contract

- **WHEN** a budget is negative, fractional, unsafe, nonfinite or malformed, or the mode is suggest or auto
- **THEN** the worker keeps navigation off without failing ordinary preparation.

### Requirement: Shadow executes zero actions

Shadow proposal handling SHALL execute zero actions, retain existing proposal guards and preserve the original preparation stop reason on an invalid proposal. A response advertising auto SHALL NOT grant an executor.

#### Scenario: Valid shadow or auto response

- **WHEN** a validated response proposes safe actions in shadow or advertises auto
- **THEN** executionCount is zero and the form is unchanged.

#### Scenario: Oversized proposal

- **WHEN** a proposal contains thirteen actions
- **THEN** it is refused and an ATS stop retains its original reason with no final submission.
