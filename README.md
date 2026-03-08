# Auto Job Applier

Chrome extension that finds, matches, and auto-applies to tech jobs using AI.

Upload your resume, scan career pages or pick from 20+ preconfigured companies, get AI match scores, and let the extension fill out applications for you.

## Features

- **Resume parsing** -- upload PDF or paste text, AI extracts structured data
- **Job discovery** -- scrapes career pages from Google, Meta, Apple, Stripe, Airbnb, and 15+ more
- **Scan any page** -- point it at any careers page and it finds job listings
- **AI matching** -- scores jobs 0-100 against your resume with reasoning
- **Auto-apply** -- opens job page, finds the apply button, fills form fields, uploads resume, handles multi-step forms, pauses for your review before submit
- **Cover letter generation** -- tailored per job, anti-AI writing style
- **Resume tweak suggestions** -- shows what to change and why
- **Privacy-first** -- runs locally with Ollama, or use Groq cloud (free tier)

## Tech Stack

- Chrome Extension Manifest V3
- React 19 + TypeScript + Vite + CRXJS
- Tailwind CSS + Zustand
- LLM: Groq API (Llama 3.1 8B / Llama 3.3 70B) or Ollama (local)

## Setup

```bash
npm install
cp .env.example .env
# Add your Groq API key to .env (optional -- can also set in extension settings)
```

## Development

```bash
npm run dev
```

1. Open `chrome://extensions`
2. Enable "Developer mode"
3. Click "Load unpacked" and select the `dist/` folder
4. Click the extension icon to open the side panel

## Build

```bash
npm run build
```

## Running Tests

Tests require a Groq API key:

```bash
GROQ_API_KEY=gsk_your_key npx tsx tests/e2e-llm-test.ts
GROQ_API_KEY=gsk_your_key npx tsx tests/e2e-amazon-resume-test.ts
GROQ_API_KEY=gsk_your_key npx tsx tests/e2e-maang-test.ts
```

## Project Structure

```
src/
  background/       Service worker, orchestrator, auto-apply engine
  popup/            Side panel UI (React)
    components/     ResumeUpload, JobsPanel, ApplyPanel, Settings
    store.ts        Zustand state management
  llm/              LLM client, Groq/Ollama adapters, prompts, parser
  shared/           Types, constants (company configs), storage helpers
tests/              E2E tests against real career pages
```

## Supported ATS Platforms

Greenhouse, Lever, Workday, Ashby, and custom career sites.

## License

MIT
