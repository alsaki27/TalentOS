import worker from "./.open-next/worker.js";
import { deskRequestAllowed } from "./src/lib/applyDeskOrigin.ts";
import { applyNavigatorRuntime } from "./src/lib/navigatorRuntime.ts";
import { getDueTeamActivityReportPeriods } from "./src/lib/teamActivityEmailSchedule.ts";
import { getDueEmailReminderSlot } from "./src/lib/emailReminderSchedule.ts";
import { isEasyApplyRecheckTick } from "./src/lib/easyApplyRecheckSchedule.ts";

// TalentOS' Postgres moved from Neon (HTTP) to a self-hosted server, which a
// Worker can only reach over TCP. A Worker cannot verify that server's
// self-signed certificate - Cloudflare's socket API exposes no way to supply a CA
// or skip verification - so production goes through Cloudflare Hyperdrive, which
// connects from Cloudflare's network and pools connections to the origin.
//
// Hyperdrive is a binding, not an environment variable, so its connection string
// only exists at request time. Copying it into process.env here keeps
// src/server/db/neon.ts free of any runtime-specific lookup: that module reads
// process.env.DATABASE_URL and nothing else, in the Worker, in Node scripts and
// in tests alike.
//
// If the binding is absent (local `wrangler dev`, or before the Hyperdrive config
// is created) the DATABASE_URL secret is left in place, so nothing breaks - the
// Worker simply tries to connect directly.
function applyHyperdrive(env) {
  const connectionString = env?.HYPERDRIVE?.connectionString;
  if (!connectionString) return;
  globalThis.__TALENTOS_HYPERDRIVE_CONNECTION_STRING = connectionString;
  if (process.env.DATABASE_URL === connectionString) return; // already applied in this isolate
  process.env.DATABASE_URL = connectionString;
}

function applyRuntimeSecrets(env) {
  // The answer rollout does not authorize unrelated queued agents or mail.
  process.env.TALENTOS_OUTBOX_SCOPE = typeof TALENTOS_OUTBOX_POLICY === "undefined" ? "answers" : TALENTOS_OUTBOX_POLICY;
  applyNavigatorRuntime(env, typeof TALENTOS_MATCHING_POLICY === "undefined" ? "" : TALENTOS_MATCHING_POLICY);
  const runtimeJwtSecret =
    env?.JWT_SECRET ??
    env?.AI_KEYS_ENCRYPTION_SECRET ??
    process.env.JWT_SECRET ??
    process.env.AI_KEYS_ENCRYPTION_SECRET;
  if (typeof runtimeJwtSecret === "string" && runtimeJwtSecret.length > 0) {
    globalThis.__TALENTOS_JWT_SECRET = runtimeJwtSecret;
  }
  if (typeof env?.CRON_SECRET === "string" && env.CRON_SECRET.length > 0) {
    process.env.CRON_SECRET = env.CRON_SECRET;
  }
  if (typeof env?.JOB_AGENT_NIGHTLY_ENABLED === "string") {
    process.env.JOB_AGENT_NIGHTLY_ENABLED = env.JOB_AGENT_NIGHTLY_ENABLED;
  }
  for (const name of [
    "BROWSER_WORKER_PREPARE_ENABLED",
    "BROWSER_WORKER_QUEUE_ENABLED",
    "BROWSER_WORKER_ENVIRONMENT",
    "BROWSER_WORKER_PRODUCTION_PILOT_APPLICATION_ID",
    "AI_APPLY_QUEUE_ENABLED",
    "AI_APPLY_DESK_ENABLED",
    "APPLY_DESK_AUTH",
    "APPLY_DESK_ORIGIN",
    "EASY_APPLY_TAGS_ENABLED",
    "EASY_APPLY_RECHECKS_ENABLED",
    "EASY_APPLY_RECHECK_ALLOWED_ORIGINS",
    "AI_APPLY_ROLLOUT",
    "AI_APPLY_PILOT_CANDIDATE_IDS",
    "AI_APPLY_PILOT_APPLICATION_IDS",
    "AI_APPLY_SUBMISSION_ENABLED",
    "AI_APPLY_BROWSER_SUBMIT_SITES",
    "AI_APPLY_LINKEDIN_BROWSER_SUBMIT_ENABLED",
  ]) {
    const value = env?.[name];
    if (typeof value === "string") process.env[name] = value;
    else delete process.env[name];
  }
  applyHyperdrive(env);
}

async function handleFetch(request, env, ctx) {
    applyRuntimeSecrets(env);
    if (!deskRequestAllowed(request.url, env.APPLY_DESK_ORIGIN)) {
      return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
    }
    const response = await worker.fetch(request, env, ctx);
    // Cloudflare Web Analytics injects a RUM beacon into HTML responses. The
    // beacon is routinely blocked by Brave/ad blockers as ERR_BLOCKED_BY_CLIENT
    // and creates a noisy console error for every page load. The app already
    // uses private/no-store HTML responses, so no-transform is safe here and
    // tells the edge not to rewrite the response body.
    const contentType = response.headers.get("content-type") ?? "";
    if (!contentType.toLowerCase().includes("text/html")) return response;
    const headers = new Headers(response.headers);
    const cacheControl = headers.get("cache-control") ?? "private, no-store";
    if (!/\bno-transform\b/i.test(cacheControl)) {
      headers.set("cache-control", `${cacheControl}, no-transform`);
    }
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

export default {
  async fetch(request, env, ctx) {
    return handleFetch(request, env, ctx);
  },
  // One stage per minute, awaited inside the Cron event. Cloudflare waits for
  // scheduled() (up to 15 minutes), unlike HTTP waitUntil which is cut off 30s
  // after the response. Claim locking makes UI/GitHub/Cron overlap safe.
  async scheduled(controller, env, ctx) {
    const cron = controller.cron;
    const isMinuteTick = cron === "* * * * *";
    const isNightlyStart = cron === "0 18 * * *"; // 12:00 AM Asia/Dhaka
    const isHistoryRetention = cron === "5 18 * * *"; // 12:05 AM Asia/Dhaka
    const isCandidateLoggingStart = cron === "0 23 * * *"; // 5:00 AM Asia/Dhaka
    if (!isMinuteTick && !isNightlyStart && !isHistoryRetention && !isCandidateLoggingStart) return;

    const secret = env?.CRON_SECRET;
    if (typeof secret !== "string" || secret.length === 0) {
      throw new Error("CRON_SECRET is required for scheduled TalentOS jobs");
    }

    const baseUrl = env?.TALENTOS_BASE_URL || "https://talent.skarion.com";
    const tasks = [];
    if (isMinuteTick) tasks.push((async () => {
      const response = await fetch(`${baseUrl}/api/cron/browser-handoffs`, {
        method: "POST", signal: AbortSignal.timeout(75_000),
        headers: { Authorization: `Bearer ${secret}`, Accept: "application/json" },
      });
      if (!response.ok) throw new Error(`Browser handoff expiry failed with HTTP ${response.status}`);
    })());
    // Calls uploaded by the transcription PC. Off until its token is set.
    if (isMinuteTick && (env?.CALL_INGEST_TOKEN || env?.CALL_INGEST_TOKEN_SHA256)) tasks.push((async () => {
      const response = await fetch(`${baseUrl}/api/cron/call-processing`, {
        method: "POST", signal: AbortSignal.timeout(120_000),
        headers: { Authorization: `Bearer ${secret}`, Accept: "application/json" },
      });
      if (!response.ok) throw new Error(`Call processing failed with HTTP ${response.status}`);
    })());
    // Minutes and access emails for calls. Off unless call email is switched on.
    if (isMinuteTick && env?.CALL_EMAIL_ENABLED === "true") tasks.push((async () => {
      const response = await fetch(`${baseUrl}/api/cron/call-email`, {
        signal: AbortSignal.timeout(90_000),
        headers: { Authorization: `Bearer ${secret}`, Accept: "application/json" },
      });
      if (!response.ok) throw new Error(`Call email failed with HTTP ${response.status}`);
    })());
    // Tells admins at the end of the day which calls still wait to be matched. Same switch as call email.
    if (isMinuteTick && env?.CALL_EMAIL_ENABLED === "true") tasks.push((async () => {
      const response = await fetch(`${baseUrl}/api/cron/call-digest`, {
        signal: AbortSignal.timeout(90_000),
        headers: { Authorization: `Bearer ${secret}`, Accept: "application/json" },
      });
      if (!response.ok) throw new Error(`Call digest failed with HTTP ${response.status}`);
    })());
    // Asks job boards whether waiting tickets' postings are still listed.
    if (isMinuteTick && env?.AI_APPLY_AGENTS_ENABLED === "true") tasks.push((async () => {
      const response = await fetch(`${baseUrl}/api/cron/posting-liveness`, {
        method: "POST", signal: AbortSignal.timeout(75_000),
        headers: { Authorization: `Bearer ${secret}`, Accept: "application/json" },
      });
      if (!response.ok) throw new Error(`Posting check failed with HTTP ${response.status}`);
    })());
    // Durable AI Apply work is processed from the outbox, awaited in this Cron
    // invocation, and isolated from other minute tasks by Promise.allSettled.
    if (isMinuteTick && env?.AI_APPLY_AGENTS_ENABLED === "true") tasks.push((async () => {
      const response = await fetch(`${baseUrl}/api/cron/ai-apply-agents`, {
        method: "POST", signal: AbortSignal.timeout(75_000),
        headers: { Authorization: `Bearer ${secret}`, Accept: "application/json" },
      });
      if (!response.ok) throw new Error(`AI Apply agent outbox dispatch failed with HTTP ${response.status}`);
      const outcome = await response.json();
      if (outcome.claimed) console.log("[AI Apply agent outbox]", outcome);
    })());
    // The route picks who is due; most ticks have nobody.
    if (isMinuteTick && env?.AI_APPLY_AGENTS_ENABLED === "true" &&
        new Date(controller.scheduledTime).getUTCMinutes() % 10 === 3) tasks.push((async () => {
      const response = await fetch(`${baseUrl}/api/cron/answer-audit`, {
        method: "POST", signal: AbortSignal.timeout(120_000),
        headers: { Authorization: `Bearer ${secret}`, Accept: "application/json" },
      });
      if (!response.ok) throw new Error(`Answer audit failed with HTTP ${response.status}`);
    })());
    // Hourly: how much each OpenCode key has left.
    if (isMinuteTick && new Date(controller.scheduledTime).getUTCMinutes() === 7) tasks.push((async () => {
      const response = await fetch(`${baseUrl}/api/cron/opencode-usage`, {
        method: "POST", signal: AbortSignal.timeout(120_000),
        headers: { Authorization: `Bearer ${secret}`, Accept: "application/json" },
      });
      if (!response.ok) throw new Error(`OpenCode limit check failed with HTTP ${response.status}`);
    })());
    // Once a day, at 06:17 Asia/Dhaka.
    if (isMinuteTick && env?.AI_APPLY_AGENTS_ENABLED === "true" &&
        new Date(controller.scheduledTime).getUTCHours() === 0 && new Date(controller.scheduledTime).getUTCMinutes() === 17) tasks.push((async () => {
      const response = await fetch(`${baseUrl}/api/cron/gap-finder`, {
        method: "POST", signal: AbortSignal.timeout(120_000),
        headers: { Authorization: `Bearer ${secret}`, Accept: "application/json" },
      });
      if (!response.ok) throw new Error(`Gap finder failed with HTTP ${response.status}`);
    })());
    // Once a day: restores a prompt version that people now accept much less often.
    if (isMinuteTick && env?.AI_APPLY_AGENTS_ENABLED === "true" &&
        new Date(controller.scheduledTime).getUTCHours() === 0 && new Date(controller.scheduledTime).getUTCMinutes() === 27) tasks.push((async () => {
      const response = await fetch(`${baseUrl}/api/cron/prompt-rollback`, {
        method: "POST", signal: AbortSignal.timeout(75_000),
        headers: { Authorization: `Bearer ${secret}`, Accept: "application/json" },
      });
      if (!response.ok) throw new Error(`Prompt rollback check failed with HTTP ${response.status}`);
    })());
    if (isEasyApplyRecheckTick(cron, controller.scheduledTime) &&
        env?.EASY_APPLY_TAGS_ENABLED === "true" && env?.EASY_APPLY_RECHECKS_ENABLED === "true") {
      tasks.push((async () => {
        const request = new Request(`${baseUrl}/api/cron/easy-apply-recheck`, {
          method: "POST",
          headers: { Authorization: `Bearer ${secret}` },
          signal: AbortSignal.timeout(75_000),
        });
        const response = await handleFetch(request, env, ctx);
        if (!response.ok) throw new Error(`Scheduled Easy Apply verification failed with HTTP ${response.status}`);
        const outcome = await response.json();
        console.log("[scheduled Easy Apply verification]", outcome);
      })());
    }
    if (isMinuteTick && env?.AI_APPLY_QUEUE_ENABLED === "true") tasks.push((async () => {
      const response = await handleFetch(new Request(`${baseUrl}/api/cron/linkedin-submission-reconcile`, {
        method: "POST",
        headers: { Authorization: `Bearer ${secret}` },
        signal: AbortSignal.timeout(75_000),
      }), env, ctx);
      if (!response.ok) throw new Error(`Scheduled LinkedIn submission verification failed with HTTP ${response.status}`);
      const outcome = await response.json();
      if (outcome.checked || outcome.lookupErrors) console.log("[scheduled LinkedIn submission verification]", outcome);
    })());
    if (isMinuteTick || isCandidateLoggingStart) tasks.push((async () => {
      const response = await fetch(`${baseUrl}/api/cron/scheduled-candidate-logging`, {
        method:"POST",signal:AbortSignal.timeout(75_000),headers:{Authorization:`Bearer ${secret}`,
          "X-Scheduled-Logging-Trigger":isCandidateLoggingStart?"daily":"tick"},
      });
      const body=await response.text();
      if(!response.ok) throw new Error(`Scheduled candidate logging tick failed with HTTP ${response.status}: ${body.slice(0,500)}`);
      console.log(`[scheduled candidate logging] ${body.slice(0,500)}`);
    })());
    if (isMinuteTick) {
      tasks.push((async () => {
        const response = await fetch(`${baseUrl}/api/cron/account-recovery`, {
          method: "POST", signal: AbortSignal.timeout(75_000),
          headers: { Authorization: `Bearer ${secret}`, Accept: "application/json" },
        });
        if (!response.ok) throw new Error(`Employer account recovery expiry failed with HTTP ${response.status}`);
      })());
      tasks.push((async () => {
        const response = await fetch(`${baseUrl}/api/cron/approved-resume-pdfs`, {
            method: "POST", signal: AbortSignal.timeout(75_000),
            headers: {
              Authorization: `Bearer ${secret}`,
              "X-Sweep-Unpublished": new Date(controller.scheduledTime).getUTCMinutes() === 10 ? "1" : "0",
            },
        });
        if (!response.ok) throw new Error(`Approved résumé processing failed with HTTP ${response.status}`);
      })());
      // Independent of scheduled matching: these reviews are already saved
      // with ATS; this task only fills their advisory AI assessment.
      tasks.push((async () => {
        const response=await fetch(`${baseUrl}/api/cron/candidate-review-ai`,{
          method:"POST",signal:AbortSignal.timeout(75_000),
          headers:{Authorization:`Bearer ${secret}`,Accept:"application/json"},
        });
        if(!response.ok) throw new Error(`Review AI recovery failed with HTTP ${response.status}`);
      })());
      const reportPeriods = getDueTeamActivityReportPeriods(new Date(controller.scheduledTime));
      const emailReminderSlot = getDueEmailReminderSlot(new Date(controller.scheduledTime));
      tasks.push((async () => {
        const response = await fetch(`${baseUrl}/api/application-ai-workflows/dispatch`, {
          method: "GET",
          headers: { Authorization: `Bearer ${secret}` },
        });
        const body = await response.text();
        if (!response.ok) {
          throw new Error(`AI pipeline scheduled dispatch failed with HTTP ${response.status}: ${body.slice(0, 500)}`);
        }
        console.log(`[scheduled pipeline dispatch] ${body.slice(0, 500)}`);
      })());
      tasks.push((async () => {
        const response = await fetch(`${baseUrl}/api/cron/job-agent-poll`, {
          method: "POST",
          headers: { Authorization: `Bearer ${secret}`, Accept: "application/json" },
        });
        const body = await response.text();
        if (!response.ok) {
          throw new Error(`Job Agent poll failed with HTTP ${response.status}: ${body.slice(0, 1000)}`);
        }
        let pollErrors = 0;
        try { pollErrors = Number(JSON.parse(body)?.pollErrors ?? 0); } catch { /* body is logged below */ }
        if (pollErrors > 0) console.warn(`[scheduled Job Agent poll] ${pollErrors} Apify status check(s) failed: ${body.slice(0, 1000)}`);
        else console.log(`[scheduled Job Agent poll] ${body.slice(0, 500)}`);
      })());
      for (const period of reportPeriods) tasks.push((async () => {
        const response = await fetch(`${baseUrl}/api/cron/team-activity-report?period=${period}`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${secret}`,
            Accept: "application/json",
          },
        });
        const body = await response.text();
        if (!response.ok) {
          throw new Error(`Scheduled ${period} team activity report failed with HTTP ${response.status}: ${body.slice(0, 500)}`);
        }
        console.log(`[scheduled ${period} team activity report] ${body.slice(0, 500)}`);
      })());
      if (emailReminderSlot) tasks.push((async () => {
        const response = await fetch(`${baseUrl}/api/cron/email-reminders?slot=${encodeURIComponent(emailReminderSlot.key)}`, {
          method: "POST",
          headers: { Authorization: `Bearer ${secret}`, Accept: "application/json" },
        });
        const body = await response.text();
        if (!response.ok) throw new Error(`Email reminder digest failed with HTTP ${response.status}: ${body.slice(0, 1000)}`);
        console.log(`[scheduled email reminder digest] ${body.slice(0, 500)}`);
      })());
    }
    if (isNightlyStart) tasks.push((async () => {
      const response = await fetch(`${baseUrl}/api/cron/job-agent`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${secret}`,
          "X-Job-Agent-Invocation": "scheduled",
          "X-Job-Agent-Request-Id": `cloudflare-${controller.scheduledTime}`,
          Accept: "application/json",
          "Content-Type": "application/json",
        },
        body: "{}",
      });
      const body = await response.text();
      if (!response.ok) throw new Error(`Nightly Job Agent start failed with HTTP ${response.status}: ${body.slice(0, 1000)}`);
      console.log(`[scheduled nightly Job Agent] ${body.slice(0, 1000)}`);
    })());
    if (isHistoryRetention) tasks.push((async () => {
      const response = await fetch(`${baseUrl}/api/cron/job-agent-retention`, {
        method: "POST",
        headers: { Authorization: `Bearer ${secret}`, Accept: "application/json" },
      });
      const body = await response.text();
      if (!response.ok) throw new Error(`Job Agent history retention failed with HTTP ${response.status}: ${body.slice(0, 1000)}`);
      console.log(`[scheduled Job Agent history retention] ${body.slice(0, 1000)}`);
    })());
    const outcomes = await Promise.allSettled(tasks);
    const errors = outcomes.flatMap((outcome) => outcome.status === "rejected" ? [outcome.reason] : []);
    if (errors.length > 0) {
      throw new Error(`One or more scheduled tasks failed: ${errors.map((error) => String(error)).join("; ")}`);
    }
  },
};
