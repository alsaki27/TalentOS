// Public postings are inspected without candidate material. These sites
// have their own tested form code in the browser worker, so a claim for one of
// their exact posting addresses may also read answers and the resume. The worker
// checks the same addresses in scripts/reviewed-public-forms.cjs.
const teamtailor = /^https:\/\/(?!www\.|app\.|career\.)[a-z0-9-]+(?:\.na)?\.teamtailor\.com\/jobs\/[1-9]\d{0,17}(?:-[a-z0-9-]{1,200})?$/i;
const smartRecruiters = /^\/[a-z0-9][a-z0-9._-]{0,99}\/[1-9]\d{0,24}(?:-[^/]*)?\/?$/i;
const smartForm = /^\/oneclick-ui\/company\/[a-z0-9][a-z0-9._-]{0,99}\/publication\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const bambooHr = /^https:\/\/(?!www\.|app\.|api\.|help\.|partners\.)[a-z0-9][a-z0-9-]{0,62}\.bamboohr\.com\/careers\/[1-9]\d{0,17}$/i;
const rippling = /^https:\/\/ats\.rippling\.com\/(?:[a-z]{2}-[A-Z]{2}\/)?[a-z0-9][a-z0-9._-]{0,99}\/jobs\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
// Actalent's form is on apply.actalentservices.com. A ticket always names the posting.
const actalent = /^https:\/\/careers\.actalentservices\.com\/us\/en\/job\/[a-z0-9][a-z0-9-]{5,39}(?:\/[^/?#]*)?\/?$/i;
const workable = /^https:\/\/apply\.workable\.com\/[a-z0-9][a-z0-9-]{0,99}\/j\/[a-z0-9]{6,20}(?:\/apply)?\/?$/i;
const breezy = /^https:\/\/(?!www\.|app\.|api\.)[a-z0-9-]{1,63}\.breezy\.hr\/p\/[a-f0-9]{12}(?:-[a-z0-9-]{1,200})?(?:\/apply)?$/i;
const pinpoint = /^https:\/\/(?!www\.|app\.|api\.|help\.)[a-z0-9][a-z0-9-]{0,62}\.pinpointhq\.com\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?postings\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}(?:\/applications\/new)?$/i;
// Job boards add tracking parts to these two. The worker accepts the same ones.
const personio = /^https:\/\/[a-z0-9][a-z0-9-]{0,62}\.jobs\.personio\.(?:com|de)\/job\/[1-9]\d{0,17}(?:\/apply)?\/?(?:\?(?:(?:language=[a-z]{2}|(?:utm_[a-z]{2,20}|gh_src|_pc)=[a-z0-9%+_.-]{0,100})(?:&|$))+)?$/i;
const trakstar = /^https:\/\/(?!www\.|app\.)[a-z0-9][a-z0-9-]{0,62}\.hire\.trakstar\.com\/jobs\/[a-z0-9]{5,12}\/?(?:\?(?:(?:apply=true|(?:utm_[a-z]+|source|src|ref|referrer|gclid|fbclid)=[\w.%+-]*)(?:&|$))+)?$/i;
const jobvite = /^https:\/\/jobs\.jobvite\.com\/(?:careers\/)?[a-z0-9][a-z0-9_-]{0,99}\/job\/o[a-z0-9]{5,15}(?:\/apply)?$/i;
// The last two are always named by their posting. Cornerstone repeats the employer after "?c=".
const cornerstone = /^\/ux\/ats\/careersite\/[1-9]\d{0,5}\/home\/requisition\/[1-9]\d{0,9}$/i;
const dayforce = /^https:\/\/jobs\.dayforcehcm\.com\/(?:[a-z]{2}-[a-z]{2}\/)?[a-z0-9][a-z0-9_-]{0,63}\/[a-z0-9][a-z0-9_-]{0,63}\/jobs\/[1-9]\d{0,9}$/i;
// These two have the form on or beside the posting, and need no account.
const jazzHr = /^https:\/\/(?!www\.|app\.|api\.)[a-z0-9][a-z0-9-]{0,62}\.applytojob\.com\/apply\/[a-z0-9]{10}(?:\/[\w.%~-]{0,200})?\/?(?:\?(?:(?:utm_[a-z]+|source|src|ref|referrer|gclid|fbclid)=[\w.%+-]*(?:&|$))+)?$/i;
const filament = /^https:\/\/app\.filamentats\.com\/careers\/c\/[a-z0-9-]{1,80}\/(?!apply(?:[?/]|$))[a-z0-9-]{3,200}(?:\/apply)?(?:\?(?:(?:utm_[a-z]+|source|src|ref|referrer|gclid|fbclid)=[\w.%+-]*(?:&|$))+)?$/;
// The worker reads Oracle postings without candidate material, except one that a
// person approved and named on that PC (scripts/profile-trial.cjs).
const oracle = /^https:\/\/[a-z0-9-]+\.fa\.(?:[a-z0-9-]+\.)?oraclecloud\.com\/hcmUI\/CandidateExperience\/[a-z]{2}(?:-[A-Za-z]{2,4})?\/sites\/[A-Za-z0-9_-]{1,60}\/job\/[A-Za-z0-9_-]{1,30}\/?$/;

export function reviewedPublicFormPosting(raw: string) {
  let url: URL;
  try { url = new URL(raw); } catch { return false; }
  if (url.href !== raw || url.username || url.password || url.hash) return false;
  if (url.origin === "https://jobs.smartrecruiters.com") return smartRecruiters.test(url.pathname) || smartForm.test(url.pathname);
  const employer = /^([a-z0-9][a-z0-9-]{0,62})\.csod\.com$/.exec(url.hostname)?.[1];
  if (employer) return url.protocol === "https:" && !url.port && cornerstone.test(url.pathname) && url.searchParams.get("c")?.toLowerCase() === employer;
  return [teamtailor, bambooHr, rippling, actalent, workable, breezy, pinpoint, personio, trakstar, jobvite, dayforce, oracle, jazzHr, filament].some(site => site.test(raw));
}
