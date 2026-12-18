# Synthetic resume-upload recheck

Recorded 2026-12-14, Asia/Dhaka. Status: the prior upload failure did not reproduce in either permitted isolated recheck; its original root cause remains unverified. No source, fixture, timeout, ownership, PDF/hash, prepared-result or golden expectation was changed. This is not a claimed reliability fix or a clean full C0.1 qualification.

## Original blocker

B-C0.1-01 recorded the existing browserWorkerSubmission.test.ts case, `prepares a reviewed synthetic form and leaves the final Apply action for the AE`, failing in the initial dedicated PostgreSQL batch with needs_human/resume_upload_failed. Its diagnostic stopped at chooser/operation_failed, ownership unverified, chooserCount 0, trustedUploadClickCount 0 and no file transfer. That evidence does not distinguish fixture, browser, load or worker causes.

Read-only source comparison found no diff in this TalentOS fixture against 6572c7f93e069ecec8d0b2a07c6f1c30ba8a7fc2, or in worker linkedin-easy-apply-preparer.ts, test-linkedin-easy-apply.cjs and dedicated-preparation.cjs against 0a92e89. Current unrelated Day 1-2 edits remain separate.

## Isolation

The existing test is gated by AI_APPLY_TICKET_TEST_DB with a verified loopback hostname; its nested browser case also requires AI_APPLY_WORKER_TEST_ROOT and BROWSER_EXECUTABLE_PATH. Both child environments first removed inherited DATABASE/NEON/SUPABASE/PGPASSWORD/AI_APPLY_/TALENTOS_/RUN_NETWORK/RUN_LOCAL variables. They used only the coordinating agent's fresh loopback PostgreSQL instance, the attached worker checkout, installed Brave, CI=true and a new headless synthetic context. The test creates/drops its own random ai_receipts schema, routes all page requests to synthetic fixtures, and closes the browser in finally. No real candidate profile, employer contact, credential, final submission or production DB was used.

The labs and Windows agent released the browser slot before these runs. No simultaneous browser probe was authorized. Both runs completed and cleaned up; no further actual browser run was started after the owner's low-memory stop instruction.

## Fresh observations

| Run | Actual result | Evidence |
|---|---|---|
| Existing case with DEBUG=pw:api | 1 passed / 25 name-filter skips, exit 0, 16.52 seconds | tmp/day12-remainder/upload-existing-debug-green.log |
| Existing case without debug | 1 passed / 25 name-filter skips, exit 0, 41.29 seconds | tmp/day12-remainder/upload-existing-clean.log |

The raw first log was originally named upload-existing-red.log before its result was known. It contains a passing run and was copied unchanged to upload-existing-debug-green.log to make that fact explicit. Neither run is RED evidence.

Both fresh diagnostic results showed selection/verified, ownership dialog, filesSetStarted:true, filesSetCompleted:true, chooserCount 1, trustedUploadClickCount 1, nestedInputClickCount 1, a connected native non-inert single PDF-capable input, exactly one fresh visible filename and one checked native resume radio. The runner reached prepared/manualReview with resumeSelected:true. Existing assertions proved zero sends, zero receipt acknowledgments, unchanged ready_for_application/ae_applied_at and no application-stage history writes.

Exact scoped command, after the clean child environment and loopback/browser settings:

```powershell
npm.cmd test -- src/test/services/browserWorkerSubmission.test.ts --testNamePattern 'prepares a reviewed synthetic form and leaves the final Apply action for the AE'
```

## Root-cause boundary

Source inspection narrows the old diagnostic to setup of the chooser/reference/click witness before file transfer. The implementation deliberately bounds individual ownership observations at 500ms and fails closed; the old diagnostic lacks the underlying exception needed to prove a particular failed operation. The passing debug run's evaluated-handle operations completed in tens of milliseconds and the chooser opened normally. This supports current fixture/chooser functionality but does not prove why the earlier run stopped.

Resource pressure is a possible contributor, not an established cause. A separate contemporaneous Windows memory check reported approximately 379MiB free physical RAM, and the owner instructed: "Finish the setup and record the browser test as blocked by low memory". Further actual Brave, lab and focus probes were stopped. Current browser/lab qualification remains blocked by low memory; these two passing synthetic rechecks do not remove that qualification limit.

## Disposition

No runtime proposal or deterministic failing regression is justified by the current observations. Preserve the safe upload ownership/PDF/Review gates and original blocker history. The coordinating agent should record the two passing rechecks and root-cause uncertainty, while keeping full serial baseline/browser qualification and actual lab/focus checks explicitly pending or memory-blocked as applicable. No build/full unit suite, commit, push, deployment or live change was performed for this recheck.
