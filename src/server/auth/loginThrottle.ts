import { NextRequest, NextResponse } from "next/server";
import { execute, queryOne } from "@/server/db/neon";

// Limits password guessing. Counts live in PostgreSQL because Worker instances
// share no memory. An attempt is counted before the password is checked, so
// parallel guesses cannot slip past the limit; a correct password gives it back.
//
// The tight limit is per account AND address, so one person's typos never block
// a colleague on the same office network.
const LIMITS = {
  pair: { max: 10, seconds: 15 * 60 },
  account: { max: 100, seconds: 60 * 60 },
  address: { max: 200, seconds: 15 * 60 },
} as const;

type Kind = keyof typeof LIMITS;
export type LoginAudience = "staff" | "candidate";

export interface LoginAttempt {
  /** Set when the attempt must be refused without checking the password. */
  blocked: NextResponse | null;
  succeeded(): Promise<void>;
}

async function digest(value: string): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(hash)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function count(key: string, seconds: number) {
  return queryOne<{ attempts: number; retry_after: number }>(
    `INSERT INTO login_throttle AS t (key, attempts, window_started_at)
     VALUES ($1, 1, now())
     ON CONFLICT (key) DO UPDATE SET
       attempts = CASE WHEN t.window_started_at <= now() - make_interval(secs => $2)
                       THEN 1 ELSE t.attempts + 1 END,
       window_started_at = CASE WHEN t.window_started_at <= now() - make_interval(secs => $2)
                                THEN now() ELSE t.window_started_at END
     RETURNING attempts,
       CEIL(EXTRACT(EPOCH FROM (window_started_at + make_interval(secs => $2) - now())))::int AS retry_after`,
    [key, seconds],
  );
}

function refusal(retryAfter: number) {
  const minutes = Math.max(1, Math.ceil(retryAfter / 60));
  return NextResponse.json(
    { error: `Too many sign-in attempts. Try again in ${minutes} minute${minutes === 1 ? "" : "s"}.` },
    { status: 429, headers: { "Retry-After": String(Math.max(1, retryAfter)) } },
  );
}

export async function startLoginAttempt(
  req: NextRequest,
  audience: LoginAudience,
  email: string,
): Promise<LoginAttempt> {
  const open: LoginAttempt = { blocked: null, succeeded: async () => {} };
  try {
    // Set by Cloudflare and not forgeable by the caller. Absent in local runs.
    const address = req.headers.get("cf-connecting-ip");
    const keys: [Kind, string][] = [
      ["pair", await digest(`pair|${audience}|${email}|${address ?? ""}`)],
      ["account", await digest(`account|${audience}|${email}`)],
    ];
    if (address) keys.push(["address", await digest(`address|${audience}|${address}`)]);

    for (const [kind, key] of keys) {
      const row = await count(key, LIMITS[kind].seconds);
      if (row && row.attempts > LIMITS[kind].max) {
        return { blocked: refusal(row.retry_after), succeeded: open.succeeded };
      }
    }

    return {
      blocked: null,
      async succeeded() {
        try {
          const [[, pair], ...shared] = keys;
          await execute("DELETE FROM login_throttle WHERE key = $1", [pair]);
          for (const [, key] of shared) {
            await execute("UPDATE login_throttle SET attempts = GREATEST(attempts - 1, 0) WHERE key = $1", [key]);
          }
        } catch (error) {
          console.error("[login-throttle] could not release an attempt", error);
        }
      },
    };
  } catch (error) {
    // A missing table or a database fault must not stop everyone signing in.
    console.error("[login-throttle] not enforced", error);
    return open;
  }
}

/**
 * A plain counter for other sign-in steps, such as asking for a reset link.
 * True when this key has gone over `max` within `seconds`. Like the sign-in
 * limit, a database fault lets the caller through.
 */
export async function overLimit(label: string, max: number, seconds: number): Promise<boolean> {
  try {
    const row = await count(await digest(label), seconds);
    return Boolean(row && row.attempts > max);
  } catch (error) {
    console.error("[login-throttle] not enforced", error);
    return false;
  }
}
