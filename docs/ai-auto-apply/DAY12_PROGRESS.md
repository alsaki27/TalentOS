# Day 1-2 execution progress

Updated 2026-12-14, Asia/Dhaka. The existing working TalentOS architecture and workflows remain the foundation. Execute focused changes from the saved plan, with source/test evidence and separate commits.

The owner has deferred the resume-upload, Windows browser and CI reliability fixes until after this Day 1-2 work. C0.1's recorded failures remain open; no deployment, pilot, feature activation or full readiness claim follows from this engineering sequence.

| Step | Work | Status |
|---|---|---|
| C0.1 | Current-source baseline | Evidence collected; qualification remains blocked by the deferred failures |
| C0.2 | READY gate coverage, EC-01 through EC-08 | Coverage verified: 169/169; owner-requested opt-in pickup isolation verified separately (34 real-PG regressions) |
| C0.3 | Controls/enrollment/pause evidence | Bounded pause repair and 70 focused checks passed; root combined run green; live audit incomplete |
| C0.4 | Worker-stop reason/AE text map | 60 explanations + pinned inventory; 260 focused checks passed; root combined run green |
| C1.1-C1.4 | Supply and actual lab/profile readiness | Operational evidence and owner/lab access still required |
| C2.1 | Question-loop coverage | Test coverage and gates verified; closed locally with owner-accepted current ATS reason |
| C2.2 | Stop/live-help safety | Pending separate chunk; EC-104 conflict remains open |
| C3.1-C3.2 shadow, C3.5 | Navigator groundwork and approved-answer matching | Pending separate chunks; default-off claim contract missing, shadow zero-action behavior exists; active execution still OD-3 |
| C4.1-C4.2 | Credential capture/reuse and rejected-password handling | Pending separate chunks; retention/rejected-version coverage needs source-backed verification |

Use the preserved source plan for the detailed dependencies and unanswered decisions. A passing scoped test is not proof of real lab access, live switch states, pilot supply or complete Day 1-2 delivery.

Combined root foundation run: 499 passed, zero failed/skipped. Current-source pickup limitation: the owner first chose characterization, then requested a fix if possible. Implement an explicit opt-in preparation-only contract after source verification; existing worker defaults remain. No full Day 1-2 or pilot completion claim.

Owner execution clarification: finish and report one focused chunk at a time. Current chunk is explicit ATS pickup isolation; later Day 1-2 chunks remain pending. See [current-source remaining work](DAY12_REMAINING.md) for the verified evidence map and unanswered choices. No full Day 1-2 completion claim.

Current chunk closed locally: explicit ATS pickup isolation, including canonical transaction races and exact default-SQL compatibility. Final serial unit 2983 passed/402 skipped/zero failed; selected DB/service cases 280+1 passed; worker141 Jest/32 CJS and all production gates passed. See [follow-up evidence](../../talentos-docs/C0.2_PREPARATION_ONLY_PICKUP_2026-12-14.md). Next chunk remains C2.1 question-loop coverage; it has not been started by this closure.

The owner has now started C2.1 separately. Its plan is `_bmad-output/plan-c2-1-question-loop-coverage.md`, OpenSpec change `ai-apply-c21-question-loop`. Actual ATS contact probe safely stops on Email address with missing_required_answers; the saved plan names missing_verified_contact. The owner explicitly chose to preserve and document current behavior. EC-62/63 and the final gates passed; this records the resolved earlier question, not a new runtime change.

C2.1 current evidence: [question-loop verification](../../talentos-docs/C2.1_QUESTION_LOOP_2026-12-14.md). Complete locally; owner explicitly chose to preserve the current ATS reason and document the distinction. C2.2 has not started.
