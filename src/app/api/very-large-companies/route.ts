import { NextRequest, NextResponse } from "next/server";
import { ASSIGNMENT_MANAGER_ROLES, requireCurrentUser } from "@/lib/auth";
import { recordAuditEvent } from "@/server/repositories/auditLogRepository";
import { companyMatchName } from "@/lib/veryLargeCompanies";
import { addVeryLargeCompany, listVeryLargeCompanies, removeVeryLargeCompany } from "@/server/services/veryLargeCompanyService";

export const dynamic = "force-dynamic";

export async function GET() {
  const { response } = await requireCurrentUser(ASSIGNMENT_MANAGER_ROLES);
  if (response) return response;
  return NextResponse.json({ companies: await listVeryLargeCompanies() });
}

async function change(req: NextRequest, action: "added" | "removed") {
  const { context, response } = await requireCurrentUser(ASSIGNMENT_MANAGER_ROLES);
  if (response) return response;
  const body = await req.json().catch(() => ({}));
  const name = typeof body?.name === "string" ? body.name.trim().slice(0, 200) : "";
  if (!companyMatchName(name)) return NextResponse.json({ error: "Type a company name." }, { status: 400 });
  if (action === "added") await addVeryLargeCompany(name, context!.profile.user_id);
  else await removeVeryLargeCompany(name);
  await recordAuditEvent({
    actor_user_id: context!.profile.user_id,
    actor_email: context!.profile.email,
    action: `very_large_company.${action}`,
    entity_type: "very_large_company",
    entity_id: context!.profile.user_id,
    metadata: { name },
  });
  return NextResponse.json({ companies: await listVeryLargeCompanies() });
}

export const POST = (req: NextRequest) => change(req, "added");
export const DELETE = (req: NextRequest) => change(req, "removed");
