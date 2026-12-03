// Converts the multi-agent pipeline's FinalResumeV1 artifact into the
// ResumeDocument shape rendered by the Falood Application Resume Studio
// (/falood/studio/application/[applicationResumeId]).
//
// FinalResumeV1 carries only the AI-tailored content (summary/skills/
// experience/education/certifications/projects) plus QA metadata; it has no
// contact/header information. The candidate's header is preserved from the
// base resume content (already stored in the studio's ResumeDocument shape on
// base_resumes.content), so the transformer overlays the agent output on top
// of the base resume, keeping the header intact while regenerating the editable
// sections with stable IDs so the studio's section editors and A4 preview
// can address them by id.

import type { FinalResumeV1, ExperienceEntry } from "./schemas";
import { readBaseSummary, readResumeText } from "./resumeIntegrity";
import { currentExperienceIndices, isPresentEndDate } from "@/lib/falood/currentEmployment";
import { pickResumePresentation, type ResumePresentation } from "@/lib/falood/resumePresentation";
import { studioDocumentToResumeData } from "@/lib/falood/studioDocumentToResumeData";
import type { Education, Skills } from "@/components/falood/resumify/types/resume";
import type { ExperienceBlock, ResumeCustomSection } from "@/lib/falood/types";
import { readResumeEmail } from "@/lib/falood/resumeEmail";
import { readCustomSectionDates, readExperienceDescriptionStyle, readProjectPresentation, type ResumeCertification, type ResumeProjectPresentation, type ResumeSectionDates } from "@/lib/falood/resumeSectionOptions";

// FinalResumeV1's QA-only fields (appliedIssueIds, rejectedIssueIds,
// unresolvedWarnings, finalQaScore, exportReady, pageFit) are never read by
// this converter - only the 6 renderable content fields are. ResumeDraftV1
// (Resume Forge's output, what Hiring Panel actually has in hand before Final
// Polish ever runs) shares identical shapes for all 6, so narrowing the
// parameter type to this Pick lets Hiring Panel pass its draft straight
// through with no separate runtime adapter.
export type RenderableResumeContent = Pick<FinalResumeV1, "summary" | "skills" | "experience" | "education" | "certifications" | "projects">;

export interface ResumeDocumentHeader {
  fullName: string;
  jobTitle?: string;
  location?: string;
  phone?: string;
  email?: string;
  linkedin?: string;
  github?: string;
  portfolio?: string;
}

export interface ResumeDocument extends Partial<ResumePresentation> {
  header: ResumeDocumentHeader;
  summary?: { id: string; text: string };
  skills: { id: string; name: string; skills: string[] }[];
  skillDisplayMode: Skills["mode"];
  experience: ExperienceBlock[];
  education: { id: string; degree: string; school: string; graduationDate?: string; gpa?: string; honors?: string }[];
  certifications?: { id: string; name: string; issuer?: string; date?: string }[];
  projects?: ({
    id: string;
    title: string;
    description?: string;
    technologies?: string[];
    startDate?: string;
    endDate?: string;
    liveUrl?: string;
    githubUrl?: string;
    bullets: { id: string; text: string }[];
  } & ResumeProjectPresentation & ResumeSectionDates)[];
  certificationEntries?: ResumeCertification[];
  customSections?: ResumeCustomSection[];
}

let idCounter = 0;
function uid(prefix: string): string {
  idCounter = (idCounter + 1) % 1_000_000;
  return `${prefix}-${Date.now().toString(36)}-${idCounter.toString(36)}`;
}

function readHeader(baseContent: any): ResumeDocumentHeader {
  const raw = baseContent?.header ?? {};
  if (raw && typeof raw === "object" && typeof raw.fullName === "string") {
    return {
      fullName: raw.fullName,
      jobTitle: raw.jobTitle,
      location: raw.location ?? undefined,
      phone: raw.phone ?? undefined,
      email: readResumeEmail(baseContent),
      linkedin: raw.linkedin ?? undefined,
      github: raw.github ?? undefined,
      portfolio: raw.portfolio ?? raw.website ?? undefined,
    };
  }
  return {
    fullName: baseContent?.personalInfo?.fullName ?? "",
    jobTitle: baseContent?.personalInfo?.jobTitle,
    email: readResumeEmail(baseContent),
    phone: baseContent?.personalInfo?.phone ?? undefined,
    location: baseContent?.personalInfo?.location ?? undefined,
    linkedin: baseContent?.personalInfo?.linkedin ?? undefined,
    github: baseContent?.personalInfo?.github ?? undefined,
    portfolio: baseContent?.personalInfo?.website ?? baseContent?.personalInfo?.portfolio ?? undefined,
  };
}

const identityKey = (value: string) => value.trim().toLowerCase().replace(/\s+/g, " ");

type BaseRole = {
  title?: unknown; jobTitle?: unknown; company?: unknown; startDate?: unknown;
  endDate?: unknown; isCurrent?: unknown; current?: unknown; description?: unknown; descriptionStyle?: unknown;
};

function findGeneratedRole(entries: ExperienceEntry[], base: BaseRole[], selected: BaseRole) {
  const title = (role: BaseRole) => identityKey(readResumeText(role.title) || readResumeText(role.jobTitle));
  const company = (role: BaseRole) => identityKey(readResumeText(role.company));
  const start = (role: BaseRole) => identityKey(readResumeText(role.startDate));
  const sameRole = (role: BaseRole) => role && title(role) === title(selected) && company(role) === company(selected);
  const candidates = entries.filter(sameRole);
  const originals = base.filter(sameRole);
  if (candidates.length === 1 && originals.length === 1) return entries.indexOf(candidates[0]);
  // Separate repeat engagements by start date. Identical records retain base order in the pipeline.
  const sameStart = (role: BaseRole) => start(role) === start(selected);
  const engagements = originals.filter(sameStart);
  const generated = candidates.filter(sameStart);
  return engagements.length === generated.length ? entries.indexOf(generated[engagements.indexOf(selected)]) : -1;
}

function mapExperience(entries: ExperienceEntry[], rawBaseExperience: unknown, descriptionEdits?: ReadonlyMap<number, string>) {
  const base: BaseRole[] = Array.isArray(rawBaseExperience) ? rawBaseExperience : [];
  const currentIndices = currentExperienceIndices(base);
  const sources = new Map<number, { role: BaseRole; current: boolean }>();
  base.forEach((role, index) => {
    if (!role) return;
    const match = findGeneratedRole(entries, base, role);
    if (match !== -1) sources.set(match, { role, current: currentIndices.has(index) });
  });
  return entries.map((e, index) => {
    const source = sources.get(index);
    const isCurrent = source?.current === true;
    // Only the base can mark a role current. Retain its saved end date so
    // unchecking a current role in Studio can restore the previous value.
    const end = isCurrent ? readResumeText(source?.role.endDate) : e.endDate;
    const description = descriptionEdits?.get(index) ?? source?.role.description;
    return {
      id: uid("exp"),
      title: e.title,
      company: e.company,
      location: e.location ?? undefined,
      startDate: e.startDate ?? "",
      endDate: isPresentEndDate(end) ? undefined : end || undefined,
      isCurrent,
      ...(typeof description === "string" ? {
        description,
        descriptionStyle: readExperienceDescriptionStyle(source?.role.descriptionStyle),
      } : {}),
      bullets: e.bullets.map((b) => ({ id: uid("b"), text: b })),
    };
  });
}

function mapEducation(edu: FinalResumeV1["education"], baseEducation: Education[]) {
  return edu.map((e) => {
    const matches = baseEducation.filter((entry) =>
      identityKey(entry.degree) === identityKey(e.degree) && identityKey(entry.institution) === identityKey(e.school)
    );
    const exact = matches.filter((entry) => identityKey(entry.graduationYear) === identityKey(e.graduationDate ?? ""));
    const source = exact.length === 1 ? exact[0] : matches.length === 1 ? matches[0] : undefined;
    return {
      id: uid("edu"),
      degree: e.degree,
      school: e.school,
      graduationDate: e.graduationDate ?? undefined,
      gpa: source?.gpa,
      honors: source?.honors,
    };
  });
}

function mapSkills(skills: FinalResumeV1["skills"], baseSkills: Skills) {
  if (skills.length > 0) {
    return skills.map((g) => ({ id: uid("skg"), name: (g as any).name ?? g.title, skills: [...g.skills] }));
  }
  if (baseSkills.mode === "simple") return [{ id: uid("skg"), name: "Skills", skills: baseSkills.simple }];
  return baseSkills.categorized.map((g) => ({
    id: uid("skg"),
    name: g.name,
    skills: Array.isArray(g?.skills) ? g.skills.filter((s: any) => typeof s === "string") : [],
  }));
}

function mapCertifications(certs: any[], baseContent: any) {
  // A stored credential list is authoritative, even if an older model response omitted an entry.
  const source: any[] = Array.isArray(baseContent?.certifications)
    ? baseContent.certifications
    : Array.isArray(baseContent?.certificationEntries) ? [] : certs;
  const out: { id: string; name: string; issuer?: string; date?: string }[] = [];
  for (const cert of source) {
    const c = typeof cert === 'string' ? cert : (cert && cert.name ? String(cert.name) : "");
    if (!c) continue;
    out.push({
      id: cert?.id || uid("cert"),
      name: c,
      issuer: cert?.issuer ?? undefined,
      date: cert?.date ?? undefined,
    });
  }
  return out;
}

// Custom sections (certifications-style extras like Awards, Languages,
// Publications) are candidate-level facts, not job-tailored content - none of
// the 4 pipeline stages ever see or rewrite them, so they pass straight
// through from the base resume the same way readHeader() does. The base
// resume's editor stores them as either the older Resumify-native shape
// ({ content: string, type, visible }) or the canonical { bullets } shape
// depending on which editor last touched the row - handle both so a
// section written by either editor still renders here.
function mapCustomSections(baseContent: any): ResumeCustomSection[] {
  const raw: any[] = Array.isArray(baseContent?.customSections) ? baseContent.customSections : [];
  return raw
    .filter((s) => s && typeof s === "object" && s.visible !== false)
    .map((s, index) => {
      let bullets: { id: string; text: string }[];
      if (typeof s.content === "string" && s.content.trim()) {
        bullets = s.type === "paragraph"
          ? [{ id: uid("cs"), text: s.content.trim() }]
          : s.content.split(/\r?\n/).map((line: string) => line.trim()).filter(Boolean).map((text: string) => ({ id: uid("cs"), text }));
      } else if (Array.isArray(s.bullets) && s.bullets.length > 0) {
        bullets = s.bullets
          .map((b: any) => ({ id: uid("cs"), text: typeof b === "string" ? b : String(b?.text ?? "").trim() }))
          .filter((b: { id: string; text: string }) => b.text.length > 0);
      } else {
        bullets = [];
      }
      return {
        id: s.id || uid("cs"),
        title: String(s.title ?? "").trim() || "Additional Information",
        content: typeof s.content === "string" ? s.content : undefined,
        type: s.type === "paragraph" ? "paragraph" as const : "bullets" as const,
        placement: s.placement === "left" || s.placement === "right" ? s.placement : undefined,
        ...readCustomSectionDates(s),
        order: typeof s.order === "number" ? s.order : index,
        visible: true,
        bullets,
      };
    })
    .filter((s) => s.bullets.length > 0);
}

function mapProjects(projects: FinalResumeV1["projects"], baseProjects: import("@/components/falood/resumify/types/resume").Project[]) {
  const projectKey = (name: string) => name.trim().toLowerCase().replace(/\s+/g, " ");
  const mapped = projects
    .filter((p) => p && typeof p.name === "string")
    .map((p) => {
      const matches = baseProjects.filter(source => projectKey(source.title) === projectKey(p.name));
      const original = matches.length === 1 ? matches[0] : undefined;
      const techLine = Array.isArray(p.technologies) && p.technologies.length > 0 ? `Tech: ${p.technologies.join(", ")}` : "";
      const bullets: { id: string; text: string }[] = [];
      if (p.description) bullets.push({ id: uid("pb"), text: p.description });
      if (techLine) bullets.push({ id: uid("pb"), text: techLine });
      return {
        id: uid("proj"),
        title: p.name,
        description: p.description || undefined,
        technologies: p.technologies,
        ...(original ? { ...readProjectPresentation(original), ...readCustomSectionDates(original), liveUrl: original.liveUrl, githubUrl: original.githubUrl } : {}),
        bullets,
      };
    });
  const included = new Set(mapped.map(project => projectKey(project.title)));
  // A project with saved date settings must still be available if the model
  // drops it. Restore only entries that the candidate's base already contains.
  for (const project of baseProjects) {
    const key = projectKey(project.title);
    const hasSavedPresentation = project.dateMode !== undefined || project.descriptionType !== undefined || project.placement !== undefined;
    if (!hasSavedPresentation || !key || included.has(key)) continue;
    mapped.push({ ...project, bullets: [] });
    included.add(key);
  }
  return mapped;
}

export function finalResumeToStudioDocument(
  final: RenderableResumeContent,
  baseContent: any,
  descriptionEdits?: ReadonlyMap<number, string>,
): ResumeDocument {
  const base = baseContent && typeof baseContent === "object" ? baseContent : {};
  const editorBase = studioDocumentToResumeData(base);
  // Summary follows the base resume: the pipeline output wins when it has a
  // summary, the base resume's own summary is the fallback (truthful by
  // construction), and a base resume without one produces no summary block.
  const finalSummaryText = typeof final.summary === "string" ? final.summary.trim() : "";
  const summaryText = finalSummaryText.length > 0 ? final.summary : readBaseSummary(base);
  const summary = summaryText
    ? { id: uid("sum"), text: summaryText }
    : undefined;

  return {
    header: readHeader(base),
    summary,
    skills: mapSkills(final.skills, editorBase.skills),
    skillDisplayMode: editorBase.skills.mode,
    experience: mapExperience(final.experience, base.experience, descriptionEdits),
    education: mapEducation(final.education, editorBase.education),
    certifications: mapCertifications(final.certifications, base),
    ...(editorBase.certificationEntries ? { certificationEntries: editorBase.certificationEntries } : {}),
    projects: mapProjects(final.projects, editorBase.projects),
    customSections: mapCustomSections(base),
    pageFormat: editorBase.pageFormat,
    ...pickResumePresentation(base),
  };
}
