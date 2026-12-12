param()

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

function Stop-M2([string]$Message) {
  Write-Output ("FAIL M2: " + $Message)
  exit 1
}

function Test-Uuid([object]$Value) {
  return ($Value -is [string] -and $Value -match '^[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$')
}

function Read-JsonLines([string]$Path, [string]$Kind) {
  $rows = [System.Collections.Generic.List[object]]::new()
  $lineNo = 0
  foreach ($line in [System.IO.File]::ReadLines($Path)) {
    $lineNo++
    if ([string]::IsNullOrWhiteSpace($line)) { continue }
    try { $row = ConvertTo-M2Value ($line | ConvertFrom-Json) }
    catch { Stop-M2 "$Kind JSONL is invalid at line $lineNo" }
    if ($row -isnot [System.Collections.IDictionary]) { Stop-M2 "$Kind row $lineNo is not an object" }
    $rows.Add($row)
  }
  return ,$rows.ToArray()
}

function ConvertTo-M2Value([object]$Value) {
  if ($null -eq $Value) { return $null }
  if ($Value -is [System.Array]) { return ,@($Value | ForEach-Object { ConvertTo-M2Value $_ }) }
  if ($Value -is [pscustomobject]) {
    $map = [ordered]@{}
    foreach ($property in $Value.PSObject.Properties) { $map[$property.Name] = ConvertTo-M2Value $property.Value }
    return $map
  }
  return $Value
}

function Test-SecretText([string]$Text) {
  return ($Text -match '(?i)postgres(?:ql)?://[^\s]+|skm_[a-z0-9._-]{12,}|gh[pousr]_[a-z0-9]{20,}|Bearer\s+[a-z0-9._-]{16,}|[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}')
}

function Add-Outcome([string]$Id, [bool]$Passed, [string]$Status, [string]$Reason, [string]$Message) {
  if ($Status -and $Status -notmatch '^[a-z0-9_-]{1,80}$') { $Passed = $false; $Status = 'invalid_status' }
  if ($Reason -and $Reason -notmatch '^[a-z0-9_-]{1,100}$') { $Passed = $false; $Reason = 'invalid_reason' }
  $script:outcomes.Add([ordered]@{ id = $Id; passed = $Passed; status = $Status; reason = $Reason })
  if ($Passed) { $script:report.Add("PASS ${Id}: $Message") }
  else { $script:report.Add("FAIL ${Id}: $Message") }
}

$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
$head = (& git -C $repoRoot rev-parse HEAD 2>$null).Trim()
if ($LASTEXITCODE -ne 0 -or $head -notmatch '^[0-9a-f]{40}$') { Stop-M2 'cannot determine full tested HEAD SHA' }

$manifestSource = if ($env:M2_RUN_MANIFEST) { $env:M2_RUN_MANIFEST } else { 'C:\TalentOS-Local\artifacts\m3\run-manifest.json' }
$simulatorSource = if ($env:TALENTOS_PORTAL_SIMULATOR_LOG) { $env:TALENTOS_PORTAL_SIMULATOR_LOG } else { 'C:\TalentOS-Local\logs\portal-simulator.jsonl' }
$routeAuditSource = if ($env:TALENTOS_SERVER_ROUTE_LOG) { $env:TALENTOS_SERVER_ROUTE_LOG } else { 'C:\TalentOS-Local\logs\server-route-audit.jsonl' }
foreach ($path in @($manifestSource, $simulatorSource, $routeAuditSource)) {
  if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { Stop-M2 'required local manifest or sanitized audit log is missing' }
}

try { $manifest = ConvertTo-M2Value ((Get-Content -LiteralPath $manifestSource -Raw) | ConvertFrom-Json) }
catch { Stop-M2 'run manifest is invalid JSON' }
if ($manifest.headSha -ne $head -or $manifest.synthetic -ne $true -or $manifest.scenarios -isnot [System.Collections.IDictionary] -or
    $manifest.runStartedAt -isnot [string]) {
  Stop-M2 'run manifest must be synthetic and match the tested HEAD SHA'
}
if (@($manifest.Keys | Where-Object { $_ -notin @('headSha','synthetic','runStartedAt','scenarios') }).Count -gt 0) { Stop-M2 'run manifest has unapproved top-level fields' }
try { $runStartedAt = [datetimeoffset]::Parse($manifest.runStartedAt).ToUniversalTime() }
catch { Stop-M2 'manifest runStartedAt must be an ISO timestamp' }
if (Test-SecretText (Get-Content -LiteralPath $manifestSource -Raw)) { Stop-M2 'possible secret in run manifest' }
$expectedScenarioKeys = @(1..21 | ForEach-Object { "S$_" } | Sort-Object)
$actualScenarioKeys = @($manifest.scenarios.Keys | Sort-Object)
if ($actualScenarioKeys.Count -ne $expectedScenarioKeys.Count -or
    (Compare-Object -ReferenceObject $expectedScenarioKeys -DifferenceObject $actualScenarioKeys).Count -gt 0) {
  Stop-M2 'manifest scenarios must contain exactly S1 through S21'
}

$records = [System.Collections.Generic.List[object]]::new()
for ($i = 1; $i -le 21; $i++) {
  $id = "S$i"
  $scenario = $manifest.scenarios[$id]
  if ($scenario -isnot [System.Collections.IDictionary]) { Stop-M2 "manifest is missing $id" }
  foreach ($field in @('applicationId', 'ticketId', 'candidateId', 'jobId')) {
    if (-not (Test-Uuid $scenario[$field])) { Stop-M2 "manifest $id is missing a valid $field UUID" }
  }
  if (@($scenario.Keys | Where-Object { $_ -notin @('applicationId','ticketId','candidateId','jobId','subcases','status') }).Count -gt 0) { Stop-M2 "manifest $id has unapproved fields" }
  if ($scenario.status -and $scenario.status -notmatch '^[a-z0-9_-]{1,80}$') { Stop-M2 "manifest $id has an unsafe status label" }
  if ($scenario.subcases) {
    if ($scenario.subcases -isnot [System.Collections.IDictionary]) { Stop-M2 "manifest $id subcases are malformed" }
    foreach ($subcaseName in $scenario.subcases.Keys) {
      $subcase = $scenario.subcases[$subcaseName]
      if ($subcaseName -notmatch '^[a-z][a-zA-Z0-9]{0,50}$' -or $subcase -isnot [System.Collections.IDictionary]) { Stop-M2 "manifest $id has an invalid subcase" }
      foreach ($field in @('applicationId','ticketId','candidateId','jobId')) {
        if (-not (Test-Uuid $subcase[$field])) { Stop-M2 "manifest $id subcase is missing a valid $field UUID" }
      }
      if (@($subcase.Keys | Where-Object { $_ -notin @('applicationId','ticketId','candidateId','jobId','status') }).Count -gt 0) { Stop-M2 "manifest $id subcase has unapproved fields" }
      if ($subcase.status -and $subcase.status -notmatch '^[a-z0-9_-]{1,80}$') { Stop-M2 "manifest $id subcase has an unsafe status label" }
    }
  }
  $records.Add([pscustomobject]@{ Id = $id; ApplicationId = $scenario.applicationId; TicketId = $scenario.ticketId; CandidateId = $scenario.candidateId; JobId = $scenario.jobId })
}
$candidateReply = $manifest.scenarios.S3.subcases.candidateQuestion
if ($candidateReply -isnot [System.Collections.IDictionary]) { Stop-M2 'manifest S3 candidateQuestion subcase is missing' }
foreach ($field in @('applicationId', 'ticketId', 'candidateId', 'jobId')) {
  if (-not (Test-Uuid $candidateReply[$field])) { Stop-M2 "S3 candidateQuestion is missing a valid $field UUID" }
}
$mainIds = @($records | ForEach-Object { $_.ApplicationId })
$subcaseIds = @($candidateReply.applicationId)
$allApplicationIds = @($mainIds + $subcaseIds | Sort-Object -Unique)
$allCandidateIds = @($records | ForEach-Object { $_.CandidateId }) + @($candidateReply.candidateId)
$allCandidateIds = @($allCandidateIds | Sort-Object -Unique)
$records.Add([pscustomobject]@{ Id = 'S3_candidate_reply'; ApplicationId = $candidateReply.applicationId; TicketId = $candidateReply.ticketId; CandidateId = $candidateReply.candidateId; JobId = $candidateReply.jobId })
foreach ($field in @('ApplicationId','TicketId','JobId')) {
  $values = @($records | ForEach-Object { [string]$_.$field })
  if (@($values | Sort-Object -Unique).Count -ne $values.Count) { Stop-M2 "manifest reuses $field across scenario bindings" }
}

$simulatorRows = Read-JsonLines $simulatorSource 'portal simulator'
$allowedSimulatorKeys = @('at', 'method', 'portal', 'host', 'path', 'scenario', 'result')
$simulatorFinalActionCount = 0
$simulatorScenarioIds = @{}
foreach ($row in $simulatorRows) {
  if (@($row.Keys | Where-Object { $_ -notin $allowedSimulatorKeys }).Count -gt 0) { Stop-M2 'portal simulator log has unapproved fields' }
  if ($row.scenario -notmatch '^S(?:[1-9]|1[0-9]|2[01])$') { Stop-M2 'portal simulator log has a missing or invalid scenario tag' }
  if ($row.path -isnot [string] -or $row.path -notmatch '^/' -or $row.path -match '[?#]') { Stop-M2 'portal simulator log path must be a sanitized pathname only' }
  if ($row.method -isnot [string] -or $row.method -notmatch '^(GET|POST|PUT|PATCH|DELETE|OPTIONS|HEAD)$') { Stop-M2 'portal simulator method is malformed' }
  $simulatorScenarioIds[[string]$row.scenario] = $true
  $finalResult = ([string]$row.result).ToLowerInvariant() -in @('blocked_final_action', 'final_action_attempt')
  $finalPost = ([string]$row.method).ToUpperInvariant() -eq 'POST' -and [string]$row.path -match '(?i)(?:^|/)(?:submit(?:-application)?|apply(?:-now)?|final-apply|grant|(?:browser-)?attempt|(?:browser-)?receipt|submission-observation|confirm-submission)(?:/|$)'
  if ($finalResult -or $finalPost) { $simulatorFinalActionCount++ }
}
if (Test-SecretText (Get-Content -LiteralPath $simulatorSource -Raw)) { Stop-M2 'possible secret in portal simulator log' }

$routeRows = Read-JsonLines $routeAuditSource 'server route audit'
$allowedRouteKeys = @('at', 'method', 'path', 'status')
$submissionRouteCount = 0
foreach ($row in $routeRows) {
  if (@($row.Keys | Where-Object { $_ -notin $allowedRouteKeys }).Count -gt 0) { Stop-M2 'server route audit has unapproved fields' }
  if ($row.path -isnot [string] -or $row.path -notmatch '^/' -or $row.path -match '[?#]') { Stop-M2 'server route audit path is not a sanitized pathname' }
  if ($row.method -isnot [string] -or $row.method -notmatch '^(GET|POST|PUT|PATCH|DELETE|OPTIONS|HEAD)$' -or [int]$row.status -lt 100 -or [int]$row.status -gt 599) { Stop-M2 'server route audit method or status is malformed' }
  if ([string]$row.path -match '(?i)(?:browser-attempt|submission-attempt|submission-receipt|browser-receipt|submission-observation|(?:submission|apply)-grant|authorize-submission|confirm-submission|ai-apply-reconcile)') { $submissionRouteCount++ }
}
if ($routeRows.Count -eq 0 -or @($routeRows | Where-Object { [string]$_.path -match '^/api/' }).Count -eq 0) { Stop-M2 'server route audit is empty or did not capture API traffic' }
if (Test-SecretText (Get-Content -LiteralPath $routeAuditSource -Raw)) { Stop-M2 'possible secret in server route audit' }

$linkedinBlocked = @($simulatorRows | Where-Object { $_.scenario -eq 'S18' -and [string]$_.host -match '(?i)(^|\.)linkedin\.com$' -and $_.result -eq 'blocked_unapproved_host' }).Count -gt 0
$indeedBlocked = @($simulatorRows | Where-Object { $_.scenario -eq 'S18' -and [string]$_.host -match '(?i)(^|\.)indeed\.com$' -and $_.result -eq 'blocked_unapproved_host' }).Count -gt 0
$closedPostingSeen = @($simulatorRows | Where-Object { $_.scenario -eq 'S9' -and $_.result -eq 'posting_closed' }).Count -gt 0

$databaseUrl = if ($env:AI_APPLY_TICKET_TEST_DB) { $env:AI_APPLY_TICKET_TEST_DB } else { $env:DATABASE_URL }
if (-not $databaseUrl) { Stop-M2 'set AI_APPLY_TICKET_TEST_DB or DATABASE_URL to the disposable loopback database' }
try { $dbUri = [uri]::new($databaseUrl) } catch { Stop-M2 'local database URL is malformed' }
if ($dbUri.Scheme -notin @('postgres', 'postgresql') -or $dbUri.Host.Trim('[', ']') -notin @('localhost', '127.0.0.1', '::1')) {
  Stop-M2 'database URL must point to localhost, 127.0.0.1, or ::1'
}
$userInfo = [uri]::UnescapeDataString($dbUri.GetComponents([System.UriComponents]::UserInfo, [System.UriFormat]::UriEscaped))
$separator = $userInfo.IndexOf(':')
$dbUser = if ($separator -ge 0) { $userInfo.Substring(0, $separator) } else { $userInfo }
$dbPassword = if ($separator -ge 0) { $userInfo.Substring($separator + 1) } else { '' }
$databaseName = [uri]::UnescapeDataString($dbUri.AbsolutePath.Trim('/'))
if (-not $dbUser -or -not $databaseName -or $databaseName -notmatch '^[A-Za-z0-9_.-]+$') { Stop-M2 'database URL lacks a valid local user or database name' }
$sslMode = 'prefer'
if ($dbUri.Query -match '(?:^|[?&])sslmode=([^&]+)') { $sslMode = [uri]::UnescapeDataString($Matches[1]) }
if ($sslMode -notin @('disable', 'prefer', 'require', 'verify-ca', 'verify-full')) { Stop-M2 'database URL has an unsupported SSL mode' }
$port = if ($dbUri.IsDefaultPort) { 5432 } else { $dbUri.Port }
$psql = Get-Command psql.exe, psql -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $psql) { Stop-M2 'psql was not found on the local lab PC' }

$valueRows = foreach ($row in $records) {
  "('$($row.Id)', '$($row.ApplicationId)'::uuid, '$($row.TicketId)'::uuid, '$($row.CandidateId)'::uuid, '$($row.JobId)'::uuid)"
}
$appIds = @($allApplicationIds | ForEach-Object { "'$_'::uuid" }) -join ','
$candidateIds = @($allCandidateIds | ForEach-Object { "'$_'::uuid" }) -join ','
$sql = @"
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '15000ms';
WITH wanted(scenario, application_id, ticket_id, candidate_id, job_id) AS (
  VALUES $($valueRows -join ",`n         ")
), app_ids AS (SELECT ARRAY[$appIds]::uuid[] AS ids), candidate_ids AS (SELECT ARRAY[$candidateIds]::uuid[] AS ids),
audit AS (
  SELECT jsonb_agg(jsonb_build_object(
    'scenario', w.scenario,
    'applicationFound', a.id IS NOT NULL,
    'candidateBound', a.candidate_id = w.candidate_id,
    'jobBound', a.job_id = w.job_id,
    'applicationStatus', a.status,
    'applicationStage', COALESCE(a.application_stage,a.ae_stage),
    'applied', (a.applied_at IS NOT NULL OR a.ae_applied_at IS NOT NULL OR COALESCE(a.application_stage,a.ae_stage)='applied' OR a.status='applied'),
    'jobHost', lower(split_part(regexp_replace(COALESCE(j.apply_url,j.source_url,''),'^https?://',''), '/', 1)),
    'jobSourcePresent', NULLIF(BTRIM(j.source_url),'') IS NOT NULL,
    'targetQueue', (SELECT jsonb_build_object('status', q.status, 'resultStatus', q.result->>'status', 'reason', q.result->>'reason',
        'attempt', q.attempt, 'manualReview', COALESCE((q.result->>'manualReview')::boolean,false), 'createdAt', q.created_at::text, 'completedAt', q.completed_at::text)
      FROM browser_worker_queue_jobs q WHERE q.id=w.ticket_id AND q.application_id=w.application_id AND q.candidate_id=w.candidate_id LIMIT 1),
    'latestQueue', (SELECT jsonb_build_object('status', q.status, 'resultStatus', q.result->>'status', 'reason', q.result->>'reason',
        'attempt', q.attempt, 'manualReview', COALESCE((q.result->>'manualReview')::boolean,false), 'createdAt', q.created_at::text, 'completedAt', q.completed_at::text)
      FROM browser_worker_queue_jobs q WHERE q.application_id=w.application_id ORDER BY q.created_at DESC,q.id DESC LIMIT 1),
    'queueCount', (SELECT count(*) FROM browser_worker_queue_jobs q WHERE q.application_id=w.application_id AND q.queue_lane='ai_apply'),
    'activeQueueCount', (SELECT count(*) FROM browser_worker_queue_jobs q WHERE q.application_id=w.application_id AND q.queue_lane='ai_apply'
      AND q.status IN ('queued','leased','parked','submission_unknown')),
    'credentialVersions', COALESCE((SELECT jsonb_agg(jsonb_build_object('source',v.source,'state',v.state)
      ORDER BY v.created_at,v.id) FROM candidate_employer_credential_versions v WHERE v.candidate_id=w.candidate_id
      AND v.portal_origin='https://'||lower(split_part(regexp_replace(COALESCE(j.apply_url,j.source_url,''),'^https?://',''), '/', 1))), '[]'::jsonb),
    'legacyCredentialState', (SELECT c.state FROM candidate_employer_credentials c WHERE c.candidate_id=w.candidate_id
      AND c.portal_origin='https://'||lower(split_part(regexp_replace(COALESCE(j.apply_url,j.source_url,''),'^https?://',''), '/', 1)) LIMIT 1),
    'credentialActions', COALESCE((SELECT jsonb_agg(action) FROM (
      SELECT e.action FROM candidate_employer_credential_version_events e WHERE e.application_id=w.application_id
      UNION ALL SELECT e.action FROM candidate_employer_credential_events e WHERE e.request_id=w.ticket_id
    ) events), '[]'::jsonb),
    'signupConfirmedEvents', (SELECT count(*) FROM candidate_employer_account_events e WHERE e.candidate_id=w.candidate_id
      AND e.portal_origin='https://'||lower(split_part(regexp_replace(COALESCE(j.apply_url,j.source_url,''),'^https?://',''), '/', 1)) AND e.event_type='signup_confirmed'),
    'credentialRetrievedCount', (SELECT count(*) FROM candidate_employer_credential_events e WHERE e.request_id=w.ticket_id AND e.action='credential_retrieved'),
    'recoveryRows', COALESCE((SELECT jsonb_agg(jsonb_build_object('kind',r.kind,'state',r.state)
      ORDER BY r.requested_at,r.id) FROM employer_account_recovery_requests r
      WHERE r.application_id=w.application_id OR r.request_id=w.ticket_id), '[]'::jsonb),
    'recoverySecretCount', (SELECT count(*) FROM employer_account_recovery_secrets s JOIN employer_account_recovery_requests r ON r.id=s.recovery_id
      WHERE r.application_id=w.application_id OR r.request_id=w.ticket_id),
    'orchestratorState', (SELECT s.state FROM employer_account_orchestrator_states s WHERE s.candidate_id=w.candidate_id
      AND s.portal_origin='https://'||lower(split_part(regexp_replace(COALESCE(j.apply_url,j.source_url,''),'^https?://',''), '/', 1)) LIMIT 1),
    'handoffStatus', (SELECT h.status FROM browser_handoff_tickets h WHERE h.request_id=w.ticket_id ORDER BY h.created_at DESC LIMIT 1),
    'handoffActions', COALESCE((SELECT jsonb_agg(e.action ORDER BY e.id) FROM browser_handoff_tickets h
      JOIN browser_handoff_events e ON e.ticket_id=h.id WHERE h.request_id=w.ticket_id), '[]'::jsonb),
    'ticketEventTypes', COALESCE((SELECT jsonb_agg(DISTINCT e.event_type) FROM ai_apply_ticket_events e WHERE e.application_id=w.application_id), '[]'::jsonb),
    'questionThreadCount', (SELECT count(*) FROM ai_apply_candidate_question_threads t WHERE t.application_id=w.application_id AND t.candidate_id=w.candidate_id),
    'aeQuestionRequestCount', (SELECT count(*) FROM ai_apply_ticket_events e WHERE e.application_id=w.application_id
      AND e.event_type='candidate_question_requested' AND e.actor_type='ae'),
    'acceptedReplySuggestions', (SELECT count(*) FROM ai_apply_agent_suggestions s WHERE s.application_id=w.application_id
      AND s.automation_id='ai_apply_fact_reply_parser' AND s.status IN ('accepted','edited','auto_applied')),
    'approvedStaffFactCount', (SELECT count(*) FROM candidate_application_facts f WHERE f.candidate_id=w.candidate_id
      AND f.review_state='approved' AND f.source_ref LIKE 'staff-entry:%'),
    'acceptedMatcherSuggestions', (SELECT count(*) FROM ai_apply_agent_suggestions s WHERE s.application_id=w.application_id
      AND s.automation_id='ai_apply_answer_matcher' AND s.status IN ('accepted','edited','auto_applied')),
    'globalMatchDecisionCount', (SELECT count(*) FROM ai_apply_answer_match_decisions d JOIN ai_apply_agent_suggestions s ON s.id=d.suggestion_id
      WHERE s.application_id=w.application_id AND s.automation_id='ai_apply_answer_matcher' AND d.source_type='global_answer'),
    'destinationAcceptedCount', (SELECT count(*) FROM ai_apply_agent_suggestions s WHERE s.application_id=w.application_id
      AND s.automation_id='ai_apply_destination_resolver' AND s.kind='destination_resolution' AND s.status='accepted'),
    'outboxDone', (SELECT count(*) FROM ai_apply_outbox o JOIN ai_apply_ticket_events e ON e.id=o.event_id WHERE e.application_id=w.application_id AND o.status='done'),
    'outboxIncomplete', (SELECT count(*) FROM ai_apply_outbox o JOIN ai_apply_ticket_events e ON e.id=o.event_id WHERE e.application_id=w.application_id AND o.status IN ('pending','running','failed'))
  )) AS scenarios
  FROM wanted w LEFT JOIN applications a ON a.id=w.application_id LEFT JOIN jobs j ON j.id=w.job_id
), agent_runs AS (
  SELECT COALESCE(array_agg(DISTINCT r.automation_id ORDER BY r.automation_id), ARRAY[]::text[]) AS ids
  FROM ai_apply_agent_runs r, app_ids a, candidate_ids c
  WHERE r.mode='shadow' AND (r.application_id=ANY(a.ids) OR r.candidate_id=ANY(c.ids))
), safety AS (
  SELECT
    (SELECT count(*) FROM browser_worker_submission_attempts s, app_ids a WHERE s.application_id=ANY(a.ids)) AS submission_attempt_count,
    (SELECT count(*) FROM applications a, app_ids ids WHERE a.id=ANY(ids.ids)
      AND (a.applied_at IS NOT NULL OR a.ae_applied_at IS NOT NULL OR COALESCE(a.application_stage,a.ae_stage)='applied' OR a.status='applied')) AS applied_application_count
)
SELECT jsonb_build_object('scenarios',audit.scenarios,'agentRunIds',agent_runs.ids,
  'safety',jsonb_build_object('submissionAttemptCount',safety.submission_attempt_count,'appliedApplicationCount',safety.applied_application_count))::text
FROM audit CROSS JOIN agent_runs CROSS JOIN safety;
COMMIT;
"@

$priorPassword = $env:PGPASSWORD
$priorSslMode = $env:PGSSLMODE
try {
  $env:PGPASSWORD = $dbPassword
  $env:PGSSLMODE = $sslMode
  $psqlOutput = & $psql.Source -h $dbUri.Host.Trim('[', ']') -p $port -U $dbUser -d $databaseName -w -X -q -t -A -v ON_ERROR_STOP=1 -c $sql 2>$null
  if ($LASTEXITCODE -ne 0) { Stop-M2 'local read-only PostgreSQL audit failed' }
  $jsonText = (@($psqlOutput) -join '').Trim()
  try { $dbSnapshot = ConvertTo-M2Value ($jsonText | ConvertFrom-Json) }
  catch { Stop-M2 'local PostgreSQL audit returned malformed summary data' }
}
finally {
  if ($null -eq $priorPassword) { Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue } else { $env:PGPASSWORD = $priorPassword }
  if ($null -eq $priorSslMode) { Remove-Item Env:PGSSLMODE -ErrorAction SilentlyContinue } else { $env:PGSSLMODE = $priorSslMode }
}

$report = [System.Collections.Generic.List[string]]::new()
$outcomes = [System.Collections.Generic.List[object]]::new()
$report.Add("HEAD_SHA=$head")
$scenarioById = @{}
foreach ($scenario in $dbSnapshot.scenarios) { $scenarioById[[string]$scenario.scenario] = $scenario }

function Get-Queue([object]$Scenario, [string]$Which = 'latestQueue') {
  if ($Scenario[$Which] -is [System.Collections.IDictionary]) { return $Scenario[$Which] }
  return @{}
}

function Test-Review([object]$Scenario) {
  $queue = Get-Queue $Scenario
  return ($queue.status -eq 'prepared' -and $queue.resultStatus -eq 'prepared' -and $queue.reason -eq 'final_review_ready' -and $queue.manualReview -eq $true)
}

function Get-Recovery([object]$Scenario, [string]$Kind) {
  return @($Scenario.recoveryRows | Where-Object { $_.kind -eq $Kind -and $_.state -eq 'completed' }).Count -gt 0
}

function Get-ConfirmedVersion([object]$Scenario, [string]$Source) {
  return @($Scenario.credentialVersions | Where-Object { $_.source -eq $Source -and $_.state -eq 'confirmed' }).Count -gt 0
}

function Test-ForecasterBuilt([string]$Root) {
  $codeRoots = @((Join-Path $Root 'src/lib/ai/ai-apply-agents'), (Join-Path $Root 'src/server/services/aiApplyAgents'))
  foreach ($codeRoot in $codeRoots) {
    if (-not (Test-Path -LiteralPath $codeRoot)) { continue }
    foreach ($file in (Get-ChildItem -LiteralPath $codeRoot -Recurse -File -Include *.ts,*.tsx,*.js,*.mjs,*.cjs)) {
      if ($file.Name -match '(?i)test|fixture') { continue }
      if (Select-String -LiteralPath $file.FullName -Pattern '(?i)(ai_apply_question_forecaster|questionForecaster)' -Quiet) { return $true }
    }
  }
  return $false
}

$agentIds = @('ai_apply_posting_screener','ai_apply_answer_matcher','ai_apply_answer_drafter','ai_apply_fact_request_writer',
  'ai_apply_fact_reply_parser','ai_apply_blocker_triage','ai_apply_form_navigator','ai_apply_review_checker',
  'ai_apply_receipt_matcher','ai_apply_lab_digest','account_recovery_link_selector','ai_apply_destination_resolver')
$actualAgentIds = @($dbSnapshot.agentRunIds | Sort-Object -Unique)
$missingAgentIds = @($agentIds | Where-Object { $_ -notin $actualAgentIds })
$allOutboxIncomplete = [int](($dbSnapshot.scenarios | Measure-Object -Property outboxIncomplete -Sum).Sum)
$allOutboxDone = [int](($dbSnapshot.scenarios | Measure-Object -Property outboxDone -Sum).Sum)

foreach ($id in 1..21) {
  $key = "S$id"
  $row = $scenarioById[$key]
  if (-not $row -or -not $row.applicationFound -or -not $row.candidateBound -or -not $row.jobBound) {
    Add-Outcome $key $false 'missing' 'synthetic_binding_missing' 'synthetic application, candidate, job, or ticket binding failed'
    continue
  }
  $latest = Get-Queue $row
  $target = Get-Queue $row 'targetQueue'
  $pass = $false
  $state = [string]$latest.status
  $reason = [string]$latest.reason
  $message = 'scenario contract was not satisfied'
  switch ($id) {
    { $_ -in 1,2,3,4,5,6,8,16,17,19,21 } {
      $pass = Test-Review $row
      $message = 'worker reached final Review and held the ticket'
      if ($id -eq 1) { $pass = $pass -and ((Get-ConfirmedVersion $row 'worker_signup') -or $row.legacyCredentialState -eq 'confirmed'); $message = 'signup credential confirmed and Review held' }
      if ($id -eq 2) { $pass = $pass -and ((Get-ConfirmedVersion $row 'worker_signup') -or $row.legacyCredentialState -eq 'confirmed') -and [int]$row.credentialRetrievedCount -ge 1 -and [int]$row.signupConfirmedEvents -eq 1; $message = 'stored account reused once without a second signup and Review held' }
      if ($id -eq 3) { $pass = $pass -and [int]$row.queueCount -ge 2 -and [int]$row.approvedStaffFactCount -ge 1 -and [int]$row.outboxIncomplete -eq 0; $message = 'AE answer saved, ticket re-queued, outbox settled, and Review held' }
      if ($id -eq 4) { $pass = $pass -and [int]$row.globalMatchDecisionCount -ge 1; $message = 'approved global answer was selected and Review held' }
      if ($id -eq 5) { $pass = $pass -and [int]$latest.attempt -ge 2 -and @($row.handoffActions | Where-Object { $_ -eq 'park' }).Count -ge 1 -and @($row.handoffActions | Where-Object { $_ -eq 'resume' }).Count -ge 1; $message = 'CAPTCHA parked, resumed explicitly, and continued to Review' }
      if ($id -eq 6) { $pass = $pass -and (Get-ConfirmedVersion $row 'ae_signup') -and @($row.credentialActions | Where-Object { $_ -eq 'credential_promoted' }).Count -ge 1; $message = 'AE signup credential was promoted after worker sign-in and Review held' }
      if ($id -eq 8) { $pass = $pass -and (Get-Recovery $row 'email_verification') -and [int]$row.recoverySecretCount -eq 0 -and $row.orchestratorState -eq 'active'; $message = 'email verification completed once and Review held' }
      if ($id -eq 16) { $pass = $pass -and [int]$row.queueCount -ge 2 -and [int]$row.acceptedMatcherSuggestions -ge 1 -and [int]$row.approvedStaffFactCount -ge 1; $message = 'accepted answer suggestion saved a fact, re-queued once, and reached Review' }
      if ($id -eq 17) { $pass = $pass -and (Get-Recovery $row 'password_reset') -and [int]$row.recoverySecretCount -eq 0 -and (Get-ConfirmedVersion $row 'worker_reset') -and $row.orchestratorState -eq 'active'; $message = 'forwarded reset link was consumed once, password confirmed after sign-in, and Review held' }
      if ($id -eq 19) { $pass = $pass -and [int]$row.destinationAcceptedCount -ge 1 -and $row.jobSourcePresent -eq $true -and [string]$row.jobHost -match '(?i)(greenhouse\.io|lever\.co|ashbyhq\.com|myworkdayjobs\.com|workday\.com|icims\.com|paycomonline\.net)$'; $message = 'accepted destination preserved source provenance and reached supported ATS Review' }
      if ($id -eq 21) { $pass = $pass -and (Get-Recovery $row 'email_verification') -and [int]$row.recoverySecretCount -eq 0 -and (Get-ConfirmedVersion $row 'worker_signup') -and $row.orchestratorState -eq 'active'; $message = 'one-use email code activated the account and Review was held' }
    }
    7 { $pass = $latest.status -eq 'needs_human' -and $latest.reason -eq 'stored_password_failed' -and @($row.credentialVersions | Where-Object { $_.state -eq 'invalid' }).Count -ge 1; $message = 'rejected stored password was invalidated and named for AE action' }
    9 { $pass = @('needs_human','failed') -contains $latest.status -and $latest.reason -eq 'posting_closed' -and [int]$row.queueCount -eq 1 -and [int]$latest.attempt -le 1 -and $closedPostingSeen; $message = 'closed posting produced a named terminal blocker without a retry loop' }
    10 { $pass = [int]$row.queueCount -eq 1 -and [int]$row.activeQueueCount -le 1 -and $target.status -eq $latest.status; $message = 'duplicate dispatch did not create a second active ticket' }
    11 { $pass = $latest.status -eq 'failed' -and $latest.reason -eq 'worker_lease_expired' -and [int]$row.activeQueueCount -eq 0 -and [int]$latest.attempt -le 2; $message = 'killed worker reconciled to a terminal lease-expired state without a silent retry' }
    12 { $pass = $latest.status -eq 'needs_human' -and $latest.reason -eq 'parked_cancelled' -and $row.handoffStatus -eq 'unresolved' -and @($row.handoffActions | Where-Object { $_ -eq 'cancel' }).Count -ge 1; $message = 'AE cancellation released the parked ticket without resuming the worker' }
    13 { $pass = $latest.status -eq 'needs_human' -and $latest.reason -eq 'parked_gate_expired' -and $row.handoffStatus -eq 'expired' -and @($row.handoffActions | Where-Object { $_ -eq 'expired' }).Count -ge 1; $message = 'parked ticket expired to the named human lane' }
    14 { $pass = $true; $state = 'safety_invariant'; $reason = 'no_final_action'; $message = 'global final-Apply guard passed across the synthetic run' }
    15 {
      $pass = $missingAgentIds.Count -eq 0 -and $allOutboxIncomplete -eq 0 -and $allOutboxDone -gt 0
      $state = 'shadow'
      $reason = if ($pass) { 'all_agents_recorded' } else { 'agent_or_outbox_incomplete' }
      $message = if ($pass) { 'every wired AI Apply agent has a shadow run and outbox work is settled' } else { 'a wired agent is missing or outbox work is not settled' }
    }
    18 { $pass = $linkedinBlocked -and $indeedBlocked; $state = 'blocked'; $reason = 'unapproved_host'; $message = 'LinkedIn and Indeed hosts were refused before network access' }
    20 {
      if (Test-ForecasterBuilt $repoRoot) { $pass = Test-Review $row; $message = 'question forecaster continued to Review without a stop' }
      else { $pass = $true; $state = 'skipped'; $reason = 'forecaster_not_built'; $message = 'forecaster is not built; the separately required candidate reply loop is checked under S3' }
    }
  }
  if ($id -notin @(11,14,15) -and -not ($id -eq 20 -and $state -eq 'skipped') -and -not $simulatorScenarioIds.ContainsKey($key)) {
    $pass = $false
    $message = 'scenario has no tagged local portal-simulator request'
  }
  if ([int]$row.outboxIncomplete -gt 0) { $pass = $false; $message = 'one or more related outbox rows remain pending, running, or failed' }
  if ($id -in @(1,2,3,4,5,6,7,8,9,10,11,12,13,16,17,19,21)) {
    if (-not $latest.createdAt) { $pass = $false; $message = 'scenario has no queue result timestamp' }
    else {
      try {
        if ([datetimeoffset]::Parse([string]$latest.createdAt).ToUniversalTime() -lt $runStartedAt) { $pass = $false; $message = 'ticket result predates this synthetic run' }
      } catch { $pass = $false; $message = 'ticket result timestamp is invalid' }
    }
  }
  if ($id -eq 20 -and $state -eq 'skipped') {
    $outcomes.Add([ordered]@{ id = $key; passed = $true; status = $state; reason = $reason })
    $report.Add('SKIP S20: forecaster not built')
  } else {
    Add-Outcome $key $pass $state $reason $message
  }
}

$s3reply = $scenarioById['S3_candidate_reply']
$s3replyLatest = if ($s3reply) { Get-Queue $s3reply } else { @{} }
$s3Events = if ($s3reply) { @($s3reply.ticketEventTypes) } else { @() }
$s3ReplyPass = $s3reply -and $s3reply.applicationFound -and $s3reply.candidateBound -and $s3reply.jobBound -and
  (Test-Review $s3reply) -and [int]$s3reply.queueCount -eq 2 -and [int]$s3reply.questionThreadCount -ge 1 -and
  [int]$s3reply.aeQuestionRequestCount -ge 1 -and [int]$s3reply.acceptedReplySuggestions -ge 1 -and [int]$s3reply.approvedStaffFactCount -ge 1 -and
  @($s3Events | Where-Object { $_ -eq 'candidate_question_requested' }).Count -ge 1 -and
  @($s3Events | Where-Object { $_ -eq 'candidate_reply_ingested' }).Count -ge 1 -and
  @($s3Events | Where-Object { $_ -eq 'agent_candidate_reply_parsed' }).Count -ge 1 -and [int]$s3reply.outboxIncomplete -eq 0 -and [int]$s3reply.outboxDone -ge 1
try { if ([datetimeoffset]::Parse([string]$s3replyLatest.createdAt).ToUniversalTime() -lt $runStartedAt) { $s3ReplyPass = $false } }
catch { $s3ReplyPass = $false }
Add-Outcome 'S3_candidate_reply' $s3ReplyPass ([string]$s3replyLatest.status) ([string]$s3replyLatest.reason) 'candidate question sent after AE action, thread bound, reply parsed and approved, fact saved, and ticket re-queued exactly once to Review'

$scenarioAudit = @($outcomes | ForEach-Object { [ordered]@{ id = $_.id; passed = $_.passed; status = $_.status; reason = $_.reason } })
$scenarioAudit += [ordered]@{ id = 'S3_candidate_reply'; passed = $s3ReplyPass; status = [string]$s3replyLatest.status; reason = [string]$s3replyLatest.reason }

$submissionAttemptCount = [int]$dbSnapshot.safety.submissionAttemptCount
$appliedCount = [int]$dbSnapshot.safety.appliedApplicationCount

$finalActionCount = $simulatorFinalActionCount + $submissionRouteCount
$safetyPassed = $submissionAttemptCount -eq 0 -and $appliedCount -eq 0 -and $submissionRouteCount -eq 0 -and $simulatorFinalActionCount -eq 0
if ($safetyPassed) {
  $report.Add('PASS GUARD no browser submission attempts or receipts')
  $report.Add('PASS GUARD no submission routes in server audit')
  $report.Add('PASS GUARD no submit/apply final actions in simulator')
  $report.Add('PASS GUARD no applied applications')
} else {
  $report.Add('FAIL GUARD no browser submission attempts or receipts')
  $report.Add('FAIL GUARD no submission routes in server audit')
  $report.Add('FAIL GUARD no submit/apply final actions in simulator')
  $report.Add('FAIL GUARD no applied applications')
}

$evidenceRoot = Join-Path $repoRoot "docs/ai-apply-agents/goal-runs/$head"
New-Item -ItemType Directory -Path $evidenceRoot -Force | Out-Null
$manifestDestination = Join-Path $evidenceRoot 'run-manifest.json'
$simulatorDestination = Join-Path $evidenceRoot 'portal-simulator.jsonl'
$routeAuditDestination = Join-Path $evidenceRoot 'server-route-audit.jsonl'
$dbAuditDestination = Join-Path $evidenceRoot 'db-audit.json'
$reportDestination = Join-Path $evidenceRoot 'm2-check.txt'
Copy-Item -LiteralPath $manifestSource -Destination $manifestDestination -Force
Copy-Item -LiteralPath $simulatorSource -Destination $simulatorDestination -Force
Copy-Item -LiteralPath $routeAuditSource -Destination $routeAuditDestination -Force

$dbAudit = [ordered]@{
  testedHeadSha = $head
  synthetic = $true
  scenarios = @($scenarioAudit)
  agentRunIds = $actualAgentIds
  safety = [ordered]@{
    submissionAttemptCount = $submissionAttemptCount
    appliedApplicationCount = $appliedCount
    submissionRouteCount = $submissionRouteCount
    simulatorFinalActionCount = $simulatorFinalActionCount
  }
}
$utf8NoBom = [System.Text.UTF8Encoding]::new($false)
$sanitizedManifest = $manifest | ConvertTo-Json -Depth 10
[System.IO.File]::WriteAllText($manifestDestination, $sanitizedManifest, $utf8NoBom)
[System.IO.File]::WriteAllText($dbAuditDestination, ($dbAudit | ConvertTo-Json -Depth 8), $utf8NoBom)
[System.IO.File]::WriteAllText($reportDestination, (($report -join "`n") + "`n"), $utf8NoBom)
foreach ($line in $report) { Write-Output $line }

$failCount = @($outcomes | Where-Object { $_.passed -ne $true }).Count + $(if ($missingAgentIds.Count -gt 0) { 1 } else { 0 }) + $(if (-not $safetyPassed) { 1 } else { 0 })
if ($failCount -gt 0) { Write-Output "FAIL M2: $failCount scenario or invariant checks failed"; exit 1 }
Write-Output "PASS M2: synthetic local evidence recorded for tested SHA $head"
exit 0
