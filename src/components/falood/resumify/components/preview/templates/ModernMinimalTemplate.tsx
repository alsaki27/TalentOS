import { ExperienceDescription } from '../ExperienceDescription';
import { customSectionDateLabel } from '@/lib/falood/resumeSectionOptions';
import { ResumeCertifications, ResumeProjectDescription, ResumeCustomSectionBody, ResumeSidebarProjects } from '../ResumeSectionOptions';
import React from 'react';
import { CERTIFICATION_SECTION_ID, ResumeData } from '@/components/falood/resumify/types/resume';
import { Globe, Code2 } from 'lucide-react';
import { getResumeTitleSpacingStyle, ResumeContactLine, ResumeProjectTitle } from '../ResumeTemplateParts';

interface TemplateProps {
  data: ResumeData;
}

export const ModernMinimalTemplate: React.FC<TemplateProps> = ({ data }) => {
  const { personalInfo, summary, experience, education, projects: allProjects, skills, customSections, sections, colors, fontSize, fontFamily } = data;

  const projects = allProjects.filter(project => project.placement !== 'left');
  const visibleSections = sections.filter(s => s.visible).sort((a, b) => a.order - b.order);
  
  const formatDate = (dateStr: string | undefined) => {
    if (!dateStr) return '';
    const date = new Date(dateStr + '-01');
    return date.toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
  };

  const formatBulletPoints = (content: string) => {
    return content.split('\n').filter(line => line.trim()).map(line => 
      line.trim().replace(/^[•\-\*]\s*/, '')
    );
  };

  const getFontSizePx = () => `${((typeof fontSize === 'number' ? fontSize : 10) * 1.333).toFixed(2)}px`;

  const formatUrl = (url: string | undefined) => {
    if (!url) return '';
    return url.startsWith('http') ? url : `https://${url}`;
  };

  const leftSections = ['skills', 'education', CERTIFICATION_SECTION_ID];
  const rightSections = ['summary', 'experience', 'projects', CERTIFICATION_SECTION_ID];

  return (
    <div 
      className="resume-template w-full h-full"
      style={{ ...getResumeTitleSpacingStyle(data.titleSpacing), fontSize: getFontSizePx(), color: colors.text,
        fontFamily: fontFamily || 'Poppins, sans-serif',
        lineHeight: data.lineSpacing,
        pageBreakInside: 'avoid'
      }}
    >
      {/* Header */}
      <div className="mb-6">
        <h1 
          className="text-3xl font-bold mb-2"
          style={{ color: colors.primary }}
        >
          {personalInfo.fullName || 'Your Name'}
        </h1>
        {personalInfo.jobTitle && (
          <h2 
            className="text-xl font-medium mb-4"
            style={{ color: colors.secondary }}
          >
            {personalInfo.jobTitle}
          </h2>
        )}
        
        <ResumeContactLine
          personalInfo={personalInfo}
          showIcons
          iconClassName="h-4 w-4"
          iconColor={colors.accent}
          className="gap-x-6 text-sm"
        />
      </div>

      {/* Two Column Layout */}
      <div className="flex gap-8">
        {/* Left Column (35%) */}
        <div className="w-[35%] space-y-6">
          {visibleSections.filter(s => leftSections.includes(s.id)).map(section => (
            <div key={section.id} className="page-break-inside-avoid">
              {section.id === CERTIFICATION_SECTION_ID && (
                <ResumeCertifications entries={data.certificationEntries ?? []} colors={colors} headingClassName="text-lg font-bold mb-4" column="left" />
              )}
              {section.id === 'skills' && skills && ((skills.mode === 'simple' && skills.simple.length > 0) || (skills.mode === 'categorized' && skills.categorized.length > 0)) && (
                <div>
                  <h3 
                    className="text-lg font-bold mb-3"
                    style={{ color: colors.primary }}
                  >
                    Skills
                  </h3>
                  {skills.mode === 'simple' ? (
                    <div className="flex flex-wrap gap-2">
                      {skills.simple.map((skill) => (
                        <span
                          key={skill}
                          className="px-3 py-1 text-xs rounded-full font-medium"
                          style={{ 
                            backgroundColor: colors.accent + '15',
                            color: colors.accent,
                            border: `1px solid ${colors.accent}30`
                          }}
                        >
                          {skill}
                        </span>
                      ))}
                    </div>
                  ) : (
                    <div className="space-y-4">
                      {skills.categorized.map((category) => (
                        <div key={category.id}>
                          <h4 
                            className="text-sm font-semibold mb-2"
                            style={{ color: colors.secondary }}
                          >
                            {category.name}
                          </h4>
                          <div className="flex flex-wrap gap-2">
                            {category.skills.map((skill) => (
                              <span
                                key={skill}
                                className="px-3 py-1 text-xs rounded-full font-medium"
                                style={{ 
                                  backgroundColor: colors.accent + '15',
                                  color: colors.accent,
                                  border: `1px solid ${colors.accent}30`
                                }}
                              >
                                {skill}
                              </span>
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {section.id === 'education' && education.length > 0 && (
                <div>
                  <h3 
                    className="text-lg font-bold mb-3"
                    style={{ color: colors.primary }}
                  >
                    Education
                  </h3>
                  <div className="space-y-4">
                    {education.map((edu) => (
                      <div key={edu.id}>
                        <h4 className="text-sm font-semibold">{edu.degree}</h4>
                        <div 
                          className="text-sm font-medium"
                          style={{ color: colors.secondary }}
                        >
                          {edu.institution}
                        </div>
                        <div className="text-xs mt-1">
                          {edu.graduationYear}
                          {edu.location && ` • ${edu.location}`}
                        </div>
                        {edu.gpa && (
                          <div className="text-xs">GPA: {edu.gpa}</div>
                        )}
                        {edu.honors && (
                          <div className="text-xs italic mt-1">{edu.honors}</div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ))}

          {visibleSections.some(section => section.id === 'projects') && <ResumeSidebarProjects projects={allProjects.filter(project => project.placement === 'left')} colors={colors} headingClassName="text-lg font-bold mb-4" />}

          {/* Custom sections for left column */}
          {customSections.filter(cs => cs.visible && (!cs.placement || cs.placement === 'left')).map((customSection) => (
            <div key={customSection.id} className="page-break-inside-avoid">
              <h3
                className="text-lg font-bold mb-3"
                style={{ color: colors.primary }}
              >
                {customSection.title}
              </h3>
              <ResumeCustomSectionBody section={customSection}>
                {customSection.type === 'bullets' ? (
                  <div className="space-y-2">
                    {formatBulletPoints(customSection.content).map((point, idx) => (
                      <div key={idx} className="flex items-start gap-2">
                        <span
                          className="w-1.5 h-1.5 rounded-full mt-2 flex-shrink-0"
                          style={{ backgroundColor: colors.accent }}
                        />
                        <span className="text-xs">{point}</span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs">{customSection.content}</p>
                )}
              </ResumeCustomSectionBody>
            </div>
          ))}
        </div>

        {/* Right Column (65%) */}
        <div className="w-[65%] space-y-6">
          {visibleSections.filter(s => rightSections.includes(s.id)).map(section => (
            <div key={section.id} className="page-break-inside-avoid">
              {section.id === CERTIFICATION_SECTION_ID && (
                <ResumeCertifications entries={data.certificationEntries ?? []} colors={colors} headingClassName="text-lg font-bold mb-4" column="right" />
              )}
              {section.id === 'summary' && summary && (
                <div>
                  <h3 
                    className="text-lg font-bold mb-3"
                    style={{ color: colors.primary }}
                  >
                    Profile
                  </h3>
                  <p className="text-sm">{summary}</p>
                </div>
              )}

              {section.id === 'experience' && experience.length > 0 && (
                <div>
                  <h3 
                    className="text-lg font-bold mb-4"
                    style={{ color: colors.primary }}
                  >
                    Experience
                  </h3>
                  <div className="space-y-5">
                    {experience.map((exp) => (
                      <div key={exp.id} className="page-break-inside-avoid">
                        <div className="flex justify-between items-start mb-2">
                          <div>
                            <h4 className="text-sm font-bold">{exp.jobTitle}</h4>
                            <div 
                              className="text-sm font-semibold"
                              style={{ color: colors.secondary }}
                            >
                              {exp.company} {exp.location && `• ${exp.location}`}
                            </div>
                          </div>
                          <div 
                            className="text-xs font-medium px-3 py-1 rounded-full"
                            style={{ 
                              backgroundColor: colors.primary + '15',
                              color: colors.primary
                            }}
                          >
                            {formatDate(exp.startDate)} - {exp.current ? 'Present' : formatDate(exp.endDate)}
                          </div>
                        </div>
                        {exp.description && (
                          <p className="text-xs mb-3"><ExperienceDescription experience={exp} /></p>
                        )}
                        {exp.bulletPoints.filter(point => point.trim()).length > 0 && (
                          <div className="space-y-2">
                            {exp.bulletPoints.filter(point => point.trim()).map((point, idx) => (
                              <div key={idx} className="flex items-start gap-2">
                                <span
                                  className="w-1.5 h-1.5 rounded-full mt-2 flex-shrink-0"
                                  style={{ backgroundColor: colors.accent }}
                                />
                                <span className="text-xs">{point}</span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {section.id === 'projects' && projects.length > 0 && (
                <div>
                  <h3 
                    className="text-lg font-bold mb-4"
                    style={{ color: colors.primary }}
                  >
                    Projects
                  </h3>
                  <div className="space-y-4">
                    {projects.map((project) => (
                      <div key={project.id} className="page-break-inside-avoid">
                        <div className="flex justify-between items-start mb-2">
                          <ResumeProjectTitle project={project} className="text-sm font-bold" />
                          {(project.dateMode === undefined ? project.startDate || project.endDate : customSectionDateLabel(project)) && (
                            <div 
                              className="text-xs font-medium px-3 py-1 rounded-full"
                              style={{ 
                                backgroundColor: colors.primary + '15',
                                color: colors.primary
                              }}
                            >
                              {project.dateMode !== undefined ? customSectionDateLabel(project) : <>
                              {formatDate(project.startDate)} {project.endDate && `- ${formatDate(project.endDate)}`}
                            </>}
                            </div>
                          )}
                        </div>
                        <ResumeProjectDescription project={project} className="text-xs mb-3"><p className="text-xs mb-3">{project.description}</p></ResumeProjectDescription>
                        {project.technologies.length > 0 && (
                          <div className="flex flex-wrap gap-2 mb-2">
                            {project.technologies.map((tech) => (
                              <span
                                key={tech}
                                className="px-2 py-1 text-xs rounded font-medium"
                                style={{ 
                                  backgroundColor: colors.secondary + '15',
                                  color: colors.secondary
                                }}
                              >
                                {tech}
                              </span>
                            ))}
                          </div>
                        )}
                        {(project.liveUrl || project.githubUrl) && (
                          <div className="flex gap-4 mt-2 text-sm">
                            {project.liveUrl && (
                              <div className="flex items-center gap-1">
                                <Globe className="w-3 h-3" style={{ color: colors.accent }} />
                                <a href={formatUrl(project.liveUrl)} className="hover:underline text-blue-600">Live Demo</a>
                              </div>
                            )}
                            {project.githubUrl && (
                              <div className="flex items-center gap-1">
                                <Code2 className="w-3 h-3" style={{ color: colors.accent }} />
                                <a href={formatUrl(project.githubUrl)} className="hover:underline text-blue-600">Repository</a>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ))}

          {/* Custom sections for right column */}
          {customSections.filter(cs => cs.visible && cs.placement === 'right').map((customSection) => (
            <div key={customSection.id} className="page-break-inside-avoid">
              <h3
                className="text-lg font-bold mb-3"
                style={{ color: colors.primary }}
              >
                {customSection.title}
              </h3>
              <ResumeCustomSectionBody section={customSection}>
                {customSection.type === 'bullets' ? (
                  <div className="space-y-2">
                    {formatBulletPoints(customSection.content).map((point, idx) => (
                      <div key={idx} className="flex items-start gap-2">
                        <span
                          className="w-1.5 h-1.5 rounded-full mt-2 flex-shrink-0"
                          style={{ backgroundColor: colors.accent }}
                        />
                        <span className="text-xs">{point}</span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs">{customSection.content}</p>
                )}
              </ResumeCustomSectionBody>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
