interface GroqMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

interface GroqResponse {
  choices: Array<{
    message: {
      content: string;
    };
  }>;
}

export async function callGroq(
  apiKey: string,
  model: string,
  messages: GroqMessage[],
  temperature = 0.7,
  maxTokens = 8192,
  jsonMode = false,
  _retryCount = 0,
): Promise<string> {
  const MAX_RETRIES = 3;

  const body: Record<string, unknown> = {
    model,
    messages,
    temperature,
    max_tokens: maxTokens,
  };
  if (jsonMode) {
    body.response_format = { type: 'json_object' };
  }

  const response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });

  if (response.status === 429) {
    if (_retryCount >= MAX_RETRIES) {
      throw new Error(`Groq rate limit: max retries (${MAX_RETRIES}) exceeded. Try again later.`);
    }
    const errorText = await response.text();
    const waitMatch = errorText.match(/try again in ([\d.]+)s/);
    const waitSec = waitMatch ? Math.ceil(parseFloat(waitMatch[1])) : 45;
    const retryAfter = Math.min(waitSec, 60);
    console.log(`[Auto Job Applier] Rate limited (attempt ${_retryCount + 1}/${MAX_RETRIES}), waiting ${retryAfter}s...`);
    await new Promise(r => setTimeout(r, retryAfter * 1000));
    return callGroq(apiKey, model, messages, temperature, maxTokens, jsonMode, _retryCount + 1);
  }

  if (!response.ok) {
    const error = await response.text();
    throw new Error(`Groq API error (${response.status}): ${error}`);
  }

  const data: GroqResponse = await response.json();
  if (!data.choices?.length) {
    throw new Error('Groq returned no choices in response');
  }
  return data.choices[0].message.content;
}

export async function validateGroqKey(apiKey: string): Promise<boolean> {
  try {
    const response = await fetch('https://api.groq.com/openai/v1/models', {
      headers: { 'Authorization': `Bearer ${apiKey}` },
    });
    return response.ok;
  } catch {
    return false;
  }
}

export async function getAvailableGroqModels(apiKey: string): Promise<string[]> {
  try {
    const response = await fetch('https://api.groq.com/openai/v1/models', {
      headers: { 'Authorization': `Bearer ${apiKey}` },
    });
    if (!response.ok) return [];
    const data = await response.json();
    return data.data.map((m: { id: string }) => m.id);
  } catch {
    return [];
  }
}
