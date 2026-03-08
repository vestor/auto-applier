import { useState, useCallback } from 'react';
import { useStore } from '../store';
import { extractTextFromPdf, arrayBufferToBase64 } from '@/core/resume';
import { saveResumePdf } from '@/shared/storage';

export default function ResumeUpload() {
  const { resume, phase, uploadResume } = useStore();
  const [dragActive, setDragActive] = useState(false);
  const [manualText, setManualText] = useState('');
  const [mode, setMode] = useState<'upload' | 'paste'>('upload');

  const handleFile = useCallback(async (file: File) => {
    if (file.type !== 'application/pdf') {
      alert('Please upload a PDF file');
      return;
    }

    const buffer = await file.arrayBuffer();
    await saveResumePdf(arrayBufferToBase64(buffer));

    const text = await extractTextFromPdf(buffer);
    if (!text.trim()) {
      alert('Could not extract text from PDF. Try pasting your resume text instead.');
      return;
    }

    uploadResume(text);
  }, [uploadResume]);

  const handleDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    setDragActive(false);
    const file = e.dataTransfer.files[0];
    if (file) handleFile(file);
  }, [handleFile]);

  const handlePaste = useCallback(() => {
    if (!manualText.trim()) return;
    uploadResume(manualText);
  }, [manualText, uploadResume]);

  const isLoading = phase === 'parsing';

  return (
    <div className="space-y-4">
      {/* Mode toggle */}
      <div className="flex gap-2">
        <button
          onClick={() => setMode('upload')}
          className={`flex-1 py-1.5 text-xs rounded ${
            mode === 'upload' ? 'bg-blue-600 text-white' : 'bg-slate-700 text-slate-300'
          }`}
        >
          Upload PDF
        </button>
        <button
          onClick={() => setMode('paste')}
          className={`flex-1 py-1.5 text-xs rounded ${
            mode === 'paste' ? 'bg-blue-600 text-white' : 'bg-slate-700 text-slate-300'
          }`}
        >
          Paste Text
        </button>
      </div>

      {mode === 'upload' ? (
        <div
          onDragOver={(e) => { e.preventDefault(); setDragActive(true); }}
          onDragLeave={() => setDragActive(false)}
          onDrop={handleDrop}
          className={`border-2 border-dashed rounded-lg p-8 text-center transition-colors ${
            dragActive ? 'border-blue-400 bg-blue-900/20' : 'border-slate-600 hover:border-slate-500'
          }`}
        >
          <p className="text-slate-300 mb-2">Drag & drop your resume PDF</p>
          <p className="text-slate-500 text-xs mb-4">or</p>
          <label className="cursor-pointer">
            <span className="bg-blue-600 hover:bg-blue-500 text-white text-sm px-4 py-2 rounded">
              Browse Files
            </span>
            <input
              type="file"
              accept=".pdf"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) handleFile(file);
              }}
              disabled={isLoading}
            />
          </label>
        </div>
      ) : (
        <div className="space-y-2">
          <textarea
            value={manualText}
            onChange={(e) => setManualText(e.target.value)}
            placeholder="Paste your resume text here..."
            className="w-full h-48 bg-slate-800 border border-slate-600 rounded-lg p-3 text-sm text-slate-200 placeholder-slate-500 resize-none focus:outline-none focus:border-blue-500"
            disabled={isLoading}
          />
          <button
            onClick={handlePaste}
            disabled={isLoading || !manualText.trim()}
            className="w-full bg-blue-600 hover:bg-blue-500 disabled:bg-slate-700 disabled:text-slate-500 text-white text-sm py-2 rounded"
          >
            {isLoading ? 'Parsing...' : 'Parse Resume'}
          </button>
        </div>
      )}

      {/* Parsed resume preview */}
      {resume && (
        <div className="bg-slate-800 rounded-lg p-3 space-y-2">
          <h3 className="text-sm font-semibold text-green-400">Resume Parsed</h3>
          <div className="text-xs space-y-1">
            <p><span className="text-slate-400">Name:</span> {resume.name}</p>
            <p><span className="text-slate-400">Email:</span> {resume.email}</p>
            <p>
              <span className="text-slate-400">Skills:</span>{' '}
              {resume.skills.slice(0, 10).join(', ')}
              {resume.skills.length > 10 && ` +${resume.skills.length - 10} more`}
            </p>
            <p>
              <span className="text-slate-400">Experience:</span>{' '}
              {resume.experience.length} role{resume.experience.length !== 1 ? 's' : ''}
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
