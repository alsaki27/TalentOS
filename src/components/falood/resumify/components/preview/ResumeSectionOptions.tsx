import React from 'react';
import type { CustomSection, Project, ResumeColors } from '@/components/falood/resumify/types/resume';
import { customSectionDateLabel, projectDescriptionBullets, resumeMonthLabel, type ResumeCertification } from '@/lib/falood/resumeSectionOptions';
import { ResumeProjectLinks, ResumeProjectTitle } from './ResumeTemplateParts';

/** The legacy paragraph is returned unchanged until bullet mode is selected. */
export function ResumeProjectDescription({ project, children, className = 'text-xs mb-2' }: {
  project: Pick<Project, 'description' | 'descriptionType'>; children?: React.ReactNode; className?: string;
}) {
  if (project.descriptionType !== 'bullets') return <>{children}</>;
  return <ul className={`list-disc pl-4 space-y-1 ${className}`}>
    {projectDescriptionBullets(project.description).map((line, index) => <li key={index}>{line}</li>)}
  </ul>;
}

export function ResumeDatedRow({ date, children }: { date: string; children: React.ReactNode }) {
  if (!date) return <>{children}</>;
  return (
    <div className="flex items-baseline justify-between gap-x-3">
      <div className="min-w-0 flex-1 break-words">{children}</div>
      <span className="max-w-[48%] shrink-0 text-right text-xs tabular-nums">{date}</span>
    </div>
  );
}

export function ResumeCustomSectionBody({ section, children }: { section: CustomSection; children: React.ReactNode }) {
  return <ResumeDatedRow date={customSectionDateLabel(section)}>{children}</ResumeDatedRow>;
}

export function ResumeCertifications({ entries, colors, headingClassName, column }: {
  entries: ResumeCertification[];
  colors: ResumeColors;
  headingClassName: string;
  column?: 'left' | 'right';
}) {
  const visible = entries.filter(entry => entry.title.trim() && (!column || (entry.placement ?? 'right') === column));
  if (!visible.length) return null;
  return (
    <section data-certification-column={column} className="min-w-0">
      <h3 className={headingClassName} style={{ color: colors.primary, borderColor: colors.primary }}>Certifications</h3>
      <div className="space-y-2">
        {visible.map(entry => (
          <div key={entry.id} className="page-break-inside-avoid">
            <ResumeDatedRow date={customSectionDateLabel(entry)}>
              <div className="break-words text-xs font-bold">{entry.title}</div>
            </ResumeDatedRow>
            {entry.description.trim() && (
              <ResumeProjectDescription project={entry} className="mt-1 break-words text-xs">
                <p className="mt-1 break-words text-xs">{entry.description}</p>
              </ResumeProjectDescription>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}

export function ResumeSidebarProjects({ projects, colors, headingClassName }: {
  projects: Project[]; colors: ResumeColors; headingClassName: string;
}) {
  if (!projects.length) return null;
  return <section className="page-break-inside-avoid" data-project-column="left">
    <h3 className={headingClassName} style={{ color: colors.primary, borderColor: colors.accent }}>PROJECTS</h3>
    <div className="space-y-3">{projects.map(project => <div key={project.id} className="page-break-inside-avoid">
      <ResumeDatedRow date={customSectionDateLabel(project)}>
        <ResumeProjectTitle project={project} className="break-words text-xs font-medium" />
      </ResumeDatedRow>
      {project.dateMode === undefined && (project.startDate || project.endDate) && <p className="text-xs mb-1">{[resumeMonthLabel(project.startDate), resumeMonthLabel(project.endDate)].filter(Boolean).join(' – ')}</p>}
      <ResumeProjectDescription project={project}><p className="text-xs mb-2">{project.description}</p></ResumeProjectDescription>
      {project.technologies.length > 0 && <p className="text-xs mb-1">{project.technologies.join(', ')}</p>}
      <ResumeProjectLinks project={project} className="text-xs" />
    </div>)}</div>
  </section>;
}
