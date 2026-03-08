import type { ParsedResume } from '@/shared/types';

export interface SearchProfile {
  yearsOfExperience: number;
  seniorityLevel: 'entry' | 'mid' | 'senior' | 'staff' | 'principal';
  searchQueries: string[];         // e.g. ["backend engineer", "platform engineer", "software engineer"]
  experienceParam: string;         // for Amazon: "more_than_10_years", etc.
}

// Compute total years of experience from resume dates
export function computeYOE(resume: ParsedResume): number {
  const experience = Array.isArray(resume.experience) ? resume.experience : [];
  if (experience.length === 0) return 0;

  let earliestStart = new Date();
  let latestEnd = new Date(0);

  for (const exp of experience) {
    const start = parseDate(exp.startDate);
    const end = exp.endDate?.toLowerCase().includes('present')
      ? new Date()
      : parseDate(exp.endDate);

    if (start && start < earliestStart) earliestStart = start;
    if (end && end > latestEnd) latestEnd = end;
  }

  const years = (latestEnd.getTime() - earliestStart.getTime()) / (365.25 * 24 * 60 * 60 * 1000);
  return Math.max(0, Math.round(years));
}

function parseDate(dateStr: string): Date | null {
  if (!dateStr) return null;
  // Handle "MMM YYYY", "YYYY", "Month YYYY", "MM/YYYY"
  const str = dateStr.trim();

  // "Jul 2022", "July 2022", "Jun 2014"
  const monthYear = str.match(/^(\w+)\s+(\d{4})$/);
  if (monthYear) {
    const d = new Date(`${monthYear[1]} 1, ${monthYear[2]}`);
    if (!isNaN(d.getTime())) return d;
  }

  // "2014"
  const yearOnly = str.match(/^(\d{4})$/);
  if (yearOnly) return new Date(parseInt(yearOnly[1], 10), 0, 1);

  // "06/2014"
  const slashDate = str.match(/^(\d{1,2})\/(\d{4})$/);
  if (slashDate) return new Date(parseInt(slashDate[2], 10), parseInt(slashDate[1], 10) - 1, 1);

  return null;
}

export function mapSeniority(yoe: number): SearchProfile['seniorityLevel'] {
  if (yoe <= 2) return 'entry';
  if (yoe <= 5) return 'mid';
  if (yoe <= 10) return 'senior';
  if (yoe <= 15) return 'staff';
  return 'principal';
}

// Map YOE to Amazon's industry_experience param
function amazonExpParam(yoe: number): string {
  if (yoe < 1) return 'less_than_1_year';
  if (yoe <= 3) return '1_to_3_years';
  if (yoe <= 5) return '3_to_5_years';
  if (yoe <= 7) return '5_to_7_years';
  if (yoe <= 10) return '7_to_10_years';
  return 'more_than_10_years';
}

// Search strategy: broad queries for maximum recall, let LLM matching handle precision.
// YOE/seniority is used for server-side filters (Amazon, Microsoft) not search text.
function deriveSearchQueries(): string[] {
  // Always search both common title variants
  return ['software engineer', 'software developer'];
}

export function buildSearchProfile(resume: ParsedResume): SearchProfile {
  const yoe = computeYOE(resume);
  const seniority = mapSeniority(yoe);
  const searchQueries = deriveSearchQueries();

  return {
    yearsOfExperience: yoe,
    seniorityLevel: seniority,
    searchQueries,
    experienceParam: amazonExpParam(yoe),
  };
}
