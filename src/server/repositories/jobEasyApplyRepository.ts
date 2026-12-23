import { isEasyApplyTagsEnabled, type EasyApplyCheck } from "@/lib/easyApply";
import { jobApplicationRoutesEnabled, verifiedExternalRoutesOnly } from "@/server/services/jobApplicationRouteProjection";
import { queryOne } from "@/server/db/neon";

export function effectivePostingKeySql(jobAlias: string): string {
  // Preserve apply_url-first compatibility until canonical route reads are
  // explicitly enabled. At cutover, evidence follows the exact original post.
  const url = jobApplicationRoutesEnabled() && !verifiedExternalRoutesOnly()
    ? `coalesce(nullif(btrim(${jobAlias}.source_url), ''), nullif(btrim(${jobAlias}.apply_url), ''))`
    : `coalesce(nullif(btrim(${jobAlias}.apply_url), ''), nullif(btrim(${jobAlias}.source_url), ''))`;
  return `job_easy_apply_posting_key(${url})`;
}

export function easyApplyProjectionSql(jobAlias = "j"): string {
  if (!isEasyApplyTagsEnabled()) return "NULL::jsonb";
  // (job_id, posting_key) is the primary key, so this finds at most one check.
  // Until source-first routes are on, the effective key already prefers
  // apply_url, which is the identity older checks were recorded under. The key
  // function parses the URL on every call, so evaluate it only once per check.
  return `(SELECT jsonb_build_object('platform', split_part(eac.posting_key, ':', 1),
            'mode', eac.mode, 'checkedAt', eac.checked_at)
    FROM job_easy_apply_checks eac
    WHERE eac.job_id = ${jobAlias}.id AND eac.posting_key=${effectivePostingKeySql(jobAlias)}
      AND (${jobAlias}.is_active IS TRUE OR eac.mode <> 'native'))`;
}

/** Skips the costly posting-key match for jobs that cannot have a current native check. */
export function nativeEasyApplySql(jobAlias = "j"): string {
  if (!isEasyApplyTagsEnabled()) return "FALSE";
  return `(${jobAlias}.is_active IS TRUE
    AND EXISTS (SELECT 1 FROM job_easy_apply_checks native_check
      WHERE native_check.job_id=${jobAlias}.id AND native_check.mode='native')
    AND (${easyApplyProjectionSql(jobAlias)}->>'mode') = 'native')`;
}

function parseApplyRoute(value: unknown): { mode: EasyApplyCheck["mode"]; postingUrl: string } | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const { mode, postingUrl } = value as Record<string, unknown>;
  // Older capture extensions may still send originalAge.
  if (Object.keys(value).some(key => key !== "mode" && key !== "postingUrl" && key !== "originalAge") ||
      (mode !== "native" && mode !== "external" && mode !== "closed") ||
      typeof postingUrl !== "string" || !postingUrl.trim() || postingUrl.length > 2048) return null;
  return { mode, postingUrl };
}

export async function recordCapturedApplyRoute(
  jobId: string,
  actorUserId: string | null,
  value: unknown,
  submittedPostingUrls: readonly unknown[],
): Promise<{ applyRouteRecorded?: boolean; applyRoute?: EasyApplyCheck }> {
  if (value === undefined) return {};
  const route = parseApplyRoute(value);
  if (!isEasyApplyTagsEnabled() || !route || !actorUserId) return { applyRouteRecorded: false };

  const check = await queryOne<EasyApplyCheck>(`WITH observed AS (
      SELECT job_easy_apply_posting_key($3::text) AS posting_key
    ), matched AS (
      SELECT j.id, observed.posting_key, owner.user_id
      FROM observed
      JOIN jobs j ON j.id = $1
      JOIN profiles owner ON owner.user_id = $2 AND owner.is_active IS TRUE
      WHERE (j.is_active IS TRUE OR $4 <> 'native')
        AND observed.posting_key = ${effectivePostingKeySql("j")}
        AND observed.posting_key = ANY(ARRAY(
          SELECT job_easy_apply_posting_key(url) FROM unnest($5::text[]) AS captured(url)
        ))
      FOR UPDATE OF j
    )
    INSERT INTO job_easy_apply_checks (job_id, posting_key, mode, checked_by_user_id)
    SELECT id, posting_key, $4, user_id FROM matched
    ON CONFLICT (job_id, posting_key) DO UPDATE
      SET mode = EXCLUDED.mode, checked_by_user_id = EXCLUDED.checked_by_user_id, checked_at = EXCLUDED.checked_at,
        original_age_upper_bound_minutes = NULL
    RETURNING split_part(posting_key, ':', 1) AS platform, mode, to_jsonb(checked_at) AS "checkedAt"`, [
    jobId, actorUserId, route.postingUrl, route.mode,
    submittedPostingUrls.filter((url): url is string => typeof url === "string" && url.length <= 2048),
  ]);
  return check ? { applyRouteRecorded: true, applyRoute: check } : { applyRouteRecorded: false };
}
