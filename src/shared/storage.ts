import type { LLMConfig, ParsedResume } from './types';
import { DEFAULT_LLM_CONFIG } from './constants';

const STORAGE_KEYS = {
  resume: 'parsed_resume',
  resumePdf: 'resume_pdf_base64',
  llmConfig: 'llm_config',
  selectedCompanies: 'selected_companies',
} as const;

export async function saveResume(resume: ParsedResume): Promise<void> {
  await chrome.storage.local.set({ [STORAGE_KEYS.resume]: resume });
}

export async function getResume(): Promise<ParsedResume | null> {
  const result = await chrome.storage.local.get(STORAGE_KEYS.resume);
  return result[STORAGE_KEYS.resume] ?? null;
}

export async function saveResumePdf(base64: string): Promise<void> {
  await chrome.storage.local.set({ [STORAGE_KEYS.resumePdf]: base64 });
}

export async function getResumePdf(): Promise<string | null> {
  const result = await chrome.storage.local.get(STORAGE_KEYS.resumePdf);
  return result[STORAGE_KEYS.resumePdf] ?? null;
}

export async function saveLLMConfig(config: LLMConfig): Promise<void> {
  await chrome.storage.local.set({ [STORAGE_KEYS.llmConfig]: config });
}

export async function getLLMConfig(): Promise<LLMConfig> {
  const result = await chrome.storage.local.get(STORAGE_KEYS.llmConfig);
  return result[STORAGE_KEYS.llmConfig] ?? DEFAULT_LLM_CONFIG;
}

export async function saveSelectedCompanies(names: string[]): Promise<void> {
  await chrome.storage.local.set({ [STORAGE_KEYS.selectedCompanies]: names });
}

export async function getSelectedCompanies(): Promise<string[]> {
  const result = await chrome.storage.local.get(STORAGE_KEYS.selectedCompanies);
  return result[STORAGE_KEYS.selectedCompanies] ?? [];
}
