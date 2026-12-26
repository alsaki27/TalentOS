export interface ResumeSectionDates {
  dateMode?: "none" | "range" | "end" | "year";
  startDate?: string;
  endDate?: string;
  year?: string;
}

export type ExperienceDescriptionStyle = "normal" | "bold" | "italic";

export function readExperienceDescriptionStyle(value: unknown): ExperienceDescriptionStyle | undefined {
  return value === "normal" || value === "bold" || value === "italic" ? value : undefined;
}

export interface ResumeProjectPresentation {
  descriptionType?: "paragraph" | "bullets";
  placement?: "left" | "right";
}

export interface ResumeCertification extends ResumeSectionDates, ResumeProjectPresentation {
  id: string;
  title: string;
  description: string;
}

export function readCertificationEntries(value: unknown): ResumeCertification[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry, index) => {
    if (!entry || typeof entry.title !== "string") return [];
    return [{
      id: typeof entry.id === "string" && entry.id ? entry.id : `certificate-${index}`,
      title: entry.title,
      description: typeof entry.description === "string" ? entry.description : "",
      ...readProjectPresentation(entry),
      ...readCustomSectionDates(entry),
    }];
  });
}

export function projectDateMode(project: ResumeSectionDates): NonNullable<ResumeSectionDates["dateMode"]> {
  return project.dateMode ?? (project.startDate ? "range" : project.endDate ? "end" : "none");
}

export function readProjectPresentation(value: unknown): ResumeProjectPresentation {
  const row = value && typeof value === "object" ? value as Record<string, unknown> : {};
  return {
    ...(row.descriptionType === "paragraph" || row.descriptionType === "bullets" ? { descriptionType: row.descriptionType } : {}),
    ...(row.placement === "left" || row.placement === "right" ? { placement: row.placement } : {}),
  };
}

export function readCustomSectionDates(value: unknown): ResumeSectionDates {
  const row = value && typeof value === "object" ? value as Record<string, unknown> : {};
  const year = resumeYearLabel(row.year);
  return {
    ...(row.dateMode === "none" || row.dateMode === "range" || row.dateMode === "end" || row.dateMode === "year" ? { dateMode: row.dateMode } : {}),
    ...(typeof row.startDate === "string" ? { startDate: row.startDate } : {}),
    ...(typeof row.endDate === "string" ? { endDate: row.endDate } : {}),
    ...(year ? { year } : {}),
  };
}

export function resumeYearLabel(value: unknown): string {
  return typeof value === "string" && /^(?!0000)[0-9]{4}$/.test(value) ? value : "";
}

export function resumeMonthLabel(value: string | undefined): string {
  if (!value || !/^\d{4}-(0[1-9]|1[0-2])$/.test(value)) return "";
  return new Intl.DateTimeFormat("en-US", { month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${value}-01T12:00:00Z`));
}

export function customSectionDateLabel(section: ResumeSectionDates): string {
  if (section.dateMode === "year") return resumeYearLabel(section.year);
  if (section.dateMode !== "range" && section.dateMode !== "end") return "";
  const end = resumeMonthLabel(section.endDate);
  if (section.dateMode === "end") return end;
  if (section.startDate && section.endDate && section.startDate > section.endDate) return "";
  return [resumeMonthLabel(section.startDate), end].filter(Boolean).join(" – ");
}

// A project saved without a name still has a description worth printing, so its
// heading can be empty. Renderers skip the heading row then.
export function projectHeading(project: { name?: string; technologies?: string[] }): string {
  const name = project.name?.trim() ?? "";
  const technologies = project.technologies?.length ? project.technologies.join(", ") : "";
  return name && technologies ? `${name} (${technologies})` : name || technologies;
}

export function projectDescriptionBullets(value: string): string[] {
  return value.split(/\r?\n/).map(line => line.trim().replace(/^[•*\-]\s+/, "")).filter(Boolean);
}
