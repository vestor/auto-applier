import type { Company, Job, ScrapingSelectors, ParsedResume } from '@/shared/types';
import { fetchJobsForCompany } from '@/core/companies';
import { buildSearchProfile, type SearchProfile } from '@/core/searchProfile';

const TAB_STAGGER_MS = 1500;

// ============================================================
// TAB-INJECTED FUNCTIONS — must be fully self-contained
// (no imports, no external references, no closures)
// ============================================================

/**
 * Scrapes jobs using company-specific CSS selectors.
 * Used by "Find from Selected Companies" flow.
 */
function scrapePageForJobs(args: {
  companyName: string;
  selectors: ScrapingSelectors;
  pagination: string;
  jobUrlPrefix?: string;
  waitForSelector: string;
}): Promise<{ jobs: Job[]; debug: string[] }> {
  const { companyName, selectors, pagination, jobUrlPrefix, waitForSelector } = args;
  const debug: string[] = [];

  function getText(el: Element | null): string {
    if (!el) return '';
    return (el.textContent ?? '').replace(/\s+/g, ' ').trim();
  }

  function getHref(el: Element | null): string {
    if (!el) return '';
    if (el instanceof HTMLAnchorElement && el.href) return el.href;
    const href = el.getAttribute('href') ?? '';
    if (!href) return '';
    if (href.startsWith('http')) return href;
    if (jobUrlPrefix && href.startsWith('/')) return jobUrlPrefix + href;
    try { return new URL(href, window.location.origin).href; } catch { return href; }
  }

  function sleep(ms: number): Promise<void> {
    return new Promise(r => setTimeout(r, ms));
  }

  function waitFor(selector: string, timeout = 10000): Promise<void> {
    return new Promise((resolve, reject) => {
      if (document.querySelector(selector)) { resolve(); return; }
      const obs = new MutationObserver(() => {
        if (document.querySelector(selector)) { obs.disconnect(); resolve(); }
      });
      obs.observe(document.body, { childList: true, subtree: true });
      setTimeout(() => { obs.disconnect(); reject(new Error(`Timeout waiting for "${selector}"`)); }, timeout);
    });
  }

  async function loadMore(maxRounds = 10): Promise<void> {
    for (let i = 0; i < maxRounds; i++) {
      const before = document.querySelectorAll(selectors.card).length;
      debug.push(`loadMore[${i}]: cards before=${before}, pagination=${pagination}`);

      if (pagination === 'load-more') {
        const btn = document.querySelector<HTMLElement>(
          'button[class*="load-more"], button[class*="show-more"], ' +
          'button[class*="Load"], button[class*="Show"], ' +
          'a[class*="load-more"], button[aria-label*="more"], ' +
          '[data-testid*="load-more"], .pagination-next, button[class*="more"]'
        );
        debug.push(`loadMore[${i}]: load-more btn found=${!!btn}`);
        if (btn) { btn.click(); await sleep(2000); }
        else break;
      } else if (pagination === 'infinite-scroll') {
        window.scrollTo(0, document.body.scrollHeight);
        debug.push(`loadMore[${i}]: scrolled to bottom, height=${document.body.scrollHeight}`);
        await sleep(2000);
      } else {
        break;
      }

      const after = document.querySelectorAll(selectors.card).length;
      debug.push(`loadMore[${i}]: cards after=${after}`);
      if (after === before) break;
    }
  }

  function scrapeCards(): Job[] {
    const cards = document.querySelectorAll(selectors.card);
    debug.push(`scrapeCards: selector="${selectors.card}", found ${cards.length} cards`);
    const jobs: Job[] = [];
    const seen = new Set<string>();

    cards.forEach((card, i) => {
      const titleEl = card.querySelector(selectors.title) ?? card;
      const locationEl = card.querySelector(selectors.location);
      const linkEl = card.querySelector(selectors.link) ?? card.querySelector('a');

      const title = getText(titleEl);
      const url = getHref(linkEl);
      if (i < 3) debug.push(`scrapeCards[${i}]: title="${title.slice(0, 50)}", url="${url.slice(0, 80)}"`);
      if (!title || title.length < 3 || !url || seen.has(url)) return;
      if (/sign.?in|log.?in|apply.?now|learn.?more|view.?all/i.test(title)) return;
      seen.add(url);

      jobs.push({
        id: `${companyName.toLowerCase().replace(/\s+/g, '-')}-${i}-${Date.now()}`,
        title,
        company: companyName,
        location: getText(locationEl) || 'Not specified',
        description: '',
        url,
        atsType: 'custom' as const,
      });
    });
    debug.push(`scrapeCards: extracted ${jobs.length} jobs`);
    return jobs;
  }

  function heuristicScrape(): Job[] {
    const JOB_HREF_PATTERNS = [
      'a[href*="/job/"]', 'a[href*="/jobs/"]', 'a[href*="/position"]',
      'a[href*="/details/"]', 'a[href*="/career"]', 'a[href*="/opening"]',
      'a[href*="/posting"]', 'a[href*="/role/"]', 'a[href*="/listing/"]',
      'a[href*="/requisition"]', 'a[href*="/vacancy"]',
    ];
    const links = document.querySelectorAll<HTMLAnchorElement>(JOB_HREF_PATTERNS.join(', '));
    debug.push(`heuristicScrape: ${links.length} links matching job href patterns`);
    const jobs: Job[] = [];
    const seen = new Set<string>();

    const LOCATION_RE = /remote|hybrid|united states|san francisco|new york|seattle|austin|london|mountain view|menlo park|sunnyvale|cupertino|redmond|chicago|boston|denver|atlanta|los angeles|bangalore|hyderabad|toronto|vancouver|berlin|dublin|singapore|tokyo/i;

    links.forEach((link, i) => {
      const title = getText(link);
      const url = link.href;
      if (!title || title.length < 5 || title.length > 200 || seen.has(url)) return;
      if (/sign.?in|log.?in|apply|learn.?more|view.?all|privacy|cookie/i.test(title)) return;
      seen.add(url);

      const parent = link.closest('li, tr, div, [role="listitem"]');
      let location = '';
      if (parent) {
        for (const span of parent.querySelectorAll('span, p, small, td')) {
          if (span === link || link.contains(span)) continue;
          const t = getText(span);
          if (t && t.length < 100 && LOCATION_RE.test(t)) { location = t; break; }
        }
      }

      jobs.push({
        id: `${companyName.toLowerCase().replace(/\s+/g, '-')}-h${i}-${Date.now()}`,
        title, company: companyName, location: location || 'Not specified',
        description: '', url, atsType: 'custom' as const,
      });
    });
    debug.push(`heuristicScrape: extracted ${jobs.length} jobs`);
    return jobs;
  }

  return (async () => {
    debug.push(`start: url=${window.location.href}, waitFor="${waitForSelector}"`);
    try {
      await waitFor(waitForSelector, 10000);
      debug.push(`waitFor: found "${waitForSelector}"`);
    } catch {
      debug.push(`waitFor: timeout for "${waitForSelector}", trying heuristic`);
      const fallback = heuristicScrape();
      if (fallback.length > 0) return { jobs: fallback, debug };
      throw new Error(`No job listings found on ${companyName} careers page`);
    }
    await sleep(1000);
    if (pagination !== 'none') await loadMore();
    let jobs = scrapeCards();
    if (jobs.length === 0) {
      debug.push(`scrapeCards returned 0, trying heuristicScrape`);
      jobs = heuristicScrape();
    }
    debug.push(`final: ${jobs.length} jobs`);
    return { jobs, debug };
  })();
}

/**
 * Extracts all candidate job links from the DOM using URL patterns
 * and context scoring. Returns real URLs only — no hallucination possible.
 */
function extractJobLinksFromDOM(args: { hostname: string }): {
  candidates: Array<{ title: string; url: string; location: string; score: number }>;
  debug: string[];
} {
  const currentHost = args.hostname;
  const debug: string[] = [];

  // --- Job URL path patterns (strong positive signal) ---
  const JOB_PATH_RE: RegExp[] = [
    /\/jobs?\/[^/?#]+/i,
    /\/positions?\/[^/?#]+/i,
    /\/openings?\/[^/?#]+/i,
    /\/details\/[^/?#]+/i,
    /\/careers?\/job/i,
    /\/vacancies?\/[^/?#]+/i,
    /\/posting[s]?\/[^/?#]+/i,
    /\/requisition/i,
    /\/role\/[^/?#]+/i,
    /\/listing\/[^/?#]+/i,
    /\/opportunity\/[^/?#]+/i,
  ];

  // --- Hard exclude URL patterns ---
  const EXCLUDE_PATH_RE: RegExp[] = [
    /sign.?in|log.?in|register|auth\b|sso\b/i,
    /\/about\/?$|\/benefits\/?$|\/culture\/?$|\/life.?at|\/diversity\/?$|\/inclusion\/?$|\/values\/?$/i,
    /\/privacy|\/terms|\/cookie|\/legal|\/compliance|\/accessibility/i,
    /\/blog\b|\/news\b|\/press\b|\/media\b|\/events\b|\/stories\b/i,
    /\/contact\b|\/help\b|\/support\b|\/faq\b/i,
    /\.(css|js|png|jpg|jpeg|svg|pdf|ico|woff2?|gif|mp4|zip)(\?|$)/i,
    /\/search\/?$|\/filter\/?$|\/category\/?$/i,
    /\/teams?\/?$/i,
    /\/home\/?$/i,
  ];

  // --- Link text to hard exclude ---
  const EXCLUDE_TEXT_RE: RegExp[] = [
    /^(sign.?in|log.?in|register|create.?account)$/i,
    /^(apply.?now|apply|learn.?more|view.?all|see.?all|read.?more)$/i,
    /^(back|home|about.?us|benefits|privacy|contact|help|support)$/i,
    /^(search|filter|reset|clear|close|cancel|dismiss|menu|skip)$/i,
    /^(next|previous|prev|first|last|›|‹|»|«|>|<|\.\.\.)$/i,
    /^(\d{1,3})$/,
    /^(cookie|accept|reject|manage|subscribe|share|save|bookmark).*$/i,
  ];

  // --- Job title role keywords ---
  const ROLE_KEYWORDS_RE = /\b(engineer|developer|manager|designer|analyst|architect|scientist|director|lead|specialist|coordinator|intern|associate|consultant|administrator|technician|strategist|recruiter|accountant|writer|editor|producer|planner|advisor|officer|representative|operator|supervisor|devops|sre|qa|frontend|backend|fullstack|full.?stack|data|product|program|project|security|cloud|mobile|platform|infrastructure|machine.?learning|ml|ai|marketing|sales|finance|hr|human.?resources|operations|legal|compliance)\b/i;

  // --- Location text pattern ---
  const LOCATION_RE = /\b(remote|hybrid|on.?site|united states|usa|u\.s\.|canada|uk|united kingdom|india|germany|japan|australia|france|singapore|ireland|netherlands|brazil|israel|south korea|san francisco|new york|seattle|austin|london|mountain view|menlo park|sunnyvale|cupertino|redmond|arlington|chicago|boston|denver|atlanta|portland|los angeles|bangalore|hyderabad|toronto|vancouver|berlin|dublin|tokyo|sydney|paris|amsterdam|tel aviv|sao paulo|washington|houston|dallas|philadelphia|miami|phoenix|detroit|minneapolis|raleigh|pittsburgh|salt lake|boulder|san diego|san jose|palo alto|bellevue|kirkland|irvine|stamford|manhattan|brooklyn|jersey city)\b/i;

  // --- Known job board hostnames ---
  const JOB_BOARD_RE = /greenhouse\.io|lever\.co|ashbyhq\.com|myworkdayjobs\.com|smartrecruiters\.com|icims\.com|jobvite\.com|ultipro\.com|taleo|workable\.com|breezy\.hr|recruitee\.com|jazz\.co|bamboohr\.com|wd[0-9]+\.myworkday/i;

  function getText(el: Element): string {
    return (el.textContent ?? '').replace(/\s+/g, ' ').trim();
  }

  const allLinks = document.querySelectorAll<HTMLAnchorElement>('a[href]');
  debug.push(`DOM: ${allLinks.length} total <a> elements on page`);
  debug.push(`DOM: url=${window.location.href}, hostname=${currentHost}`);
  debug.push(`DOM: body.scrollHeight=${document.body.scrollHeight}, innerText.length=${document.body.innerText.length}`);

  const candidates: Array<{ title: string; url: string; location: string; score: number }> = [];
  const seen = new Set<string>();
  let skippedBasic = 0;
  let skippedText = 0;
  let skippedPath = 0;
  let skippedScore = 0;

  for (const el of allLinks) {
    const url = el.href;
    const text = getText(el);

    // --- Basic filters ---
    if (!url || !text || text.length < 3 || text.length > 200) { skippedBasic++; continue; }
    if (url.startsWith('javascript:') || url.startsWith('#') || url.startsWith('mailto:') || url.startsWith('tel:')) { skippedBasic++; continue; }

    // Normalize for dedup
    const norm = url.replace(/#.*$/, '').replace(/\/$/, '');
    if (seen.has(norm)) continue;
    seen.add(norm);

    // Hard exclude by text
    if (EXCLUDE_TEXT_RE.some(p => p.test(text))) { skippedText++; continue; }

    let urlObj: URL;
    try { urlObj = new URL(url); } catch { continue; }
    const path = urlObj.pathname;

    // Hard exclude by URL path
    if (EXCLUDE_PATH_RE.some(p => p.test(path))) { skippedPath++; continue; }

    // --- Scoring ---
    let score = 0;
    const reasons: string[] = [];

    // URL pattern match (+3)
    if (JOB_PATH_RE.some(p => p.test(path))) { score += 3; reasons.push('url-pattern+3'); }

    // Numeric ID in path (+2)
    if (/\/\d{4,}/.test(path)) { score += 2; reasons.push('numeric-id+2'); }

    // UUID in path (+1)
    if (/[0-9a-f]{8}-[0-9a-f]{4}-/i.test(path)) { score += 1; reasons.push('uuid+1'); }

    // Known job board hostname (+2)
    if (JOB_BOARD_RE.test(urlObj.hostname)) { score += 2; reasons.push('job-board+2'); }

    // Same hostname (+1) / different non-board hostname (-2)
    if (urlObj.hostname === currentHost) {
      score += 1; reasons.push('same-host+1');
    } else if (!JOB_BOARD_RE.test(urlObj.hostname)) {
      score -= 2; reasons.push('diff-host-2');
    }

    // Text contains role keyword (+2)
    if (ROLE_KEYWORDS_RE.test(text)) { score += 2; reasons.push('role-keyword+2'); }

    // Reasonable word count for job title (+1)
    const wc = text.split(/\s+/).length;
    if (wc >= 2 && wc <= 15) { score += 1; reasons.push('wordcount+1'); }
    if (wc === 1 && !ROLE_KEYWORDS_RE.test(text)) { score -= 1; reasons.push('single-word-1'); }

    // Parent is a list/card container (+1)
    const parent = el.closest(
      'li, tr, [role="listitem"], [class*="card"], [class*="job"], ' +
      '[class*="result"], [class*="posting"], [class*="opening"], ' +
      '[class*="position"], [class*="listing"], [class*="vacancy"], ' +
      '[class*="tile"], [data-job-id]'
    );
    if (parent) { score += 1; reasons.push('card-parent+1'); }

    // Nearby location text (+1)
    let location = '';
    const ctx = parent ?? el.parentElement;
    if (ctx) {
      for (const child of ctx.querySelectorAll('span, p, div, td, small, li')) {
        if (child === el || el.contains(child) || child.contains(el)) continue;
        const t = getText(child);
        if (t && t.length > 2 && t.length < 100 && LOCATION_RE.test(t)) {
          location = t;
          score += 1;
          reasons.push('location+1');
          break;
        }
      }
    }

    // Log near-miss and accepted candidates
    if (score >= 2 && score < 3) {
      debug.push(`NEAR-MISS [${score}] "${text.slice(0, 60)}" → ${url.slice(0, 80)} (${reasons.join(', ')})`);
    }

    // Minimum threshold
    if (score >= 3) {
      candidates.push({ title: text, url, location, score });
      if (candidates.length <= 10) {
        debug.push(`ACCEPTED [${score}] "${text.slice(0, 60)}" → ${url.slice(0, 80)} (${reasons.join(', ')})`);
      }
    } else {
      skippedScore++;
    }
  }

  debug.push(`filter stats: ${allLinks.length} total → ${seen.size} unique → skipped: basic=${skippedBasic}, text=${skippedText}, path=${skippedPath}, lowScore=${skippedScore} → ${candidates.length} candidates`);

  // Also log a sample of ALL unique links for debugging
  const allUnique: string[] = [];
  const seenDebug = new Set<string>();
  for (const el of allLinks) {
    const url = el.href;
    const text = getText(el);
    if (!url || !text || seenDebug.has(url)) continue;
    seenDebug.add(url);
    allUnique.push(`"${text.slice(0, 40)}" → ${url.slice(0, 80)}`);
  }
  debug.push(`ALL links sample (first 20 of ${allUnique.length}): ${allUnique.slice(0, 20).join(' | ')}`);

  return {
    candidates: candidates.sort((a, b) => b.score - a.score),
    debug,
  };
}

/**
 * Heuristic pagination detector — no LLM needed.
 * Returns how to load the next page.
 */
function detectPaginationDOM(): {
  action: 'click' | 'scroll' | 'none';
  selector: string | null;
  info: string;
  debug: string[];
} {
  const debug: string[] = [];

  function isVisible(el: HTMLElement): boolean {
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function buildSel(el: Element): string {
    if (el.id) return `#${CSS.escape(el.id)}`;
    const tid = el.getAttribute('data-testid');
    if (tid) return `[data-testid="${CSS.escape(tid)}"]`;
    const al = el.getAttribute('aria-label');
    if (al) return `[aria-label="${CSS.escape(al)}"]`;
    const nm = el.getAttribute('name');
    if (nm) return `${el.tagName.toLowerCase()}[name="${CSS.escape(nm)}"]`;
    const cls = Array.from(el.classList).slice(0, 3).map(c => `.${CSS.escape(c)}`).join('');
    return `${el.tagName.toLowerCase()}${cls}`;
  }

  debug.push(`page: url=${window.location.href}`);
  debug.push(`page: scrollHeight=${document.body.scrollHeight}, clientHeight=${document.documentElement.clientHeight}`);
  debug.push(`page: total <a>=${document.querySelectorAll('a[href]').length}, total <button>=${document.querySelectorAll('button').length}`);

  // 1. aria/rel based (most reliable)
  const relNextSel = 'a[rel="next"], a[aria-label*="next" i], button[aria-label*="next" i], a[aria-label*="Next"], button[aria-label*="Next"]';
  const relNextAll = document.querySelectorAll<HTMLElement>(relNextSel);
  debug.push(`[1] aria/rel: found ${relNextAll.length} elements matching`);
  for (const el of relNextAll) {
    const vis = isVisible(el);
    debug.push(`[1]   tag=${el.tagName} text="${(el.textContent ?? '').trim().slice(0, 50)}" visible=${vis} class="${el.className.slice(0, 60)}"`);
    if (vis) {
      return { action: 'click', selector: buildSel(el), info: 'aria/rel next', debug };
    }
  }

  // 2. Class-based load-more / show-more buttons
  const moreSelectors = [
    '[class*="load-more"]', '[class*="show-more"]', '[class*="view-more"]',
    '[class*="loadMore"]', '[class*="showMore"]', '[class*="viewMore"]',
    '[data-testid*="load-more"]', '[data-testid*="show-more"]',
    '[class*="LoadMore"]', '[class*="ShowMore"]', '[class*="ViewMore"]',
  ];
  for (const sel of moreSelectors) {
    const els = document.querySelectorAll<HTMLElement>(sel);
    for (const el of els) {
      const vis = isVisible(el);
      if (els.length > 0) debug.push(`[2] "${sel}": found ${els.length}, text="${(el.textContent ?? '').trim().slice(0, 50)}" visible=${vis}`);
      if (vis) {
        return { action: 'click', selector: buildSel(el), info: `class: ${sel}`, debug };
      }
    }
  }
  debug.push(`[2] no class-based load-more/show-more found`);

  // 3. Text-based button/link detection — scan ALL buttons and links
  const allClickables = document.querySelectorAll<HTMLElement>(
    'button, a, [role="button"], [class*="pagination"] *, [class*="pager"] *, [role="navigation"] *'
  );
  debug.push(`[3] scanning ${allClickables.length} clickable elements for pagination text`);

  const NEXT_TEXTS = new Set([
    'next', 'next page', '>', '›', '»', 'load more',
    'show more', 'view more', 'see more jobs', 'more jobs',
    'load more jobs', 'show more jobs', 'view more jobs', 'see more results',
    'load more results', 'show all', 'view all jobs', 'see all jobs',
    'next >', 'next ›', 'next »',
  ]);

  // Also match partial text
  const NEXT_PARTIAL_RE = /^(load|show|view|see)\s+(more|all)/i;

  const matchedTexts: string[] = [];
  for (const btn of allClickables) {
    const rawText = (btn.textContent ?? '').trim();
    const text = rawText.toLowerCase();
    const vis = isVisible(btn);

    if (NEXT_TEXTS.has(text) || NEXT_PARTIAL_RE.test(text)) {
      matchedTexts.push(`"${rawText.slice(0, 40)}" visible=${vis} tag=${btn.tagName} class="${btn.className.slice(0, 50)}"`);
      if (vis) {
        debug.push(`[3] MATCH: "${rawText}" visible=true`);
        debug.push(`[3] all matches so far: ${matchedTexts.join('; ')}`);
        return { action: 'click', selector: buildSel(btn), info: `text: "${rawText}"`, debug };
      }
    }
  }
  debug.push(`[3] text matches found: ${matchedTexts.length}: ${matchedTexts.join('; ') || 'none'}`);

  // 4. Numbered pagination — find next page number
  const paginationContainers = document.querySelectorAll<HTMLElement>(
    '[class*="pagination"], [class*="pager"], [role="navigation"], nav'
  );
  debug.push(`[4] pagination containers: ${paginationContainers.length}`);

  for (const container of paginationContainers) {
    const links = container.querySelectorAll<HTMLElement>('a, button');
    debug.push(`[4] container "${container.tagName}.${Array.from(container.classList).slice(0, 2).join('.')}" has ${links.length} links`);

    const activePage = container.querySelector('[class*="active"], [aria-current="page"], [class*="current"]');
    const currentNum = activePage ? parseInt(activePage.textContent ?? '0', 10) : 0;
    debug.push(`[4] activePage="${activePage?.textContent?.trim()}" currentNum=${currentNum}`);

    if (currentNum > 0) {
      for (const link of links) {
        const num = parseInt(link.textContent ?? '', 10);
        if (num === currentNum + 1 && isVisible(link)) {
          debug.push(`[4] found next page button: ${num}`);
          return { action: 'click', selector: buildSel(link), info: `page ${num}`, debug };
        }
      }
    }
  }

  // 5. "Showing X of Y" or "X results" text → infinite scroll
  const bodyText = document.body.innerText.slice(0, 5000);
  const showingPatterns = [
    /showing\s+\d+\s*(-|to|–)\s*\d+\s*of\s*(\d+)/i,
    /(\d+)\s*-\s*(\d+)\s*of\s*(\d+)/i,
    /page\s+(\d+)\s*of\s*(\d+)/i,
    /(\d+)\s*results?\s*found/i,
    /displaying\s+\d+\s*(-|to|–)\s*\d+/i,
  ];
  for (const pattern of showingPatterns) {
    const match = bodyText.match(pattern);
    if (match) {
      debug.push(`[5] text match: "${match[0]}"`);
      // Check if there are actually more to load
      return { action: 'scroll', selector: null, info: `text: "${match[0]}"`, debug };
    }
  }
  debug.push(`[5] no "showing X of Y" text found`);

  // 6. Dump ALL visible buttons for debugging
  const allBtns = document.querySelectorAll<HTMLElement>('button, a[role="button"], [role="button"]');
  const btnDump: string[] = [];
  for (const btn of allBtns) {
    const text = (btn.textContent ?? '').trim();
    if (text && text.length < 80 && isVisible(btn)) {
      btnDump.push(`"${text.slice(0, 50)}" (${btn.tagName}.${Array.from(btn.classList).slice(0, 2).join('.')})`);
    }
  }
  debug.push(`[6] ALL visible buttons (${btnDump.length}): ${btnDump.slice(0, 30).join(' | ')}`);

  // 7. Check for scrollable containers — scan ALL elements
  const scrollableInfo: string[] = [];
  const allEls = document.querySelectorAll<HTMLElement>('*');
  for (const el of allEls) {
    if (el.scrollHeight > el.clientHeight + 200 && el.clientHeight > 100) {
      const style = window.getComputedStyle(el);
      const overflow = style.overflowY;
      if (overflow !== 'visible' && overflow !== '') {
        scrollableInfo.push(
          `${el.tagName}.${Array.from(el.classList).slice(0, 2).join('.')} ` +
          `scrollH=${el.scrollHeight} clientH=${el.clientHeight} ` +
          `overflow=${overflow} scrollTop=${el.scrollTop}`
        );
      }
    }
  }
  debug.push(`[7] scrollable containers (${scrollableInfo.length}): ${scrollableInfo.slice(0, 10).join(' | ') || 'none'}`);

  // If we found scrollable containers AND the page has enough content, suggest scroll
  if (scrollableInfo.length > 0) {
    return { action: 'scroll', selector: null, info: `scrollable container: ${scrollableInfo[0]}`, debug };
  }

  // 8. Final check: if page is taller than viewport, try scrolling anyway
  const viewportH = document.documentElement.clientHeight;
  const pageH = document.body.scrollHeight;
  if (pageH > viewportH * 2) {
    debug.push(`[8] page is ${pageH}px tall (${Math.round(pageH / viewportH)}x viewport), suggesting scroll`);
    return { action: 'scroll', selector: null, info: `tall page: ${pageH}px`, debug };
  }

  debug.push(`[8] page: ${pageH}px tall, viewport: ${viewportH}px, no pagination detected`);
  return { action: 'none', selector: null, info: 'no pagination detected', debug };
}

/**
 * Heuristic search box detector — finds search input without LLM.
 */
function detectSearchBoxDOM(): {
  found: boolean;
  inputSelector: string | null;
  submitSelector: string | null;
  debug: string[];
} {
  const debug: string[] = [];

  function isVisible(el: HTMLElement): boolean {
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function buildSel(el: Element): string {
    if (el.id) return `#${CSS.escape(el.id)}`;
    const tid = el.getAttribute('data-testid');
    if (tid) return `[data-testid="${CSS.escape(tid)}"]`;
    const al = el.getAttribute('aria-label');
    if (al) return `[aria-label="${CSS.escape(al)}"]`;
    const nm = el.getAttribute('name');
    if (nm) return `${el.tagName.toLowerCase()}[name="${CSS.escape(nm)}"]`;
    const cls = Array.from(el.classList).slice(0, 3).map(c => `.${CSS.escape(c)}`).join('');
    return `${el.tagName.toLowerCase()}${cls}`;
  }

  function findSubmit(input: HTMLElement): string | null {
    const form = input.closest('form');
    if (form) {
      const btn = form.querySelector<HTMLElement>('button[type="submit"], input[type="submit"], button:not([type])');
      if (btn) return buildSel(btn);
    }
    const parent = input.parentElement;
    if (parent) {
      const btn = parent.querySelector<HTMLElement>('button, [role="button"], [class*="search"] button');
      if (btn && btn !== input) return buildSel(btn);
    }
    return null;
  }

  const SEARCH_RE = /search|keyword|job|find|query|position|title|role|what/i;

  // 1. input[type="search"]
  const searchInputs = document.querySelectorAll<HTMLInputElement>('input[type="search"]');
  debug.push(`[search] type="search" inputs: ${searchInputs.length}`);
  for (const input of searchInputs) {
    const vis = isVisible(input);
    debug.push(`[search]   placeholder="${input.placeholder}" id="${input.id}" visible=${vis}`);
    if (!vis) continue;
    const sel = buildSel(input);
    const submit = findSubmit(input);
    debug.push(`[search] FOUND: selector=${sel}, submit=${submit}`);
    return { found: true, inputSelector: sel, submitSelector: submit, debug };
  }

  // 2. Text inputs with search-related attributes
  const textInputs = document.querySelectorAll<HTMLInputElement>('input[type="text"], input:not([type]), textarea');
  debug.push(`[search] text inputs: ${textInputs.length}`);
  for (const input of textInputs) {
    const vis = isVisible(input);
    const type = input.type || '';
    if (['hidden', 'checkbox', 'radio', 'file', 'submit', 'button', 'password', 'email'].includes(type)) continue;

    const placeholder = input.placeholder || '';
    const name = input.name || '';
    const id = input.id || '';
    const ariaLabel = input.getAttribute('aria-label') || '';

    const isSearch = SEARCH_RE.test(placeholder) || SEARCH_RE.test(name) || SEARCH_RE.test(id) ||
        SEARCH_RE.test(ariaLabel) || name === 'q' || name === 'k';

    if (vis || isSearch) {
      debug.push(`[search]   placeholder="${placeholder}" name="${name}" id="${id}" aria="${ariaLabel}" visible=${vis} isSearch=${isSearch}`);
    }

    if (isSearch && vis) {
      const sel = buildSel(input);
      const submit = findSubmit(input);
      debug.push(`[search] FOUND: selector=${sel}, submit=${submit}`);
      return { found: true, inputSelector: sel, submitSelector: submit, debug };
    }
  }

  debug.push(`[search] no search box found`);
  return { found: false, inputSelector: null, submitSelector: null, debug };
}

/**
 * Performs search in a search box — runs inside the tab.
 */
function performSearch(args: { inputSelector: string; submitSelector: string | null; query: string }): Promise<{ ok: boolean; debug: string[] }> {
  return (async () => {
    const debug: string[] = [];
    const input = document.querySelector<HTMLInputElement>(args.inputSelector);
    debug.push(`input: selector="${args.inputSelector}", found=${!!input}`);
    if (!input) return { ok: false, debug };

    input.focus();
    input.value = '';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.value = args.query;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    debug.push(`typed: "${args.query}"`);

    await new Promise(r => setTimeout(r, 300));

    if (args.submitSelector) {
      const btn = document.querySelector<HTMLElement>(args.submitSelector);
      debug.push(`submit: selector="${args.submitSelector}", found=${!!btn}`);
      if (btn) { btn.click(); debug.push(`submit: clicked button`); }
      else {
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true }));
        debug.push(`submit: pressed Enter (button not found)`);
      }
    } else {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true }));
      const submitted = input.form ? (input.form.submit(), true) : false;
      debug.push(`submit: Enter + form.submit=${submitted}`);
    }

    const beforeLinks = document.querySelectorAll('a[href]').length;
    await new Promise(r => setTimeout(r, 3000));
    const afterLinks = document.querySelectorAll('a[href]').length;
    debug.push(`after search wait: links ${beforeLinks} → ${afterLinks}`);

    return { ok: true, debug };
  })();
}

/**
 * Performs click or scroll pagination — runs inside the tab.
 */
function performPaginationClick(args: { action: string; selector?: string }): Promise<{ success: boolean; debug: string[] }> {
  return (async () => {
    const debug: string[] = [];
    const beforeCount = document.querySelectorAll('a[href]').length;
    const beforeHeight = document.body.scrollHeight;
    const beforeText = document.body.innerText.length;
    debug.push(`before: links=${beforeCount}, scrollHeight=${beforeHeight}, textLen=${beforeText}`);

    function isVisible(el: HTMLElement): boolean {
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false;
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    }

    if (args.action === 'click' && args.selector) {
      let el = document.querySelector<HTMLElement>(args.selector);
      debug.push(`click: selector="${args.selector}", found=${!!el}, visible=${el ? isVisible(el) : false}`);

      // Fallback: try common next/more buttons by text
      if (!el || !isVisible(el)) {
        const btns = document.querySelectorAll<HTMLElement>(
          'button, a, [role="button"], [class*="next"], [class*="more"], [class*="pagination"] a'
        );
        debug.push(`click fallback: scanning ${btns.length} elements`);
        for (const btn of btns) {
          const text = (btn.textContent ?? '').toLowerCase().trim();
          if ((text === 'next' || text.includes('load more') || text.includes('show more') ||
               text.includes('view more') || text === '>' || text === '›' || text === '»') && isVisible(btn)) {
            el = btn;
            debug.push(`click fallback: matched "${text}" tag=${btn.tagName}`);
            break;
          }
        }
      }
      if (!el) {
        debug.push(`click: no element found to click`);
        return { success: false, debug };
      }

      debug.push(`click: clicking ${el.tagName} "${(el.textContent ?? '').trim().slice(0, 50)}" class="${el.className.slice(0, 80)}"`);
      el.scrollIntoView({ block: 'center' });
      await new Promise(r => setTimeout(r, 300));
      el.click();
      // Also try dispatching mousedown/mouseup for React apps
      el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
      await new Promise(r => setTimeout(r, 3000));

    } else if (args.action === 'scroll') {
      debug.push(`scroll: starting 5-round scroll loop`);

      // Find ALL scrollable containers
      const scrollContainers: HTMLElement[] = [];
      const allEls = document.querySelectorAll<HTMLElement>('*');
      for (const c of allEls) {
        if (c.scrollHeight > c.clientHeight + 100 && c.clientHeight > 50) {
          const style = window.getComputedStyle(c);
          if (style.overflowY !== 'visible' && style.overflowY !== '') {
            scrollContainers.push(c);
          }
        }
      }
      debug.push(`scroll: found ${scrollContainers.length} scrollable containers`);
      for (const c of scrollContainers.slice(0, 5)) {
        debug.push(`scroll: container ${c.tagName}.${Array.from(c.classList).slice(0, 3).join('.')} scrollH=${c.scrollHeight} clientH=${c.clientHeight} overflow=${window.getComputedStyle(c).overflowY}`);
      }

      for (let i = 0; i < 5; i++) {
        // Scroll main window
        window.scrollTo(0, document.body.scrollHeight);
        window.dispatchEvent(new Event('scroll'));

        // Scroll all scrollable containers
        let scrolledAny = false;
        for (const c of scrollContainers) {
          const beforeScroll = c.scrollTop;
          c.scrollTop = c.scrollHeight;
          c.dispatchEvent(new Event('scroll', { bubbles: true }));
          if (c.scrollTop !== beforeScroll) {
            scrolledAny = true;
            debug.push(`scroll[${i}]: ${c.tagName}.${Array.from(c.classList).slice(0, 2).join('.')} scrollTop: ${beforeScroll} → ${c.scrollTop}`);
          }
        }

        debug.push(`scroll[${i}]: scrolled window + ${scrolledAny ? 'containers' : 'no containers'}, waiting 2s...`);
        await new Promise(r => setTimeout(r, 2000));

        const nowLinks = document.querySelectorAll('a[href]').length;
        const nowHeight = document.body.scrollHeight;
        debug.push(`scroll[${i}]: after wait: links=${nowLinks} (was ${beforeCount}), height=${nowHeight} (was ${beforeHeight})`);

        if (nowLinks > beforeCount) {
          debug.push(`scroll[${i}]: new links detected! stopping`);
          break;
        }
        if (nowHeight > beforeHeight + 200) {
          debug.push(`scroll[${i}]: page grew! stopping`);
          break;
        }
      }
    } else {
      debug.push(`unknown action: "${args.action}"`);
      return { success: false, debug };
    }

    const afterCount = document.querySelectorAll('a[href]').length;
    const afterHeight = document.body.scrollHeight;
    const afterText = document.body.innerText.length;
    const linkDelta = afterCount - beforeCount;
    const heightDelta = afterHeight - beforeHeight;
    const textDelta = afterText - beforeText;
    debug.push(`after: links=${afterCount} (${linkDelta > 0 ? '+' : ''}${linkDelta}), height=${afterHeight} (${heightDelta > 0 ? '+' : ''}${heightDelta}), text=${afterText} (${textDelta > 0 ? '+' : ''}${textDelta})`);

    const success = linkDelta > 0 || heightDelta > 200 || textDelta > 100;
    debug.push(`success=${success}`);
    return { success, debug };
  })();
}

// ============================================================
// HELPER FUNCTIONS
// ============================================================

function buildNextPageUrl(baseUrl: string, pageIndex: number): string {
  const url = new URL(baseUrl);
  const params = url.searchParams;

  if (params.has('offset') || url.hostname.includes('amazon')) {
    const limit = parseInt(params.get('result_limit') || '10', 10);
    params.set('offset', String(pageIndex * limit));
    if (!params.has('result_limit')) params.set('result_limit', '10');
  } else if (params.has('pg')) {
    params.set('pg', String(pageIndex + 1));
  } else if (params.has('page')) {
    params.set('page', String(pageIndex + 1));
  } else if (params.has('pagesize')) {
    const size = parseInt(params.get('pagesize') || '20', 10);
    params.set('from', String(pageIndex * size));
  } else {
    params.set('page', String(pageIndex + 1));
  }

  return url.toString();
}

function waitForTabLoad(tabId: number, timeout = 15000): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      chrome.tabs.onUpdated.removeListener(listener);
      resolve();
    }, timeout);

    function listener(id: number, changeInfo: chrome.tabs.TabChangeInfo) {
      if (id === tabId && changeInfo.status === 'complete') {
        chrome.tabs.onUpdated.removeListener(listener);
        clearTimeout(timer);
        resolve();
      }
    }
    chrome.tabs.onUpdated.addListener(listener);
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise(r => setTimeout(r, ms));
}

// ============================================================
// MAIN ORCHESTRATION
// ============================================================

/**
 * "Find from Selected Companies" — uses company-specific selectors + page-param pagination.
 */
async function scrapeCompany(company: Company, profile?: SearchProfile): Promise<Job[]> {
  const queries = profile?.searchQueries ?? ['software engineer'];
  const allJobs: Job[] = [];
  const seenUrls = new Set<string>();

  const tab = await chrome.tabs.create({ url: 'about:blank', active: false });
  if (!tab.id) throw new Error(`Failed to create tab for ${company.name}`);
  const tabId = tab.id;
  console.log(`[Auto Job Applier] scrapeCompany: ${company.name}, tabId=${tabId}, queries=${queries.join(', ')}`);

  try {
    for (const query of queries) {
      let baseUrl = company.searchUrl.replace('{query}', encodeURIComponent(query).replace(/%20/g, '+'));

      if (profile) {
        const url = new URL(baseUrl);
        if (company.name === 'Amazon') {
          url.searchParams.set('industry_experience', profile.experienceParam);
        } else if (company.name === 'Microsoft') {
          const expValue = profile.yearsOfExperience >= 3 ? 'Experienced professionals' : 'University and internships';
          url.searchParams.set('exp', expValue);
        }
        baseUrl = url.toString();
      }

      console.log(`[Auto Job Applier] ${company.name}: searching "${query}" → ${baseUrl}`);

      // page-param: navigate to successive URLs; load-more/infinite-scroll: handled inside scrapePageForJobs
      const MAX_PAGES = company.pagination === 'page-param' ? 10 : 1;

      for (let page = 0; page < MAX_PAGES; page++) {
        const pageUrl = page === 0 ? baseUrl : buildNextPageUrl(baseUrl, page);
        console.log(`[Auto Job Applier] ${company.name} p${page + 1}: navigating to ${pageUrl}`);
        await chrome.tabs.update(tabId, { url: pageUrl });
        await waitForTabLoad(tabId);
        await sleep(3000);

        let results;
        try {
          results = await chrome.scripting.executeScript({
            target: { tabId },
            func: scrapePageForJobs,
            args: [{
              companyName: company.name,
              selectors: company.selectors,
              pagination: company.pagination,
              jobUrlPrefix: company.jobUrlPrefix,
              waitForSelector: company.waitFor,
            }],
          });
        } catch (err) {
          console.error(`[Auto Job Applier] ${company.name} p${page + 1}: executeScript failed: ${(err as Error).message}`);
          if (page === 0 && queries.indexOf(query) === 0) {
            throw new Error(`Script injection failed for ${company.name}: ${(err as Error).message}`);
          }
          break;
        }

        const frame = results?.[0];
        if (!frame || ('error' in frame && frame.error)) {
          console.error(`[Auto Job Applier] ${company.name} p${page + 1}: frame error`, frame);
          break;
        }

        // Handle both old shape (Job[]) and new shape ({ jobs, debug })
        const rawResult = frame.result;
        let pageJobs: Job[];
        if (Array.isArray(rawResult)) {
          pageJobs = rawResult as Job[];
        } else if (rawResult && typeof rawResult === 'object' && 'jobs' in rawResult) {
          const shaped = rawResult as { jobs: Job[]; debug: string[] };
          pageJobs = Array.isArray(shaped.jobs) ? shaped.jobs : [];
          // Log debug from injected function
          if (shaped.debug) {
            for (const line of shaped.debug) {
              console.log(`[Auto Job Applier]   scrape-debug: ${line}`);
            }
          }
        } else {
          pageJobs = [];
        }

        let newCount = 0;
        for (const job of pageJobs) {
          if (!seenUrls.has(job.url)) {
            seenUrls.add(job.url);
            allJobs.push(job);
            newCount++;
          }
        }
        console.log(`[Auto Job Applier] ${company.name} "${query}" p${page + 1}: ${pageJobs.length} scraped, ${newCount} new (${allJobs.length} total)`);
        if (newCount === 0) break;
      }

      if (queries.indexOf(query) < queries.length - 1) await sleep(1500);
    }

    console.log(`[Auto Job Applier] scrapeCompany ${company.name}: done, ${allJobs.length} total jobs`);
    return allJobs;
  } finally {
    try { await chrome.tabs.remove(tabId); } catch { /* tab may be closed */ }
  }
}

/**
 * "Scan This Page" — pure DOM extraction with heuristic pagination.
 * Phase 1: Detect search box (heuristic) → optionally search
 * Phase 2: Extract job links from DOM across pages (no LLM)
 * Phase 3: Return real, deduped job links
 */
export async function scrapeCurrentTab(_llmClient?: import('@/llm/client').LLMClient, _resume?: ParsedResume): Promise<Job[]> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id || !tab.url) throw new Error('No active tab found');

  const tabUrl = new URL(tab.url);
  const hostname = tabUrl.hostname;
  const companyName = hostname
    .replace(/^www\./, '')
    .replace(/^explore\.jobs\./, '')
    .replace(/^jobs\./, '')
    .replace(/^careers\./, '')
    .replace(/\..+$/, '');
  const displayName = companyName.charAt(0).toUpperCase() + companyName.slice(1);
  const tabId = tab.id;

  console.log(`[Auto Job Applier] ========== SCAN THIS PAGE ==========`);
  console.log(`[Auto Job Applier] URL: ${tab.url}`);
  console.log(`[Auto Job Applier] Hostname: ${hostname}, Company: ${displayName}`);
  console.log(`[Auto Job Applier] TabId: ${tabId}`);

  // Helper: safely inject a script into the tab
  async function inject<T>(func: (...a: never[]) => T, args?: unknown[]): Promise<T> {
    let results;
    try {
      results = await chrome.scripting.executeScript({
        target: { tabId },
        func: func as () => T,
        ...(args ? { args } : {}),
      });
    } catch (err) {
      console.error(`[Auto Job Applier] inject failed: ${(err as Error).message}`);
      throw new Error(`Cannot access this page. The site may block extensions.\n(${(err as Error).message})`);
    }
    const frame = results?.[0];
    if (!frame || frame.result === undefined) {
      console.error(`[Auto Job Applier] inject: no result from frame`, frame);
      throw new Error('Script returned no result. The page may have navigated or been closed.');
    }
    return frame.result as T;
  }

  // --- Step 1: Detect and use search box (heuristic, no LLM) ---
  console.log(`[Auto Job Applier] --- Step 1: Search Box Detection ---`);
  const searchBox = await inject(detectSearchBoxDOM);
  console.log(`[Auto Job Applier] Search box: found=${searchBox.found}, input="${searchBox.inputSelector}", submit="${searchBox.submitSelector}"`);
  if (searchBox.debug) {
    for (const line of searchBox.debug) {
      console.log(`[Auto Job Applier]   search-debug: ${line}`);
    }
  }

  if (searchBox.found && searchBox.inputSelector) {
    const searchQuery = 'software engineer';
    console.log(`[Auto Job Applier] Submitting search: "${searchQuery}"...`);
    const searchResult = await inject(performSearch, [{
      inputSelector: searchBox.inputSelector,
      submitSelector: searchBox.submitSelector,
      query: searchQuery,
    }]);
    const sResult = (typeof searchResult === 'object' && searchResult !== null && 'debug' in searchResult)
      ? searchResult as { ok: boolean; debug: string[] }
      : { ok: !!searchResult, debug: [] };
    console.log(`[Auto Job Applier] Search result: ok=${sResult.ok}`);
    if (sResult.debug) {
      for (const line of sResult.debug) {
        console.log(`[Auto Job Applier]   search-action: ${line}`);
      }
    }
    if (sResult.ok) {
      await sleep(2000);
    }
  } else {
    console.log('[Auto Job Applier] No search box found, extracting from current page.');
  }

  // --- Step 2: Extract job links across pages (pure DOM, no LLM) ---
  console.log(`[Auto Job Applier] --- Step 2: Job Extraction + Pagination ---`);
  const allCandidates: Array<{ title: string; url: string; location: string; score: number }> = [];
  const seenUrls = new Set<string>();
  const MAX_PAGES = 15;

  for (let page = 0; page < MAX_PAGES; page++) {
    console.log(`[Auto Job Applier] === Page ${page + 1}/${MAX_PAGES} ===`);

    const extractResult = await inject(extractJobLinksFromDOM, [{ hostname }]);

    // Handle new shape { candidates, debug }
    let candidateList: Array<{ title: string; url: string; location: string; score: number }>;
    if (extractResult && typeof extractResult === 'object' && 'candidates' in extractResult) {
      const shaped = extractResult as { candidates: typeof candidateList; debug: string[] };
      candidateList = Array.isArray(shaped.candidates) ? shaped.candidates : [];
      if (shaped.debug) {
        for (const line of shaped.debug) {
          console.log(`[Auto Job Applier]   extract-debug: ${line}`);
        }
      }
    } else {
      candidateList = Array.isArray(extractResult) ? extractResult as typeof candidateList : [];
    }

    let newCount = 0;
    for (const c of candidateList) {
      const norm = c.url.replace(/#.*$/, '').replace(/\/$/, '');
      if (!seenUrls.has(norm)) {
        seenUrls.add(norm);
        allCandidates.push(c);
        newCount++;
      }
    }

    console.log(`[Auto Job Applier] Page ${page + 1}: ${candidateList.length} on page, ${newCount} new, ${allCandidates.length} total`);
    if (candidateList.length > 0) {
      const preview = candidateList.slice(0, 5).map(c => `  [${c.score}] "${c.title.slice(0, 50)}" → ${c.url.slice(0, 70)}`);
      console.log(`[Auto Job Applier] Top 5 candidates:\n${preview.join('\n')}`);
    }

    // No new results → stop
    if (newCount === 0 && page > 0) {
      console.log(`[Auto Job Applier] No new candidates on page ${page + 1}, stopping pagination`);
      break;
    }

    // Detect pagination
    console.log(`[Auto Job Applier] Detecting pagination...`);
    const pagination = await inject(detectPaginationDOM);
    console.log(`[Auto Job Applier] Pagination: action=${pagination.action}, info="${pagination.info}", selector="${pagination.selector}"`);
    if (pagination.debug) {
      for (const line of pagination.debug) {
        console.log(`[Auto Job Applier]   pagination: ${line}`);
      }
    }

    if (pagination.action === 'none') {
      console.log(`[Auto Job Applier] No pagination available, stopping`);
      break;
    }

    // Perform pagination
    console.log(`[Auto Job Applier] Performing: ${pagination.action} ${pagination.selector ?? '(no selector)'}`);
    const paginationResult = await inject(performPaginationClick, [{
      action: pagination.action,
      selector: pagination.selector,
    }]);
    const pResult = (typeof paginationResult === 'object' && paginationResult !== null && 'debug' in paginationResult)
      ? paginationResult as { success: boolean; debug: string[] }
      : { success: !!paginationResult, debug: [] };

    console.log(`[Auto Job Applier] Pagination result: success=${pResult.success}`);
    if (pResult.debug) {
      for (const line of pResult.debug) {
        console.log(`[Auto Job Applier]   action: ${line}`);
      }
    }

    if (!pResult.success) {
      console.log('[Auto Job Applier] Pagination had no effect, stopping.');
      break;
    }

    console.log(`[Auto Job Applier] Waiting 3s for new content to render...`);
    await sleep(3000);
  }

  // --- Step 3: Convert candidates to Job objects ---
  console.log(`[Auto Job Applier] --- Step 3: Results ---`);
  if (allCandidates.length === 0) {
    console.error(`[Auto Job Applier] No candidates found!`);
    throw new Error('No jobs found on this page. Make sure you\'re on a careers/jobs listing page.');
  }

  const jobs: Job[] = allCandidates
    .sort((a, b) => b.score - a.score)
    .map((c, i) => ({
      id: `${companyName}-scan-${i}-${Date.now()}`,
      title: c.title,
      company: displayName,
      location: c.location || 'Not specified',
      description: '',
      url: c.url,
      atsType: 'custom' as const,
    }));

  console.log(`[Auto Job Applier] DONE: ${jobs.length} jobs extracted from ${displayName}`);
  console.log(`[Auto Job Applier] Score distribution: ${JSON.stringify(allCandidates.reduce((acc, c) => { acc[c.score] = (acc[c.score] || 0) + 1; return acc; }, {} as Record<number, number>))}`);
  console.log(`[Auto Job Applier] ========== END SCAN ==========`);
  return jobs;
}

// Companies with boardId use fast API calls; custom ATS companies use browser scraping
const API_ATS_TYPES = new Set(['greenhouse', 'lever', 'ashby']);

export async function findJobs(companies: Company[], resume?: ParsedResume): Promise<Job[]> {
  const allJobs: Job[] = [];
  const errors: string[] = [];

  const profile = resume ? buildSearchProfile(resume) : undefined;
  if (profile) {
    console.log(`[Auto Job Applier] Search profile: ${profile.yearsOfExperience}y exp, ${profile.seniorityLevel}, queries: ${profile.searchQueries.join(' | ')}`);
  }

  const apiCompanies = companies.filter(c => c.boardId && API_ATS_TYPES.has(c.ats));
  const scrapeCompanies = companies.filter(c => !c.boardId || !API_ATS_TYPES.has(c.ats));
  console.log(`[Auto Job Applier] findJobs: ${apiCompanies.length} API + ${scrapeCompanies.length} scrape companies`);

  // API companies in parallel (fast, reliable, includes descriptions)
  if (apiCompanies.length > 0) {
    const results = await Promise.allSettled(
      apiCompanies.map(c => fetchJobsForCompany(c)),
    );
    results.forEach((result, i) => {
      if (result.status === 'fulfilled') {
        const jobs = Array.isArray(result.value) ? result.value : [];
        allJobs.push(...jobs);
        console.log(`[Auto Job Applier] ${apiCompanies[i].name}: ${jobs.length} jobs (API)`);
      } else {
        const msg = `${apiCompanies[i].name}: ${result.reason.message}`;
        console.error(`[Auto Job Applier] API error: ${msg}`);
        errors.push(msg);
      }
    });
  }

  // Custom ATS companies sequentially (browser scraping)
  for (const company of scrapeCompanies) {
    try {
      console.log(`[Auto Job Applier] Scraping ${company.name}...`);
      const scraped = await scrapeCompany(company, profile);
      const jobs = Array.isArray(scraped) ? scraped : [];
      allJobs.push(...jobs);
      console.log(`[Auto Job Applier] ${company.name}: ${jobs.length} jobs (scrape)`);
    } catch (err) {
      const msg = `${company.name}: ${(err as Error).message}`;
      console.error('[Auto Job Applier] Scrape error:', msg);
      errors.push(msg);
    }

    if (scrapeCompanies.indexOf(company) < scrapeCompanies.length - 1) {
      await sleep(TAB_STAGGER_MS);
    }
  }

  if (allJobs.length === 0 && errors.length > 0) {
    throw new Error(`Failed to fetch jobs:\n${errors.join('\n')}`);
  }

  if (errors.length > 0) {
    console.warn('[Auto Job Applier] Some companies failed:', errors);
  }

  console.log(`[Auto Job Applier] findJobs: DONE, ${allJobs.length} total jobs`);
  return allJobs;
}
