import type { LLMConfig } from '@/shared/types';
import { callGroq, validateGroqKey, getAvailableGroqModels } from './groq';
import { callOllama, isOllamaRunning, getOllamaModels } from './ollama';

interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export class LLMClient {
  constructor(private config: LLMConfig) {}

  updateConfig(config: LLMConfig) {
    this.config = config;
  }

  async chat(
    messages: ChatMessage[],
    options: { useSmallModel?: boolean; temperature?: number; maxTokens?: number; jsonMode?: boolean } = {},
  ): Promise<string> {
    const { useSmallModel = true, temperature = 0.7, maxTokens = 8192, jsonMode = false } = options;
    const model = useSmallModel ? this.config.smallModel : this.config.largeModel;

    if (this.config.backend === 'ollama') {
      return callOllama(this.config.ollamaUrl, model, messages, temperature, maxTokens);
    }

    if (!this.config.groqApiKey) {
      throw new Error('Groq API key not configured. Go to Settings to add it.');
    }
    return callGroq(this.config.groqApiKey, model, messages, temperature, maxTokens, jsonMode);
  }

  async chatJSON<T>(
    messages: ChatMessage[],
    options: { useSmallModel?: boolean; temperature?: number; maxTokens?: number } = {},
  ): Promise<T> {
    const raw = await this.chat(messages, { ...options, jsonMode: true });
    const jsonStr = extractJSON(raw);

    if (!jsonStr) {
      throw new Error(`LLM did not return valid JSON. Response: ${raw.slice(0, 500)}`);
    }

    try {
      return JSON.parse(jsonStr) as T;
    } catch (firstError) {
      // Attempt to repair truncated JSON
      const repaired = repairTruncatedJSON(jsonStr);
      if (repaired) {
        try {
          return JSON.parse(repaired) as T;
        } catch { /* fall through */ }
      }

      const parseMsg = (firstError as Error).message;
      const tail = raw.slice(-500);
      throw new Error(
        `JSON parse error: ${parseMsg}\n\nResponse ends with:\n...${tail}`
      );
    }
  }

  async testConnection(): Promise<{ ok: boolean; message: string }> {
    if (this.config.backend === 'ollama') {
      const running = await isOllamaRunning(this.config.ollamaUrl);
      if (!running) {
        return { ok: false, message: `Ollama not running at ${this.config.ollamaUrl}` };
      }
      const models = await getOllamaModels(this.config.ollamaUrl);
      if (models.length === 0) {
        return { ok: false, message: 'Ollama running but no models installed. Run: ollama pull llama3.1' };
      }
      return { ok: true, message: `Connected. Models: ${models.join(', ')}` };
    }

    if (!this.config.groqApiKey) {
      return { ok: false, message: 'Groq API key not set' };
    }
    const valid = await validateGroqKey(this.config.groqApiKey);
    if (!valid) {
      return { ok: false, message: 'Invalid Groq API key' };
    }
    // Check if configured models still exist
    const models = await getAvailableGroqModels(this.config.groqApiKey);
    const missing = [this.config.smallModel, this.config.largeModel].filter(
      m => !models.includes(m),
    );
    if (missing.length > 0) {
      return {
        ok: false,
        message: `Model(s) not available: ${missing.join(', ')}. Available: ${models.slice(0, 5).join(', ')}`,
      };
    }
    return { ok: true, message: 'Connected to Groq' };
  }
}

// Finds the outermost JSON object or array in a string, handling nested structures
function extractJSON(raw: string): string | null {
  // Strip markdown code fences if present
  const stripped = raw.replace(/```(?:json)?\s*/g, '').replace(/```\s*/g, '');

  // Find the first { or [
  const objStart = stripped.indexOf('{');
  const arrStart = stripped.indexOf('[');

  let start: number;
  let openChar: string;
  let closeChar: string;

  if (objStart === -1 && arrStart === -1) return null;
  if (objStart === -1) { start = arrStart; openChar = '['; closeChar = ']'; }
  else if (arrStart === -1) { start = objStart; openChar = '{'; closeChar = '}'; }
  else if (objStart <= arrStart) { start = objStart; openChar = '{'; closeChar = '}'; }
  else { start = arrStart; openChar = '['; closeChar = ']'; }

  // Walk forward, counting brackets to find the matching close
  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = start; i < stripped.length; i++) {
    const ch = stripped[i];
    if (escaped) { escaped = false; continue; }
    if (ch === '\\' && inString) { escaped = true; continue; }
    if (ch === '"') { inString = !inString; continue; }
    if (inString) continue;
    if (ch === openChar) depth++;
    else if (ch === closeChar) {
      depth--;
      if (depth === 0) {
        return stripped.slice(start, i + 1);
      }
    }
  }

  // If we never closed, return everything from start (truncated response)
  return stripped.slice(start);
}

// Tries to close unclosed brackets/braces/strings in truncated JSON
function repairTruncatedJSON(json: string): string | null {
  // Remove trailing incomplete key-value pairs (e.g., `"key": "unfinished...`)
  // by trimming back to the last complete value
  let trimmed = json.trimEnd();

  // If it ends mid-string, close the string
  const quoteCount = (trimmed.match(/(?<!\\)"/g) || []).length;
  if (quoteCount % 2 !== 0) {
    // Find last unescaped quote and truncate the incomplete value
    const lastCompleteComma = trimmed.lastIndexOf(',');
    const lastCompleteBrace = Math.max(
      trimmed.lastIndexOf('}'),
      trimmed.lastIndexOf(']'),
    );
    const cutPoint = Math.max(lastCompleteComma, lastCompleteBrace);
    if (cutPoint > 0) {
      trimmed = trimmed.slice(0, cutPoint + 1);
    } else {
      return null;
    }
  }

  // Remove trailing commas before closing
  trimmed = trimmed.replace(/,\s*$/, '');

  // Count unclosed brackets and braces, then close them
  const stack: string[] = [];
  let inString = false;
  let escaped = false;

  for (const ch of trimmed) {
    if (escaped) { escaped = false; continue; }
    if (ch === '\\' && inString) { escaped = true; continue; }
    if (ch === '"') { inString = !inString; continue; }
    if (inString) continue;
    if (ch === '{') stack.push('}');
    else if (ch === '[') stack.push(']');
    else if (ch === '}' || ch === ']') stack.pop();
  }

  if (stack.length === 0) return trimmed;
  return trimmed + stack.reverse().join('');
}
