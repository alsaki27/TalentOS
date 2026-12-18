# Why

Explicit password rejection currently invalidates only pending AE credentials. Confirmed and worker-created credentials need the same safe AE escalation, while CAPTCHA/timeouts must preserve them.

# What Changes

Use existing version storage to identify legacy worker credentials on retrieval. Bind outcomes to current lease retrieval evidence, invalidate only the returned candidate/site/version on explicit rejection, and preserve the original latest-confirmed plus two-other cap and refuse stale legacy retrieval before decryption when its version is pruned. Add named account-reason routing tests.

# Capabilities

## New Capabilities
- `credential-rejection-safety`: explicit rejection, bound reuse and controlled history conflicts.

## Modified Capabilities
None.

# Impact

TalentOS credential service/worker private API behavior and worker employer account adapter. Existing schema, sign-up save behavior, recruiting stages, rollout and portal scope stay unchanged. No push, deployment or real credential/application test.
