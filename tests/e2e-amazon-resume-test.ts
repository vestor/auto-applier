/**
 * E2E Test: Full pipeline against Amazon careers with real resume
 * Tests: resume parse → page analysis → job extraction → matching
 *
 * Run: npx tsx tests/e2e-amazon-resume-test.ts
 */

import * as cheerio from 'cheerio';

const GROQ_API_KEY = process.env.GROQ_API_KEY;
if (!GROQ_API_KEY) { console.error('Set GROQ_API_KEY env var'); process.exit(1); }
const GROQ_URL = 'https://api.groq.com/openai/v1/chat/completions';
const SMALL_MODEL = 'llama-3.1-8b-instant';

const { ANALYZE_PAGE_PROMPT, EXTRACT_JOBS_PROMPT, RESUME_PARSE_PROMPT, JOB_MATCH_PROMPT } = await import('../src/llm/prompts');

const RESUME = `SUMMARY
I've been writing backend systems for about 11 years now. Right now I lead pricing and pooling at GoJek — the kind of stuff that breaks at 3am if you get it wrong, since we're doing 100M+ requests a day. Before this I was at UnAcademy and Freshworks, and I started out at a small startup called Pipemonk where I basically learned Java by building the product that paid everyone's salaries. I'm most at home in Go and Python these days, though I've shipped production code in Java, C++, and JS too. I like hard infrastructure problems and I'm good at getting small teams to punch above their weight.

TECHNICAL SKILLS
Languages: Go, Python, Java, Groovy, JavaScript, C, C++
Cloud & Infra: AWS, GCP (GKE), Tencent Cloud, Kubernetes, Docker, Envoy
Frameworks: Django, Spring, Hibernate, AngularJS, gRPC, RabbitMQ
Data: MongoDB, Redis, ElasticSearch, Memcache, Apache Pinot, TimescaleDB, Kafka, Kinesis, Redshift, S3, MySQL

EXPERIENCE
GoJek | Bengaluru
Lead Software Engineer (L4)    July 2022 – Present
- Our pricing platform does 100M+ requests/day and we needed to move it off GKE onto Tencent Cloud (3 regions). I led that migration end to end. No downtime during the switch, p99 came down from 300ms to 240ms, and we're saving roughly $2.4M a year on infra now.
- I own the Single Bid pooling system. It matches 5M+ rides daily across 25+ cities. Spent a lot of time tuning the matching logic — ended up getting a 4% bump in pooled orders which works out to ~$15M/year, and drivers wait about 35% less between rides.
- The old pricing setup was a monolith that everyone was afraid to touch. Broke it apart into a proper SoW platform that 4+ product teams now deploy to independently. What used to take 2 weeks to ship now takes 2 days.
- Multi-Merchant Pooling was my project from scratch. It handles 1M+ concurrent orders and lets us optimize across food and logistics together instead of separately. That cross-vertical piece alone saves about $1.2M/month and delivery times improved 28%.
- Kept our pricing engine at 99.97% uptime. The unsexy but important stuff: K8s orchestration on GKE 1.24, DataPlaneV2 migration, multi-region failover. We absorbed 40% traffic growth year-over-year without adding machines.
- Built FoodPAS — our subscription pricing layer. Processes $10M+/month. The tricky part was getting post-reconciliation ordering right in the event pipeline; once we did, billing errors dropped 95% and we were able to roll out 5 new subscription tiers pretty quickly.
- Grew my team from 3 to 6. All but one are still here. Three of them made senior in about a year — they went on to own Car-Rental ($200K ARR) and Time-Based Pricing ($50K ARR) on their own.
- Took on API standardization across the Marketplace org, which is 200+ engineers. Not glamorous work, but it cut integration time by 60% and got rid of a ton of the back-and-forth we used to have between teams.

UnAcademy | Bengaluru
Lead Software Engineer    July 2020 – July 2022
- Wired up a chatbot by connecting a few third-party tools to our internal APIs. Nothing fancy architecturally, but the support SLA went from 1 hour to 5 minutes overnight, so people were happy.
- Built a metrics platform from scratch — TimescaleDB on the backend, Django serving the dashboards. Teams actually used it daily which is rare for internal tools. Added anomaly detection later using Prophet.
- Brought Apache Pinot in for realtime student-facing analytics. Did the schema design, set up the ingestion pipelines, spent a fair amount of time going back and forth with the StarTree folks to get it stable in prod.
- Set up data pipelines using Kinesis, Kafka, S3, Redshift, MySQL — both realtime and batch. Over time this grew into what became the company's data lake.
- Added monitoring across our event pipelines so we'd catch problems before users reported them.

Freshworks | Chennai
Senior Product Developer    August 2016 – June 2020
- Built the company's RateLimiting service. Redis + gRPC, sits behind Envoy. The whole org uses it for API throttling. p99 stays under 5ms.
- Wrote custom Envoy plugins for IP whitelisting and blacklisting.
- Redesigned the data-integration platform to support dynamic schemas and user-defined fields. Restructured for horizontal scaling.
- Found a set of API calls that were running sequentially. Parallelized them with RabbitMQ, Redis, and ForkJoin. 8x faster.

Pipemonk | Bangalore
Software Developer    June 2014 – August 2016
- Wrote the core modules of the data-integration platform in Java. Those modules ended up being responsible for 90%+ of the company's revenue.
- Scaled MongoDB from single instance to a proper cluster handling millions of records.

EA Games | Hyderabad
Software Developer Intern    July 2013 – Dec 2013
- Wrote a Game-Menu-Builder plugin in OpenGL (C++/C) for EA's in-house mobile engine and Unity.

EDUCATION
BITS Pilani — B.E. (Hons.), GPA: 7.31    2010 – 2014`;

// ---- Groq helpers ----

interface GroqMessage { role: string; content: string; }

async function callGroq(messages: GroqMessage[], opts: { temperature?: number; jsonMode?: boolean } = {}): Promise<string> {
  const { temperature = 0.1, jsonMode = true } = opts;
  const body: Record<string, unknown> = {
    model: SMALL_MODEL, messages, temperature, max_tokens: 4096,
  };
  if (jsonMode) body.response_format = { type: 'json_object' };

  const response = await fetch(GROQ_URL, {
    method: 'POST',
    headers: { 'Authorization': `Bearer ${GROQ_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

  if (response.status === 429) {
    const text = await response.text();
    const match = text.match(/try again in ([\d.]+)s/);
    const wait = match ? Math.ceil(parseFloat(match[1])) : 30;
    console.log(`  ... Rate limited, waiting ${wait}s...`);
    await new Promise(r => setTimeout(r, wait * 1000));
    return callGroq(messages, opts);
  }

  if (!response.ok) {
    const err = await response.text();
    throw new Error(`Groq ${response.status}: ${err}`);
  }
  const data = await response.json();
  return data.choices[0].message.content;
}

function extractJSON(raw: string): string {
  let start = -1, openChar = '';
  for (let i = 0; i < raw.length; i++) {
    if (raw[i] === '{' || raw[i] === '[') { start = i; openChar = raw[i]; break; }
  }
  if (start === -1) throw new Error('No JSON found');
  const closeChar = openChar === '{' ? '}' : ']';
  let depth = 0, inStr = false, esc = false;
  for (let i = start; i < raw.length; i++) {
    const c = raw[i];
    if (esc) { esc = false; continue; }
    if (c === '\\') { esc = true; continue; }
    if (c === '"') { inStr = !inStr; continue; }
    if (inStr) continue;
    if (c === openChar) depth++;
    else if (c === closeChar) { depth--; if (depth === 0) return raw.slice(start, i + 1); }
  }
  return raw.slice(start);
}

async function callGroqJSON<T>(messages: GroqMessage[]): Promise<T> {
  const raw = await callGroq(messages);
  return JSON.parse(extractJSON(raw)) as T;
}

// ---- HTML extraction (simulates Chrome extension's extractPageElements) ----

function extractElements(html: string, pageUrl: string) {
  const $ = cheerio.load(html);
  const links: { text: string; href: string }[] = [];
  const seen = new Set<string>();
  $('a[href]').each((_, el) => {
    const text = $(el).text().replace(/\s+/g, ' ').trim();
    let href = $(el).attr('href') || '';
    if (href && !href.startsWith('http')) {
      try { href = new URL(href, pageUrl).href; } catch { /* skip */ }
    }
    if (text && text.length > 2 && text.length < 200 && href && !seen.has(href)) {
      seen.add(href);
      links.push({ text, href });
    }
  });

  const inputs: { type: string; placeholder: string; name: string; id: string; selector: string }[] = [];
  $('input, textarea').each((_, el) => {
    const type = $(el).attr('type') || 'text';
    if (['hidden', 'checkbox', 'radio', 'file', 'submit', 'button'].includes(type)) return;
    const id = $(el).attr('id') || '';
    const name = $(el).attr('name') || '';
    const placeholder = $(el).attr('placeholder') || $(el).attr('aria-label') || '';
    const selector = id ? `#${id}` : name ? `input[name="${name}"]` : `input[type="${type}"]`;
    inputs.push({ type, placeholder, name, id, selector });
  });

  const buttons: { text: string; tag: string; selector: string }[] = [];
  $('button, a[role="button"], [class*="pagination"] a, [class*="load-more"], [class*="show-more"]').each((_, el) => {
    const text = $(el).text().replace(/\s+/g, ' ').trim();
    if (!text || text.length > 100) return;
    const tag = el.tagName?.toLowerCase() || 'button';
    const id = $(el).attr('id');
    const ariaLabel = $(el).attr('aria-label');
    const selector = id ? `#${id}` : ariaLabel ? `[aria-label="${ariaLabel}"]` : tag;
    buttons.push({ text, tag, selector });
  });

  $('script, style, noscript, svg, path').remove();
  const bodyText = $('body').text().replace(/\s+/g, ' ').trim().slice(0, 8000);
  return { links, inputs, buttons, bodyText };
}

function formatForLLM(elements: ReturnType<typeof extractElements>, url: string, company: string) {
  const inputsText = elements.inputs.map(i =>
    `Input: type="${i.type}" placeholder="${i.placeholder}" name="${i.name}" id="${i.id}" -> selector: ${i.selector}`
  ).join('\n');
  const buttonsText = elements.buttons.map(b => `Button: "${b.text}" (${b.tag}) -> selector: ${b.selector}`).join('\n');
  const linksPreview = elements.links.slice(0, 50).map(l => `[${l.text}](${l.href})`).join('\n');
  return `URL: ${url}\nCompany: ${company}\n\nINPUT FIELDS:\n${inputsText || '(none)'}\n\nBUTTONS:\n${buttonsText || '(none)'}\n\nFIRST 50 LINKS:\n${linksPreview}\n\nPAGE TEXT (truncated):\n${elements.bodyText}`;
}

// ---- Test infra ----
let passed = 0, failed = 0;
function assert(ok: boolean, msg: string) {
  if (ok) { console.log(`  [PASS] ${msg}`); passed++; }
  else { console.log(`  [FAIL] ${msg}`); failed++; }
}
const delay = (ms: number) => new Promise(r => setTimeout(r, ms));

// =============================================
// TEST 1: Parse Resume
// =============================================
console.log('\n' + '='.repeat(60));
console.log('STEP 1: Parse Resume');
console.log('='.repeat(60));

const resume = await callGroqJSON<Record<string, unknown>>(
  [{ role: 'user', content: RESUME_PARSE_PROMPT + RESUME.slice(0, 8000) }]
);

console.log(`  Name: ${resume.name}`);
console.log(`  Skills: ${(resume.skills as string[])?.slice(0, 10).join(', ')}...`);
console.log(`  Experience entries: ${(resume.experience as unknown[])?.length}`);
assert(typeof resume.name === 'string' && resume.name.length > 0, `Name extracted: ${resume.name}`);
assert(Array.isArray(resume.skills) && resume.skills.length >= 5, `Found ${(resume.skills as string[]).length} skills`);
assert(Array.isArray(resume.experience) && resume.experience.length >= 4, `Found ${(resume.experience as unknown[]).length} experience entries`);
assert((resume.skills as string[]).some(s => /go|golang/i.test(s)), 'Go skill detected');
assert((resume.skills as string[]).some(s => /kubernetes|k8s/i.test(s)), 'Kubernetes skill detected');
assert((resume.skills as string[]).some(s => /python/i.test(s)), 'Python skill detected');
assert((resume.skills as string[]).some(s => /kafka/i.test(s)), 'Kafka skill detected');

// =============================================
// TEST 2: Fetch & Analyze Amazon Careers Page
// =============================================
await delay(3000);
console.log('\n' + '='.repeat(60));
console.log('STEP 2: Fetch & Analyze Amazon Careers — https://amazon.jobs/en/');
console.log('='.repeat(60));

// Fetch the base page
const baseHtml = await (await fetch('https://amazon.jobs/en/', {
  headers: { 'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36' },
  redirect: 'follow',
})).text();
console.log(`  Fetched base page: ${(baseHtml.length / 1024).toFixed(0)}KB`);

const baseElements = extractElements(baseHtml, 'https://amazon.jobs/en/');
console.log(`  Links: ${baseElements.links.length}, Inputs: ${baseElements.inputs.length}, Buttons: ${baseElements.buttons.length}`);

const baseLLM = formatForLLM(baseElements, 'https://amazon.jobs/en/', 'Amazon');

const analysis = await callGroqJSON<{
  hasSearchBox: boolean;
  searchInput?: { selector: string; submitSelector?: string } | null;
  hasJobsVisible?: boolean;
}>([{ role: 'user', content: ANALYZE_PAGE_PROMPT.replace('{content}', baseLLM.slice(0, 15000)) }]);

console.log(`  Analysis: hasSearch=${analysis.hasSearchBox}, hasJobs=${analysis.hasJobsVisible}`);
if (analysis.searchInput) {
  console.log(`  Search selector: ${analysis.searchInput.selector}`);
}
// Amazon base page may or may not have search in static HTML (CSR)
// We'll note it but not fail on it

// =============================================
// TEST 3: Fetch Search Results Page & Extract Jobs
// =============================================
await delay(5000);
console.log('\n' + '='.repeat(60));
console.log('STEP 3: Fetch Amazon Search Results & Extract Jobs');
console.log('='.repeat(60));

const searchUrl = 'https://amazon.jobs/en/search?base_query=software+engineer&result_limit=20';
const searchHtml = await (await fetch(searchUrl, {
  headers: { 'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36' },
  redirect: 'follow',
})).text();
console.log(`  Fetched search results: ${(searchHtml.length / 1024).toFixed(0)}KB`);

const searchElements = extractElements(searchHtml, searchUrl);
console.log(`  Links: ${searchElements.links.length}, Inputs: ${searchElements.inputs.length}, Buttons: ${searchElements.buttons.length}`);

// Show what links we found
console.log(`  Sample links:`);
searchElements.links.slice(0, 8).forEach(l => console.log(`    - [${l.text.slice(0, 60)}](${l.href.slice(0, 80)})`));

const searchLLM = formatForLLM(searchElements, searchUrl, 'Amazon');
console.log(`  LLM content size: ${(searchLLM.length / 1024).toFixed(1)}KB`);

await delay(3000);
const extraction = await callGroqJSON<{
  jobs: { title: string; url: string; location?: string }[];
  pagination?: { hasMore?: boolean; action?: string; selector?: string };
}>([{ role: 'user', content: EXTRACT_JOBS_PROMPT.replace('{content}', searchLLM.slice(0, 15000)) }]);

const jobs = Array.isArray(extraction?.jobs) ? extraction.jobs : [];
const pagination = extraction?.pagination ?? { hasMore: false, action: 'none' };

console.log(`\n  Extracted ${jobs.length} jobs:`);
jobs.slice(0, 10).forEach(j => console.log(`    - ${j.title} | ${j.location || 'N/A'} | ${j.url?.slice(0, 70)}`));
console.log(`  Pagination: hasMore=${pagination.hasMore}, action=${pagination.action}`);

assert(jobs.length >= 3, `Found ${jobs.length} jobs (expected >= 3)`);
const navWords = ['sign in', 'log in', 'about us', 'privacy', 'cookie', 'terms'];
const navLeak = jobs.filter(j => navWords.some(w => j.title.toLowerCase().includes(w)));
assert(navLeak.length === 0, `No nav links in results (${navLeak.length} suspicious)`);
assert(jobs.every(j => j.title && j.title.length > 3), 'All jobs have meaningful titles');

// =============================================
// TEST 4: Match Jobs Against Resume
// =============================================
await delay(5000);
console.log('\n' + '='.repeat(60));
console.log('STEP 4: Match Jobs Against Resume');
console.log('='.repeat(60));

const skills = Array.isArray(resume.skills) ? resume.skills as string[] : [];
const experience = Array.isArray(resume.experience) ? resume.experience as { title: string; company: string }[] : [];

const resumeSummary = `
Name: ${resume.name}
Skills: ${skills.join(', ')}
Experience: ${experience.map(e => `${e.title} at ${e.company}`).join('; ')}
Summary: ${resume.summary}
`.trim();

// Take first 6 jobs for matching (to stay within rate limits)
const jobsToMatch = jobs.slice(0, 6).map((j, i) => ({
  id: `amazon-${i}`,
  title: j.title,
  company: 'Amazon',
  location: j.location || 'Not specified',
  description: '', // No descriptions from static HTML
}));

const matchPrompt = JOB_MATCH_PROMPT
  .replace('{resume}', resumeSummary)
  .replace('{jobs}', JSON.stringify(jobsToMatch, null, 2));

const rawMatches = await callGroqJSON<unknown>(
  [{ role: 'user', content: matchPrompt }]
);

// Handle LLM returning array or wrapped object
const matches: { jobId: string; score: number; reasoning: string; keySkillMatches: string[]; missingSkills: string[] }[] =
  Array.isArray(rawMatches)
    ? rawMatches
    : Array.isArray((rawMatches as Record<string, unknown>)?.matches)
      ? (rawMatches as Record<string, unknown>).matches as typeof matches
      : Array.isArray((rawMatches as Record<string, unknown>)?.results)
        ? (rawMatches as Record<string, unknown>).results as typeof matches
        : [];

console.log(`\n  Match results (${matches.length} jobs matched):`);
matches
  .sort((a, b) => b.score - a.score)
  .forEach(m => {
    const job = jobsToMatch.find(j => j.id === m.jobId);
    const skillMatches = Array.isArray(m.keySkillMatches) ? m.keySkillMatches : [];
    const missing = Array.isArray(m.missingSkills) ? m.missingSkills : [];
    console.log(`    ${m.score}/100 — ${job?.title ?? m.jobId}`);
    console.log(`           Reasoning: ${m.reasoning}`);
    console.log(`           Matched: ${skillMatches.join(', ')}`);
    console.log(`           Missing: ${missing.join(', ')}`);
  });

assert(matches.length >= 3, `Got ${matches.length} match results (expected >= 3)`);
assert(matches.some(m => m.score >= 50), `At least one job scored >= 50 (best: ${Math.max(...matches.map(m => m.score))})`);
assert(matches.every(m => typeof m.score === 'number' && m.score >= 0 && m.score <= 100), 'All scores are 0-100');

// =============================================
// RESULTS
// =============================================
console.log('\n' + '='.repeat(60));
console.log(`RESULTS: ${passed} passed, ${failed} failed`);
console.log('='.repeat(60));

if (failed > 0) {
  console.log('\nNote: Amazon is a CSR (client-side rendered) page. Static HTML');
  console.log('fetch does not contain JS-rendered job listings. In the real Chrome');
  console.log('extension, extractPageElements runs AFTER JS renders, so real job');
  console.log('links with proper URLs would be available.');
}

process.exit(failed > 0 ? 1 : 0);
