/**
 * E2E Test: Validates LLM job extraction on REAL MAANG career pages
 *
 * Fetches actual HTML from career pages, extracts elements like the extension would,
 * then tests the LLM pipeline for search detection, job extraction, and pagination.
 *
 * Run: npx tsx tests/e2e-maang-test.ts
 */

import * as cheerio from 'cheerio';

const GROQ_API_KEY = process.env.GROQ_API_KEY;
if (!GROQ_API_KEY) { console.error('Set GROQ_API_KEY env var'); process.exit(1); }
const GROQ_URL = 'https://api.groq.com/openai/v1/chat/completions';
const SMALL_MODEL = 'llama-3.1-8b-instant';

const { ANALYZE_PAGE_PROMPT, EXTRACT_JOBS_PROMPT } = await import('../src/llm/prompts');

// ---- Groq helpers ----

interface GroqMessage { role: string; content: string; }

async function callGroq(messages: GroqMessage[], temperature = 0.1, retries = 3): Promise<string> {
  const response = await fetch(GROQ_URL, {
    method: 'POST',
    headers: { 'Authorization': `Bearer ${GROQ_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: SMALL_MODEL, messages, temperature, max_tokens: 4096,
      response_format: { type: 'json_object' },
    }),
  });

  if (response.status === 429) {
    const text = await response.text();
    const match = text.match(/try again in ([\d.]+)s/);
    const wait = match ? Math.ceil(parseFloat(match[1])) : 30;
    console.log(`  ... Rate limited, waiting ${wait}s...`);
    await new Promise(r => setTimeout(r, wait * 1000));
    return callGroq(messages, temperature, retries);
  }

  if (!response.ok) {
    const err = await response.text();
    if (retries > 0) {
      console.log(`  ... Groq ${response.status}, retrying in 5s...`);
      await new Promise(r => setTimeout(r, 5000));
      return callGroq(messages, temperature, retries - 1);
    }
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
  if (start === -1) throw new Error('No JSON found in response');
  const closeChar = openChar === '{' ? '}' : ']';
  let depth = 0, inString = false, escape = false;
  for (let i = start; i < raw.length; i++) {
    const c = raw[i];
    if (escape) { escape = false; continue; }
    if (c === '\\') { escape = true; continue; }
    if (c === '"') { inString = !inString; continue; }
    if (inString) continue;
    if (c === openChar) depth++;
    else if (c === closeChar) { depth--; if (depth === 0) return raw.slice(start, i + 1); }
  }
  return raw.slice(start);
}

async function callGroqJSON<T>(messages: GroqMessage[]): Promise<T> {
  const raw = await callGroq(messages);
  return JSON.parse(extractJSON(raw)) as T;
}

// ---- HTML to "page elements" extraction (simulates extractPageElements in the extension) ----

function extractElementsFromHTML(html: string, pageUrl: string): {
  links: { text: string; href: string }[];
  inputs: { type: string; placeholder: string; name: string; id: string; selector: string }[];
  buttons: { text: string; tag: string; selector: string }[];
  bodyText: string;
} {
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
    const testId = $(el).attr('data-testid');
    const ariaLabel = $(el).attr('aria-label');
    const selector = id ? `#${id}` : testId ? `[data-testid="${testId}"]` : ariaLabel ? `[aria-label="${ariaLabel}"]` : `${tag}`;
    buttons.push({ text, tag, selector });
  });

  // Get visible text (remove scripts/styles)
  $('script, style, noscript, svg, path').remove();
  const bodyText = $('body').text().replace(/\s+/g, ' ').trim().slice(0, 8000);

  return { links, inputs, buttons, bodyText };
}

function formatForLLM(elements: ReturnType<typeof extractElementsFromHTML>, pageUrl: string, companyName: string): string {
  const inputsText = elements.inputs.map(i =>
    `Input: type="${i.type}" placeholder="${i.placeholder}" name="${i.name}" id="${i.id}" -> selector: ${i.selector}`
  ).join('\n');
  const buttonsText = elements.buttons.map(b => `Button: "${b.text}" (${b.tag}) -> selector: ${b.selector}`).join('\n');
  const linksPreview = elements.links.slice(0, 50).map(l => `[${l.text}](${l.href})`).join('\n');
  return `URL: ${pageUrl}\nCompany: ${companyName}\n\nINPUT FIELDS:\n${inputsText || '(none)'}\n\nBUTTONS:\n${buttonsText || '(none)'}\n\nFIRST 50 LINKS:\n${linksPreview}\n\nPAGE TEXT (truncated):\n${elements.bodyText}`;
}

// ---- Test infra ----

let passed = 0;
let failed = 0;

function assert(condition: boolean, msg: string) {
  if (condition) { console.log(`  [PASS] ${msg}`); passed++; }
  else { console.log(`  [FAIL] ${msg}`); failed++; }
}

async function delay(ms: number) { await new Promise(r => setTimeout(r, ms)); }

async function fetchPage(url: string): Promise<string> {
  const response = await fetch(url, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'en-US,en;q=0.9',
    },
    redirect: 'follow',
  });
  if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`);
  return response.text();
}

// ---- MAANG Page Configs ----

interface PageTest {
  name: string;
  url: string;
  expectSearch: boolean;       // should the LLM detect a search box?
  expectJobs: boolean;         // should jobs be found?
  minJobs: number;             // minimum jobs expected
  expectPagination: boolean;   // should pagination be detected?
  jobUrlPattern?: RegExp;      // pattern job URLs should match
}

const MAANG_PAGES: PageTest[] = [
  {
    name: 'Amazon',
    url: 'https://amazon.jobs/en/search?base_query=software+engineer&result_limit=10',
    expectSearch: true,
    expectJobs: true,
    minJobs: 3,
    expectPagination: true,
    jobUrlPattern: /amazon\.jobs/,
  },
  {
    name: 'Apple',
    url: 'https://jobs.apple.com/en-us/search?search=software+engineer&sort=relevance',
    expectSearch: true,
    expectJobs: true,
    minJobs: 3,
    expectPagination: true,
    jobUrlPattern: /apple\.com/,
  },
  {
    name: 'Meta',
    url: 'https://www.metacareers.com/jobs/?query=software+engineer',
    expectSearch: true,
    expectJobs: true,
    minJobs: 3,
    expectPagination: true,
    jobUrlPattern: /metacareers\.com/,
  },
  {
    name: 'Microsoft',
    url: 'https://jobs.careers.microsoft.com/global/en/search?q=software+engineer&l=en_us&pg=1&pgSz=20',
    expectSearch: true,
    expectJobs: true,
    minJobs: 3,
    expectPagination: true,
    jobUrlPattern: /microsoft\.com/,
  },
  {
    name: 'Netflix',
    url: 'https://explore.jobs.netflix.net/careers?query=software+engineer',
    expectSearch: true,
    expectJobs: true,
    minJobs: 2,
    expectPagination: false, // Netflix may not have many SWE roles
    jobUrlPattern: /netflix/,
  },
  {
    name: 'Google',
    url: 'https://www.google.com/about/careers/applications/jobs/results/?q=software+engineer',
    expectSearch: true,
    expectJobs: true,
    minJobs: 3,
    expectPagination: true,
    jobUrlPattern: /google\.com/,
  },
];

// ---- Main test runner ----

async function testPage(config: PageTest) {
  console.log(`\n${'='.repeat(60)}`);
  console.log(`Testing: ${config.name} — ${config.url}`);
  console.log('='.repeat(60));

  // Step 1: Fetch the page
  let html: string;
  try {
    html = await fetchPage(config.url);
    console.log(`  Fetched ${(html.length / 1024).toFixed(0)}KB of HTML`);
  } catch (err) {
    console.log(`  [FAIL] Could not fetch page: ${(err as Error).message}`);
    failed += 3; // count as 3 failures (fetch, analysis, extraction)
    return;
  }

  // Step 2: Extract elements (simulating extractPageElements)
  const elements = extractElementsFromHTML(html, config.url);
  console.log(`  Extracted: ${elements.links.length} links, ${elements.inputs.length} inputs, ${elements.buttons.length} buttons`);
  assert(elements.links.length > 0 || elements.bodyText.length > 100,
    `${config.name}: page has content (${elements.links.length} links, ${elements.bodyText.length} chars text)`);

  const llmContent = formatForLLM(elements, config.url, config.name);
  console.log(`  LLM content: ${(llmContent.length / 1024).toFixed(1)}KB`);

  // Step 3: Page analysis (search box detection)
  await delay(3000);
  console.log(`  Analyzing page structure...`);
  try {
    const analysis = await callGroqJSON<{
      hasSearchBox: boolean;
      searchInput?: { selector: string; submitSelector?: string } | null;
      hasJobsVisible?: boolean;
    }>([{ role: 'user', content: ANALYZE_PAGE_PROMPT.replace('{content}', llmContent.slice(0, 15000)) }]);

    console.log(`  Analysis: hasSearch=${analysis.hasSearchBox}, hasJobs=${analysis.hasJobsVisible}`);
    if (config.expectSearch) {
      assert(analysis.hasSearchBox === true, `${config.name}: search box detected`);
      if (analysis.searchInput) {
        assert(typeof analysis.searchInput.selector === 'string' && analysis.searchInput.selector.length > 0,
          `${config.name}: search selector: ${analysis.searchInput.selector}`);
      }
    }
  } catch (err) {
    console.log(`  [FAIL] ${config.name} page analysis error: ${(err as Error).message}`);
    failed++;
  }

  // Step 4: Job extraction
  await delay(5000);
  console.log(`  Extracting jobs...`);
  try {
    const result = await callGroqJSON<{
      jobs: { title: string; url: string; location?: string }[];
      pagination?: { hasMore?: boolean; action?: string; selector?: string; url?: string };
    }>([{ role: 'user', content: EXTRACT_JOBS_PROMPT.replace('{content}', llmContent.slice(0, 15000)) }]);

    const jobs = Array.isArray(result?.jobs) ? result.jobs : [];
    const pagination = result?.pagination ?? { hasMore: false, action: 'none' };

    console.log(`  Found ${jobs.length} jobs`);
    if (jobs.length > 0) {
      console.log(`  Sample jobs:`);
      jobs.slice(0, 3).forEach(j => console.log(`    - ${j.title} | ${j.url?.slice(0, 80)}`));
    }

    if (config.expectJobs) {
      assert(jobs.length >= config.minJobs,
        `${config.name}: found ${jobs.length} jobs (expected >= ${config.minJobs})`);

      // Check no nav links leaked
      const navWords = ['sign in', 'log in', 'about us', 'privacy', 'cookie', 'terms of service', 'benefits'];
      const navLeak = jobs.filter(j => navWords.some(w => j.title.toLowerCase().includes(w)));
      assert(navLeak.length === 0,
        `${config.name}: no nav links in results (found ${navLeak.length} suspicious: ${navLeak.map(j => j.title).join(', ')})`);

      // Check URLs look like job URLs
      if (config.jobUrlPattern && jobs.length > 0) {
        const validUrls = jobs.filter(j => config.jobUrlPattern!.test(j.url));
        assert(validUrls.length >= Math.min(jobs.length, config.minJobs),
          `${config.name}: ${validUrls.length}/${jobs.length} URLs match expected pattern`);
      }

      // Check jobs have titles
      const titled = jobs.filter(j => j.title && j.title.length > 3);
      assert(titled.length === jobs.length,
        `${config.name}: all ${jobs.length} jobs have meaningful titles`);
    }

    // Check pagination
    console.log(`  Pagination: hasMore=${pagination.hasMore}, action=${pagination.action}`);
    if (config.expectPagination) {
      assert(pagination.hasMore === true,
        `${config.name}: pagination detected (hasMore=${pagination.hasMore})`);
      assert(['click', 'scroll', 'navigate'].includes(pagination.action ?? ''),
        `${config.name}: pagination action is valid: ${pagination.action}`);
    }
  } catch (err) {
    console.log(`  [FAIL] ${config.name} extraction error: ${(err as Error).message.slice(0, 200)}`);
    failed += 2;
  }
}

// ---- Run ----

console.log('MAANG Careers Page E2E Test');
console.log(`Model: ${SMALL_MODEL} | API: Groq (JSON mode)`);
console.log('-'.repeat(60));

for (const page of MAANG_PAGES) {
  try {
    await testPage(page);
  } catch (err) {
    console.log(`\n  [CRASH] ${page.name}: ${(err as Error).message}`);
    failed++;
  }
}

console.log('\n' + '='.repeat(60));
console.log(`RESULTS: ${passed} passed, ${failed} failed`);
console.log('='.repeat(60));
process.exit(failed > 0 ? 1 : 0);
