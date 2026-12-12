# Graph Report - server  (2026-12-11)

## Corpus Check
- 164 files · ~171,200 words

## Summary
- 2159 nodes · 5113 edges · 98 communities (90 shown, 8 thin omitted)
- Extraction: 100% EXTRACTED · 0% INFERRED · 0% AMBIGUOUS · INFERRED: 11 edges (avg confidence: 0.85)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `d9724d99`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- scheduledCandidateLoggingService.ts
- queryOne
- aiApplyRoutingService.ts
- gmailSyncService.ts
- jobAgentService.ts
- candidateActivityService.ts
- candidateAuth.ts
- browserWorkerQueueService.ts
- browserWorkerSubmissionService.ts
- candidateApplicationFactsService.ts
- jobEasyApplyRecheckService.ts
- browserWorkerPrepareService.ts
- resumeDraftBuilderService.ts
- neon.ts
- applicationKeywordsRepository.ts
- employerAccountTicketReviewService.ts
- execute
- jobCeoService.ts
- aiApplyStaffNotifications.ts
- resumeSuggestionService.ts
- applicationAiWorkflowService.ts
- auditBridge.ts
- jobAgentTokenRepository.ts
- processWorkflowStage
- resumeExportService.ts
- jobAgentRunRepository.ts
- applicationsRepository.ts
- applicationPacketBuilderService.ts
- ext_lib_ai_routing_ts
- applicationStatusService.ts
- baseResumeJobSearchKeywordService.ts
- applicationPacketAiService.ts
- aiProvider.ts
- jobsRepository.ts
- jobCeoRecoveryRetryService.ts
- candidateEmailMatcher.ts
- aiApplyQueueProjection.ts
- storageApi.ts
- linkedinSubmissionEmailEvidence.ts
- query
- sourceOfTruthService.ts
- interviewPreparationFiles.ts
- inboxDraftsRoute.ts
- applicationResumeExportsRepository.ts
- resumeWorkflowRecoveryRepository.ts
- resumeEvidenceReleaseService.ts
- jobEnrichmentService.ts
- applicationKeywordService.ts
- profiles.ts
- aiKeyRepository.ts
- employerAccountRecoveryEmailLocator.ts
- jobContentDuplicateGuard.ts
- emailReminderService.ts
- extensionJobMatchService.ts
- browserWorkerEmployerPolicy.ts
- locationTimezoneService.ts
- browserHandoffService.ts
- candidateJobMatcherService.ts
- createJob
- resumeModelCheckpointRepository.ts
- jobCeoStagingRepository.ts
- candidatesRepository.ts
- triggerAiWorkflowForApplication
- aiModelDiscoveryService.ts
- interviewAudioChunks.ts
- studioResumePdf.ts
- emailApprovalPolicy.ts
- jobDuplicateGuard.ts
- approvedResumePdfJobs.ts
- jobAgentConfigRepository.ts
- processMatchmakerBatch
- candidateContractStorage.ts
- resumeSharePointArchiveService.ts
- transitionForRetry
- profilesRepository.ts
- scheduledCandidateLoggingAuth.ts
- readinessService.ts
- candidateCustomActivityService.ts
- submissionRecordService.ts
- candidateSsnCrypto.ts
- faloodAiService.ts
- totp.ts
- interviewStageFields.ts
- applicationResumeQcRepository.ts
- interviewCalendarSync.ts
- authOAuthStateRepository.ts
- approvedResumePdfStorage.ts
- crypto.ts
- jobCaptureStatusService.ts
- submissionRecordAuditService.ts
- applicationUpdateStatement
- approvedResumePdfLink.ts
- applicationInterviewAccess.ts
- TemporaryPdfBucket
- listApplicationQueue
- recordPostInsert
- matchesType

## God Nodes (most connected - your core abstractions)
1. `queryOne()` - 184 edges
2. `execute()` - 159 edges
3. `query()` - 158 edges
4. `BrowserWorkerQueueError` - 57 edges
5. `sql()` - 36 edges
6. `aiApplyEnrollmentSql()` - 32 edges
7. `processWorkflowStage()` - 31 edges
8. `runGmailSync()` - 25 edges
9. `workerHash()` - 23 edges
10. `BrowserWorkerPrepareError` - 22 edges

## Surprising Connections (you probably didn't know these)
- `findCandidateByGoogleSub()` --calls--> `queryOne()`  [EXTRACTED]
  src/server/auth/candidateAuth.ts → src/server/db/neon.ts
- `findCandidateByLoginEmail()` --calls--> `queryOne()`  [EXTRACTED]
  src/server/auth/candidateAuth.ts → src/server/db/neon.ts
- `findCandidateByPortalToken()` --calls--> `queryOne()`  [EXTRACTED]
  src/server/auth/candidateAuth.ts → src/server/db/neon.ts
- `findProposalById()` --calls--> `queryOne()`  [EXTRACTED]
  src/server/repositories/agentConfigProposalRepository.ts → src/server/db/neon.ts
- `findCandidateOptProfile()` --calls--> `queryOne()`  [EXTRACTED]
  src/server/repositories/candidatesRepository.ts → src/server/db/neon.ts

## Import Cycles
- None detected.

## Communities (98 total, 8 thin omitted)

### Community 0 - "scheduledCandidateLoggingService.ts"
Cohesion: 0.05
Nodes (61): approveReviewItem(), bulkApproveByTier(), rejectReviewItem(), requirePendingOrApproved(), retryAiScoring(), ReviewQueueRow, AiTier, CandidatePriority (+53 more)

### Community 1 - "queryOne"
Cohesion: 0.06
Nodes (61): queryOne(), CopilotCoverLetterRow, findCoverLetter(), ACTIVE_BATCH_STATUSES, attachJobCeoRunToBatch(), claimBatchFinalization(), claimLaunchableShards(), completeBatchFinalization() (+53 more)

### Community 2 - "aiApplyRoutingService.ts"
Cohesion: 0.09
Nodes (43): sql(), aiApplyManualTakeoverSql(), aiApplyStateJoins(), aiRunStatusSql(), getAiApplyRun(), easyApplyProjectionSql(), discoverReviewedTicket(), aiApplyEnrollmentSql() (+35 more)

### Community 3 - "gmailSyncService.ts"
Cohesion: 0.06
Nodes (34): GmailAccountRow, listActiveCandidateGmailAccounts(), markGmailAccountError(), recordGmailAccountSyncIssue(), saveEncryptedGmailTokens(), saveGmailWatch(), updateGmailBackfillState(), updateGmailHistoryId() (+26 more)

### Community 4 - "jobAgentService.ts"
Cohesion: 0.06
Nodes (36): getDedupHashes(), getSourceUrlHashes(), insertStagedJobs(), transitionRunStatus(), findJobsByExactMatchKeys(), abortApifyRun(), ACTOR_IDS, ActorSource (+28 more)

### Community 5 - "candidateActivityService.ts"
Cohesion: 0.05
Nodes (21): ACTIVITY_AUDIT_SQL, ACTIVITY_CUSTOM_SQL, ACTIVITY_INTERVIEWS_SQL, ACTIVITY_LOGS_SQL, ACTIVITY_MOCKS_SQL, ACTIVITY_NOTES_SQL, ACTIVITY_OPT_SQL, ACTIVITY_TRAINING_SQL (+13 more)

### Community 6 - "candidateAuth.ts"
Cohesion: 0.07
Nodes (26): CANDIDATE_MFA_PENDING_COOKIE, CANDIDATE_OAUTH_STATE_COOKIE, CANDIDATE_TOKEN_COOKIE, CandidateAccount, createCandidateAuthResponse(), createCandidateAuthResponseAfterMfa(), findCandidateByGoogleSub(), findCandidateById() (+18 more)

### Community 7 - "browserWorkerQueueService.ts"
Cohesion: 0.12
Nodes (42): dispatchPendingAiReset(), BrowserSubmissionPolicy, configuredAtsPreparationPolicies(), configuredBrowserRoutePolicies(), configuredEmployerPolicies(), currentBrowserPolicy(), assertBrowserWorkerQueueEnabled(), BrowserWorkerQueueError (+34 more)

### Community 8 - "browserWorkerSubmissionService.ts"
Cohesion: 0.09
Nodes (35): deliverAiApplyStaffNotices(), buildAppliedApplicationUpdates(), automatedFinalActionEnabled(), parseBrowserPolicy(), pinnedJobUrlSql(), BOUND, BOUND_JOINS, resolveBrowserSubmissionFacts() (+27 more)

### Community 9 - "candidateApplicationFactsService.ts"
Cohesion: 0.09
Nodes (25): noLaterStaffResetSql(), deriveTicketQuestions(), getAiTicketQuestions(), getAiTicketQuestionsForApplications(), isAiRunAnswerSetReady(), ticketQuestions(), asFact(), createApplicationFactDraft() (+17 more)

### Community 10 - "jobEasyApplyRecheckService.ts"
Cohesion: 0.09
Nodes (35): effectivePostingKeySql(), parseApplyRoute(), recordCapturedApplyRoute(), inspectScheduledEasyApplyPosting(), inspectScheduledPostingDom(), accessibleName(), guestApply(), hasText() (+27 more)

### Community 11 - "browserWorkerPrepareService.ts"
Cohesion: 0.12
Nodes (37): findExportById(), readApprovedResumePdf(), allowedKeys(), artifactMetadata(), assertBrowserWorkerPrepareEnabled(), authenticate(), authorizeLivePrepareLease(), BrowserWorkerPrepareError (+29 more)

### Community 12 - "resumeDraftBuilderService.ts"
Cohesion: 0.07
Nodes (31): updateSuggestion(), ApplicationResumeVersionRow, attachResumeVersionToPacket(), createApplicationResumeVersion(), CreateApplicationResumeVersionInput, createOrUpdatePacket(), deleteResumeVersion(), getPacketForApplication() (+23 more)

### Community 13 - "neon.ts"
Cohesion: 0.09
Nodes (30): dbProvider, DbStatus, getDbStatus(), isDatabaseConfigured(), buildTemplate(), buildTemplateMeta(), collectingSql(), fn() (+22 more)

### Community 14 - "applicationKeywordsRepository.ts"
Cohesion: 0.09
Nodes (33): ApplicationKeywordEvidenceStatus, ApplicationKeywordSource, ApplicationKeywordStatus, bulkUpdateApplicationKeywordStatuses(), BulkUpdateInput, deleteApplicationKeyword(), deleteApplicationKeywordsByApplicationId(), updateApplicationKeyword() (+25 more)

### Community 15 - "employerAccountTicketReviewService.ts"
Cohesion: 0.10
Nodes (30): CANDIDATE_LOGIN_SCOPES, candidateGoogleAuthUrl(), candidateGoogleRedirectUri(), exchangeCandidateGoogleCode(), exchangeGoogleCodeForUser(), getGoogleAuthUrl(), getGoogleClientId(), getGoogleClientSecret() (+22 more)

### Community 16 - "execute"
Cohesion: 0.07
Nodes (26): execute(), advanceAeStageAfterAiCompletion(), deleteApplication(), recordAuditEvent(), ChatConversationRow, ChatMessageRow, deleteConversation(), findConversation() (+18 more)

### Community 17 - "jobCeoService.ts"
Cohesion: 0.08
Nodes (16): createRun(), deleteRun(), findEarliestActiveRun(), findRunById(), JobCeoRunRow, JobCeoRunStats, listRuns(), updateRunStatus() (+8 more)

### Community 18 - "aiApplyStaffNotifications.ts"
Cohesion: 0.08
Nodes (22): aiApplyNeedsAttention, aiHandoffEventId, aiRunReasonSql, Enrollment, enrollment(), hasAiApplyEnrollment(), ids(), isAiApplyEnrolled() (+14 more)

### Community 19 - "resumeSuggestionService.ts"
Cohesion: 0.09
Nodes (27): createManySuggestions(), CreateSuggestionInput, deleteSuggestion(), deleteSuggestionsByApplicationId(), SuggestionStats, SuggestionStatus, SuggestionTargetSection, SuggestionTruthStatus (+19 more)

### Community 20 - "applicationAiWorkflowService.ts"
Cohesion: 0.06
Nodes (5): buildAgentContext(), DispatchResult, EvidenceRoute, mapArtifacts(), TriggerWorkflowResult

### Community 21 - "auditBridge.ts"
Cohesion: 0.10
Nodes (31): addTranscript(), AuditAnalyticsSession, AuditAnalyticsWeakness, AuditCalendarEvent, AuditLowScoreStudent, AuditMockSession, AuditMockSessionDetail, AuditReport (+23 more)

### Community 22 - "jobAgentTokenRepository.ts"
Cohesion: 0.10
Nodes (29): attachRunToClaimedShard(), createRun(), updateRunStatus(), activateToken(), consumeTokenReservation(), deactivateToken(), decryptTokenSafe(), encryptTokenSafe() (+21 more)

### Community 23 - "processWorkflowStage"
Cohesion: 0.10
Nodes (25): ArtifactRow, assertWorkflowClaim(), claimNextPendingWorkflow(), closeOrphanedStageRuns(), commitStageResult(), createArtifact(), createStageRun(), listArtifacts() (+17 more)

### Community 24 - "resumeExportService.ts"
Cohesion: 0.09
Nodes (15): createExport(), markExportFailed(), cloneResumeVersion(), findResumeVersionById(), linkedBaseResumeEmail(), buildFileName(), ExportOptions, exportResume() (+7 more)

### Community 25 - "jobAgentRunRepository.ts"
Cohesion: 0.08
Nodes (21): ApprovedBridgeCandidate, ApprovedBridgeRejection, ApprovedBridgeResult, BatchBridgeCandidateRow, BatchBridgeStats, BatchFinalizationClaim, getBatchBridgeStats(), listBatchBridgeCandidates() (+13 more)

### Community 26 - "applicationsRepository.ts"
Cohesion: 0.08
Nodes (18): APPLICATION_QUEUE_EXCLUDED_STAGES, APPLICATION_QUEUE_LIFECYCLE_SQL, APPLICATION_QUEUE_TICKET_SOURCE_SQL, ApplicationEventRow, ApplicationQueueResult, ApplicationQueueStats, ApplicationSourceType, ApplicationUpdateGuard (+10 more)

### Community 27 - "applicationPacketBuilderService.ts"
Cohesion: 0.11
Nodes (25): ApplicationPacketRow, createPacket(), CreatePacketInput, findPacketByApplicationId(), ListPacketsQuery, markPacketApproved(), markPacketSent(), PacketStatus (+17 more)

### Community 28 - "ext_lib_ai_routing_ts"
Cohesion: 0.10
Nodes (15): AgentConfigProposalRow, createProposal(), findProposalById(), listProposals(), setProposalStatus(), supersedePendingFor(), applyCorrectionReview(), FillCorrectionInput (+7 more)

### Community 29 - "applicationStatusService.ts"
Cohesion: 0.09
Nodes (20): ApplicationStatusChangeInput, ApplicationStatusChangeResult, changeApplicationStatus(), EmailStageTarget, emailStageTarget(), KNOWN_STAGE_TARGETS, shouldAcceptEmailStage(), StatusActorType (+12 more)

### Community 30 - "baseResumeJobSearchKeywordService.ts"
Cohesion: 0.14
Nodes (24): AgentKeyword, AgentOutput, asKeywordStates(), BASE_RESUME_KEYWORD_AGENT_ID, BASE_RESUME_KEYWORD_RESPONSE_SCHEMA, cleanText(), decodeLooseJsonString(), generateAllActiveBaseResumeJobSearchProfiles() (+16 more)

### Community 31 - "applicationPacketAiService.ts"
Cohesion: 0.15
Nodes (25): ApplicationKeywordRow, getApplicationKeywordsGroupedByCategory(), listApplicationKeywords(), ApplicationResumeSuggestionRow, listSuggestionsByApplication(), findApplicationById(), findCandidateById(), buildCoverLetterPrompt() (+17 more)

### Community 32 - "aiProvider.ts"
Cohesion: 0.11
Nodes (12): isKeyCoolingDown(), listEnabledAiKeys(), recordAiKeyFailure(), recordAiKeySuccess(), ActiveProvider, buildOpenCodeHeaders(), buildProviderFromDbKey(), createOpenCodeMessagesProvider() (+4 more)

### Community 33 - "jobsRepository.ts"
Cohesion: 0.09
Nodes (20): CreateJobInput, CreateJobOutcome, deleteJob(), DuplicateCheckInput, DuplicateCheckResult, findJobByExternalIdAndSource(), findJobsBySourceUrls(), findJobsBySourceUrlWithId() (+12 more)

### Community 34 - "jobCeoRecoveryRetryService.ts"
Cohesion: 0.12
Nodes (17): backgroundDispatch(), claimRecoveryRetryBatch(), findStagedById(), processRecoveryRetryBatch(), worker(), RECOVERY_RETRY_BACKOFF_HOURS, RECOVERY_RETRY_BATCH_SIZE, RECOVERY_RETRY_ELIGIBLE_WINDOW_DAYS (+9 more)

### Community 35 - "candidateEmailMatcher.ts"
Cohesion: 0.12
Nodes (15): getAccountMailBackfill(), saveAccountMailBackfill(), saveAccountMailMetadata(), CandidateMatchInput, CandidateMatchMethod, CandidateMatchResult, domainOf(), listCandidateNames() (+7 more)

### Community 36 - "aiApplyQueueProjection.ts"
Cohesion: 0.11
Nodes (16): actionSql, aiApplyJobSourceSql, aiApplyQueueFilterSql(), searchSql(), aiApplyDetails, aiApplyDetailsJoins, aiApplyHasAssignedActivity, aiApplyHistoryVisible (+8 more)

### Community 37 - "storageApi.ts"
Cohesion: 0.21
Nodes (22): downloadCandidateContract(), deleteFile(), deleteStorageFile(), downloadFile(), downloadPrivateCandidateContract(), getCandidateContractsBucket(), getPublicUrl(), getR2Host() (+14 more)

### Community 38 - "linkedinSubmissionEmailEvidence.ts"
Cohesion: 0.19
Nodes (20): getDecryptedGmailAccount(), listActiveSharedGmailAccount(), locateEmployerAccountRecoveryEmail(), ensureFreshAccessToken(), registerGmailWatches(), confirmedJob(), createLinkedInSubmissionEmailFinder(), Header (+12 more)

### Community 39 - "query"
Cohesion: 0.11
Nodes (17): query(), listAllApplicationsWithStatus(), listApplicationEvents(), listApplicationQueueCandidates(), listApplicationsForCandidate(), listApplicationsForTool(), listApplicationsSince(), listOverdueApplications() (+9 more)

### Community 40 - "sourceOfTruthService.ts"
Cohesion: 0.23
Nodes (13): findSoTByCandidateId(), PendingSkill, SoTRow, updateConfirmedSkills(), updatePendingSkills(), upsertSoT(), addManualSkill(), autoAcceptHighConfidenceSkills() (+5 more)

### Community 41 - "interviewPreparationFiles.ts"
Cohesion: 0.14
Nodes (12): Actor, AUDIO_TYPES, DOCUMENT_TYPES, downloadInterviewPreparation(), error(), listInterviewPreparationFiles(), prepareFile(), savePreparationFile() (+4 more)

### Community 42 - "inboxDraftsRoute.ts"
Cohesion: 0.16
Nodes (12): getAiKeyWithDecryptedKey(), decryptSecret(), encryptSecret(), getKey(), isEncryptionAvailable(), DELETE(), dynamic, GET() (+4 more)

### Community 43 - "applicationResumeExportsRepository.ts"
Cohesion: 0.16
Nodes (14): ApplicationResumeExportRow, CreateExportInput, deleteExportRecord(), ExportStatus, ExportType, listExportsByResumeVersion(), markExportDeleted(), ApprovedStudioSnapshot (+6 more)

### Community 44 - "resumeWorkflowRecoveryRepository.ts"
Cohesion: 0.12
Nodes (12): activateRoutingState(), AiRuntimeConfig, DEFAULTS, getAiRuntimeConfig(), resumePipelineSettings(), claimWorkflowById(), recoverResumeWorkflows(), setStageDeadline() (+4 more)

### Community 45 - "resumeEvidenceReleaseService.ts"
Cohesion: 0.21
Nodes (16): approvedPdfArchiveSql(), ApplicationRow, UpdateApplicationInput, PublishPdf, publishStagedResumePdf(), approveEvidenceResumeForApplication(), evidenceResumeExportIsAllowed(), findResumeApprovalDetails() (+8 more)

### Community 46 - "jobEnrichmentService.ts"
Cohesion: 0.16
Nodes (10): AgentConfigRow, findAgentConfigByAutomationId(), updateAgentConfig(), countJobsNeedingEnrichment(), EnrichmentCandidate, findJobsNeedingEnrichment(), recordEnrichmentAttempt(), callEnricher() (+2 more)

### Community 47 - "applicationKeywordService.ts"
Cohesion: 0.17
Nodes (13): ApplicationKeywordCategory, ApplicationKeywordImportance, deduplicateKeywords(), normalizeKeyword(), UpsertApplicationKeywordInput, upsertApplicationKeywords(), findJobById(), analyzeJDWithAI() (+5 more)

### Community 48 - "profiles.ts"
Cohesion: 0.12
Nodes (4): AuthProfileRow, createAuditLog(), createFirstAdminProfile(), SessionUser

### Community 49 - "aiKeyRepository.ts"
Cohesion: 0.16
Nodes (16): AiApiKeyMetadata, AiApiKeyRow, AiKeyStatus, AiProvider, ApiStyle, createAiKey(), CreateAiKeyInput, disableAiKey() (+8 more)

### Community 50 - "employerAccountRecoveryEmailLocator.ts"
Cohesion: 0.19
Nodes (14): authenticated(), DbScope, domainMatches(), email(), Header, matchRecoveryEmail(), MetadataMessage, one() (+6 more)

### Community 51 - "jobContentDuplicateGuard.ts"
Cohesion: 0.17
Nodes (11): checkContentDuplicate(), checkContentDuplicatesBatch(), checkTitleLocationFallback(), CONTENT_DUPLICATE_CHECK_WINDOW_DAYS, CONTENT_IDENTITY_MATCH_SCORE, ContentDuplicateCandidate, ContentDuplicateCheckResult, ContentDuplicateMatch (+3 more)

### Community 52 - "emailReminderService.ts"
Cohesion: 0.18
Nodes (12): DigestSnapshot, escapeHtml(), formatTime(), renderEmailReminderDigest(), section(), renderItems(), CandidateEmailActivity, EMAIL_REMINDER_CATEGORIES (+4 more)

### Community 53 - "extensionJobMatchService.ts"
Cohesion: 0.17
Nodes (10): CandidateResumeRow, ExtensionCandidateOption, ExtensionCandidateResumeOptions, ExtensionResumeOption, getExtensionCandidateResumeOptions(), listExtensionCandidates(), profileTerms(), resumeText() (+2 more)

### Community 54 - "browserWorkerEmployerPolicy.ts"
Cohesion: 0.16
Nodes (12): AtsPortal, atsPortalMatchesOrigin(), AtsPreparationPolicy, AtsPreparationSite, employerBrowserOrigin(), EmployerBrowserPolicy, exactAtsJobUrl(), labels (+4 more)

### Community 55 - "locationTimezoneService.ts"
Cohesion: 0.18
Nodes (8): locationTimezoneGzip, locationTimezoneMetadata, candidateTimezoneForSave(), GeographicIndex, geographicIndex(), key(), resolveLocationTimezone(), unknown()

### Community 56 - "browserHandoffService.ts"
Cohesion: 0.31
Nodes (14): AeAction, aeHandoffAction(), bodyObject(), enabled(), expireHandoffs(), listAeAssist(), Phase, pollBrowserHandoff() (+6 more)

### Community 57 - "candidateJobMatcherService.ts"
Cohesion: 0.20
Nodes (10): approveCandidateJobMatch(), CandidateJobMatcherMode, dhakaDate(), keywordSets(), KeywordState, RecentJobRow, resolveDefaultApplicationEngineer(), resumeText() (+2 more)

### Community 58 - "createJob"
Cohesion: 0.22
Nodes (13): applyContentDuplicateResult(), contentCandidate(), createJob(), createJobFromParsedJD(), createJobs(), describeContentDuplicateReason(), getJsonbColumns(), identityInputs() (+5 more)

### Community 59 - "resumeModelCheckpointRepository.ts"
Cohesion: 0.19
Nodes (5): draftHash(), DraftInput, findCompletedResumeModelCheckpoint(), ResumeModelCheckpointError, withResumeModelCheckpoint()

### Community 60 - "jobCeoStagingRepository.ts"
Cohesion: 0.17
Nodes (7): computeJobDedupSignature(), countByStage(), insertStaged(), listRecoveryQueue(), listStagedByRun(), removeDedupSignatures(), StagedJobRow

### Community 61 - "candidatesRepository.ts"
Cohesion: 0.18
Nodes (7): isMissingPostgresColumn(), CANDIDATE_CITIZENSHIP_SQL_COLUMNS, CANDIDATE_IS_CITIZEN_SQL, CandidateRow, findCandidateOptProfile(), isMissingCitizenshipColumn(), listCandidates()

### Community 62 - "triggerAiWorkflowForApplication"
Cohesion: 0.23
Nodes (13): listAgentConfigs(), createWorkflow(), findActiveWorkflowByApplicationId(), revertAeStageForPipelineRestart(), upsertTargetJobByCandidateAndJob(), checkWorkflowRetryBlocked(), jobDescriptionForTargetJob(), materializeFromBaseResume() (+5 more)

### Community 63 - "aiModelDiscoveryService.ts"
Cohesion: 0.24
Nodes (7): AuditEventInput, recordAuditEvent(), updateAiKeyModels(), DiscoveredModel, discoverModelsForKey(), parseModelList(), sanitizeError()

### Community 64 - "interviewAudioChunks.ts"
Cohesion: 0.27
Nodes (8): error(), openSession(), readFragment(), receiveAudioChunk(), Session, sessionKey(), startAudioUpload(), PreparationUpload

### Community 65 - "studioResumePdf.ts"
Cohesion: 0.24
Nodes (6): prepareSavedApprovalPdf(), getStudioApprovalPdf(), openStudioPdfCache(), renderStudioResumePdf(), StudioPdf, StudioResumeLayoutError

### Community 66 - "emailApprovalPolicy.ts"
Cohesion: 0.20
Nodes (5): ApprovalPolicy, EmailTriagePolicy, loadEmailTriagePolicy(), normalizeMinimumScore(), StatusWriteAction

### Community 67 - "jobDuplicateGuard.ts"
Cohesion: 0.24
Nodes (7): candidateUrls(), checkIdentityOverlap(), checkJobDuplicate(), checkJobDuplicatesBatch(), DuplicateCheckResult, JobDuplicateCandidate, JobDuplicateMatch

### Community 68 - "approvedResumePdfJobs.ts"
Cohesion: 0.36
Nodes (10): resumePdfJobsAvailable(), ArchiveJob, archiveOneApprovedResumePdf(), kickSavedResumePdfRefresh(), RefreshJob, refreshOneApprovedResumePdf(), removeUnpublishedTemporaryPdfs(), retryAfter() (+2 more)

### Community 69 - "jobAgentConfigRepository.ts"
Cohesion: 0.20
Nodes (7): CreateJobAgentConfigInput, deleteConfig(), getDefaultConfig(), JobAgentConfigMetadata, JobAgentConfigRow, listConfigs(), UpdateJobAgentConfigInput

### Community 70 - "processMatchmakerBatch"
Cohesion: 0.33
Nodes (10): bumpRunCounts(), claimNextStagedBatch(), removeDedupSignature(), updateStaged(), callAgent(), parseYearsExperience(), processDeepFetchBatch(), processMatchmakerBatch() (+2 more)

### Community 71 - "candidateContractStorage.ts"
Cohesion: 0.24
Nodes (4): contractSharePointFolder(), deleteCandidateContract(), uploadCandidateContract(), deletePrivateCandidateContract()

### Community 72 - "resumeSharePointArchiveService.ts"
Cohesion: 0.27
Nodes (6): archiveResumeToSharePoint(), lookup(), ArchiveResumeToSharePointParams, ArchiveResumeToSharePointResult, resumePathInput(), uploadVerifiedResumeArchive()

### Community 73 - "transitionForRetry"
Cohesion: 0.24
Nodes (10): findWorkflowById(), manualResumeTransition(), cancelWorkflow(), loadRoutingStateRoutes(), refreshWorkflowRoutingSnapshot(), rerunFromStage(), restartWorkflow(), retryWorkflow() (+2 more)

### Community 74 - "profilesRepository.ts"
Cohesion: 0.20
Nodes (8): findProfileByEmail(), findProfileByUserId(), findProfilePasswordHash(), listActiveProfiles(), listAllProfiles(), listProfilesByUserIds(), ProfileRow, updatePasswordHash()

### Community 75 - "scheduledCandidateLoggingAuth.ts"
Cohesion: 0.29
Nodes (8): createScheduledLoggingSession(), derivePasswordHash(), fromBase64(), hasScheduledLoggingSession(), randomToken(), revokeScheduledLoggingSession(), SCHEDULED_LOGGING_COOKIE, toBase64()

### Community 76 - "readinessService.ts"
Cohesion: 0.29
Nodes (8): computeReadinessScore(), DEFAULT_THRESHOLD, normalize(), normForPhrase(), phraseExists(), ReadinessInput, ReadinessOutput, tokenize()

### Community 78 - "submissionRecordService.ts"
Cohesion: 0.22
Nodes (4): listCandidateSubmissionRecords(), listRecordingCandidates(), RECORDABLE_CANDIDATE_SQL, saveSubmissionRecords()

### Community 79 - "candidateSsnCrypto.ts"
Cohesion: 0.42
Nodes (7): decodeBase64(), decryptCandidateSsnLast4(), encodeBase64(), encryptCandidateSsnLast4(), getEncryptionKeyBytes(), importEncryptionKey(), toArrayBuffer()

### Community 80 - "faloodAiService.ts"
Cohesion: 0.44
Nodes (8): buildCandidateContext(), categorizeSkillsIntoCategories(), extractSkillsFromJobDescription(), FaloodSuggestion, getFaloodSuggestions(), parseSuggestionsResponse(), safeJsonParse(), stripFences()

### Community 81 - "totp.ts"
Cohesion: 0.39
Nodes (6): constantTimeEqual(), createTotpSecret(), decodeBase32(), encodeBase32(), generateCode(), verifyTotp()

### Community 83 - "applicationResumeQcRepository.ts"
Cohesion: 0.25
Nodes (4): getApplicationResumeQcDetails(), RESUME_QC_STATUSES, ResumeQcActor, ResumeQcStatus

### Community 85 - "authOAuthStateRepository.ts"
Cohesion: 0.38
Nodes (5): AuthOAuthFlow, consumeAuthOAuthState(), ConsumedAuthOAuthState, createAuthOAuthState(), sha256()

### Community 86 - "approvedResumePdfStorage.ts"
Cohesion: 0.57
Nodes (6): listTemporaryResumePdfs(), readTemporaryResumePdf(), saveTemporaryResumePdf(), StagedResumePdfMissingError, stagedResumePdfWritesEnabled(), stagingBucket()

### Community 87 - "crypto.ts"
Cohesion: 0.47
Nodes (5): decodeBase64(), encodeBase64(), hashPassword(), PasswordHash, verifyPassword()

### Community 90 - "applicationUpdateStatement"
Cohesion: 0.47
Nodes (6): manualApplyBlocked(), manualApplyBlockedFor(), ApplicationStageChangedError, applicationUpdateStatement(), assertManualApplyAvailable(), updateApplication()

### Community 91 - "approvedResumePdfLink.ts"
Cohesion: 0.60
Nodes (5): encoder, linkKey(), message(), signApprovedResumePdfLink(), verifyApprovedResumePdfLink()

### Community 94 - "listApplicationQueue"
Cohesion: 0.50
Nodes (3): listApplicationQueue(), qualificationFitScoreBandPredicate(), qualificationFitScoreFilterValueSql()

### Community 95 - "recordPostInsert"
Cohesion: 0.67
Nodes (3): recordPostInsert(), recordDuplicateForReview(), recordJobIdentities()

### Community 96 - "matchesType"
Cohesion: 1.00
Nodes (3): matchesType(), ascii(), startsWith()

## Knowledge Gaps
- **8 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `queryOne()` connect `queryOne` to `scheduledCandidateLoggingService.ts`, `aiApplyRoutingService.ts`, `gmailSyncService.ts`, `candidateActivityService.ts`, `candidateAuth.ts`, `browserWorkerQueueService.ts`, `browserWorkerSubmissionService.ts`, `candidateApplicationFactsService.ts`, `jobEasyApplyRecheckService.ts`, `browserWorkerPrepareService.ts`, `resumeDraftBuilderService.ts`, `neon.ts`, `applicationKeywordsRepository.ts`, `employerAccountTicketReviewService.ts`, `execute`, `jobCeoService.ts`, `aiApplyStaffNotifications.ts`, `resumeSuggestionService.ts`, `applicationAiWorkflowService.ts`, `jobAgentTokenRepository.ts`, `processWorkflowStage`, `resumeExportService.ts`, `jobAgentRunRepository.ts`, `applicationsRepository.ts`, `applicationPacketBuilderService.ts`, `ext_lib_ai_routing_ts`, `applicationStatusService.ts`, `baseResumeJobSearchKeywordService.ts`, `applicationPacketAiService.ts`, `jobsRepository.ts`, `jobCeoRecoveryRetryService.ts`, `candidateEmailMatcher.ts`, `aiApplyQueueProjection.ts`, `linkedinSubmissionEmailEvidence.ts`, `query`, `sourceOfTruthService.ts`, `interviewPreparationFiles.ts`, `inboxDraftsRoute.ts`, `applicationResumeExportsRepository.ts`, `resumeWorkflowRecoveryRepository.ts`, `resumeEvidenceReleaseService.ts`, `jobEnrichmentService.ts`, `profiles.ts`, `aiKeyRepository.ts`, `employerAccountRecoveryEmailLocator.ts`, `emailReminderService.ts`, `extensionJobMatchService.ts`, `browserHandoffService.ts`, `candidateJobMatcherService.ts`, `resumeModelCheckpointRepository.ts`, `jobCeoStagingRepository.ts`, `candidatesRepository.ts`, `triggerAiWorkflowForApplication`, `jobDuplicateGuard.ts`, `approvedResumePdfJobs.ts`, `jobAgentConfigRepository.ts`, `resumeSharePointArchiveService.ts`, `transitionForRetry`, `profilesRepository.ts`, `scheduledCandidateLoggingAuth.ts`, `candidateCustomActivityService.ts`, `submissionRecordService.ts`, `applicationResumeQcRepository.ts`, `authOAuthStateRepository.ts`, `jobCaptureStatusService.ts`, `applicationUpdateStatement`, `applicationInterviewAccess.ts`, `listApplicationQueue`?**
  _High betweenness centrality (0.259) - this node is a cross-community bridge._
- **Should `scheduledCandidateLoggingService.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.053554040895813046 - nodes in this community are weakly interconnected._
- **Why does `query()` connect `query` to `scheduledCandidateLoggingService.ts`, `queryOne`, `aiApplyRoutingService.ts`, `gmailSyncService.ts`, `jobAgentService.ts`, `candidateActivityService.ts`, `candidateAuth.ts`, `browserWorkerQueueService.ts`, `browserWorkerSubmissionService.ts`, `candidateApplicationFactsService.ts`, `browserWorkerPrepareService.ts`, `resumeDraftBuilderService.ts`, `neon.ts`, `applicationKeywordsRepository.ts`, `employerAccountTicketReviewService.ts`, `execute`, `jobCeoService.ts`, `aiApplyStaffNotifications.ts`, `resumeSuggestionService.ts`, `applicationAiWorkflowService.ts`, `jobAgentTokenRepository.ts`, `processWorkflowStage`, `resumeExportService.ts`, `jobAgentRunRepository.ts`, `applicationsRepository.ts`, `applicationPacketBuilderService.ts`, `ext_lib_ai_routing_ts`, `applicationStatusService.ts`, `baseResumeJobSearchKeywordService.ts`, `jobsRepository.ts`, `jobCeoRecoveryRetryService.ts`, `candidateEmailMatcher.ts`, `sourceOfTruthService.ts`, `interviewPreparationFiles.ts`, `inboxDraftsRoute.ts`, `applicationResumeExportsRepository.ts`, `resumeWorkflowRecoveryRepository.ts`, `jobEnrichmentService.ts`, `aiKeyRepository.ts`, `jobContentDuplicateGuard.ts`, `emailReminderService.ts`, `extensionJobMatchService.ts`, `browserHandoffService.ts`, `candidateJobMatcherService.ts`, `createJob`, `jobCeoStagingRepository.ts`, `candidatesRepository.ts`, `triggerAiWorkflowForApplication`, `jobDuplicateGuard.ts`, `approvedResumePdfJobs.ts`, `jobAgentConfigRepository.ts`, `processMatchmakerBatch`, `resumeSharePointArchiveService.ts`, `transitionForRetry`, `profilesRepository.ts`, `submissionRecordService.ts`, `faloodAiService.ts`, `applicationResumeQcRepository.ts`, `submissionRecordAuditService.ts`, `listApplicationQueue`?**
  _High betweenness centrality (0.203) - this node is a cross-community bridge._
- **Should `queryOne` be split into smaller, more focused modules?**
  _Cohesion score 0.0590990990990991 - nodes in this community are weakly interconnected._
- **Why does `execute()` connect `execute` to `scheduledCandidateLoggingService.ts`, `queryOne`, `gmailSyncService.ts`, `jobAgentService.ts`, `candidateAuth.ts`, `resumeDraftBuilderService.ts`, `neon.ts`, `applicationKeywordsRepository.ts`, `jobCeoService.ts`, `resumeSuggestionService.ts`, `applicationAiWorkflowService.ts`, `jobAgentTokenRepository.ts`, `processWorkflowStage`, `resumeExportService.ts`, `jobAgentRunRepository.ts`, `applicationsRepository.ts`, `applicationPacketBuilderService.ts`, `ext_lib_ai_routing_ts`, `applicationStatusService.ts`, `applicationPacketAiService.ts`, `aiProvider.ts`, `jobsRepository.ts`, `candidateEmailMatcher.ts`, `query`, `sourceOfTruthService.ts`, `inboxDraftsRoute.ts`, `applicationResumeExportsRepository.ts`, `resumeWorkflowRecoveryRepository.ts`, `jobEnrichmentService.ts`, `profiles.ts`, `aiKeyRepository.ts`, `jobContentDuplicateGuard.ts`, `resumeModelCheckpointRepository.ts`, `jobCeoStagingRepository.ts`, `triggerAiWorkflowForApplication`, `aiModelDiscoveryService.ts`, `jobDuplicateGuard.ts`, `approvedResumePdfJobs.ts`, `jobAgentConfigRepository.ts`, `processMatchmakerBatch`, `transitionForRetry`, `profilesRepository.ts`, `recordPostInsert`?**
  _High betweenness centrality (0.101) - this node is a cross-community bridge._
- **Should `aiApplyRoutingService.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.09023569023569024 - nodes in this community are weakly interconnected._
- **Should `gmailSyncService.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.06079664570230608 - nodes in this community are weakly interconnected._
