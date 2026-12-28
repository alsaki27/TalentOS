import { fetchWithSignature } from "@/lib/signedFetch";
export type Selection = { candidate: string; resume: string; job: string };
export type ReviewItem = Selection & {
  name: string; resumeName: string; number: number; title: string; company: string;
  existing: string | null; eligible: boolean; enrolled: boolean;
};

export function parseBatch(batch: string): Selection[] {
  if (!batch || batch.length > 2300) return [];
  const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
  const output: Selection[] = [];
  const seen = new Set<string>();
  for (const group of batch.split("~")) {
    const [candidate, resume, ...jobs] = group.split(".");
    if (!jobs.length || ![candidate, resume, ...jobs].every(x => uuid.test(x))) return [];
    for (const job of jobs) {
      const key = candidate + "/" + job;
      if (seen.has(key) || output.length >= 20) return [];
      seen.add(key);
      output.push({ candidate, resume, job });
    }
  }
  return output;
}

export type Outcome = { message: string; id?: string };

export async function requestBatch(items: ReviewItem[], owner: string, userId: string,
  update: (index: number, outcome: Outcome) => void) {
  let cursor = 0;
  async function next() {
    while (cursor < items.length) {
      const index = cursor++;
      const item = items[index];
      if (item.existing || !item.eligible) continue;
      update(index, { message: "Requesting tailoring…" });
      try {
        const response = await fetchWithSignature("/api/applications", {
          method: "POST", headers: {"Content-Type": "application/json"},
          body: JSON.stringify({candidate_id:item.candidate, job_id:item.job, base_resume_id:item.resume,
            source_type:"base_resume", status:"assigned", assigned_to_user_id:userId, assigned_to:owner,
            pipeline_review:true, pipeline_batch:true, next_action:"Review tailored resume"})
        });
        if (response.status === 409) {
          update(index, {message:"Selection changed or ticket already exists. Reload to check."});
          continue;
        }
        if (!response.ok) throw Error();
        const id = (await response.json()).created?.[0]?.id;
        if (typeof id !== "string" || !id) throw Error();
        update(index, {id, message:"Ticket created · View progress"});
      } catch {
        update(index, {message:"Creation unverified. Reload to check before retrying."});
      }
    }
  }
  await Promise.all([next(),next()]);
}
