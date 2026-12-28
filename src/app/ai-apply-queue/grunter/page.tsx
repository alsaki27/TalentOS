import { redirect } from "next/navigation";

/** The old address of the AE queue. */
export default function OldAeQueuePage() {
  redirect("/ai-apply-queue/ae");
}
