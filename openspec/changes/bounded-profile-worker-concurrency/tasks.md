## TalentOS

- [x] Add migration 200 with a per-worker AI Apply limit and candidate-level active-lease uniqueness.
- [x] Validate optional v3 worker capacity as an integer from 1 through 5.
- [x] Update capacity on availability/claim while keeping old worker rows at capacity 1.
- [x] Serialize the capacity check and queue claim under a worker-row lock in separate statements.
- [x] Keep non-AI lanes single-lease and prevent overlap with AI Apply leases.
- [x] Add disposable-Postgres coverage for distinct concurrent candidates, duplicate candidate exclusion and invalid capacity.
- [x] Type-check the eight affected TypeScript files and run the disposable database suites and the paired worker/API test.
- [ ] Run a full application typecheck and an attended browser rehearsal before live rollout.
- [ ] Apply migration 200 and release the API before installing the updated worker at any capacity.
- [ ] Publish only with separate authorization after completing verification.
