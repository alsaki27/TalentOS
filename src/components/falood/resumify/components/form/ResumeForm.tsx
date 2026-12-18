import React from 'react';
import { PersonalInfoForm } from './sections/PersonalInfoForm';
import { SummaryForm } from './sections/SummaryForm';
import { ExperienceForm } from './sections/ExperienceForm';
import { EducationForm } from './sections/EducationForm';
import { ProjectsForm } from './sections/ProjectsForm';
import { CertificationsForm } from './sections/CertificationsForm';
import { SkillsForm } from './sections/SkillsForm';
import { CustomSectionsForm } from './sections/CustomSectionsForm';
import { TemplateSelector } from './sections/TemplateSelector';
import { ColorCustomizer } from './sections/ColorCustomizer';
import { SectionManager } from './sections/SectionManager';
import { ScrollArea } from '@/components/ui/scroll-area';

interface ResumeFormProps {
  activePanel: 'form' | 'customize' | 'settings';
  jobLocation?: string | null;
  sourceEmailLocked?: boolean;
  jobLocationSyncEnabled?: boolean;
  jobLocationLookupError?: string | null;
  resolveJobLocation?: () => Promise<string>;
  saveStatus?: 'idle' | 'saving' | 'saved' | 'error';
}

export const ResumeForm: React.FC<ResumeFormProps> = ({
  activePanel,
  jobLocation,
  sourceEmailLocked,
  jobLocationSyncEnabled = false,
  jobLocationLookupError,
  resolveJobLocation,
  saveStatus,
}) => {
  const renderPanel = () => {
    switch (activePanel) {
      case 'form':
        return (
          <div className="space-y-6 p-6">
            <PersonalInfoForm
              jobLocation={jobLocation}
              sourceEmailLocked={sourceEmailLocked}
              jobLocationSyncEnabled={jobLocationSyncEnabled}
              jobLocationLookupError={jobLocationLookupError}
              resolveJobLocation={resolveJobLocation}
              saveStatus={saveStatus}
            />
            <SummaryForm />
            <ExperienceForm />
            <ProjectsForm />
            <EducationForm />
            <CertificationsForm />
            <SkillsForm />
            <CustomSectionsForm />
          </div>
        );
      
      case 'customize':
        return (
          <div className="space-y-8 p-6">
            <TemplateSelector />
            <ColorCustomizer />
          </div>
        );
      
      case 'settings':
        return (
          <div className="space-y-8 p-6">
            <SectionManager />
          </div>
        );
      
      default:
        return null;
    }
  };

  return (
    <ScrollArea className="studio-editor-controls h-full">
      {renderPanel()}
    </ScrollArea>
  );
};
