import { createHash } from "node:crypto";
export type LabJob = { application_id:string; candidate_id:string; job_id:string; worker_id:string; id:string; queue_lane?:string; job_url:string };

export async function allowsLabSignup(job:LabJob, kind:unknown, origin:string,
  check:(job:LabJob,origin:string)=>Promise<boolean>) {
  const [pin,site,until,...extra]=(process.env.LAB_SIGNUP_VERIFICATION ?? "").split("|");
  if (extra.length || !pin || !until || !(Date.parse(until)>Date.now()) || kind!=="email_verification" ||
    site!==origin || !/^https:\/\/[a-z0-9-]+\.wd\d+\.myworkdayjobs\.com$/.test(origin) ||
    job.queue_lane!=="ai_apply" || !job.job_url.startsWith(origin+"/") ||
    createHash("sha256").update([job.application_id,job.candidate_id,job.job_id].join("|")).digest("hex")!==pin) return false;
  return check(job,origin);
}
