// Run after next build, with AI_APPLY_TICKET_TEST_DB pointing to disposable loopback PostgreSQL.
const { spawn } = require("node:child_process");
const { randomBytes, randomUUID, pbkdf2Sync } = require("node:crypto");
const { once } = require("node:events");
const { existsSync, readFileSync } = require("node:fs");
const http = require("node:http");
const net = require("node:net");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const { Client } = require("pg");

const root = path.resolve(__dirname, "..");
const origin = "http://localhost:3000";
const candidate = randomUUID();
const actor = randomUUID();
const password = randomBytes(32).toString("hex");
const schema = "test_team_ui_" + randomUUID().replaceAll("-", "");

async function listen(server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return server.address().port;
}

async function seed(db) {
  await db.query(`CREATE SCHEMA ${schema}; SET search_path TO ${schema},pg_catalog;
    CREATE TABLE profiles(user_id uuid PRIMARY KEY, display_name text, email text, password_hash text,
      role text, role_variant text, is_active boolean);
    CREATE TABLE candidates(id uuid PRIMARY KEY, name text, status text);
    CREATE TABLE applications(id uuid, candidate_id uuid, job_id uuid, applied_at timestamptz, ae_applied_at timestamptz);
    CREATE TABLE jobs(id uuid, title text, company text, location text, role_tier text, eligibility_restricted boolean,
      requires_citizenship boolean, citizenship_countries text[], export_control_restricted boolean, eligibility_restriction_evidence text);
    CREATE TABLE resumes(id uuid, candidate_id uuid, created_at timestamptz);
    CREATE TABLE audit_logs(actor_user_id uuid, action text, entity_type text, entity_id uuid, metadata jsonb)`);
  await db.query(readFileSync(path.join(root, "sql/neon_fixes/156_candidate_application_team.sql"), "utf8"));
  await db.query("INSERT INTO candidates VALUES ($1,'Fixture Candidate','active')", [candidate]);
  const salt = randomBytes(16);
  const hash = ["pbkdf2", "sha256", 100000, salt.toString("base64"),
    pbkdf2Sync(password, salt, 100000, 32, "sha256").toString("base64")].join(":");
  await db.query(`INSERT INTO profiles VALUES
    ($1,'Fixture Staff','team-staff@example.invalid',$2,'admin',null,true),
    ($3,'Fixture Manager',null,null,'manager',null,true),
    ($4,'Fixture Grunter A',null,null,'application_engineer','application_engineer_grunter',true),
    ($5,'Fixture Grunter B',null,null,'application_engineer','application_engineer_grunter',true),
    ($6,'Fixture Inactive Grunter',null,null,'application_engineer','application_engineer_grunter',false)`,
    [actor, hash, randomUUID(), randomUUID(), randomUUID(), randomUUID()]);
}

function fixtureProxy(appPort) {
  return http.createServer((request, response) => {
    const url = new URL(request.url, origin);
    if (url.origin !== origin || request.headers.host !== "localhost:3000") {
      response.writeHead(403).end();
      return;
    }
    if (url.pathname === "/__candidate_team_fixture__") {
      response.writeHead(200, { "Content-Type": "text/plain" }).end(candidate);
      return;
    }
    const forwarded = http.request({ host: "127.0.0.1", port: appPort, path: url.pathname + url.search,
      method: request.method, headers: request.headers }, upstream => {
      response.writeHead(upstream.statusCode, upstream.headers);
      upstream.pipe(response);
    });
    forwarded.on("error", () => response.writeHead(502).end());
    request.pipe(forwarded);
  });
}

async function run() {
  const connection = new URL(process.env.AI_APPLY_TICKET_TEST_DB || "");
  if (connection.protocol !== "postgresql:" || connection.hostname !== "127.0.0.1" ||
      !connection.port || connection.port === "5432" || connection.search || !connection.password) {
    throw new Error("Set AI_APPLY_TICKET_TEST_DB to a disposable PostgreSQL instance on an explicit loopback test port.");
  }
  for (const filename of [".env", ".env.local", ".env.production", ".env.production.local"]) {
    if (existsSync(path.join(root, filename))) throw new Error("Run the fixture from a built checkout without runtime env files.");
  }
  if (!existsSync(path.join(root, ".next/BUILD_ID"))) throw new Error("Build the checkout before running this browser fixture.");
  const db = new Client({ connectionString: connection.href });
  await db.connect();
  let app, appExited, proxy;
  try {
    await seed(db);
    connection.searchParams.set("options", "-c search_path=" + schema + ",pg_catalog");
    const portProbe = net.createServer();
    const port = await listen(portProbe);
    await new Promise(resolve => portProbe.close(resolve));
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
      ["PATH", "SYSTEMROOT", "WINDIR", "TMP", "TEMP", "LOCALAPPDATA", "USERPROFILE", "HOME", "COMSPEC"].includes(key.toUpperCase())));
    app = spawn(process.execPath, [require.resolve("next/dist/bin/next"), "start", "-H", "127.0.0.1", "-p", String(port)],
      { cwd: root, windowsHide: true, stdio: "inherit", env: { ...env, NODE_ENV: "production", NEXT_TELEMETRY_DISABLED: "1",
        DATABASE_URL: connection.href, JWT_SECRET: randomBytes(48).toString("hex"), TALENTOS_BASE_URL: origin } });
    appExited = once(app, "exit");
    const serverUrl = "http://127.0.0.1:" + port;
    let ready = false;
    for (let i = 0; i < 150 && app.exitCode === null; i++) {
      ready = await fetch(serverUrl + "/login").then(r => r.ok, () => false);
      if (ready) break;
      await delay(200);
    }
    if (!ready) throw new Error("The isolated TalentOS server failed to start.");
    proxy = fixtureProxy(port);
    const proxyPort = await listen(proxy);
    console.log(`Fixture browser origin ${origin}, isolated proxy :${proxyPort}, Next server :${port}, PostgreSQL :${connection.port}.`);
    const test = spawn(process.execPath, [require.resolve("@playwright/test/cli"), "test", "candidateApplicationTeam.spec.ts",
      "--workers=1", "--reporter=line", "--output=tmp/test-results/candidate-team-" + candidate],
      { cwd: root, windowsHide: true, stdio: "inherit", env: { ...env, PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH,
        TEST_TEAM_FIXTURE_PROXY_PORT: String(proxyPort), TEST_TEAM_FIXTURE_PASSWORD: password, TEST_TEAM_FIXTURE_CANDIDATE: candidate } });
    const [code] = await once(test, "exit");
    if (code !== 0) throw new Error("The candidate team Playwright test failed.");
    const { rows } = await db.query(`SELECT count(*)::int AS members,
      count(*) FILTER (WHERE assignment_role='manager')::int AS managers,
      count(*) FILTER (WHERE assignment_role='grunter')::int AS grunters,
      bool_and(assigned_by=$2) AS credited FROM candidate_application_team WHERE candidate_id=$1`, [candidate, actor]);
    const audit = await db.query("SELECT 1 FROM audit_logs WHERE entity_id=$1 AND actor_user_id=$2 AND action='candidate.application_team_updated'", [candidate, actor]);
    const { members, managers, grunters, credited } = rows[0];
    if (members !== 3 || managers !== 1 || grunters !== 2 || !credited || audit.rowCount !== 1) {
      throw new Error("Stored membership or audit attribution differs from the browser action.");
    }
    console.log("Verified 1 manager, 2 grunters, and 1 audit entry credited to the signed-in fixture staff member.");
  } finally {
    if (proxy) {
      proxy.closeAllConnections();
      await new Promise(resolve => proxy.close(resolve));
    }
    if (app && app.exitCode === null && app.signalCode === null) {
      app.kill();
      await appExited;
    }
    try { await db.query("DROP SCHEMA IF EXISTS " + schema + " CASCADE"); }
    finally { await db.end(); }
  }
}

run().catch(error => { console.error(error.message); process.exitCode = 1; });
