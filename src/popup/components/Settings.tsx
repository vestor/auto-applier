import { useState, useEffect } from 'react';
import { useStore } from '../store';
import type { LLMBackend } from '@/shared/types';

export default function Settings() {
  const { llmConfig, updateLLMConfig, testConnection } = useStore();

  const [backend, setBackend] = useState<LLMBackend>(llmConfig.backend);
  const [groqKey, setGroqKey] = useState(llmConfig.groqApiKey ?? '');
  const [ollamaUrl, setOllamaUrl] = useState(llmConfig.ollamaUrl);
  const [smallModel, setSmallModel] = useState(llmConfig.smallModel);
  const [largeModel, setLargeModel] = useState(llmConfig.largeModel);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [testing, setTesting] = useState(false);

  useEffect(() => {
    setBackend(llmConfig.backend);
    setGroqKey(llmConfig.groqApiKey ?? '');
    setOllamaUrl(llmConfig.ollamaUrl);
    setSmallModel(llmConfig.smallModel);
    setLargeModel(llmConfig.largeModel);
  }, [llmConfig]);

  const handleSave = () => {
    updateLLMConfig({
      backend,
      groqApiKey: groqKey || undefined,
      ollamaUrl,
      smallModel,
      largeModel,
    });
    setTestResult(null);
  };

  const handleTest = async () => {
    setTesting(true);
    setTestResult(null);
    // Save first so the test uses current values
    await updateLLMConfig({
      backend,
      groqApiKey: groqKey || undefined,
      ollamaUrl,
      smallModel,
      largeModel,
    });
    try {
      const result = await testConnection();
      setTestResult(result);
    } catch (e) {
      setTestResult({ ok: false, message: (e as Error).message });
    }
    setTesting(false);
  };

  return (
    <div className="space-y-4">
      <h3 className="text-sm font-semibold text-slate-300">LLM Backend</h3>

      {/* Backend toggle */}
      <div className="flex gap-2">
        <button
          onClick={() => setBackend('groq')}
          className={`flex-1 py-2 text-xs rounded font-medium ${
            backend === 'groq' ? 'bg-blue-600 text-white' : 'bg-slate-700 text-slate-300'
          }`}
        >
          Groq (Cloud)
        </button>
        <button
          onClick={() => setBackend('ollama')}
          className={`flex-1 py-2 text-xs rounded font-medium ${
            backend === 'ollama' ? 'bg-blue-600 text-white' : 'bg-slate-700 text-slate-300'
          }`}
        >
          Ollama (Local)
        </button>
      </div>

      {/* Groq settings */}
      {backend === 'groq' && (
        <div className="space-y-2">
          <label className="block">
            <span className="text-xs text-slate-400">API Key</span>
            <input
              type="password"
              value={groqKey}
              onChange={(e) => setGroqKey(e.target.value)}
              placeholder="gsk_..."
              className="w-full mt-1 bg-slate-800 border border-slate-600 rounded px-3 py-2 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-blue-500"
            />
          </label>
          <p className="text-[10px] text-slate-500">
            Get a free key at groq.com/playground. Costs ~$0.01-0.15 per session.
          </p>
        </div>
      )}

      {/* Ollama settings */}
      {backend === 'ollama' && (
        <div className="space-y-2">
          <label className="block">
            <span className="text-xs text-slate-400">Ollama URL</span>
            <input
              type="text"
              value={ollamaUrl}
              onChange={(e) => setOllamaUrl(e.target.value)}
              className="w-full mt-1 bg-slate-800 border border-slate-600 rounded px-3 py-2 text-sm text-white focus:outline-none focus:border-blue-500"
            />
          </label>
          <p className="text-[10px] text-slate-500">
            Run: ollama pull llama3.1 && ollama serve
          </p>
        </div>
      )}

      {/* Model settings */}
      <div className="space-y-2">
        <label className="block">
          <span className="text-xs text-slate-400">Small Model (parsing & matching)</span>
          <input
            type="text"
            value={smallModel}
            onChange={(e) => setSmallModel(e.target.value)}
            className="w-full mt-1 bg-slate-800 border border-slate-600 rounded px-3 py-2 text-sm text-white focus:outline-none focus:border-blue-500"
          />
        </label>
        <label className="block">
          <span className="text-xs text-slate-400">Large Model (cover letters & tailoring)</span>
          <input
            type="text"
            value={largeModel}
            onChange={(e) => setLargeModel(e.target.value)}
            className="w-full mt-1 bg-slate-800 border border-slate-600 rounded px-3 py-2 text-sm text-white focus:outline-none focus:border-blue-500"
          />
        </label>
      </div>

      {/* Actions */}
      <div className="flex gap-2">
        <button
          onClick={handleSave}
          className="flex-1 bg-blue-600 hover:bg-blue-500 text-white text-sm py-2 rounded"
        >
          Save
        </button>
        <button
          onClick={handleTest}
          disabled={testing}
          className="flex-1 bg-slate-700 hover:bg-slate-600 text-slate-300 text-sm py-2 rounded"
        >
          {testing ? 'Testing...' : 'Test Connection'}
        </button>
      </div>

      {/* Test result */}
      {testResult && (
        <div className={`rounded p-3 text-xs ${
          testResult.ok ? 'bg-green-900/50 text-green-300' : 'bg-red-900/50 text-red-300'
        }`}>
          {testResult.message}
        </div>
      )}

      {/* Info */}
      <div className="bg-slate-800/50 rounded-lg p-3 text-[10px] text-slate-500 space-y-1">
        <p><strong>Groq (recommended):</strong> Fast cloud API. ~$0.01 for job matching, ~$0.15 for cover letters (70B model). Free tier: 30 req/min.</p>
        <p><strong>Ollama:</strong> Free, runs on your GPU. Needs RTX 3060+ (8GB VRAM). Run llama3.1 (8B) for all tasks, or mixtral for better quality.</p>
      </div>
    </div>
  );
}
