import type { ParsedResume, Job, JobMatch } from '@/shared/types';
import { LLMClient } from './client';
import { RESUME_PARSE_PROMPT, JOB_MATCH_PROMPT, COVER_LETTER_PROMPT, RESUME_TAILOR_PROMPT } from './prompts';
import { computeYOE, mapSeniority } from '@/core/searchProfile';

export async function parseResume(client: LLMClient, rawText: string): Promise<ParsedResume> {
  // Truncate very long resumes to avoid blowing context window
  const trimmedText = rawText.slice(0, 8000);
  const parsed = await client.chatJSON<Omit<ParsedResume, 'rawText'>>(
    [{ role: 'user', content: RESUME_PARSE_PROMPT + trimmedText }],
    { useSmallModel: true, temperature: 0.1, maxTokens: 4096 },
  );
  return { ...parsed, rawText };
}

interface MatchResult {
  jobId: string;
  score: number;
  reasoning: string;
  keySkillMatches: string[];
  missingSkills: string[];
}

export async function matchJobs(
  client: LLMClient,
  resume: ParsedResume,
  jobs: Job[],
): Promise<JobMatch[]> {
  // Small batches + delay to stay within Groq free tier rate limits (6k TPM)
  const BATCH_SIZE = 3;
  const BATCH_DELAY_MS = 5_000; // 5s between batches for TPM cooldown
  const allMatches: JobMatch[] = [];

  for (let i = 0; i < jobs.length; i += BATCH_SIZE) {
    if (i > 0) {
      console.log(`[Auto Job Applier] Waiting ${BATCH_DELAY_MS / 1000}s for rate limit cooldown...`);
      await new Promise(r => setTimeout(r, BATCH_DELAY_MS));
    }

    const batch = jobs.slice(i, i + BATCH_SIZE);
    const jobSummaries = batch.map(j => ({
      id: j.id,
      title: j.title,
      company: j.company,
      location: j.location,
      description: j.description.slice(0, 800), // balance quality vs token budget
    }));

    const skills = Array.isArray(resume.skills) ? resume.skills : [];
    const experience = Array.isArray(resume.experience) ? resume.experience : [];
    const education = Array.isArray(resume.education) ? resume.education : [];

    const yoe = computeYOE(resume);
    const seniority = mapSeniority(yoe);

    const resumeSummary = `
Name: ${resume.name}
Years of Experience: ${yoe} years (${seniority} level)
Skills: ${skills.join(', ')}
Experience: ${experience.map(e => `${e.title} at ${e.company} (${e.startDate}-${e.endDate})`).join('; ')}
Education: ${education.map(e => `${e.degree} in ${e.field} from ${e.institution}`).join('; ')}
Summary: ${resume.summary}
    `.trim();

    const prompt = JOB_MATCH_PROMPT
      .replace('{resume}', resumeSummary)
      .replace('{jobs}', JSON.stringify(jobSummaries, null, 2));

    const raw = await client.chatJSON<MatchResult[] | { matches?: MatchResult[]; results?: MatchResult[] }>(
      [{ role: 'user', content: prompt }],
      { useSmallModel: true, temperature: 0.3 },
    );

    // LLM may return an array directly or wrap it in an object
    const results: MatchResult[] = Array.isArray(raw)
      ? raw
      : Array.isArray((raw as Record<string, unknown>).matches)
        ? (raw as Record<string, unknown>).matches as MatchResult[]
        : Array.isArray((raw as Record<string, unknown>).results)
          ? (raw as Record<string, unknown>).results as MatchResult[]
          : [];

    for (const result of results) {
      const job = batch.find(j => j.id === result.jobId);
      if (job) {
        allMatches.push({
          job,
          score: result.score,
          reasoning: result.reasoning,
          keySkillMatches: Array.isArray(result.keySkillMatches) ? result.keySkillMatches : [],
          missingSkills: Array.isArray(result.missingSkills) ? result.missingSkills : [],
        });
      }
    }
  }

  return allMatches.sort((a, b) => b.score - a.score);
}

export async function generateCoverLetter(
  client: LLMClient,
  resume: ParsedResume,
  job: Job,
): Promise<string> {
  const prompt = COVER_LETTER_PROMPT
    .replace('{resume}', resume.rawText)
    .replace('{job}', `${job.title} at ${job.company}\n\n${job.description}`);

  return client.chat(
    [{ role: 'user', content: prompt }],
    { useSmallModel: false, temperature: 0.8 },
  );
}

export interface ResumeTweak {
  section: string;
  currentText: string;
  suggestedText: string;
  reason: string;
}

export async function suggestResumeTweaks(
  client: LLMClient,
  resume: ParsedResume,
  job: Job,
): Promise<ResumeTweak[]> {
  const prompt = RESUME_TAILOR_PROMPT
    .replace('{resume}', resume.rawText)
    .replace('{job}', `${job.title} at ${job.company}\n\n${job.description}`);

  return client.chatJSON<ResumeTweak[]>(
    [{ role: 'user', content: prompt }],
    { useSmallModel: false, temperature: 0.5 },
  );
}

