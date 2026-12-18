// Converts a candidate's stored resume content into the ResumeData shape
// the Resumify-based chatbot studio (/falood/studio/tailor/[id], backed by
// falood_saved_applications) expects.
//
// This exists because that studio is a standalone, ported-in tool with its own
// data model (no candidate_id/application_id/workflow_id at all) - every other
// "open in studio" entry point across the app now routes through this
// converter + POST /api/falood/applications/from-source instead of the old
// /falood/studio/application and /falood/studio/base routes.
//
// Two real content shapes exist in production data (confirmed live via a
// full sweep of every base resume): application_resume_versions.content is
// always the "studio document" shape produced by finalResumeToStudioDocument.ts
// (header/summary.text/skills-as-{title,skills}[]/experience-with-title+bullets/
// education-with-school+graduationDate) - but base_resumes.content is a 50/50
// split between that shape and the Resumify studio's OWN native ResumeData
// shape (personalInfo/summary-as-string/skills-as-{mode,simple,categorized}/
// experience-with-jobTitle+bulletPoints/education-with-institution+graduationYear) -
// base resumes built or edited directly in the Falood base-resume studio are
// already in that shape. Passing a Resumify-native document through the
// studio-document field mapping (title vs jobTitle, bullets vs bulletPoints,
// school vs institution, etc.) silently produced an almost-empty resume -
// every field read the wrong key and came back "". Detected via the
// personalInfo/header key split, which is mutually exclusive across every
// real record seen.

import {
  ResumeData,
  DEFAULT_SECTIONS,
} from "@/components/falood/resumify/types/resume";
import { readResumePresentation } from "@/lib/falood/resumePresentation";
import { currentExperienceIndices, isPresentEndDate } from "@/lib/falood/currentEmployment";
import { readResumeEmail } from "@/lib/falood/resumeEmail";
import { readCertificationEntries, readCustomSectionDates, readExperienceDescriptionStyle, readProjectPresentation, type ResumeSectionDates, type ResumeProjectPresentation } from "@/lib/falood/resumeSectionOptions";

export interface StudioDocumentLike {
  header?: {
    fullName?: string;
    jobTitle?: string;
    profileImage?: string;
    birthDate?: string;
    location?: string;
    phone?: string;
    email?: string;
    linkedin?: string;
    github?: string;
    portfolio?: string;
    website?: string;
  };
  summary?: { text?: string } | string | null;
  skills?: { id?: string; title?: string; name?: string; skills?: string[] }[];
  skillDisplayMode?: ResumeData["skills"]["mode"];
  studioSkills?: ResumeData["skills"];
  experience?: {
    id?: string;
    title?: string;
    company?: string;
    location?: string;
    startDate?: string;
    endDate?: string;
    isCurrent?: boolean;
    description?: string;
    descriptionStyle?: ResumeData["experience"][number]["descriptionStyle"];
    bullets?: { text?: string }[] | string[];
  }[];
  education?: { id?: string; degree?: string; school?: string; graduationDate?: string; location?: string; gpa?: string; honors?: string }[];
  certificationEntries?: ResumeData['certificationEntries'];
  certifications?: (string | { name?: string; issuer?: string; date?: string })[];
  projects?: ({
    id?: string;
    title?: string;
    name?: string;
    description?: string;
    technologies?: string[];
    startDate?: string;
    endDate?: string;
    bullets?: { text?: string }[] | string[];
    url?: string;
    liveUrl?: string;
    live_url?: string;
    githubUrl?: string;
    github_url?: string;
    repositoryUrl?: string;
    repository_url?: string;
    repoUrl?: string;
    repo_url?: string;
  } & ResumeProjectPresentation & ResumeSectionDates)[];
  customSections?: ({
    id?: string;
    title?: string;
    bullets?: { text?: string }[] | string[];
    // A base_resumes row can carry a MIXED shape: canonical `header` at the
    // top level (this function's own dispatch condition), but Resumify-native
    // customSections - the applications/route.ts PATCH handler's sync-back
    // deliberately writes customSections straight from the Tailor Studio's
    // raw resumeData (content:string, not bullets[]) to avoid losing
    // type/visible/order/placement, while everything else it writes stays
    // canonical. Without reading these too, a section saved while editing a
    // base resume through "Open in studio" survives that save (the Tailor
    // Studio session itself is untouched) but silently vanishes on the next
    // "Open in studio" click, because this function only looked for bullets.
    content?: string;
    type?: "paragraph" | "bullets";
    visible?: boolean;
    order?: number;
    placement?: "left" | "right";
  } & ResumeSectionDates)[];
}

function bulletTexts(bullets: { text?: string }[] | string[] | undefined): string[] {
  if (!Array.isArray(bullets)) return [];
  return bullets
    .map((b) => (typeof b === "string" ? b : b?.text))
    .filter((t): t is string => typeof t === "string" && t.length > 0);
}

// `?? []` only guards null/undefined, not a wrong-but-truthy value (an
// object, a string) landing in a field this code assumes is an array.
// Confirmed live: "(t.skills ?? []).map is not a function" crashing the
// studio bridge for real candidate data. Every array field is read through
// this instead.
function asArray<T>(v: unknown): T[] {
  return Array.isArray(v) ? (v as T[]) : [];
}

function asString(v: unknown): string {
  return typeof v === "string" ? v : "";
}

function readGpa(value: unknown): string | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return asOptionalString(value);
}

function asOptionalString(...values: unknown[]): string | undefined {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return undefined;
}

function isGitHubRepositoryUrl(value: string | undefined): boolean {
  if (!value) return false;
  try {
    const url = new URL(value.includes("://") ? value : `https://${value}`);
    return url.hostname === "github.com" || url.hostname.endsWith(".github.com");
  } catch {
    return false;
  }
}

function projectLinkFields(project: any): { liveUrl?: string; githubUrl?: string } {
  const explicitLiveUrl = asOptionalString(project?.liveUrl, project?.live_url);
  const explicitGithubUrl = asOptionalString(
    project?.githubUrl,
    project?.github_url,
    project?.repositoryUrl,
    project?.repository_url,
    project?.repoUrl,
    project?.repo_url,
  );
  const legacyUrl = asOptionalString(project?.url);
  const inferredGithubUrl = explicitGithubUrl
    || (isGitHubRepositoryUrl(explicitLiveUrl) ? explicitLiveUrl : undefined)
    || (isGitHubRepositoryUrl(legacyUrl) ? legacyUrl : undefined);
  const inferredLiveUrl = (explicitLiveUrl && !isGitHubRepositoryUrl(explicitLiveUrl) ? explicitLiveUrl : undefined)
    || (legacyUrl && !isGitHubRepositoryUrl(legacyUrl) ? legacyUrl : undefined);

  return { liveUrl: inferredLiveUrl, githubUrl: inferredGithubUrl };
}

let idCounter = 0;
function uid(prefix: string): string {
  idCounter = (idCounter + 1) % 1_000_000;
  return `${prefix}-${Date.now().toString(36)}-${idCounter.toString(36)}`;
}

/** Normalizes an already-Resumify-shaped document (personalInfo/jobTitle/bulletPoints/institution/...) - fills in any missing pieces rather than re-mapping field names. */
function normalizeResumifyNative(d: any): ResumeData {
  const personalInfo = d.personalInfo && typeof d.personalInfo === "object" ? d.personalInfo : {};
  const roles = asArray<any>(d.experience);
  const currentIndices = currentExperienceIndices(roles);
  const experience = roles.map((e, index) => ({
    id: asString(e?.id) || uid("exp"),
    jobTitle: asString(e?.jobTitle),
    company: asString(e?.company),
    location: asString(e?.location),
    startDate: asString(e?.startDate),
    endDate: isPresentEndDate(e?.endDate) ? "" : asString(e?.endDate),
    current: currentIndices.has(index),
    description: asString(e?.description),
    descriptionStyle: readExperienceDescriptionStyle(e?.descriptionStyle),
    bulletPoints: asArray<string>(e?.bulletPoints),
  }));
  const education = asArray<any>(d.education).map((e) => ({
    id: asString(e?.id) || uid("edu"),
    degree: asString(e?.degree),
    institution: asString(e?.institution),
    location: asString(e?.location),
    graduationYear: asString(e?.graduationYear),
    gpa: readGpa(e?.gpa),
    honors: e?.honors ? asString(e.honors) : undefined,
  }));
  const projects = asArray<any>(d.projects).map((p) => ({
    id: asString(p?.id) || uid("proj"),
    title: asString(p?.title).trim() || asString(p?.name).trim(),
    description: asString(p?.description),
    technologies: asArray<string>(p?.technologies),
    // Confirmed live: a base resume with a project's live/GitHub link or
    // dates filled in lost them every time "Open in studio" was clicked
    // again, because this mapping only carried title/description/
    // technologies through - the round trip silently dropped the rest.
    ...projectLinkFields(p),
    ...readProjectPresentation(p),
    ...readCustomSectionDates(p),
  }));
  const skillsRaw = d.skills && typeof d.skills === "object" && !Array.isArray(d.skills) ? d.skills : {};
  const categorized = asArray<any>(skillsRaw.categorized).map((g) => ({
    id: asString(g?.id) || uid("skg"),
    name: asString(g?.name) || asString(g?.title) || "Skills",
    skills: asArray<string>(g?.skills),
  }));

  return {
    personalInfo: {
      fullName: asString(personalInfo.fullName),
      jobTitle: asString(personalInfo.jobTitle),
      email: readResumeEmail(d) ?? "",
      phone: asString(personalInfo.phone),
      location: asString(personalInfo.location),
      website: personalInfo.website ? asString(personalInfo.website) : undefined,
      linkedin: personalInfo.linkedin ? asString(personalInfo.linkedin) : undefined,
      github: personalInfo.github ? asString(personalInfo.github) : undefined,
      profileImage: asOptionalString(personalInfo.profileImage),
      birthDate: asOptionalString(personalInfo.birthDate),
    },
    summary: asString(d.summary),
    experience,
    education,
    projects,
    ...(Array.isArray(d.certificationEntries) ? { certificationEntries: readCertificationEntries(d.certificationEntries) } : {}),
    skills: {
      mode: skillsRaw.mode === "simple" ? "simple" : "categorized",
      simple: asArray<string>(skillsRaw.simple),
      categorized,
    },
    customSections: asArray<any>(d.customSections).map((c) => ({
      id: asString(c?.id) || uid("cs"),
      title: asString(c?.title),
      content: asString(c?.content),
      type: c?.type === "paragraph" ? "paragraph" : "bullets",
      visible: c?.visible !== false,
      order: typeof c?.order === "number" ? c.order : DEFAULT_SECTIONS.length + 1,
      placement: c?.placement === "left" || c?.placement === "right" ? c.placement : undefined,
      ...readCustomSectionDates(c),
    })),
    ...readResumePresentation(d),
  };
}

/** Converts the AI-pipeline "studio document" shape (header/summary.text/skills-as-groups/...). */
function convertStudioDocument(d: StudioDocumentLike): ResumeData {
  const header = d.header && typeof d.header === "object" ? d.header : {};

  const summaryText = typeof d.summary === "string" ? d.summary : d.summary?.text ?? "";

  const roles = asArray<NonNullable<StudioDocumentLike["experience"]>[number]>(d.experience);
  const currentIndices = currentExperienceIndices(roles);
  const experience = roles.map((e, index) => ({
    id: e?.id || uid("exp"),
    jobTitle: e?.title ?? "",
    company: e?.company ?? "",
    location: e?.location ?? "",
    startDate: e?.startDate ?? "",
    endDate: isPresentEndDate(e?.endDate) ? "" : asString(e?.endDate),
    current: currentIndices.has(index),
    description: asString(e?.description),
    descriptionStyle: readExperienceDescriptionStyle(e?.descriptionStyle),
    bulletPoints: bulletTexts(e?.bullets),
  }));
  const education = asArray<NonNullable<StudioDocumentLike["education"]>[number]>(d.education).map((e) => ({
    id: e?.id || uid("edu"),
    degree: e?.degree ?? "",
    institution: e?.school ?? "",
    location: e?.location ?? "",
    graduationYear: e?.graduationDate ?? "",
    gpa: readGpa(e?.gpa),
    honors: asOptionalString(e?.honors),
  }));

  const projects = asArray<NonNullable<StudioDocumentLike["projects"]>[number]>(d.projects).map((p) => ({
    id: p?.id || uid("proj"),
    title: (typeof p?.title === "string" ? p.title.trim() : "") || (typeof p?.name === "string" ? p.name.trim() : ""),
    description: p?.description ?? bulletTexts(p?.bullets).join("\n"),
    technologies: asArray<string>(p?.technologies),
    ...readCustomSectionDates(p),
    ...projectLinkFields(p),
    ...readProjectPresentation(p),
  }));

  const skillGroups = asArray<NonNullable<StudioDocumentLike["skills"]>[number]>(d.skills);
  const categorized = skillGroups.map((g) => ({
    id: g?.id || uid("skg"),
    name: g?.name ?? g?.title ?? "Skills",
    skills: asArray<string>(g?.skills),
  }));
  const mode = d.studioSkills?.mode ?? d.skillDisplayMode ?? (categorized.length > 1 ? "categorized" : "simple");

  // Custom sections (Awards, Languages, Publications, etc.) can arrive here
  // in two shapes: the canonical { id, title, bullets: [{text}] } shape
  // finalResumeToStudioDocument.ts produces for application_resume_versions,
  // OR - for a base_resumes row specifically - the raw Resumify-native
  // { content: string, type, visible, order, placement } shape, because
  // applications/route.ts's PATCH sync-back deliberately writes
  // customSections straight from the Tailor Studio's own resumeData (to
  // avoid losing type/visible/order/placement - see that route's comment),
  // while leaving `header` and everything else canonical. Reading only
  // `bullets` here meant a section saved while editing a base resume
  // through "Open in studio" survived that save (the Tailor Studio session
  // itself was untouched) but silently vanished on the very next "Open in
  // studio" click, because this function's own dispatch condition
  // (`d.personalInfo` absent -> this branch) is exactly what that mixed
  // shape hits. Prefer bullets when present (canonical source), else fall
  // back to the raw content string, and preserve the original
  // type/visible/order/placement rather than re-defaulting them, mirroring
  // buildCustomSectionsForBuilder() in
  // /falood/studio/base/[baseResumeId]/page.tsx, which already tolerates
  // both shapes for the same reason.
  const customSections: ResumeData["customSections"] = asArray<NonNullable<StudioDocumentLike["customSections"]>[number]>(d.customSections)
    .filter((cs) => cs && (cs.title || typeof cs.content === "string" || bulletTexts(cs.bullets).length > 0))
    .map((cs, idx) => ({
      id: cs.id || uid("cs"),
      title: cs.title?.trim() || "Additional Information",
      content: typeof cs.content === "string" ? cs.content : bulletTexts(cs.bullets).join("\n"),
      type: cs.type === "paragraph" ? "paragraph" as const : "bullets" as const,
      visible: cs.visible !== false,
      order: typeof cs.order === "number" ? cs.order : DEFAULT_SECTIONS.length + 1 + idx,
      placement: cs.placement === "left" || cs.placement === "right" ? cs.placement : undefined,
      ...readCustomSectionDates(cs),
    }));
  const certifications = asArray<NonNullable<StudioDocumentLike["certifications"]>[number]>(d.certifications);
  if (certifications.length > 0) {
    customSections.push({
      id: uid("cs"),
      title: "Certifications",
      content: certifications.map((c) => typeof c === "string" ? c : [c?.name, c?.issuer, c?.date].filter(Boolean).join(" — ")).join("\n"),
      type: "bullets",
      visible: true,
      order: DEFAULT_SECTIONS.length + 1 + customSections.length,
    });
  }

  return {
    personalInfo: {
      fullName: header.fullName ?? "",
      jobTitle: header.jobTitle ?? "",
      email: readResumeEmail(d) ?? "",
      phone: header.phone ?? "",
      location: header.location ?? "",
      website: header.portfolio ?? header.website ?? undefined,
      linkedin: header.linkedin ?? undefined,
      github: header.github ?? undefined,
      profileImage: header.profileImage,
      birthDate: header.birthDate,
    },
    summary: summaryText,
    experience,
    education,
    projects,
    ...(Array.isArray(d.certificationEntries) ? { certificationEntries: readCertificationEntries(d.certificationEntries) } : {}),
    skills: {
      mode,
      simple: mode === "simple" ? [...new Set(categorized.flatMap((group) => group.skills))] : asArray<string>(d.studioSkills?.simple),
      categorized: mode === "categorized" || !d.studioSkills ? categorized : asArray(d.studioSkills.categorized),
    },
    customSections,
    // Read from the document rather than hardcoded here. A canonical base
    // resume carries these only once the editor has saved them (see
    // mergeResumifyEditorIntoBaseResume) - before that they fall back to the
    // same defaults this used to hardcode, so first-open behavior is
    // unchanged. What changes is that a saved Customize/Settings choice now
    // survives the reopen instead of being overwritten.
    ...readResumePresentation(d),
  };
}

export function studioDocumentToResumeData(doc: StudioDocumentLike | null | undefined): ResumeData {
  const d: any = doc && typeof doc === "object" ? doc : {};
  if (d.personalInfo && typeof d.personalInfo === "object") {
    return normalizeResumifyNative(d);
  }
  return convertStudioDocument(d as StudioDocumentLike);
}
