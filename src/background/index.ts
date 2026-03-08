import type { BackgroundMessage, BackgroundResponse } from './messages';
import type { LLMConfig } from '@/shared/types';
import { LLMClient } from '@/llm/client';
import { parseResume, matchJobs, generateCoverLetter, suggestResumeTweaks } from '@/llm/parser';
import { findJobs, scrapeCurrentTab } from './orchestrator';
import { startAutoApply, confirmSubmit, cancelAutoApply, getAutoApplyStatus } from './autoApply';
import { getLLMConfig } from '@/shared/storage';

// Open side panel when extension icon is clicked
chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });

let llmClient: LLMClient | null = null;

async function getClient(): Promise<LLMClient> {
  if (!llmClient) {
    const config = await getLLMConfig();
    llmClient = new LLMClient(config);
  }
  return llmClient;
}

// Keep service worker alive during long-running tasks (MV3 kills after 30s idle)
function withKeepAlive<T>(fn: () => Promise<T>): Promise<T> {
  const interval = setInterval(() => {
    chrome.runtime.getPlatformInfo(() => { /* keepalive ping */ });
  }, 20_000);
  return fn().finally(() => clearInterval(interval));
}

chrome.runtime.onMessage.addListener(
  (message: BackgroundMessage, _sender, sendResponse: (response: BackgroundResponse) => void) => {
    console.log('[Auto Job Applier] Received message:', message.type);

    withKeepAlive(() => handleMessage(message))
      .then(data => {
        console.log('[Auto Job Applier] Success:', message.type);
        sendResponse({ ok: true, data });
      })
      .catch(err => {
        console.error('[Auto Job Applier] Error:', message.type, err);
        sendResponse({ ok: false, error: err.message });
      });

    return true; // keep the message channel open for async response
  },
);

async function handleMessage(message: BackgroundMessage): Promise<unknown> {
  switch (message.type) {
    case 'PARSE_RESUME': {
      const client = await getClient();
      return parseResume(client, message.payload.rawText);
    }

    case 'FIND_JOBS': {
      return findJobs(message.payload.companies, message.payload.resume);
    }

    case 'MATCH_JOBS': {
      const client = await getClient();
      return matchJobs(client, message.payload.resume, message.payload.jobs);
    }

    case 'GENERATE_COVER_LETTER': {
      const client = await getClient();
      return generateCoverLetter(client, message.payload.resume, message.payload.job);
    }

    case 'SUGGEST_TWEAKS': {
      const client = await getClient();
      return suggestResumeTweaks(client, message.payload.resume, message.payload.job);
    }

    case 'TEST_LLM_CONNECTION': {
      const config: LLMConfig = message.payload.config;
      const client = new LLMClient(config);
      return client.testConnection();
    }

    case 'SCRAPE_CURRENT_TAB': {
      const client = await getClient();
      return scrapeCurrentTab(client, message.payload?.resume);
    }

    case 'AUTO_APPLY': {
      const client = await getClient();
      return startAutoApply(message.payload.job, message.payload.resume, client);
    }

    case 'AUTO_APPLY_SUBMIT': {
      return confirmSubmit();
    }

    case 'AUTO_APPLY_CANCEL': {
      return cancelAutoApply();
    }

    case 'GET_STATE': {
      return { status: 'alive', autoApply: getAutoApplyStatus() };
    }

    default:
      throw new Error(`Unknown message type: ${(message as { type: string }).type}`);
  }
}

// Reset client when config changes
chrome.storage.onChanged.addListener((changes) => {
  if (changes.llm_config) {
    llmClient = null;
  }
});
