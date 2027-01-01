import { NextRequest, NextResponse } from "next/server";
import { verifyJWT } from "@/server/auth/jwt";
import { canAccessPath, getDefaultRouteForRole, normalizeUserRole } from "@/lib/auth-edge";

const ACCESS_TOKEN_COOKIE = "skarion_access_token";
const CANDIDATE_TOKEN_COOKIE = "skarion_candidate_token";

const PUBLIC_FILE = /\.(.*)$/;

// The pre-existing anonymous magic-link routes (/api/portal/<portal_token>/...)
// stay public unchanged — the token itself is the secret, same as before this
// feature existed. Only the new /api/portal/me/* and /api/portal/auth/* paths are
// real, session-gated endpoints; distinguish by the literal second path segment.
function isLegacyAnonymousPortalPath(pathname: string) {
  const match = pathname.match(/^\/api\/portal\/([^/]+)(?:\/|$)/);
  if (!match) return false;
  return match[1] !== "me" && match[1] !== "auth";
}

function isPortalAuthPublicPath(pathname: string) {
  return (
    pathname === "/portal/login" ||
    pathname === "/portal/reset-password" ||
    pathname.startsWith("/portal/invite/") ||
    pathname.startsWith("/api/portal/auth/") ||
    pathname.startsWith("/api/portal/invite/")
  );
}

function isPublicPath(pathname: string) {
  return (
    // The home page is only a redirect to the login surface. Do not inspect a
    // possibly stale session cookie here; a rotated/invalid token must never
    // turn the public entry point into a 500 before the redirect can run.
    pathname === "/" ||
    pathname === "/login" ||
    pathname === "/signup" ||
    pathname === "/privacy" ||
    pathname === "/resume-print" ||
    isPortalAuthPublicPath(pathname) ||
    isLegacyAnonymousPortalPath(pathname) ||
    pathname.startsWith("/api/public") ||
    pathname === "/api/health" ||
    pathname === "/api/bootstrap" ||
    pathname === "/api/signin" ||
    pathname === "/api/skarion-ai" ||
    pathname === "/api/integrations/gmail/callback" ||
    pathname === "/api/integrations/talent-os/webhook" ||
    pathname === "/api/webhooks/gmail" ||
    pathname.startsWith("/api/auth") ||
    pathname.startsWith("/_next") ||
    pathname === "/favicon.ico" ||
    // Static files only. An API address containing a dot still needs sign-in.
    (!pathname.startsWith("/api/") && PUBLIC_FILE.test(pathname))
  );
}


// Vercel Cron invokes this without a session cookie — gated by a bearer secret
// instead. The route itself re-checks the same secret (defense in depth).
function isCronAuthorized(req: NextRequest, pathname: string) {
  if (!pathname.startsWith("/api/cron")) return false;
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  return req.headers.get("authorization") === `Bearer ${secret}`;
}

// The A4 Extension API (/api/extension/v1/*) is called by an external browser
// extension / MCP server with no session cookie — it authenticates via a bearer
// "tos_..." token hashed (SHA-256) against extension_api_keys, done inside each
// route handler by authenticateExtension(). Let these paths reach the handler so
// that auth gate can run instead of middleware's generic session-cookie check
// short-circuiting them with a 401 before they ever get there. Admin key
// management (/api/admin/extension-keys) is deliberately NOT bypassed — that stays
// staff-session-gated.
function isExtensionApiPath(pathname: string) {
  return pathname.startsWith("/api/extension/v1/");
}

// The transcription PC uploads calls with a bearer token and no staff cookie. Only
// these exact method/path pairs pass; each handler checks the upload key (isIngestAuthorized).
function isCallIngestPath(pathname: string, method: string) {
  const run = "^/api/call-intelligence/v1/runs/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}";
  if (method === "POST") {
    return pathname === "/api/call-intelligence/v1/ingest" || new RegExp(`${run}/finalize$`, "i").test(pathname);
  }
  if (method === "PUT") return new RegExp(`${run}/(?:audio|hypotheses/\\d{1,4})$`, "i").test(pathname);
  // Recordings for the PC to fetch: the list, and one meeting folder.
  if (method === "GET" && /^\/api\/call-intelligence\/v1\/recordings(?:\/[A-Za-z0-9]{1,128})?$/.test(pathname)) return true;
  return method === "GET" && new RegExp(`${run}$`, "i").test(pathname);
}

// The legacy MCP connector checks mcp_live_* directly. Apply Desk uses its
// own OAuth bearer check and a public protected-resource metadata endpoint.
function isMcpApiPath(pathname: string) {
  return pathname === "/api/mcp" || pathname === "/api/mcp/apply-desk" ||
    pathname === "/.well-known/oauth-protected-resource/api/mcp/apply-desk" ||
    pathname === "/.well-known/oauth-authorization-server" ||
    ["/api/mcp/apply-desk/register","/api/mcp/apply-desk/token","/api/mcp/apply-desk/revoke"].includes(pathname);
}

// Browser finalization uses the registered PC credential and the lease for this
// job. Its handlers must receive the call even when the PC has no staff cookie.
function isBrowserWorkerMachinePath(pathname: string, method: string) {
  return pathname === "/api/browser-worker/v2/claims" ||
    pathname === "/api/browser-worker/v2/pilot/device" ||
    pathname === "/api/browser-worker/v3/claims" ||
    (method === "POST" && (
      pathname === "/api/browser-worker/v3/check-in" ||
      pathname === "/api/browser-worker/v3/availability" ||
      pathname === "/api/browser-worker/v3/review-inventory" ||
      pathname === "/api/browser-worker/v3/window-colors" ||
      // The handler authenticates the one worker PC allowed to reset candidates' account passwords.
      pathname === "/api/browser-worker/v3/account-sweep" ||
      // A one-use inspection key grants no candidate or preparation access.
      pathname === "/api/browser-worker/v3/portal-profiles/inspect" ||
      // The handlers authenticate the registered worker and current job lease.
      pathname === "/api/browser-worker/v3/portal-profiles/cases" ||
      /^\/api\/browser-worker\/v3\/jobs\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\/navigator$/.test(pathname)
    )) ||
    /^\/api\/browser-worker\/v2\/runs\/[a-f0-9-]+\/(artifact|facts|result)$/.test(pathname) ||
    /^\/api\/browser-worker\/v3\/jobs\/[a-f0-9-]+\/(artifact|facts|result)$/.test(pathname) ||
    /^\/api\/browser-worker\/v3\/handoffs\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(pathname) && (method === "GET" || method === "POST") ||
    (method === "POST" &&
      /^\/api\/browser-worker\/v3\/jobs\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\/(browser-attempt|browser-receipt|submission-observation|handoff|review-draft-loss|review-submitted|stuck-step)$/.test(pathname));
}

// Account operations have no staff cookie. Only these three method/path
// pairs can use the reviewed protocol. The handler authenticates both tokens
// and checks the current tenant, account and ticket before opening the vault.
function reviewedAccountRequest(req: NextRequest, path: string) {
  const match = /^\/api\/browser-worker\/v3\/jobs\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\/(credential|credential-outcome)$/.exec(path);
  return !!match && (req.method === "POST" || (req.method === "GET" && match[1] === "credential")) &&
    req.headers.get("x-talentos-account-route") === "reviewed-v1" &&
    /^Bearer tbwq_[a-f0-9]{64}$/.test(req.headers.get("authorization") ?? "") &&
    /^tblq_[a-f0-9]{64}$/.test(req.headers.get("x-browser-worker-lease") ?? "");
}

// The ordinary (not reviewed) account calls a worker makes while it signs up,
// signs in or recovers an account on the leased ticket's own site. They have no
// staff cookie either. Both tokens must be present here, and each handler then
// checks the registered worker, the live lease, the site and the owner's switches.
function workerAccountRequest(req: NextRequest, path: string) {
  const match = /^\/api\/browser-worker\/v3\/jobs\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\/(credential|credential-outcome|account-context|account-recovery(?:\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\/(?:requested|link|password|outcome))?)$/.exec(path);
  if (!match || req.headers.has("x-talentos-account-route")) return false;
  const action = match[1];
  const methods = action === "credential" ? ["GET", "POST"]
    : action === "account-context" || action.endsWith("/link") ? ["GET"] : ["POST"];
  return methods.includes(req.method) &&
    /^Bearer tbwq_[a-f0-9]{64}$/.test(req.headers.get("authorization") ?? "") &&
    /^tblq_[a-f0-9]{64}$/.test(req.headers.get("x-browser-worker-lease") ?? "");
}

// CRM calls these machine-to-machine endpoints with CRM_INTEGRATION_SECRET.
// Let only those exact paths through the session gate after validating that
// credential here; each route handler repeats the check as defense in depth.
const CRM_INTEGRATION_PATHS = new Set([
  "/api/integrations/crm/companies",
  "/api/integrations/crm/candidates",
  "/api/integrations/crm/candidate-outreach",
  "/api/integrations/crm/recruiter-workspace",
  "/api/integrations/crm/ai/chat/completions",
]);

function isCrmIntegrationAuthorized(req: NextRequest, pathname: string) {
  if (!CRM_INTEGRATION_PATHS.has(pathname)) return false;
  const secret = process.env.CRM_INTEGRATION_SECRET;
  if (!secret) return false;
  const presented =
    req.headers.get("authorization")?.replace(/^Bearer\s+/i, "").trim() ||
    req.headers.get("x-crm-integration-secret")?.trim();
  return Boolean(presented && presented === secret);
}

function getExtensionCorsResponse(req: NextRequest): NextResponse {
  const origin = req.headers.get("origin") || "*";
  if (req.method === "OPTIONS") {
    return new NextResponse(null, {
      status: 204,
      headers: {
        "Access-Control-Allow-Origin": origin,
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
        "Access-Control-Allow-Headers": "Authorization, Content-Type, Idempotency-Key, X-TalentOS-Client",
        "Access-Control-Allow-Credentials": "true",
      },
    });
  }
  const res = NextResponse.next();
  res.headers.set("Access-Control-Allow-Origin", origin);
  res.headers.set("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.headers.set("Access-Control-Allow-Headers", "Authorization, Content-Type, Idempotency-Key, X-TalentOS-Client");
  res.headers.set("Access-Control-Allow-Credentials", "true");
  return res;
}

// An external job-crawler bot has no session cookie either — same bearer-secret
// pattern as cron, scoped to only the two endpoints it actually calls (not /status or
// /stream, which stay behind normal staff auth). Route itself re-checks the key too.
// Also accepts CRON_SECRET so cron jobs can trigger crawler ingestion if desired.
function isCrawlerAuthorized(req: NextRequest, pathname: string) {
  if (pathname !== "/api/integrations/crawler/jobs" && pathname !== "/api/integrations/crawler/heartbeat") return false;
  const authHeader = req.headers.get("authorization");
  const crawlerKey = process.env.CRAWLER_API_KEY;
  if (crawlerKey && authHeader === `Bearer ${crawlerKey}`) return true;
  // Fallback: allow cron secret to invoke crawler endpoints for scheduled crawls
  const cronSecret = process.env.CRON_SECRET;
  if (cronSecret && authHeader === `Bearer ${cronSecret}`) return true;
  return false;
}

// The nightly OpenJobData GitHub Actions workflow, and the generic job-sources
// dispatcher (src/app/api/job-agent/sources/dispatch/route.ts) that fans out to
// TheirStack/LinkUp/etc., both have no session cookie either — same bearer-secret
// (CRON_SECRET) pattern as /api/cron/*, scoped to just these two endpoints. Each
// route re-checks the secret too (defense in depth).
const OPEN_JOB_DATA_STYLE_PATHS = new Set([
  "/api/job-agent/openjobdata-ingest",
  "/api/admin/retry-failed-since",
  // Workflow dispatch is also called by the Worker itself and by the
  // scheduled GitHub dispatcher without a browser session.
  "/api/application-ai-workflows/dispatch",
  // match-score's own handler has no auth check of its own (relies entirely
  // on this middleware gate) - only bypass its normal session requirement
  // for the CRON_SECRET-bearing server-to-server call retry-failed-since
  // makes; anonymous requests still fall through to the session check below.
  "/api/jobs/match-score",
]);
function isOpenJobDataIngestAuthorized(req: NextRequest, pathname: string) {
  if (!OPEN_JOB_DATA_STYLE_PATHS.has(pathname)) return false;
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  return req.headers.get("authorization") === `Bearer ${secret}`;
}

function isJobCeoAuthorized(req: NextRequest, pathname: string) {
  if (
    pathname === "/api/job-ceo/dispatch" ||
    pathname === "/api/job-ceo/enrich" ||
    pathname === "/api/job-ceo/recovery-queue/retry"
  ) {
    const secret = process.env.CRON_SECRET;
    if (!secret) return false;
    return req.headers.get("authorization") === `Bearer ${secret}`;
  }
  // Adzuna's GitHub Action polls its specific run after dispatch. Permit only
  // the read-only run status route with CRON_SECRET; staging, cancellation,
  // deletion, and all other run-management endpoints remain staff-session-only.
  if (req.method === "GET" && /^\/api\/job-ceo\/runs\/[^/]+$/.test(pathname)) {
    const secret = process.env.CRON_SECRET;
    if (!secret) return false;
    return req.headers.get("authorization") === `Bearer ${secret}`;
  }
  // effective-keywords, seen-external-ids and target-companies are the read paths the
  // agency-source scripts (actalent_ingest.py, broadstaff_ingest.py) call
  // alongside /api/job-ceo/ingest - each route already carries its own
  // identical JOB_CEO_INGEST_SECRET bearer check, but that check is
  // unreachable without this middleware exemption: this gate's default,
  // for anything not listed here, is to require a staff session cookie,
  // which a scheduled script has no way to present. Missing this exemption
  // produced a 401 "Authentication required" from middleware itself, before
  // either route's own auth logic ever ran - both scripts already degrade
  // gracefully when these calls fail (falling back to static keywords /
  // fetching every candidate), so the symptom was silent reduced coverage,
  // not a hard crash, until this was traced down.
  if (
    pathname === "/api/job-ceo/ingest" ||
    pathname === "/api/job-ceo/effective-keywords" ||
    pathname === "/api/job-ceo/seen-external-ids" ||
    pathname === "/api/job-ceo/target-companies" ||
    pathname === "/api/job-ceo/active-fields"
  ) {
    const secret = process.env.JOB_CEO_INGEST_SECRET;
    if (!secret) return false;
    return req.headers.get("authorization") === `Bearer ${secret}`;
  }
  return false;
}

// The AI key readiness endpoint is hit by GitHub Actions deployment CI — it has no
// session cookie but authenticates via CRON_SECRET Bearer in the route handler.
// Middleware must let it through so the route can apply its own auth logic.
function isAiKeyReadinessAuthorized(req: NextRequest, pathname: string) {
  if (pathname !== "/api/admin/ai-key-readiness") return false;
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  return req.headers.get("authorization") === `Bearer ${secret}`;
}

// Candidate-session-gated paths: everything under /portal (except the public
// login/invite pages already excluded above) and /api/portal/me/*. Entirely
// separate cookie/JWT from staff — never touches ACCESS_TOKEN_COOKIE or the
// profiles table, so staff auth and the job-application routes are unaffected.
function isCandidatePortalPath(pathname: string) {
  if (pathname.startsWith("/api/portal/me")) return true;
  return pathname === "/portal" || pathname.startsWith("/portal/");
}

async function getVerifiedCandidateSession(token: string) {
  const jwtPayload = await verifyJWT(token);
  if (!jwtPayload || jwtPayload.type !== "candidate") return null;
  return { candidateId: jwtPayload.user_id };
}

export async function middleware(req: NextRequest) {
  const { pathname, search } = req.nextUrl;
  if (isPublicPath(pathname)) return NextResponse.next();

  if (isCandidatePortalPath(pathname)) {
    const candidateToken = req.cookies.get(CANDIDATE_TOKEN_COOKIE)?.value;
    const candidateSession = candidateToken ? await getVerifiedCandidateSession(candidateToken) : null;
    if (candidateSession) {
      const res = NextResponse.next();
      res.headers.set("x-skarion-candidate-id", candidateSession.candidateId);
      return res;
    }
    if (pathname.startsWith("/api")) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const portalLoginUrl = req.nextUrl.clone();
    portalLoginUrl.pathname = "/portal/login";
    portalLoginUrl.search = "";
    portalLoginUrl.searchParams.set("next", `${pathname}${search}`);
    return NextResponse.redirect(portalLoginUrl);
  }
  // Extension API paths: skip middleware auth entirely — each route handler
  // authenticates via its own authenticateExtension() call and handles CORS
  // via withExtensionCors(). Intercepting here drops CORS headers on Cloudflare Workers.
  if (isExtensionApiPath(pathname)) return NextResponse.next();
  if (isMcpApiPath(pathname)) return NextResponse.next();
  if (isCallIngestPath(pathname, req.method)) return NextResponse.next();
  if (isBrowserWorkerMachinePath(pathname, req.method)) return NextResponse.next();
  // Permit only dispatch to the handler. It authenticates the registered
  // worker and unexpired lease and rechecks the pinned grant for this operation.
  if (req.method==="GET" &&
      /^\/api\/browser-worker\/v3\/jobs\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\/portal-access$/.test(pathname) &&
      /^Bearer tbwq_[a-f0-9]{64}$/.test(req.headers.get("authorization")??"") &&
      /^tblq_[a-f0-9]{64}$/.test(req.headers.get("x-browser-worker-lease")??"")) return NextResponse.next();
  if (req.method==="POST" &&
      /^\/api\/browser-worker\/v3\/jobs\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\/(?:visual-recovery\/(?:reserve|authorize|outcome)|freefall-shadow)$/.test(pathname) &&
      /^Bearer tbwq_[a-f0-9]{64}$/.test(req.headers.get("authorization")??"") &&
      /^tblq_[a-f0-9]{64}$/.test(req.headers.get("x-browser-worker-lease")??"")) return NextResponse.next();
  if (reviewedAccountRequest(req, pathname)) return NextResponse.next();
  if (workerAccountRequest(req, pathname)) return NextResponse.next();
  if (isCrmIntegrationAuthorized(req, pathname)) return NextResponse.next();
  if (isCronAuthorized(req, pathname)) return NextResponse.next();
  if (isCrawlerAuthorized(req, pathname)) return NextResponse.next();
  if (isOpenJobDataIngestAuthorized(req, pathname)) return NextResponse.next();
  if (isJobCeoAuthorized(req, pathname)) return NextResponse.next();
  if (isAiKeyReadinessAuthorized(req, pathname)) return NextResponse.next();

  const token = req.cookies.get(ACCESS_TOKEN_COOKIE)?.value;
  // A token issued by an older build may no longer verify after a secret
  // rotation. Clear it immediately so the browser does not keep sending a
  // permanently-invalid cookie and turning every API call into a 401.
  const tokenPayload = token ? await verifyJWT(token) : null;
  if (tokenPayload?.mfa_pending && (pathname.startsWith("/ai-apply-queue/desk") ||
      pathname.startsWith("/api/ai-apply-queue/desk/"))) {
    return NextResponse.json({error:"Complete staff verification first."},{status:403});
  }
  if (token && !tokenPayload) {
    if (pathname.startsWith("/api")) {
      const response = NextResponse.json({ error: "Authentication required" }, { status: 401 });
      response.cookies.delete(ACCESS_TOKEN_COOKIE);
      response.cookies.delete("skarion_refresh_token");
      return response;
    }
    const loginUrl = req.nextUrl.clone();
    loginUrl.pathname = "/login";
    loginUrl.search = "";
    loginUrl.searchParams.set("next", `${pathname}${search}`);
    const response = NextResponse.redirect(loginUrl);
    response.cookies.delete(ACCESS_TOKEN_COOKIE);
    response.cookies.delete("skarion_refresh_token");
    return response;
  }
  // Next.js middleware runs in the Edge runtime. Never query PostgreSQL here:
  // node-postgres imports Node's `crypto` module, which Edge rejects before a
  // connection is attempted and previously turned every valid session into a
  // 401. The HMAC-signed, expiring JWT is the authentication boundary here;
  // route handlers that need current profile state continue to verify it in the
  // Node-compatible application runtime.
  const session = tokenPayload && tokenPayload.type !== "candidate"
    ? { userId: tokenPayload.user_id, role: normalizeUserRole(tokenPayload.role) }
    : null;
  if (session) {
    if (!canAccessPath(session.role, pathname)) {
      if (pathname.startsWith("/api")) {
        return NextResponse.json({ error: "Permission denied" }, { status: 403 });
      }

      const redirectUrl = req.nextUrl.clone();
      redirectUrl.pathname = getDefaultRouteForRole(session.role);
      redirectUrl.search = "";
      return NextResponse.redirect(redirectUrl);
    }

    const res = NextResponse.next();
    res.headers.set("x-skarion-user-id", session.userId);
    res.headers.set("x-skarion-role", session.role);
    return res;
  }

  if (pathname.startsWith("/api")) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  }

  const loginUrl = req.nextUrl.clone();
  loginUrl.pathname = "/login";
  loginUrl.search = "";
  loginUrl.searchParams.set("next", `${pathname}${search}`);
  return NextResponse.redirect(loginUrl);
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
