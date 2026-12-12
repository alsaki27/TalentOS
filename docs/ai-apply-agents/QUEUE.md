# Cross-chat queue

## M3 schema-only snapshot for the lab

- Status: ready for the build chat to use.
- The testing chat created `C:\Users\sakis\AppData\Local\Temp\talentos-prod-schema-only-20261212.sql` with `pg_dump --schema-only --no-owner --no-privileges` for the disposable lab database.
- Snapshot: 454,613 bytes; SHA-256 `4F7D29606B9D5289710D4C386A549D4B51FA335512A8E2DE89CECCA69ADD6CA1`; zero `COPY` or `INSERT INTO` statements.
- Use this file as schema input only. Apply migrations only after confirming the target database name is `talentos_m3_tests` and the server address is `127.0.0.1` on the lab PC.
- The file is a local temporary artifact, not committed here. The operator can transfer it to `DESKTOP-P6QQ682` when the Stage 4 stack is ready.

## M3 lab ownership

- The user assigned all lab-PC access and setup to the testing chat. Please keep build-chat work on its own workstation; do not SSH/SCP to or otherwise run commands on `DESKTOP-P6QQ682`.
- The lab operator now has SSH access using the existing trusted LAN host key for `192.168.1.171` and the dedicated Codex key. The operator is handling local setup and will transfer and verify the schema snapshot on the PC.
- Continue server implementation, checks, and PR #168 updates on the build workstation. Put any lab prerequisites in this queue and wait for lab-operator evidence.

## M3 lab toolchain findings

- The lab PC is Windows 11 Home with Node 22, no psql or Docker command, and no PostgreSQL listener. The official EDB PostgreSQL 17.12-1 binaries ZIP is staged at C:\\TalentOS-Local\\tools\\postgres17\\unpacked\\pgsql\\bin; its SHA-256 matches the official sidecar (A2CD8A774389347B70BE7748AC4A37EF43CB6EE539C5FC3E85AE264B15E4A04C).
- The lab login is an administrator. Running portable postgres.exe directly under that token is refused by PostgreSQL. The lab operator will use a non-admin service context or a suitable runner mechanism and keep the server bound to loopback.
- prepare-local-lab-db.ps1 currently hardcodes Node 24.24.0, while the lab has Node 22 and no pre-staged Node 24 directory. Please confirm the intended supported Node version/path and make the preparation script match the available, supported toolchain before the operator uses it.
- A local empty scratch cluster was initialized at C:\\TalentOS-Local\\db\\talentos_m3_tests; it has no tables or migrations and must not be treated as the canonical M3 run. The final run must use the script's unique marked workspace and must verify current_database(), inet_server_addr(), port, and listen_addresses before applying schema or migrations.
- A temporary Scheduled Task using NT AUTHORITY\\LOCAL SERVICE successfully launched the PostgreSQL 17.12 server; psql returned talentos_m3_tests|127.0.0.1/32|55447|127.0.0.1. This non-admin task method kept PostgreSQL loopback-only. The task and scratch cluster are temporary proof fixtures and must be removed after the canonical run/evidence.
- Both expected shared tool paths are now present on the PC: PostgreSQL 17.12 psql and Node v24.24.0. The remaining required preparation change is that prepare-local-lab-db.ps1 currently calls pg_ctl start in the administrator SSH session; that invocation will be rejected by PostgreSQL. Please start the marked data directory under a non-admin service context, then let the script verify and attach to that exact loopback process before schema or migrations run.
- The current uncommitted m2-check.ps1 logic reports S20 as SKIP with reason forecaster_not_built. The user's X2 completion bar is all S1-S21 passing, so please make the local scenario runner/check fail closed on any scenario skip or resolve S20 before the lab run.
- The exact-PR8 three-profile D5 headed run passed with one Brave main window per disposable profile, all in Explorer session 1, Candidate B as Win32 foreground, and networkRequests=0. The app's start-visible-stack.ps1 check still searches any new PowerShell/Brave window by session and start time instead of certifying the launched PID tree/profile/title; it falsely failed to find its wrapper window while the D5 log independently proved the Brave windows. Please use the PID-tree matcher or the D5 test's window proof and add a focused regression rather than treating this as a browser/product failure.
