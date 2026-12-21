import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getCurrentUserContext } from "@/lib/auth";
import { SUBMISSION_UUID } from "@/lib/submissionRecords";
import { PortalCoveragePanel } from "../../PortalCoveragePanel";
import { canWrite } from "../../shared";
import styles from "../../page.module.css";

export const dynamic = "force-dynamic";

export default async function PortalCasePage({params}:{params:{caseId:string}}) {
  const context = await getCurrentUserContext();
  if (!context) redirect("/login");
  if (!canWrite(context.profile.role) || !SUBMISSION_UUID.test(params.caseId)) notFound();
  const id = params.caseId.toLowerCase();
  return <main className={styles.page}>
    <Link href="/automation">Automation</Link>
    <h1>Portal case</h1>
    <PortalCoveragePanel key={id} canEdit caseId={id} />
  </main>;
}
