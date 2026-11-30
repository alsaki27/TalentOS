import React, { createContext, useCallback, useContext, useMemo, useReducer, ReactNode } from 'react';
import { type ResumeData, normalizeTitleSpacing } from '@/components/falood/resumify/types/resume';
import { INITIAL_RESUME_DATA as initialResumeData, normalizeImportedResumeData } from '@/components/falood/resumify/utils/importedResumeData';

export interface ResumeVersion {
  id: string;
  name: string;
  timestamp: string;
  resumeData: ResumeData;
  chatHistory: any[];
}

interface ResumeState {
  resumeData: ResumeData;
  isEditing: boolean;
  selectedSection: string | null;
  chatHistory: any[];
  jobDescription: string;
  previewSuggestion: any | null;
  versions: ResumeVersion[];
}

type ResumeAction =
  | { type: 'UPDATE_PERSONAL_INFO'; payload: Partial<ResumeData['personalInfo']> }
  | { type: 'UPDATE_SUMMARY'; payload: string }
  | { type: 'UPDATE_EXPERIENCE'; payload: ResumeData['experience'] }
  | { type: 'UPDATE_EDUCATION'; payload: ResumeData['education'] }
  | { type: 'UPDATE_CERTIFICATIONS'; payload: NonNullable<ResumeData['certificationEntries']> }
  | { type: 'UPDATE_PROJECTS'; payload: ResumeData['projects'] }
  | { type: 'UPDATE_SKILLS'; payload: ResumeData['skills'] }
  | { type: 'UPDATE_CUSTOM_SECTIONS'; payload: ResumeData['customSections'] }
  | { type: 'UPDATE_SECTIONS'; payload: ResumeData['sections'] }
  | { type: 'UPDATE_COLORS'; payload: ResumeData['colors'] }
  | { type: 'UPDATE_TEMPLATE'; payload: ResumeData['template'] }
  | { type: 'UPDATE_PAGE_FORMAT'; payload: ResumeData['pageFormat'] }
  | { type: 'UPDATE_FONT_SIZE'; payload: ResumeData['fontSize'] }
  | { type: 'UPDATE_FONT_FAMILY'; payload: ResumeData['fontFamily'] }
  | { type: 'UPDATE_PAGE_PADDING'; payload: ResumeData['pagePadding'] }
  | { type: 'UPDATE_LINE_SPACING'; payload: ResumeData['lineSpacing'] }
  | { type: 'UPDATE_TITLE_SPACING'; payload: ResumeData['titleSpacing'] }
  | { type: 'SET_EDITING'; payload: boolean }
  | { type: 'SET_SELECTED_SECTION'; payload: string | null }
  | { type: 'RESET_RESUME' }
  | { type: 'IMPORT_RESUME_DATA'; payload: ResumeData }
  | { type: 'SET_CHAT_HISTORY'; payload: any[] }
  | { type: 'SET_JOB_DESCRIPTION'; payload: string }
  | { type: 'SET_PREVIEW_SUGGESTION'; payload: any | null }
  | { type: 'SET_VERSIONS'; payload: ResumeVersion[] }
  | { type: 'RESTORE_VERSION'; payload: ResumeVersion };

const initialState: ResumeState = {
  resumeData: initialResumeData,
  isEditing: false,
  selectedSection: null,
  chatHistory: [
    {
      id: 'welcome',
      role: 'assistant',
      content: 'Hi! Paste a job description (JD) here, and I will suggest tailored changes for your resume.'
    }
  ],
  jobDescription: '',
  previewSuggestion: null,
  versions: [],
};

function resumeReducer(state: ResumeState, action: ResumeAction): ResumeState {
  switch (action.type) {
    case 'UPDATE_PERSONAL_INFO':
      return {
        ...state,
        resumeData: {
          ...state.resumeData,
          personalInfo: { ...state.resumeData.personalInfo, ...action.payload }
        }
      };
    case 'UPDATE_SUMMARY':
      return {
        ...state,
        resumeData: { ...state.resumeData, summary: action.payload }
      };
    case 'UPDATE_EXPERIENCE':
      return {
        ...state,
        resumeData: { ...state.resumeData, experience: action.payload }
      };
    case 'UPDATE_EDUCATION':
      return {
        ...state,
        resumeData: { ...state.resumeData, education: action.payload }
      };
    case 'UPDATE_CERTIFICATIONS':
      return { ...state, resumeData: { ...state.resumeData, certificationEntries: action.payload } };

    case 'UPDATE_PROJECTS':
      return {
        ...state,
        resumeData: { ...state.resumeData, projects: action.payload }
      };
    case 'UPDATE_SKILLS':
      return {
        ...state,
        resumeData: { ...state.resumeData, skills: action.payload }
      };
    case 'UPDATE_CUSTOM_SECTIONS':
      return {
        ...state,
        resumeData: { ...state.resumeData, customSections: action.payload }
      };
    case 'UPDATE_SECTIONS':
      return {
        ...state,
        resumeData: { ...state.resumeData, sections: action.payload }
      };
    case 'UPDATE_COLORS':
      return {
        ...state,
        resumeData: { ...state.resumeData, colors: action.payload }
      };
    case 'UPDATE_TEMPLATE':
      return {
        ...state,
        resumeData: { ...state.resumeData, template: action.payload }
      };
    case 'UPDATE_PAGE_FORMAT':
      return {
        ...state,
        resumeData: { ...state.resumeData, pageFormat: action.payload }
      };
    case 'UPDATE_FONT_SIZE':
      return {
        ...state,
        resumeData: { ...state.resumeData, fontSize: action.payload }
      };
    case 'UPDATE_FONT_FAMILY':
      return {
        ...state,
        resumeData: { ...state.resumeData, fontFamily: action.payload }
      };
    case 'UPDATE_PAGE_PADDING':
      return {
        ...state,
        resumeData: { ...state.resumeData, pagePadding: action.payload }
      };
    case 'UPDATE_LINE_SPACING':
      return {
        ...state,
        resumeData: { ...state.resumeData, lineSpacing: action.payload }
      };
    case 'UPDATE_TITLE_SPACING':
      return {
        ...state,
        resumeData: { ...state.resumeData, titleSpacing: normalizeTitleSpacing(action.payload) }
      };
    case 'SET_EDITING':
      return { ...state, isEditing: action.payload };
    case 'SET_SELECTED_SECTION':
      return { ...state, selectedSection: action.payload };
    case 'RESET_RESUME':
      return { ...initialState, resumeData: initialResumeData };
    case 'IMPORT_RESUME_DATA':
      return { ...state, resumeData: normalizeImportedResumeData(action.payload) };
    case 'SET_CHAT_HISTORY':
      return { ...state, chatHistory: action.payload };
    case 'SET_JOB_DESCRIPTION':
      return { ...state, jobDescription: action.payload };
    case 'SET_PREVIEW_SUGGESTION':
      return { ...state, previewSuggestion: action.payload };
    case 'SET_VERSIONS':
      return { ...state, versions: action.payload };
    case 'RESTORE_VERSION': {
      const restoredData = normalizeImportedResumeData(action.payload.resumeData);
      return {
        ...state,
        resumeData: restoredData,
        chatHistory: action.payload.chatHistory
      };
    }
    default:
      return state;
  }
}

interface ResumeContextType {
  state: ResumeState;
  dispatch: React.Dispatch<ResumeAction>;
  updatePersonalInfo: (data: Partial<ResumeData['personalInfo']>) => void;
  updateSummary: (summary: string) => void;
  updateExperience: (experience: ResumeData['experience']) => void;
  updateEducation: (education: ResumeData['education']) => void;
  updateCertificationEntries: (entries: NonNullable<ResumeData['certificationEntries']>) => void;
  updateProjects: (projects: ResumeData['projects']) => void;
  updateSkills: (skills: ResumeData['skills']) => void;
  updateCustomSections: (sections: ResumeData['customSections']) => void;
  updateSections: (sections: ResumeData['sections']) => void;
  updateColors: (colors: ResumeData['colors']) => void;
  updateTemplate: (template: ResumeData['template']) => void;
  updatePageFormat: (format: ResumeData['pageFormat']) => void;
  updateFontSize: (fontSize: ResumeData['fontSize']) => void;
  updateFontFamily: (fontFamily: ResumeData['fontFamily']) => void;
  updatePagePadding: (pagePadding: ResumeData['pagePadding']) => void;
  updateLineSpacing: (lineSpacing: ResumeData['lineSpacing']) => void;
  updateTitleSpacing: (titleSpacing: ResumeData['titleSpacing']) => void;
  setEditing: (editing: boolean) => void;
  setSelectedSection: (section: string | null) => void;
  resetResume: () => void;
  importResumeData: (data: ResumeData) => void;
  exportResumeData: () => ResumeData;
  setChatHistory: (history: any[]) => void;
  setJobDescription: (jd: string) => void;
  setPreviewSuggestion: (suggestion: any | null) => void;
  setVersions: (versions: ResumeVersion[]) => void;
  restoreVersion: (version: ResumeVersion) => void;
}

const ResumeContext = createContext<ResumeContextType | undefined>(undefined);

export const ResumeProvider: React.FC<{ children: ReactNode; initialResume?: ResumeData }> = ({ children, initialResume }) => {
  const [state, dispatch] = useReducer(resumeReducer, initialResume ? { ...initialState, resumeData: initialResume } : initialState);

  const updatePersonalInfo = useCallback((data: Partial<ResumeData['personalInfo']>) => {
    dispatch({ type: 'UPDATE_PERSONAL_INFO', payload: data });
  }, []);

  const updateSummary = useCallback((summary: string) => {
    dispatch({ type: 'UPDATE_SUMMARY', payload: summary });
  }, []);

  const updateExperience = useCallback((experience: ResumeData['experience']) => {
    dispatch({ type: 'UPDATE_EXPERIENCE', payload: experience });
  }, []);

  const updateEducation = useCallback((education: ResumeData['education']) => {
    dispatch({ type: 'UPDATE_EDUCATION', payload: education });
  }, []);

  const updateCertificationEntries = useCallback((entries: NonNullable<ResumeData['certificationEntries']>) => {
    dispatch({ type: 'UPDATE_CERTIFICATIONS', payload: entries });
  }, []);

  const updateProjects = useCallback((projects: ResumeData['projects']) => {
    dispatch({ type: 'UPDATE_PROJECTS', payload: projects });
  }, []);

  const updateSkills = useCallback((skills: ResumeData['skills']) => {
    dispatch({ type: 'UPDATE_SKILLS', payload: skills });
  }, []);

  const updateCustomSections = useCallback((sections: ResumeData['customSections']) => {
    dispatch({ type: 'UPDATE_CUSTOM_SECTIONS', payload: sections });
  }, []);

  const updateSections = useCallback((sections: ResumeData['sections']) => {
    dispatch({ type: 'UPDATE_SECTIONS', payload: sections });
  }, []);

  const updateColors = useCallback((colors: ResumeData['colors']) => {
    dispatch({ type: 'UPDATE_COLORS', payload: colors });
  }, []);

  const updateTemplate = useCallback((template: ResumeData['template']) => {
    dispatch({ type: 'UPDATE_TEMPLATE', payload: template });
  }, []);

  const updatePageFormat = useCallback((format: ResumeData['pageFormat']) => {
    dispatch({ type: 'UPDATE_PAGE_FORMAT', payload: format });
  }, []);

  const updateFontSize = useCallback((fontSize: ResumeData['fontSize']) => {
    dispatch({ type: 'UPDATE_FONT_SIZE', payload: fontSize });
  }, []);

  const updateFontFamily = useCallback((fontFamily: ResumeData['fontFamily']) => {
    dispatch({ type: 'UPDATE_FONT_FAMILY', payload: fontFamily });
  }, []);

  const updatePagePadding = useCallback((pagePadding: ResumeData['pagePadding']) => {
    dispatch({ type: 'UPDATE_PAGE_PADDING', payload: pagePadding });
  }, []);

  const updateLineSpacing = useCallback((lineSpacing: ResumeData['lineSpacing']) => {
    dispatch({ type: 'UPDATE_LINE_SPACING', payload: lineSpacing });
  }, []);

  const updateTitleSpacing = useCallback((titleSpacing: ResumeData['titleSpacing']) => {
    dispatch({ type: 'UPDATE_TITLE_SPACING', payload: titleSpacing });
  }, []);

  const setEditing = useCallback((editing: boolean) => {
    dispatch({ type: 'SET_EDITING', payload: editing });
  }, []);

  const setSelectedSection = useCallback((section: string | null) => {
    dispatch({ type: 'SET_SELECTED_SECTION', payload: section });
  }, []);

  const resetResume = useCallback(() => {
    dispatch({ type: 'RESET_RESUME' });
  }, []);

  const importResumeData = useCallback((data: ResumeData) => {
    dispatch({ type: 'IMPORT_RESUME_DATA', payload: data });
  }, []);

  const exportResumeData = useCallback((): ResumeData => {
    return state.resumeData;
  }, [state.resumeData]);

  const setChatHistory = useCallback((history: any[]) => {
    dispatch({ type: 'SET_CHAT_HISTORY', payload: history });
  }, []);

  const setJobDescription = useCallback((jd: string) => {
    dispatch({ type: 'SET_JOB_DESCRIPTION', payload: jd });
  }, []);

  const setPreviewSuggestion = useCallback((suggestion: any | null) => {
    dispatch({ type: 'SET_PREVIEW_SUGGESTION', payload: suggestion });
  }, []);

  const setVersions = useCallback((versions: ResumeVersion[]) => {
    dispatch({ type: 'SET_VERSIONS', payload: versions });
  }, []);

  const restoreVersion = useCallback((version: ResumeVersion) => {
    dispatch({ type: 'RESTORE_VERSION', payload: version });
  }, []);

  const value: ResumeContextType = useMemo(() => ({
    state,
    dispatch,
    updatePersonalInfo,
    updateSummary,
    updateExperience,
    updateEducation,
    updateProjects,
    updateCertificationEntries,
    updateSkills,
    updateCustomSections,
    updateSections,
    updateColors,
    updateTemplate,
    updatePageFormat,
    updateFontSize,
    updateFontFamily,
    updatePagePadding,
    updateLineSpacing,
    updateTitleSpacing,
    setEditing,
    setSelectedSection,
    resetResume,
    importResumeData,
    exportResumeData,
    setChatHistory,
    setJobDescription,
    setPreviewSuggestion,
    setVersions,
    restoreVersion
  }), [
    state,
    updatePersonalInfo,
    updateSummary,
    updateExperience,
    updateEducation,
    updateProjects,
    updateCertificationEntries,
    updateSkills,
    updateCustomSections,
    updateSections,
    updateColors,
    updateTemplate,
    updatePageFormat,
    updateFontSize,
    updateFontFamily,
    updatePagePadding,
    updateLineSpacing,
    updateTitleSpacing,
    setEditing,
    setSelectedSection,
    resetResume,
    importResumeData,
    exportResumeData,
    setChatHistory,
    setJobDescription,
    setPreviewSuggestion,
    setVersions,
    restoreVersion,
  ]);

  return (
    <ResumeContext.Provider value={value}>
      {children}
    </ResumeContext.Provider>
  );
};

export const useResume = () => {
  const context = useContext(ResumeContext);
  if (context === undefined) {
    throw new Error('useResume must be used within a ResumeProvider');
  }
  return context;
};
