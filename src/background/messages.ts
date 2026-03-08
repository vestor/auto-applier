import type { ParsedResume, Job, LLMConfig, Company, AutoApplyStatus } from '@/shared/types';

export type BackgroundMessage =
  | { type: 'PARSE_RESUME'; payload: { rawText: string } }
  | { type: 'FIND_JOBS'; payload: { companies: Company[]; resume: ParsedResume } }
  | { type: 'MATCH_JOBS'; payload: { resume: ParsedResume; jobs: Job[] } }
  | { type: 'GENERATE_COVER_LETTER'; payload: { resume: ParsedResume; job: Job } }
  | { type: 'SUGGEST_TWEAKS'; payload: { resume: ParsedResume; job: Job } }
  | { type: 'TEST_LLM_CONNECTION'; payload: { config: LLMConfig } }
  | { type: 'SCRAPE_CURRENT_TAB'; payload?: { resume?: ParsedResume } }
  | { type: 'AUTO_APPLY'; payload: { resume: ParsedResume; job: Job } }
  | { type: 'AUTO_APPLY_SUBMIT' }
  | { type: 'AUTO_APPLY_CANCEL' }
  | { type: 'GET_STATE' };

// Background → UI progress broadcast
export type ProgressMessage = {
  type: 'AUTO_APPLY_PROGRESS';
  payload: AutoApplyStatus;
};

export type BackgroundResponse =
  | { ok: true; data: unknown }
  | { ok: false; error: string };

// Helper to send messages to background and get typed response
export function sendToBackground<T = unknown>(
  message: BackgroundMessage,
  timeoutMs = 120_000, // 2 min default timeout
): Promise<T> {
  return new Promise((resolve, reject) => {
    let settled = false;

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        reject(new Error(`Background task timed out after ${timeoutMs / 1000}s (${message.type})`));
      }
    }, timeoutMs);

    try {
      chrome.runtime.sendMessage(message, (response: BackgroundResponse) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);

        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message));
          return;
        }
        if (!response) {
          reject(new Error('No response from background. Service worker may have died. Try again.'));
          return;
        }
        if (!response.ok) {
          reject(new Error(response.error));
          return;
        }
        resolve(response.data as T);
      });
    } catch (e) {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(new Error(`Failed to send message: ${(e as Error).message}`));
      }
    }
  });
}
