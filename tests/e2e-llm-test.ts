/**
 * E2E Test: Validates the LLM-based job extraction pipeline
 *
 * Tests:
 * 1. Resume parsing
 * 2. Page analysis (search box detection)
 * 3. Job extraction from real career page content
 * 4. Pagination detection
 * 5. Job matching
 *
 * Run: npx tsx tests/e2e-llm-test.ts
 */

const GROQ_API_KEY = process.env.GROQ_API_KEY;
if (!GROQ_API_KEY) { console.error('Set GROQ_API_KEY env var'); process.exit(1); }
const GROQ_URL = 'https://api.groq.com/openai/v1/chat/completions';
const SMALL_MODEL = 'llama-3.1-8b-instant';

// ---- Sample Resume: 10-year backend platform engineer ----
const SAMPLE_RESUME = `
RAHUL KRISHNAMURTHY
rahul.k@email.com | (415) 555-0192 | linkedin.com/in/rahulkrishna | github.com/rahulk

SUMMARY
Backend platform engineer with 10 years of experience building distributed systems, data pipelines, and developer platforms at scale. Led teams of 5-12 engineers. Deep expertise in Go, Python, Kubernetes, AWS, and event-driven architectures.

SKILLS
Go, Python, Java, TypeScript, Kubernetes, Docker, AWS (ECS, Lambda, DynamoDB, SQS, S3), GCP (GKE, BigQuery, Pub/Sub), Terraform, Kafka, PostgreSQL, Redis, gRPC, REST APIs, CI/CD, GitHub Actions, Datadog, Prometheus, Grafana, Microservices, Event Sourcing, CQRS, System Design

EXPERIENCE

Staff Engineer — Platform | Stripe | Jan 2021 – Present
- Designed and built Stripe's internal developer platform serving 2000+ engineers, reducing deployment time from 45min to 8min
- Led migration of 200+ microservices from ECS to Kubernetes, achieving 99.99% uptime during zero-downtime cutover
- Built real-time event processing pipeline handling 2M events/sec using Kafka + Go, replacing legacy batch system
- Mentored 6 engineers across 2 teams; drove adoption of platform engineering best practices org-wide
- Reduced infrastructure costs by 35% ($2.1M/year) through resource optimization and spot instance strategies

Senior Software Engineer — Backend | Uber | Mar 2018 – Dec 2020
- Built and maintained Uber's ride pricing service handling 500K requests/sec across 3 regions
- Designed circuit breaker and retry framework adopted by 40+ backend services, reducing cascading failures by 80%
- Led migration from monolithic Python service to Go microservices, improving p99 latency from 200ms to 45ms
- On-call for Tier-1 services; resolved 15+ P0 incidents, authored 8 post-mortems with systemic improvements

Software Engineer — Backend | Airbnb | Jun 2015 – Feb 2018
- Developed search ranking backend serving 100M+ queries/month, improving booking conversion by 12%
- Built A/B testing framework for backend services used by 50+ teams for experiment configuration
- Implemented data pipeline using Spark + Airflow processing 5TB/day of user interaction data
- Contributed to migration from Ruby monolith to Java/Kotlin microservices

Software Engineer | Dropbox | Jul 2013 – May 2015
- Built file sync conflict resolution system handling 500M+ files/day
- Developed internal CLI tools for deployment automation, adopted by entire backend org (200+ engineers)
- Optimized PostgreSQL queries reducing API response time by 40% for file metadata operations

EDUCATION
M.S. Computer Science — Stanford University | 2013
B.Tech Computer Science — IIT Bombay | 2011
`;

// ---- Simulated page content from real career sites ----

const UBER_CAREERS_PAGE = `URL: https://www.uber.com/global/en/careers/list/
Company: Uber

INPUT FIELDS:
Input: type="text" placeholder="Search for a job" name="query" id="search-input" → selector: #search-input

BUTTONS:
Button: "Search" (button) → selector: button[data-testid="search-submit"]
Button: "Show more jobs" (button) → selector: button[data-testid="show-more"]
Button: "Engineering" (a) → selector: a[href*="department=Engineering"]

FIRST 30 LINKS:
[Senior Software Engineer, Rider](https://www.uber.com/global/en/careers/list/133201/)
[Staff Engineer, Platform Infrastructure](https://www.uber.com/global/en/careers/list/133445/)
[Software Engineer II, Backend - Payments](https://www.uber.com/global/en/careers/list/134012/)
[Senior Software Engineer, Maps](https://www.uber.com/global/en/careers/list/133678/)
[Engineering Manager, Eats Backend](https://www.uber.com/global/en/careers/list/133890/)
[Software Engineer III, Machine Learning Platform](https://www.uber.com/global/en/careers/list/134567/)
[Staff Software Engineer, Data Platform](https://www.uber.com/global/en/careers/list/134123/)
[Senior Software Engineer, Freight](https://www.uber.com/global/en/careers/list/134890/)
[Software Engineer II, Mobile - iOS](https://www.uber.com/global/en/careers/list/135012/)
[Senior Software Engineer, Security](https://www.uber.com/global/en/careers/list/135234/)
[About Us](https://www.uber.com/about/)
[Newsroom](https://www.uber.com/newsroom/)
[Careers Home](https://www.uber.com/careers/)
[Benefits](https://www.uber.com/careers/benefits/)
[Sign In](https://auth.uber.com/login)

PAGE TEXT:
Careers at Uber
Find your next role. Showing 10 of 248 jobs.

Engineering · San Francisco, CA · Full-time
Senior Software Engineer, Rider
Engineering · Seattle, WA · Full-time
Staff Engineer, Platform Infrastructure
Engineering · San Francisco, CA · Full-time
Software Engineer II, Backend - Payments
...
`;

const GOOGLE_CAREERS_PAGE = `URL: https://www.google.com/about/careers/applications/jobs/results/
Company: Google

INPUT FIELDS:
Input: type="text" placeholder="Search for a job" name="" id="" → selector: input[aria-label="Search"]

BUTTONS:
Button: "Search" (button) → selector: button[aria-label="Search"]
Button: "Next" (button) → selector: button[aria-label="Next page"]

FIRST 30 LINKS:
[Software Engineer III, Google Cloud](https://www.google.com/about/careers/applications/jobs/results/74939955737961158-software-engineer-iii-google-cloud)
[Senior Software Engineer, Infrastructure](https://www.google.com/about/careers/applications/jobs/results/83718274893717190-senior-software-engineer-infrastructure)
[Staff Software Engineer, YouTube](https://www.google.com/about/careers/applications/jobs/results/91234567890123456-staff-software-engineer-youtube)
[Software Engineer, Android](https://www.google.com/about/careers/applications/jobs/results/78123456789012345-software-engineer-android)
[Privacy Policy](https://policies.google.com/privacy)
[Terms of Service](https://policies.google.com/terms)
[About Google](https://about.google/)

PAGE TEXT:
Google Careers - Search results
Page 1 of 15 — Showing 20 of 293 results for "software engineer" in United States
Software Engineer III, Google Cloud
Mountain View, CA, United States
...
`;

const STRIPE_NO_SEARCH_PAGE = `URL: https://stripe.com/jobs/search
Company: Stripe

INPUT FIELDS:
(none)

BUTTONS:
(none)

FIRST 30 LINKS:
[Software Engineer, Platform](https://stripe.com/jobs/listing/software-engineer-platform/5678901)
[Senior Engineer, Payments Core](https://stripe.com/jobs/listing/senior-engineer-payments/5678902)
[Life at Stripe](https://stripe.com/jobs/life-at-stripe)
[Benefits](https://stripe.com/jobs/benefits)

PAGE TEXT:
Stripe Jobs
Explore open roles at Stripe
Software Engineer, Platform — San Francisco or Remote
Senior Engineer, Payments Core — Seattle, WA
`;

// ---- Test helpers ----

interface GroqMessage { role: string; content: string; }

async function callGroq(messages: GroqMessage[], temperature = 0.1): Promise<string> {
  const response = await fetch(GROQ_URL, {
    method: 'POST',
    headers: { 'Authorization': `Bearer ${GROQ_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: SMALL_MODEL, messages, temperature, max_tokens: 4096 }),
  });

  if (response.status === 429) {
    const text = await response.text();
    const match = text.match(/try again in ([\d.]+)s/);
    const wait = match ? Math.ceil(parseFloat(match[1])) : 30;
    console.log(`  ⏳ Rate limited, waiting ${wait}s...`);
    await new Promise(r => setTimeout(r, wait * 1000));
    return callGroq(messages, temperature);
  }

  if (!response.ok) {
    const err = await response.text();
    throw new Error(`Groq ${response.status}: ${err}`);
  }
  const data = await response.json();
  return data.choices[0].message.content;
}

function extractJSON(raw: string): string {
  let start = -1;
  let openChar = '';
  for (let i = 0; i < raw.length; i++) {
    if (raw[i] === '{' || raw[i] === '[') { start = i; openChar = raw[i]; break; }
  }
  if (start === -1) throw new Error('No JSON found');

  const closeChar = openChar === '{' ? '}' : ']';
  let depth = 0;
  let inString = false;
  let escape = false;
  for (let i = start; i < raw.length; i++) {
    const c = raw[i];
    if (escape) { escape = false; continue; }
    if (c === '\\') { escape = true; continue; }
    if (c === '"') { inString = !inString; continue; }
    if (inString) continue;
    if (c === openChar) depth++;
    else if (c === closeChar) { depth--; if (depth === 0) return raw.slice(start, i + 1); }
  }
  return raw.slice(start); // truncated, try anyway
}

async function callGroqJSON<T>(messages: GroqMessage[], temperature = 0.1): Promise<T> {
  const raw = await callGroq(messages, temperature);
  const json = extractJSON(raw);
  return JSON.parse(json) as T;
}

// ---- Import prompts ----
const { ANALYZE_PAGE_PROMPT, EXTRACT_JOBS_PROMPT, RESUME_PARSE_PROMPT, JOB_MATCH_PROMPT } = await import('../src/llm/prompts');

// ---- Tests ----

let passed = 0;
let failed = 0;

function assert(condition: boolean, msg: string) {
  if (condition) { console.log(`  ✅ ${msg}`); passed++; }
  else { console.log(`  ❌ ${msg}`); failed++; }
}

async function delay(ms: number) { await new Promise(r => setTimeout(r, ms)); }

// Test 1: Resume parsing
async function testResumeParsing() {
  console.log('\n📋 TEST 1: Resume Parsing');
  const prompt = RESUME_PARSE_PROMPT + SAMPLE_RESUME.slice(0, 8000);
  const result = await callGroqJSON<Record<string, unknown>>([{ role: 'user', content: prompt }]);

  assert(typeof result.name === 'string' && result.name.length > 0, `Name extracted: ${result.name}`);
  assert(Array.isArray(result.skills) && (result.skills as string[]).length >= 5, `Skills found: ${(result.skills as string[]).length}`);
  assert(Array.isArray(result.experience) && (result.experience as unknown[]).length >= 3, `Experience entries: ${(result.experience as unknown[]).length}`);
  assert((result.skills as string[]).some(s => /go|golang/i.test(s)), 'Go skill detected');
  assert((result.skills as string[]).some(s => /kubernetes|k8s/i.test(s)), 'Kubernetes skill detected');
}

// Test 2: Page analysis — search box detection
async function testPageAnalysis() {
  console.log('\n🔍 TEST 2: Page Analysis (Search Box Detection)');

  // Uber has a search box
  const uberResult = await callGroqJSON<Record<string, unknown>>(
    [{ role: 'user', content: ANALYZE_PAGE_PROMPT.replace('{content}', UBER_CAREERS_PAGE) }]
  );
  assert(uberResult.hasSearchBox === true, 'Uber: search box detected');
  assert(uberResult.searchInput != null, 'Uber: search input selector provided');
  const uberInput = uberResult.searchInput as { selector: string } | null;
  if (uberInput) {
    assert(uberInput.selector.includes('search'), `Uber: selector looks right: ${uberInput.selector}`);
  }

  await delay(5000);

  // Stripe has no search box (in the mock)
  const stripeResult = await callGroqJSON<Record<string, unknown>>(
    [{ role: 'user', content: ANALYZE_PAGE_PROMPT.replace('{content}', STRIPE_NO_SEARCH_PAGE) }]
  );
  assert(stripeResult.hasSearchBox === false, 'Stripe: correctly identified no search box');
}

// Test 3: Job extraction
async function testJobExtraction() {
  console.log('\n📄 TEST 3: Job Extraction');

  await delay(5000);

  const result = await callGroqJSON<{ jobs: { title: string; url: string; location?: string }[]; pagination: Record<string, unknown> }>(
    [{ role: 'user', content: EXTRACT_JOBS_PROMPT.replace('{content}', UBER_CAREERS_PAGE) }]
  );

  assert(Array.isArray(result.jobs), 'Jobs array returned');
  assert(result.jobs.length >= 8, `Found ${result.jobs.length} jobs (expected ≥8)`);

  // Check no nav links leaked in
  const navTitles = ['About Us', 'Newsroom', 'Careers Home', 'Benefits', 'Sign In'];
  const hasNavLeak = result.jobs.some(j => navTitles.some(n => j.title.includes(n)));
  assert(!hasNavLeak, 'No navigation links in results');

  // Check URLs look right
  const allUrlsValid = result.jobs.every(j => j.url.includes('/careers/list/'));
  assert(allUrlsValid, 'All job URLs contain /careers/list/');

  // Check a specific job
  const platformJob = result.jobs.find(j => j.title.includes('Platform'));
  assert(platformJob != null, `Found platform job: ${platformJob?.title}`);
}

// Test 4: Pagination detection
async function testPagination() {
  console.log('\n📖 TEST 4: Pagination Detection');

  await delay(5000);

  // Uber has "Show more" button and shows "10 of 248"
  const uberRaw = await callGroq(
    [{ role: 'user', content: EXTRACT_JOBS_PROMPT.replace('{content}', UBER_CAREERS_PAGE) }]
  );
  const uberJson = extractJSON(uberRaw);
  const uberResult = JSON.parse(uberJson) as Record<string, unknown>;
  console.log('  [debug] Uber parsed keys:', Object.keys(uberResult));
  console.log('  [debug] Uber pagination:', JSON.stringify(uberResult.pagination ?? uberResult.Pagination ?? '(missing)'));
  const uberParsed = uberResult as { jobs: unknown[]; pagination?: { hasMore?: boolean; has_more?: boolean; action?: string; selector?: string } };
  const uPag = uberParsed.pagination ?? {};
  const uHasMore = uPag.hasMore ?? uPag.has_more;
  assert(uHasMore === true, `Uber: detected more pages (hasMore=${uHasMore})`);
  assert(['click', 'scroll'].includes(uPag.action ?? ''), `Uber: pagination action: ${uPag.action}`);
  if (uPag.action === 'click') {
    assert(uPag.selector != null, `Uber: pagination selector: ${uPag.selector}`);
  }

  await delay(5000);

  // Google has "Next" button and "page 1 of 15"
  const googleResult = await callGroqJSON<{ jobs: unknown[]; pagination?: { hasMore?: boolean; action?: string; selector?: string; url?: string } }>(
    [{ role: 'user', content: EXTRACT_JOBS_PROMPT.replace('{content}', GOOGLE_CAREERS_PAGE) }]
  );
  const gPag = googleResult.pagination ?? {};
  assert(gPag.hasMore === true, `Google: detected more pages (hasMore=${gPag.hasMore})`);
  assert(gPag.action === 'click' || gPag.action === 'navigate',
    `Google: pagination action: ${gPag.action}`);

  await delay(5000);

  // Stripe has no pagination
  const stripeResult = await callGroqJSON<{ jobs: unknown[]; pagination?: { hasMore?: boolean; action?: string } }>(
    [{ role: 'user', content: EXTRACT_JOBS_PROMPT.replace('{content}', STRIPE_NO_SEARCH_PAGE) }]
  );
  const sPag = stripeResult.pagination ?? {};
  assert(sPag.hasMore === false || sPag.action === 'none',
    `Stripe: correctly identified no pagination (hasMore=${sPag.hasMore}, action=${sPag.action})`);
}

// Test 5: Job matching
async function testJobMatching() {
  console.log('\n🎯 TEST 5: Job Matching');

  await delay(5000);

  // First parse the resume
  const resume = await callGroqJSON<Record<string, unknown>>(
    [{ role: 'user', content: RESUME_PARSE_PROMPT + SAMPLE_RESUME.slice(0, 8000) }]
  );

  await delay(5000);

  const resumeSummary = `
Name: ${resume.name}
Skills: ${(resume.skills as string[]).join(', ')}
Experience: ${(resume.experience as { title: string; company: string }[]).map(e => `${e.title} at ${e.company}`).join('; ')}
Summary: ${resume.summary}
  `.trim();

  const testJobs = [
    { id: 'job-1', title: 'Staff Engineer, Platform Infrastructure', company: 'Uber', location: 'San Francisco', description: 'Build and scale platform infrastructure for Uber. Go, Kubernetes, distributed systems.' },
    { id: 'job-2', title: 'Frontend Engineer, React', company: 'Meta', location: 'Menlo Park', description: 'Build user interfaces with React, TypeScript, GraphQL. 3+ years frontend experience.' },
    { id: 'job-3', title: 'Senior Backend Engineer, Payments', company: 'Stripe', location: 'Remote', description: 'Design payment processing systems. Go, Python, PostgreSQL, event-driven architecture. 7+ years experience.' },
  ];

  const matchPrompt = JOB_MATCH_PROMPT
    .replace('{resume}', resumeSummary)
    .replace('{jobs}', JSON.stringify(testJobs, null, 2));

  const matches = await callGroqJSON<{ jobId: string; score: number; keySkillMatches: string[]; missingSkills: string[] }[]>(
    [{ role: 'user', content: matchPrompt }]
  );

  assert(Array.isArray(matches) && matches.length === 3, `Got ${matches.length} match results`);

  const platformMatch = matches.find(m => m.jobId === 'job-1');
  const frontendMatch = matches.find(m => m.jobId === 'job-2');
  const stripeMatch = matches.find(m => m.jobId === 'job-3');

  assert(platformMatch != null && platformMatch.score >= 70, `Platform role scored ${platformMatch?.score} (expected ≥70)`);
  assert(frontendMatch != null && frontendMatch.score < 50, `Frontend role scored ${frontendMatch?.score} (expected <50)`);
  assert(stripeMatch != null && stripeMatch.score >= 75, `Stripe payments role scored ${stripeMatch?.score} (expected ≥75)`);

  if (platformMatch) {
    assert(platformMatch.keySkillMatches.length > 0, `Platform match skills: ${platformMatch.keySkillMatches.join(', ')}`);
  }
  if (frontendMatch) {
    assert(frontendMatch.missingSkills.length > 0, `Frontend missing skills: ${frontendMatch.missingSkills.join(', ')}`);
  }
}

// ---- Run all tests ----
console.log('🚀 Auto Job Applier — E2E LLM Pipeline Test');
console.log(`Model: ${SMALL_MODEL} | API: Groq`);
console.log('─'.repeat(50));

try {
  await testResumeParsing();
  await testPageAnalysis();
  await testJobExtraction();
  await testPagination();
  await testJobMatching();
} catch (err) {
  console.error('\n💥 Test crashed:', (err as Error).message);
  failed++;
}

console.log('\n' + '─'.repeat(50));
console.log(`Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
