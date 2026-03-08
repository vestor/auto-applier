import { useStore } from '../store';

export default function JobsPanel() {
  const {
    resume, companies, matches, phase,
    toggleCompany, findAndMatchJobs, scrapeAndMatchCurrentPage, selectMatch,
  } = useStore();

  const isLoading = phase === 'fetching' || phase === 'matching';

  return (
    <div className="space-y-4">
      {/* Company selector */}
      <div>
        <h3 className="text-sm font-semibold text-slate-300 mb-2">Target Companies</h3>
        <div className="grid grid-cols-2 gap-1.5">
          {companies.map(c => (
            <label
              key={c.name}
              className={`flex items-center gap-2 px-2 py-1.5 rounded text-xs cursor-pointer transition-colors ${
                c.enabled ? 'bg-slate-700 text-white' : 'bg-slate-800/50 text-slate-500'
              }`}
            >
              <input
                type="checkbox"
                checked={c.enabled}
                onChange={() => toggleCompany(c.name)}
                className="accent-blue-500"
              />
              <span>{c.name}</span>
              <span className="text-[10px] text-slate-500 ml-auto">{c.ats}</span>
            </label>
          ))}
        </div>
      </div>

      {/* Action buttons */}
      <div className="space-y-2">
        <button
          onClick={scrapeAndMatchCurrentPage}
          disabled={isLoading || !resume}
          className="w-full bg-emerald-600 hover:bg-emerald-500 disabled:bg-slate-700 disabled:text-slate-500 text-white text-sm py-2.5 rounded font-medium"
        >
          {!resume
            ? 'Upload resume first'
            : phase === 'fetching'
              ? 'Scraping page...'
              : phase === 'matching'
                ? 'Matching with AI...'
                : 'Scan This Page for Jobs'}
        </button>

        <div className="relative flex items-center">
          <div className="flex-grow border-t border-slate-700" />
          <span className="mx-3 text-xs text-slate-500">or search preconfigured companies</span>
          <div className="flex-grow border-t border-slate-700" />
        </div>

        <button
          onClick={findAndMatchJobs}
          disabled={isLoading || !resume}
          className="w-full bg-blue-600 hover:bg-blue-500 disabled:bg-slate-700 disabled:text-slate-500 text-white text-sm py-2.5 rounded font-medium"
        >
          {!resume
            ? 'Upload resume first'
            : phase === 'fetching'
              ? 'Fetching jobs...'
              : phase === 'matching'
                ? 'Matching with AI...'
                : 'Find from Selected Companies'}
        </button>
      </div>

      {/* Results */}
      {matches.length > 0 && (
        <div className="space-y-2">
          <h3 className="text-sm font-semibold text-slate-300">
            Top Matches ({matches.length} jobs scored)
          </h3>
          {matches.slice(0, 20).map((match) => (
            <button
              key={match.job.id}
              onClick={() => selectMatch(match)}
              className="w-full text-left bg-slate-800 hover:bg-slate-750 rounded-lg p-3 space-y-1 transition-colors border border-slate-700 hover:border-slate-600"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium text-white truncate">{match.job.title}</p>
                  <p className="text-xs text-slate-400">{match.job.company} &middot; {match.job.location}</p>
                </div>
                <div className={`text-xs font-bold px-2 py-0.5 rounded ${
                  match.score >= 80 ? 'bg-green-900 text-green-300' :
                  match.score >= 60 ? 'bg-yellow-900 text-yellow-300' :
                  'bg-slate-700 text-slate-400'
                }`}>
                  {match.score}%
                </div>
              </div>
              <p className="text-xs text-slate-400 line-clamp-2">{match.reasoning}</p>
              {match.keySkillMatches.length > 0 && (
                <div className="flex flex-wrap gap-1 mt-1">
                  {match.keySkillMatches.slice(0, 5).map(skill => (
                    <span key={skill} className="text-[10px] bg-blue-900/50 text-blue-300 px-1.5 py-0.5 rounded">
                      {skill}
                    </span>
                  ))}
                </div>
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
