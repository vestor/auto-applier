export const RESUME_PARSE_PROMPT = `You are a resume parser. Extract structured data from the following resume text.
Return ONLY valid JSON with this exact schema, no other text:

{
  "name": "Full Name",
  "email": "email@example.com",
  "phone": "phone number",
  "linkedin": "linkedin url or null",
  "website": "personal website or null",
  "summary": "brief professional summary in 1-2 sentences",
  "skills": ["skill1", "skill2"],
  "experience": [
    {
      "company": "Company Name",
      "title": "Job Title",
      "startDate": "MMM YYYY",
      "endDate": "MMM YYYY or Present",
      "description": "Brief role description",
      "highlights": ["key achievement 1", "key achievement 2"]
    }
  ],
  "education": [
    {
      "institution": "University Name",
      "degree": "Degree Type",
      "field": "Field of Study",
      "graduationDate": "YYYY"
    }
  ]
}

Resume text:
`;

export const JOB_MATCH_PROMPT = `You are a job matching expert. Given a candidate's resume and a list of job openings, score each job on how well the candidate's skills, experience level, and background match.

SCORING CRITERIA (weight these roughly equally):
- Technical skill overlap: do the candidate's skills match the job requirements?
- Seniority fit: does the candidate's years of experience match the role level? (e.g., a 10yr engineer shouldn't get high scores for junior roles, and vice versa)
- Domain relevance: is the candidate's past work (backend, frontend, ML, infra, etc.) relevant to this role?
- If the job description is empty, infer requirements from the job title and company.

For each job, provide:
- score: 0-100 (be realistic, not generous. A perfect match is 85+. Below 40 means poor fit.)
- reasoning: one sentence explaining the match
- keySkillMatches: skills from the resume that match the job
- missingSkills: important skills the job wants that the resume lacks

CRITICAL: Return ONLY a single valid JSON object with a "matches" key. Do NOT include the job descriptions in your output. Do NOT return multiple JSON blocks. Return exactly this structure:

{
  "matches": [
    {
      "jobId": "the job id",
      "score": 85,
      "reasoning": "Strong match due to...",
      "keySkillMatches": ["Python", "AWS"],
      "missingSkills": ["Kubernetes"]
    }
  ]
}

CANDIDATE RESUME:
{resume}

JOB OPENINGS:
{jobs}
`;

export const COVER_LETTER_PROMPT = `Write a cover letter for the following candidate applying to a specific role.

CRITICAL RULES:
- 200-250 words MAXIMUM
- Sound like a real person, not a corporate robot or AI
- NEVER use these words/phrases: excited, thrilled, passionate, leverage, innovative, cutting-edge, synergy, "I am writing to apply", "I believe I would be a great fit", "I look forward to the opportunity"
- DO reference 1-2 specific projects/achievements from the resume that directly relate to the job requirements
- DO mention one specific thing from the job description that caught their attention
- Match the tone of the resume (formal resume = formal letter, casual = casual)
- Vary sentence lengths. Short ones. Then a longer one that builds on the point and adds nuance.
- End with a direct, simple closing. Not a corporate sign-off.
- If the resume uses technical jargon naturally, the letter should too
- Sound confident but not arrogant. Direct but not stiff.

CANDIDATE RESUME:
{resume}

JOB POSTING:
{job}

Write the cover letter now. Just the letter body, no "Dear Hiring Manager" or sign-off — the user will add those.
`;

export const RESUME_TAILOR_PROMPT = `Given a candidate's resume and a target job posting, suggest specific modifications to better match the role.

RULES:
- Only suggest changes that are TRUTHFUL — rephrase existing experience, don't invent new skills
- Focus on: reordering bullet points, adjusting keyword emphasis, tweaking the summary
- Keep suggestions concrete and actionable
- Maximum 5 suggestions
- Do NOT suggest adding skills the candidate doesn't have

Return ONLY valid JSON array:
[
  {
    "section": "summary|experience|skills",
    "currentText": "what it says now",
    "suggestedText": "what it should say",
    "reason": "why this change helps"
  }
]

CANDIDATE RESUME:
{resume}

TARGET JOB:
{job}
`;
