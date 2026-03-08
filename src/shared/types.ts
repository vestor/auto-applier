// ---- Resume ----
export interface ParsedResume {
  name: string;
  email: string;
  phone: string;
  linkedin?: string;
  website?: string;
  summary: string;
  skills: string[];
  experience: WorkExperience[];
  education: Education[];
  rawText: string;
}

export interface WorkExperience {
  company: string;
  title: string;
  startDate: string;
  endDate: string;
  description: string;
  highlights: string[];
}

export interface Education {
  institution: string;
  degree: string;
  field: string;
  graduationDate: string;
}

// ---- Jobs ----
export interface Job {
  id: string;
  title: string;
  company: string;
  location: string;
  description: string;
  url: string;
  atsType: ATSType;
  postedDate?: string;
  department?: string;
}

export interface JobMatch {
  job: Job;
  score: number; // 0-100
  reasoning: string;
  keySkillMatches: string[];
  missingSkills: string[];
}

// ---- Companies ----
export type ATSType = 'greenhouse' | 'lever' | 'workday' | 'ashby' | 'custom' | 'unknown';

export type PaginationType = 'none' | 'load-more' | 'infinite-scroll' | 'page-param';

export interface ScrapingSelectors {
  card: string;
  title: string;
  location: string;
  link: string;
  department?: string;
}

export interface Company {
  name: string;
  ats: ATSType;
  careersUrl: string;     // main careers landing page
  searchUrl: string;      // URL with {query} placeholder for job search
  boardId?: string;       // for Greenhouse/Lever API fallback
  enabled: boolean;
  selectors: ScrapingSelectors;
  waitFor: string;        // CSS selector to wait for before scraping
  pagination: PaginationType;
  jobUrlPrefix?: string;  // prefix to prepend to relative job URLs
}

// ---- Auto Apply ----
export type AutoApplyStep =
  | 'idle'
  | 'opening'
  | 'finding_apply'
  | 'detecting_form'
  | 'filling'
  | 'uploading_resume'
  | 'review'        // paused for user to review before submit
  | 'submitting'
  | 'done'
  | 'error';

export interface AutoApplyStatus {
  step: AutoApplyStep;
  log: string[];
  error: string | null;
  tabId: number | null;
  formFields: number;
  filledFields: number;
}

// ---- LLM ----
export type LLMBackend = 'groq' | 'ollama';

export interface LLMConfig {
  backend: LLMBackend;
  groqApiKey?: string;
  ollamaUrl: string;
  smallModel: string;
  largeModel: string;
}

