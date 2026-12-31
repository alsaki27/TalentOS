import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { verifyJWT } from "@/server/auth/jwt";
import { queryOne } from "@/server/db/neon";
import { envFlag } from "@/server/runtimeConfig";
import { getEffectiveUserRole, getRoleLabel, getTeamRoleKey, isCandidateContractRoleKey } from "@/lib/auth-edge";
import type { UserRole } from "@/lib/auth-edge";

export {
  ALL_USER_ROLES,
  CANDIDATE_JOB_REVIEW_ROLES,
  CANDIDATE_CONTRACT_ACCESS_ROLE_KEYS,
  isCandidateContractRoleKey,
  getEffectiveUserRole,
  getRoleLabel,
  getTeamRoleKey,
  getTeamRoleStorage,
  isTeamRoleKey,
  TEAM_ROLE_DEFINITIONS,
  TEAM_ROLE_KEYS,
  canAccessPath,
  getDefaultRouteForRole,
  normalizeUserRole,
} from "@/lib/auth-edge";
export type { LegacyUserRole, TeamRoleKey, UserRole } from "@/lib/auth-edge";

export const ACCESS_TOKEN_COOKIE = "skarion_access_token";
export const REFRESH_TOKEN_COOKIE = "skarion_refresh_token";
export const GOOGLE_OAUTH_STATE_COOKIE = "skarion_google_oauth_state";
export const POST_AUTH_REDIRECT_COOKIE = "skarion_post_auth_redirect";

export interface UserProfile {
  user_id: string;
  email: string | null;
  display_name: string;
  role: UserRole;
  role_variant?: string | null;
  is_active: boolean;
}

export interface CurrentUserContext {
  user: { id: string; email: string | null };
  profile: UserProfile;
}

export const ASSIGNMENT_MANAGER_ROLES: UserRole[] = ["admin", "manager", "application_engineer"];
export const APPLICATION_WORKER_ROLES: UserRole[] = ["admin", "manager", "application_engineer"];
export const JOB_EDITOR_ROLES: UserRole[] = ["admin", "manager", "application_engineer"];
export const JOB_CREATOR_ROLES: UserRole[] = ["admin", "manager", "application_engineer"];
export const MASTER_DATA_MANAGER_ROLES: UserRole[] = ["admin", "manager"];
export const DESTRUCTIVE_MANAGER_ROLES: UserRole[] = ["admin", "manager"];
export const FALOOD_REVIEWER_ROLES: UserRole[] = ["admin", "manager", "application_engineer"];

export function sanitizeInternalPath(path: string | null | undefined) {
  if (!path || !path.startsWith("/") || path.startsWith("//")) return null;
  return path;
}

export function hasRole(profile: UserProfile, roles: UserRole[]) {
  return roles.includes(getEffectiveUserRole(profile.role, profile.role_variant));
}

function normalizeUserProfile(profile: UserProfile): UserProfile {
  return {
    ...profile,
    role: getEffectiveUserRole(profile.role, profile.role_variant),
  };
}

export async function getCurrentUserContext(): Promise<CurrentUserContext | null> {
  const token = cookies().get(ACCESS_TOKEN_COOKIE)?.value;
  if (!token) return null;

  const jwtPayload = await verifyJWT(token);
  if (!jwtPayload) return null;

  const profile = await queryOne<UserProfile>(
    `SELECT p.user_id, p.email, p.display_name, p.role,
            to_jsonb(p)->>'role_variant' AS role_variant,
            p.is_active,
            to_jsonb(p)->>'session_version' AS session_version
       FROM profiles p
      WHERE p.user_id = $1`,
    [jwtPayload.user_id]
  );

  if (!profile || !profile.is_active) return null;
  const { session_version: sessionVersion, ...stored } = profile as UserProfile & { session_version?: string | null };
  // A password reset or "sign out everywhere" raises the version and ends older sessions.
  if (envFlag("STAFF_ACCOUNTS_ENABLED") && Number(jwtPayload.sv ?? 0) !== Number(sessionVersion ?? 0)) return null;
  const normalizedProfile = normalizeUserProfile(stored);

  return {
    user: { id: jwtPayload.user_id, email: jwtPayload.email },
    profile: normalizedProfile,
  };
}

export async function requireCurrentUser(allowedRoles?: UserRole[]) {
  const context = await getCurrentUserContext();
  if (!context) {
    return { context: null, response: NextResponse.json({ error: "Authentication required" }, { status: 401 }) };
  }

  if (allowedRoles?.length && !allowedRoles.includes(context.profile.role)) {
    return { context: null, response: NextResponse.json({ error: "Permission denied" }, { status: 403 }) };
  }

  return { context, response: null };
}

/** Restrict contract file access to the approved contract role keys. */
export async function requireCandidateContractAccess() {
  const { context, response } = await requireCurrentUser(["admin", "manager"]);
  if (response) return { context: null, response };
  if (!context) {
    return { context: null, response: NextResponse.json({ error: "Authentication required" }, { status: 401 }) };
  }

  const roleKey = getTeamRoleKey(context.profile.role, context.profile.role_variant);
  if (!isCandidateContractRoleKey(roleKey)) {
    return { context: null, response: NextResponse.json({ error: "Permission denied" }, { status: 403 }) };
  }

  return { context, response: null };
}

export function publicUserProfile(profile: UserProfile) {
  const normalizedProfile = normalizeUserProfile(profile);
  const roleKey = getTeamRoleKey(normalizedProfile.role, normalizedProfile.role_variant);
  return {
    user_id: normalizedProfile.user_id,
    email: normalizedProfile.email,
    display_name: normalizedProfile.display_name,
    role: normalizedProfile.role,
    role_key: roleKey,
    role_label: getRoleLabel(roleKey),
    is_active: normalizedProfile.is_active,
  };
}
