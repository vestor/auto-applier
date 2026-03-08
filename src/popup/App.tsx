import { useEffect } from 'react';
import { useStore, type Tab } from './store';
import ResumeUpload from './components/ResumeUpload';
import JobsPanel from './components/JobsPanel';
import ApplyPanel from './components/ApplyPanel';
import Settings from './components/Settings';

const TABS: { id: Tab; label: string }[] = [
  { id: 'resume', label: 'Resume' },
  { id: 'jobs', label: 'Jobs' },
  { id: 'apply', label: 'Apply' },
  { id: 'settings', label: 'Settings' },
];

export default function App() {
  const { tab, setTab, phase, error, clearError, init } = useStore();

  useEffect(() => {
    init();
  }, [init]);

  return (
    <div className="flex flex-col h-full min-h-[500px]">
      {/* Header */}
      <div className="bg-slate-800 px-4 py-3 border-b border-slate-700">
        <h1 className="text-lg font-bold text-white">Auto Job Applier</h1>
        {phase !== 'idle' && phase !== 'ready' && phase !== 'error' && (
          <div className="flex items-center gap-2 mt-1">
            <div className="w-3 h-3 rounded-full bg-blue-500 animate-pulse" />
            <span className="text-xs text-blue-300 capitalize">{phase.replace('_', ' ')}...</span>
          </div>
        )}
      </div>

      {/* Error banner */}
      {error && (
        <div className="bg-red-900/50 border-b border-red-700 px-4 py-2">
          <div className="flex items-start justify-between gap-2">
            <pre className="text-xs text-red-200 whitespace-pre-wrap break-all max-h-40 overflow-y-auto flex-1">{error}</pre>
            <button onClick={clearError} className="text-red-400 hover:text-red-200 text-xs shrink-0">
              dismiss
            </button>
          </div>
        </div>
      )}

      {/* Tab bar */}
      <div className="flex bg-slate-800/50 border-b border-slate-700">
        {TABS.map(t => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            className={`flex-1 px-3 py-2 text-sm font-medium transition-colors ${
              tab === t.id
                ? 'text-blue-400 border-b-2 border-blue-400'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Content */}
      <div className="flex-1 overflow-y-auto p-4">
        {tab === 'resume' && <ResumeUpload />}
        {tab === 'jobs' && <JobsPanel />}
        {tab === 'apply' && <ApplyPanel />}
        {tab === 'settings' && <Settings />}
      </div>
    </div>
  );
}
