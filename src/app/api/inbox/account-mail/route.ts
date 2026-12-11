import { NextRequest, NextResponse } from "next/server";
import { ALL_USER_ROLES, requireCurrentUser } from "@/lib/auth";
import { query, queryOne } from "@/server/db/neon";
import { configuredSharedGmailEmail } from "@/server/runtimeConfig";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const CATEGORIES = new Set(["signup", "verification", "password_reset"]);

export async function GET(request: NextRequest) {
  const { response } = await requireCurrentUser(ALL_USER_ROLES);
  if (response) return response;
  const params = new URL(request.url).searchParams;
  const candidateId = params.get("candidateId") || "";
  const category = params.get("category") || "";
  if ((candidateId && !UUID.test(candidateId)) || (category && !CATEGORIES.has(category)))
    return NextResponse.json({ error: "Invalid account-mail filter." }, { status: 400 });
  const page = Math.max(1, Math.min(1000, Number.parseInt(params.get("page") || "1", 10) || 1));
  const values = [candidateId || null, category || null];
  const where = `WHERE ($1::uuid IS NULL OR m.candidate_id=$1::uuid)
                   AND ($2::text IS NULL OR m.category=$2::text)`;
  const [count, events] = await Promise.all([
    queryOne<{ total: number }>(`SELECT COUNT(*)::int AS total FROM candidate_account_mail_events m ${where}`, values),
    query<{ id: string; candidate_id: string | null; candidate_name: string | null;
      sender_email: string | null; category: string; sent_at: string; candidate_match_method: string | null }>(
      `SELECT m.id,m.candidate_id,c.name AS candidate_name,m.sender_email,m.category,
              m.sent_at,m.candidate_match_method
         FROM candidate_account_mail_events m LEFT JOIN candidates c ON c.id=m.candidate_id
         ${where} ORDER BY m.sent_at DESC,m.id DESC OFFSET $3 LIMIT 50`, [...values, (page - 1) * 50]),
  ]);
  return NextResponse.json({ events, total: count?.total || 0, page, pageSize: 50,
    mailbox: configuredSharedGmailEmail() }, { headers: { "Cache-Control": "private, no-store" } });
}
