import type { Company, Job, ATSType } from '@/shared/types';

// ---- Greenhouse API ----

interface GreenhouseJob {
  id: number;
  title: string;
  location: { name: string };
  absolute_url: string;
  updated_at: string;
  content: string;
  departments: Array<{ name: string }>;
}

interface GreenhouseJobsResponse {
  jobs: GreenhouseJob[];
}

export async function fetchGreenhouseJobs(boardId: string, companyName: string): Promise<Job[]> {
  const url = `https://boards-api.greenhouse.io/v1/boards/${boardId}/jobs?content=true`;
  const response = await fetch(url);

  if (!response.ok) {
    throw new Error(`Greenhouse API error for ${companyName} (board: ${boardId}): ${response.status}`);
  }

  const data: GreenhouseJobsResponse = await response.json();

  return data.jobs.map(job => ({
    id: `gh-${boardId}-${job.id}`,
    title: job.title,
    company: companyName,
    location: job.location.name,
    description: stripHtml(job.content),
    url: job.absolute_url,
    atsType: 'greenhouse' as ATSType,
    postedDate: job.updated_at,
    department: job.departments[0]?.name,
  }));
}

// ---- Lever API ----

interface LeverPosting {
  id: string;
  text: string;
  categories: {
    location: string;
    team: string;
    department: string;
  };
  hostedUrl: string;
  createdAt: number;
  descriptionPlain: string;
}

export async function fetchLeverJobs(boardId: string, companyName: string): Promise<Job[]> {
  const url = `https://api.lever.co/v0/postings/${boardId}?mode=json`;
  const response = await fetch(url);

  if (!response.ok) {
    throw new Error(`Lever API error for ${companyName} (board: ${boardId}): ${response.status}`);
  }

  const data: LeverPosting[] = await response.json();

  return data.map(posting => ({
    id: `lv-${boardId}-${posting.id}`,
    title: posting.text,
    company: companyName,
    location: posting.categories.location,
    description: posting.descriptionPlain,
    url: posting.hostedUrl,
    atsType: 'lever' as ATSType,
    postedDate: new Date(posting.createdAt).toISOString(),
    department: posting.categories.team || posting.categories.department,
  }));
}

// ---- Ashby API ----

interface AshbyJob {
  id: string;
  title: string;
  location: string;
  departmentName: string;
  jobUrl: string;
  publishedDate: string;
  descriptionPlain?: string;
}

interface AshbyResponse {
  jobs: AshbyJob[];
}

export async function fetchAshbyJobs(boardId: string, companyName: string): Promise<Job[]> {
  const url = `https://api.ashbyhq.com/posting-api/job-board/${boardId}`;
  const response = await fetch(url);

  if (!response.ok) {
    throw new Error(`Ashby API error for ${companyName} (board: ${boardId}): ${response.status}`);
  }

  const data: AshbyResponse = await response.json();

  return data.jobs.map(job => ({
    id: `ab-${boardId}-${job.id}`,
    title: job.title,
    company: companyName,
    location: job.location,
    description: job.descriptionPlain ?? '',
    url: job.jobUrl,
    atsType: 'ashby' as ATSType,
    postedDate: job.publishedDate,
    department: job.departmentName,
  }));
}

// ---- Unified fetcher ----

export async function fetchJobsForCompany(company: Company): Promise<Job[]> {
  if (!company.boardId) {
    throw new Error(`No board ID configured for ${company.name}`);
  }

  switch (company.ats) {
    case 'greenhouse':
      return fetchGreenhouseJobs(company.boardId, company.name);
    case 'lever':
      return fetchLeverJobs(company.boardId, company.name);
    case 'ashby':
      return fetchAshbyJobs(company.boardId, company.name);
    default:
      throw new Error(`ATS type '${company.ats}' not yet supported for job fetching`);
  }
}

// ---- Helpers ----

function stripHtml(html: string): string {
  // Simple HTML stripping - works in service worker (no DOMParser)
  return html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n\n')
    .replace(/<\/li>/gi, '\n')
    .replace(/<li[^>]*>/gi, '- ')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
