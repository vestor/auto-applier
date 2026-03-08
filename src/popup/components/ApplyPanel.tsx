import { useStore } from '../store';

const STEP_LABELS: Record<string, string> = {
  idle: 'Idle',
  opening: 'Opening job page...',
  finding_apply: 'Finding Apply button...',
  detecting_form: 'Detecting form fields...',
  filling: 'Filling form...',
  uploading_resume: 'Uploading resume...',
  review: 'Review & Submit',
  submitting: 'Submitting...',
  done: 'Done!',
  error: 'Error',
};

export default function ApplyPanel() {
  const {
    selectedMatch, coverLetter, resumeTweaks, phase,
    generateCoverLetter, suggestTweaks,
    autoApplyStatus, startAutoApply, submitAutoApply, cancelAutoApply,
  } = useStore();

  if (!selectedMatch) {
    return (
      <div className="text-center text-slate-500 text-sm py-12">
        Select a job from the Jobs tab to get started.
      </div>
    );
  }

  const { job, score, reasoning, keySkillMatches, missingSkills } = selectedMatch;
  const isGenerating = phase === 'generating';
  const isApplying = autoApplyStatus && !['idle', 'done', 'error'].includes(autoApplyStatus.step);
  const isReview = autoApplyStatus?.step === 'review';

  const copyToClipboard = (text: string) => {
    navigator.clipboard.writeText(text);
  };

  return (
    <div className="space-y-4">
      {/* Job summary */}
      <div className="bg-slate-800 rounded-lg p-3">
        <div className="flex justify-between items-start">
          <div>
            <h3 className="text-sm font-semibold text-white">{job.title}</h3>
            <p className="text-xs text-slate-400">{job.company} &middot; {job.location}</p>
          </div>
          <span className={`text-xs font-bold px-2 py-0.5 rounded ${
            score >= 80 ? 'bg-green-900 text-green-300' :
            score >= 60 ? 'bg-yellow-900 text-yellow-300' :
            'bg-slate-700 text-slate-400'
          }`}>
            {score}% match
          </span>
        </div>
        <p className="text-xs text-slate-400 mt-2">{reasoning}</p>
        <div className="flex flex-wrap gap-1 mt-2">
          {keySkillMatches.map(s => (
            <span key={s} className="text-[10px] bg-green-900/50 text-green-300 px-1.5 py-0.5 rounded">{s}</span>
          ))}
          {missingSkills.map(s => (
            <span key={s} className="text-[10px] bg-red-900/50 text-red-300 px-1.5 py-0.5 rounded">{s}</span>
          ))}
        </div>
      </div>

      {/* Auto Apply */}
      <div className="space-y-2">
        {!autoApplyStatus || autoApplyStatus.step === 'idle' ? (
          <button
            onClick={startAutoApply}
            className="w-full bg-green-600 hover:bg-green-500 text-white text-sm font-semibold py-2.5 rounded"
          >
            Auto Apply
          </button>
        ) : (
          <div className="bg-slate-800 rounded-lg p-3 space-y-2">
            <div className="flex items-center justify-between">
              <span className={`text-xs font-semibold ${
                autoApplyStatus.step === 'done' ? 'text-green-400' :
                autoApplyStatus.step === 'error' ? 'text-red-400' :
                'text-blue-400'
              }`}>
                {STEP_LABELS[autoApplyStatus.step] || autoApplyStatus.step}
              </span>
              {autoApplyStatus.formFields > 0 && (
                <span className="text-[10px] text-slate-500">
                  {autoApplyStatus.filledFields}/{autoApplyStatus.formFields} fields
                </span>
              )}
            </div>

            {/* Progress log */}
            <div className="max-h-32 overflow-y-auto text-[10px] text-slate-500 space-y-0.5">
              {autoApplyStatus.log.slice(-10).map((msg, i) => (
                <div key={i}>{msg}</div>
              ))}
            </div>

            {autoApplyStatus.error && (
              <div className="text-xs text-red-400 bg-red-900/20 p-2 rounded">
                {autoApplyStatus.error}
              </div>
            )}

            {/* Action buttons */}
            <div className="flex gap-2">
              {isReview && (
                <button
                  onClick={submitAutoApply}
                  className="flex-1 bg-green-600 hover:bg-green-500 text-white text-xs font-semibold py-2 rounded"
                >
                  Submit Application
                </button>
              )}
              {(isApplying || isReview) && (
                <button
                  onClick={cancelAutoApply}
                  className="flex-1 bg-red-600/20 hover:bg-red-600/30 text-red-400 text-xs py-2 rounded"
                >
                  Cancel
                </button>
              )}
              {(autoApplyStatus.step === 'done' || autoApplyStatus.step === 'error') && (
                <button
                  onClick={() => useStore.setState({ autoApplyStatus: null })}
                  className="flex-1 bg-slate-700 hover:bg-slate-600 text-slate-300 text-xs py-2 rounded"
                >
                  Dismiss
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Open job page */}
      <a
        href={job.url}
        target="_blank"
        rel="noopener noreferrer"
        className="block w-full bg-slate-700 hover:bg-slate-600 text-white text-sm py-2 rounded text-center"
      >
        Open Job Page
      </a>

      {/* Cover letter */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-300">Cover Letter</h3>
          {coverLetter && (
            <button
              onClick={() => copyToClipboard(coverLetter)}
              className="text-[10px] bg-slate-700 hover:bg-slate-600 text-slate-300 px-2 py-1 rounded"
            >
              Copy
            </button>
          )}
        </div>

        {coverLetter ? (
          <div className="bg-slate-800 rounded-lg p-3 text-xs text-slate-300 whitespace-pre-wrap leading-relaxed">
            {coverLetter}
          </div>
        ) : (
          <button
            onClick={generateCoverLetter}
            disabled={isGenerating}
            className="w-full bg-blue-600 hover:bg-blue-500 disabled:bg-slate-700 disabled:text-slate-500 text-white text-sm py-2 rounded"
          >
            {isGenerating ? 'Generating...' : 'Generate Cover Letter'}
          </button>
        )}

        {coverLetter && (
          <button
            onClick={generateCoverLetter}
            disabled={isGenerating}
            className="w-full bg-slate-700 hover:bg-slate-600 text-slate-300 text-xs py-1.5 rounded"
          >
            {isGenerating ? 'Regenerating...' : 'Regenerate'}
          </button>
        )}
      </div>

      {/* Resume tweaks */}
      <div className="space-y-2">
        <h3 className="text-sm font-semibold text-slate-300">Resume Suggestions</h3>

        {resumeTweaks ? (
          <div className="space-y-2">
            {resumeTweaks.map((tweak, i) => (
              <div key={i} className="bg-slate-800 rounded-lg p-3 space-y-1">
                <p className="text-[10px] text-slate-500 uppercase">{tweak.section}</p>
                <p className="text-xs text-red-300 line-through">{tweak.currentText}</p>
                <p className="text-xs text-green-300">{tweak.suggestedText}</p>
                <p className="text-[10px] text-slate-500">{tweak.reason}</p>
              </div>
            ))}
          </div>
        ) : (
          <button
            onClick={suggestTweaks}
            disabled={isGenerating}
            className="w-full bg-slate-700 hover:bg-slate-600 disabled:bg-slate-800 disabled:text-slate-600 text-slate-300 text-sm py-2 rounded"
          >
            {isGenerating ? 'Analyzing...' : 'Suggest Resume Tweaks'}
          </button>
        )}
      </div>
    </div>
  );
}
