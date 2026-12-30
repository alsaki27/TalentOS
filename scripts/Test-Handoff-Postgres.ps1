#Requires -Version 7.0
# Use only a new local PostgreSQL cluster and clean, isolated test worktrees.
[CmdletBinding()]
param(
  [Parameter(Mandatory)][string]$WorkerRoot,
  [Parameter(Mandatory)][string]$Bin,
  [string]$WebRoot=(Split-Path -Parent $PSScriptRoot)
)
$ErrorActionPreference='Stop'
$WebRoot=(Resolve-Path -LiteralPath $WebRoot).Path
$WorkerRoot=(Resolve-Path -LiteralPath $WorkerRoot).Path
$Bin=(Resolve-Path -LiteralPath $Bin).Path
$ctl=Join-Path $Bin 'pg_ctl.exe'
$vitest=Join-Path $WebRoot 'node_modules\.bin\vitest.cmd'
foreach ($path in @($ctl,$vitest,(Join-Path $WorkerRoot 'dist\applications\dedicated-browser-worker.js'))) {
  if (!(Test-Path -LiteralPath $path -PathType Leaf)) {throw "Missing test dependency $path"}
}
if (Get-ChildItem -LiteralPath $WebRoot,$WorkerRoot -Force -File | Where-Object Name -in '.env','.env.local','.env.test','.env.test.local') {
  throw 'Use an isolated checkout without environment files.'
}
$dir=Join-Path ([IO.Path]::GetTempPath()) ('talentos-handoff-'+[guid]::NewGuid().ToString('N'))
[void][IO.Directory]::CreateDirectory($dir)
$passwordFile=Join-Path $dir 'init.txt'
$secret=[guid]::NewGuid().ToString('N')+[guid]::NewGuid().ToString('N')
$listener=[Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback,0)
try {$listener.Start();$port=$listener.LocalEndpoint.Port} finally {$listener.Stop()}
$vars=@{}
foreach ($key in 'AI_APPLY_TICKET_TEST_DB','DATABASE_URL','AI_APPLY_WORKER_TEST_ROOT','PGPASSWORD') {
  $vars[$key]=[Environment]::GetEnvironmentVariable($key,'Process')
}
$data=Join-Path $dir 'data'
$proc=$null
$stopped=$false
Push-Location $dir
try {
  try {
    [IO.File]::WriteAllText($passwordFile,$secret,[Text.Encoding]::ASCII)
    & (Join-Path $Bin 'initdb.exe') -D data -U lab_test "--pwfile=$passwordFile" --auth=scram-sha-256 --no-locale --encoding=UTF8 --no-sync > init.log
    if ($LASTEXITCODE) {throw 'Disposable cluster initialization failed.'}
  } finally {[IO.File]::Delete($passwordFile)}
  Add-Content -LiteralPath (Join-Path $data 'postgresql.conf') -Encoding Ascii -Value @(
    "listen_addresses = '127.0.0.1'","port = $port","fsync = off","synchronous_commit = off","full_page_writes = off"
  )
  $proc=Start-Process -FilePath $ctl -ArgumentList 'start -D data -l postgres.log -w -t 25' -WorkingDirectory $dir -WindowStyle Hidden -PassThru -RedirectStandardOutput 'start.log' -RedirectStandardError 'error.log'
  if(!$proc.WaitForExit(35000)){throw "Startup timed out. Check the temporary cluster in $dir"}
  if ($proc.ExitCode -ne 0){throw 'Disposable PostgreSQL did not start.'}
  # Keep the one-use password out of connection strings and test diagnostics.
  $env:PGPASSWORD=$secret
  $env:AI_APPLY_TICKET_TEST_DB="postgresql://lab_test@127.0.0.1:${port}/postgres"
  $env:DATABASE_URL=$env:AI_APPLY_TICKET_TEST_DB
  $env:AI_APPLY_WORKER_TEST_ROOT=$WorkerRoot
  Push-Location $WebRoot
  try {
    & node.exe -e "const c=new (require('pg').Client)({connectionString:process.env.AI_APPLY_TICKET_TEST_DB});(async()=>{await c.connect();let r=(await c.query('select host(inet_server_addr()) addr,current_user usr,current_database() db')).rows[0];if(r.addr!=='127.0.0.1'||r.usr!=='lab_test'||r.db!=='postgres')throw Error();await c.end()})().catch(e=>{console.error(e.code||'identity mismatch');process.exit(1)})"
    if ($LASTEXITCODE) { throw 'Loopback cluster verification failed.' }
    'Verified disposable loopback PostgreSQL. Running queue, handoff and MCP tests.'
    & $vitest run --no-file-parallelism --reporter=dot --testTimeout=30000 --hookTimeout=60000 src/test/services/aiApplyRoutingLocalDb.test.ts src/test/services/mcpApply.localDb.test.ts src/test/services/museQueue.localDb.test.ts 2>&1 |
      ForEach-Object { "$_".Replace($secret,'[redacted]') }
    if ($LASTEXITCODE) {throw 'Handoff suite failed.'}
  } finally {Pop-Location}
} finally {
  foreach ($key in $vars.Keys) {
    if ($null -eq $vars[$key]) {
      Remove-Item -LiteralPath "Env:$key" -ErrorAction SilentlyContinue
    } else {
      [Environment]::SetEnvironmentVariable($key,$vars[$key],'Process')
    }
  }
  try {
    if ($proc -and !$proc.HasExited) {throw "Startup is still pending. Inspect $dir before cleanup."}
    if (Test-Path -LiteralPath (Join-Path $data 'postmaster.pid')) {
      & $ctl stop -D data -w -m fast
      if ($LASTEXITCODE) {throw "Confirm the disposable cluster stopped in $dir"}
    }
    $stopped=$true
  } finally {Pop-Location}
  if ($stopped -and (Split-Path $dir -Leaf) -match '^talentos-handoff-[a-f0-9]{32}$' -and
      (Split-Path $dir -Parent) -eq [IO.Path]::GetTempPath().TrimEnd('\') -and
      (Get-Item -LiteralPath $dir).FullName -eq $dir) {
    Remove-Item -LiteralPath $dir -Recurse -Force
    'Removed the temporary test cluster.'
  }
}
