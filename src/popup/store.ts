import { create } from 'zustand';
import type { ParsedResume, Job, JobMatch, LLMConfig, Company, AutoApplyStatus } from '@/shared/types';
import type { ResumeTweak } from '@/llm/parser';
import { DEFAULT_COMPANIES, DEFAULT_LLM_CONFIG } from '@/shared/constants';
import { sendToBackground } from '@/background/messages';
import {
  saveResume, getResume, saveLLMConfig, getLLMConfig,
  saveSelectedCompanies, getSelectedCompanies,
} from '@/shared/storage';

export type Tab = 'resume' | 'jobs' | 'apply' | 'settings';
export type Phase = 'idle' | 'parsing' | 'fetching' | 'matching' | 'ready' | 'generating' | 'error';

interface Store {
  // UI
  tab: Tab;
  setTab: (tab: Tab) => void;

  // State
  phase: Phase;
  error: string | null;
  resume: ParsedResume | null;
  companies: Company[];
  jobs: Job[];
  matches: JobMatch[];
  llmConfig: LLMConfig;

  // Cover letter / tweaks for a specific job
  selectedMatch: JobMatch | null;
  coverLetter: string | null;
  resumeTweaks: ResumeTweak[] | null;

  // Auto-apply
  autoApplyStatus: AutoApplyStatus | null;

  // Actions
  init: () => Promise<void>;
  uploadResume: (rawText: string) => Promise<void>;
  toggleCompany: (name: string) => void;
  findAndMatchJobs: () => Promise<void>;
  scrapeAndMatchCurrentPage: () => Promise<void>;
  selectMatch: (match: JobMatch) => void;
  generateCoverLetter: () => Promise<void>;
  suggestTweaks: () => Promise<void>;
  updateLLMConfig: (config: LLMConfig) => Promise<void>;
  testConnection: () => Promise<{ ok: boolean; message: string }>;
  startAutoApply: () => Promise<void>;
  submitAutoApply: () => Promise<void>;
  cancelAutoApply: () => Promise<void>;
  clearError: () => void;
}

export const useStore = create<Store>((set, get) => ({
  tab: 'resume',
  phase: 'idle',
  error: null,
  resume: null,
  companies: DEFAULT_COMPANIES,
  jobs: [],
  matches: [],
  llmConfig: DEFAULT_LLM_CONFIG,
  selectedMatch: null,
  coverLetter: null,
  resumeTweaks: null,
  autoApplyStatus: null,

  setTab: (tab) => set({ tab }),

  init: async () => {
    const [resume, config, selectedNames] = await Promise.all([
      getResume(),
      getLLMConfig(),
      getSelectedCompanies(),
    ]);

    const companies = DEFAULT_COMPANIES.map(c => ({
      ...c,
      enabled: selectedNames.length > 0 ? selectedNames.includes(c.name) : c.enabled,
    }));

    set({
      resume,
      llmConfig: config,
      companies,
      tab: resume ? 'jobs' : 'resume',
    });
  },

  uploadResume: async (rawText) => {
    set({ phase: 'parsing', error: null });
    try {
      const resume = await sendToBackground<ParsedResume>({
        type: 'PARSE_RESUME',
        payload: { rawText },
      });
      await saveResume(resume);
      set({ resume, phase: 'idle', tab: 'jobs' });
    } catch (e) {
      set({ phase: 'error', error: (e as Error).message });
    }
  },

  toggleCompany: (name) => {
    const companies = get().companies.map(c =>
      c.name === name ? { ...c, enabled: !c.enabled } : c,
    );
    set({ companies });
    saveSelectedCompanies(companies.filter(c => c.enabled).map(c => c.name));
  },

  findAndMatchJobs: async () => {
    const { companies, resume } = get();
    if (!resume) {
      set({ error: 'Upload your resume first' });
      return;
    }

    const enabled = companies.filter(c => c.enabled);
    if (enabled.length === 0) {
      set({ error: 'Select at least one company' });
      return;
    }

    set({ phase: 'fetching', error: null, jobs: [], matches: [] });
    try {
      const jobs = await sendToBackground<Job[]>({
        type: 'FIND_JOBS',
        payload: { companies: enabled, resume },
      });
      set({ jobs, phase: 'matching' });

      const matches = await sendToBackground<JobMatch[]>({
        type: 'MATCH_JOBS',
        payload: { resume, jobs },
      }, 600_000); // 10 min — matching is rate-limited on free tier
      set({ matches, phase: 'ready', tab: 'jobs' });
    } catch (e) {
      set({ phase: 'error', error: (e as Error).message });
    }
  },

  scrapeAndMatchCurrentPage: async () => {
    const { resume } = get();
    if (!resume) {
      set({ error: 'Upload your resume first' });
      return;
    }

    set({ phase: 'fetching', error: null, jobs: [], matches: [] });
    try {
      const jobs = await sendToBackground<Job[]>({
        type: 'SCRAPE_CURRENT_TAB',
        payload: { resume },
      });
      set({ jobs, phase: 'matching' });

      const matches = await sendToBackground<JobMatch[]>({
        type: 'MATCH_JOBS',
        payload: { resume, jobs },
      }, 600_000);
      set({ matches, phase: 'ready', tab: 'jobs' });
    } catch (e) {
      set({ phase: 'error', error: (e as Error).message });
    }
  },

  selectMatch: (match) => {
    set({ selectedMatch: match, coverLetter: null, resumeTweaks: null, tab: 'apply' });
  },

  generateCoverLetter: async () => {
    const { resume, selectedMatch } = get();
    if (!resume || !selectedMatch) return;

    set({ phase: 'generating', error: null, coverLetter: null });
    try {
      const coverLetter = await sendToBackground<string>({
        type: 'GENERATE_COVER_LETTER',
        payload: { resume, job: selectedMatch.job },
      });
      set({ coverLetter, phase: 'ready' });
    } catch (e) {
      set({ phase: 'error', error: (e as Error).message });
    }
  },

  suggestTweaks: async () => {
    const { resume, selectedMatch } = get();
    if (!resume || !selectedMatch) return;

    set({ phase: 'generating', error: null, resumeTweaks: null });
    try {
      const tweaks = await sendToBackground<ResumeTweak[]>({
        type: 'SUGGEST_TWEAKS',
        payload: { resume, job: selectedMatch.job },
      });
      set({ resumeTweaks: tweaks, phase: 'ready' });
    } catch (e) {
      set({ phase: 'error', error: (e as Error).message });
    }
  },

  updateLLMConfig: async (config) => {
    await saveLLMConfig(config);
    set({ llmConfig: config });
  },

  testConnection: async () => {
    const config = get().llmConfig;
    return sendToBackground<{ ok: boolean; message: string }>({
      type: 'TEST_LLM_CONNECTION',
      payload: { config },
    });
  },

  startAutoApply: async () => {
    const { resume, selectedMatch } = get();
    if (!resume || !selectedMatch) return;

    set({ autoApplyStatus: { step: 'opening', log: [], error: null, tabId: null, formFields: 0, filledFields: 0 } });
    try {
      const status = await sendToBackground<AutoApplyStatus>({
        type: 'AUTO_APPLY',
        payload: { resume, job: selectedMatch.job },
      }, 300_000); // 5 min
      set({ autoApplyStatus: status });
    } catch (e) {
      set({ autoApplyStatus: { step: 'error', log: [], error: (e as Error).message, tabId: null, formFields: 0, filledFields: 0 } });
    }
  },

  submitAutoApply: async () => {
    try {
      await sendToBackground({ type: 'AUTO_APPLY_SUBMIT' });
    } catch (e) {
      set({ error: (e as Error).message });
    }
  },

  cancelAutoApply: async () => {
    try {
      await sendToBackground({ type: 'AUTO_APPLY_CANCEL' });
      set({ autoApplyStatus: null });
    } catch (e) {
      set({ error: (e as Error).message });
    }
  },

  clearError: () => set({ error: null, phase: 'idle' }),
}));

// Listen for progress broadcasts from background
chrome.runtime.onMessage.addListener((message) => {
  if (message?.type === 'AUTO_APPLY_PROGRESS') {
    useStore.setState({ autoApplyStatus: message.payload });
  }
});
