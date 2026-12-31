// How much of each OpenCode Go key's allowance is left.
//
// OpenCode reports three windows per account: a rolling 5-hour one, a weekly one
// and a monthly one, each as the percentage used plus its reset time. It has no
// daily window. Reading them costs no model tokens. The latest answer is kept on
// the key row, in provider_config.go_usage.

import { query, execute } from "@/server/db/neon";
import { decryptSecret } from "@/server/security/secretCrypto";

export const OPENCODE_USAGE_URL = "https://opencode.ai/zen/go/v1/usage";
export const USAGE_WINDOWS = ["rolling", "weekly", "monthly"] as const;

export type UsageWindowName = (typeof USAGE_WINDOWS)[number];
export interface UsageWindow { usedPercent: number; resetsAt: string | null }
export type UsageWindows = Partial<Record<UsageWindowName, UsageWindow>>;

export interface StoredUsage {
  checkedAt: string;           // last attempt
  readAt: string | null;       // last attempt that returned figures
  windows: UsageWindows;       // from readAt
  error: string | null;        // why the last attempt failed
}

export interface KeyUsage {
  id: string;
  label: string;
  isEnabled: boolean;
  status: string;              // the key's health in the routing pool
  usage: StoredUsage | null;
}

interface KeyRow {
  id: string;
  label: string;
  is_enabled: boolean;
  status?: string;
  encrypted_key?: string;
  base_url: string | null;
  chat_endpoint: string | null;
  provider_config: { go_usage?: StoredUsage } | null;
}

export function parseUsageResponse(body: unknown): UsageWindows {
  const usage = (body as { usage?: Record<string, unknown> } | null)?.usage;
  const windows: UsageWindows = {};
  for (const name of USAGE_WINDOWS) {
    const raw = usage?.[name] as { status?: unknown; percent?: unknown; resetsAt?: unknown } | undefined;
    if (!raw || typeof raw.percent !== "number" || !Number.isFinite(raw.percent)) continue;
    // A window at its limit reports a status other than "ok"; its percentage still counts.
    windows[name] = {
      usedPercent: Math.min(100, Math.max(0, raw.percent)),
      resetsAt: typeof raw.resetsAt === "string" && !Number.isNaN(Date.parse(raw.resetsAt)) ? raw.resetsAt : null,
    };
  }
  return windows;
}

/** A key saved for another host must never be sent to opencode.ai. */
export function belongsToOpenCode(row: Pick<KeyRow, "base_url" | "chat_endpoint">): boolean {
  const base = row.base_url?.trim() || OPENCODE_USAGE_URL;
  return [row.base_url, row.chat_endpoint].every((value) => {
    if (!value?.trim()) return true;
    try {
      // chat_endpoint is usually a path ("/chat/completions") on the base URL.
      const host = new URL(value.trim(), base).hostname;
      return host === "opencode.ai" || host.endsWith(".opencode.ai");
    } catch {
      return false;
    }
  });
}

async function readUsage(row: KeyRow): Promise<UsageWindows> {
  if (!belongsToOpenCode(row)) throw new Error("Not checked: this key points at another host.");
  let apiKey: string;
  try {
    apiKey = await decryptSecret(row.encrypted_key ?? "");
  } catch {
    throw new Error("The stored key could not be decrypted.");
  }
  let response: Response;
  try {
    response = await fetch(OPENCODE_USAGE_URL, {
      headers: { Authorization: `Bearer ${apiKey}`, Accept: "application/json", "User-Agent": "TalentOS/1.0" },
      redirect: "manual",
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new Error("OpenCode did not answer.");
  }
  // The response body is not stored or shown: it could echo the credential.
  if (response.status === 401 || response.status === 403) throw new Error(`OpenCode refused this key (HTTP ${response.status}).`);
  if (!response.ok) throw new Error(`OpenCode answered HTTP ${response.status}.`);
  const windows = parseUsageResponse(await response.json().catch(() => null));
  if (Object.keys(windows).length === 0) throw new Error("OpenCode's answer had no usage figures.");
  return windows;
}

const SELECT_KEYS = (columns: string) =>
  `SELECT ${columns} FROM ai_api_keys WHERE provider = 'opencode' ORDER BY priority ASC, created_at ASC`;

export async function listOpenCodeUsage(): Promise<KeyUsage[]> {
  const rows = await query<KeyRow>(SELECT_KEYS("id, label, is_enabled, status, provider_config"));
  return rows.map((row) => ({
    id: row.id, label: row.label, isEnabled: row.is_enabled, status: row.status ?? "unknown", usage: row.provider_config?.go_usage ?? null,
  }));
}

export async function checkOpenCodeUsage(now = new Date()): Promise<{ checked: number; failed: number }> {
  const rows = await query<KeyRow>(SELECT_KEYS("id, label, is_enabled, encrypted_key, base_url, chat_endpoint, provider_config"));
  let failed = 0;
  // A few at a time, so a large pool neither floods OpenCode nor outlasts the request.
  for (let start = 0; start < rows.length; start += 4) {
    await Promise.all(rows.slice(start, start + 4).map(async (row) => {
      const previous = row.provider_config?.go_usage;
      const checkedAt = now.toISOString();
      let next: StoredUsage;
      try {
        next = { checkedAt, readAt: checkedAt, windows: await readUsage(row), error: null };
      } catch (error) {
        failed += 1;
        next = {
          checkedAt, readAt: previous?.readAt ?? null, windows: previous?.windows ?? {},
          error: error instanceof Error ? error.message : "The check failed.",
        };
      }
      // Merges one field and leaves status, cooldown and updated_at alone.
      await execute(
        `UPDATE ai_api_keys
         SET provider_config = COALESCE(provider_config, '{}'::jsonb) || jsonb_build_object('go_usage', $1::jsonb)
         WHERE id = $2`,
        [JSON.stringify(next), row.id]
      );
    }));
  }
  return { checked: rows.length, failed };
}
