import { execute, query } from "@/server/db/neon";
import { companyMatchName, isOnCompanyList, STARTING_VERY_LARGE_COMPANIES } from "@/lib/veryLargeCompanies";

export async function listVeryLargeCompanies(): Promise<string[]> {
  const rows = await query<{ name: string }>("SELECT name FROM very_large_companies ORDER BY lower(name)", []);
  return (rows ?? []).map((row) => row.name);
}

/** Falls back to the starting list, so a database problem never switches the warning off. */
export async function isVeryLargeCompany(company: string | null | undefined): Promise<boolean> {
  if (!companyMatchName(company)) return false;
  const list = await listVeryLargeCompanies().catch((error) => {
    console.error("[very-large-companies] Could not read the list", error);
    return STARTING_VERY_LARGE_COMPANIES;
  });
  return isOnCompanyList(company, list);
}

export async function addVeryLargeCompany(name: string, userId: string) {
  await execute(
    `INSERT INTO very_large_companies (match_name, name, added_by) VALUES ($1, $2, $3)
     ON CONFLICT (match_name) DO NOTHING`,
    [companyMatchName(name), name.trim(), userId],
  );
}

export async function removeVeryLargeCompany(name: string) {
  await execute("DELETE FROM very_large_companies WHERE match_name = $1", [companyMatchName(name)]);
}
