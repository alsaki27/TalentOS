## Why

A question could bypass a candidate's team. Other failures could leave a ticket owner without a bell alert, and a grunter could follow a link to a form they could not use.

## What Changes

- Share current AI Apply requests with the active team and the ticket owner. Route otherwise uncovered work to a designated backup.
- Show four unread alerts above chat, link to the appropriate action, and share completion status.
- Refresh on assignment changes and check a claim against the current job and team before changing ownership.

## Capabilities

### New Capabilities
- `ai-apply-live-staff-alerts` provides scoped delivery, live status, and staff actions.

## Impact

The TalentOS web app and API use the existing notifications, team, and queue tables. The browser worker, application stages and submission permissions are unchanged.
