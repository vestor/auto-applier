import type { ParsedResume, Job, AutoApplyStatus, AutoApplyStep } from '@/shared/types';
import { LLMClient } from '@/llm/client';
import { generateCoverLetter } from '@/llm/parser';
import { getResumePdf } from '@/shared/storage';

// ============================================================
// STATE
// ============================================================

let currentStatus: AutoApplyStatus = {
  step: 'idle', log: [], error: null, tabId: null, formFields: 0, filledFields: 0,
};
let activeTabId: number | null = null;

function updateStatus(patch: Partial<AutoApplyStatus>) {
  currentStatus = { ...currentStatus, ...patch };
  // Broadcast to side panel
  chrome.runtime.sendMessage({
    type: 'AUTO_APPLY_PROGRESS',
    payload: currentStatus,
  }).catch(() => { /* panel may not be open */ });
}

function log(msg: string) {
  console.log(`[AutoApply] ${msg}`);
  currentStatus.log = [...currentStatus.log, msg];
  updateStatus({});
}

function setStep(step: AutoApplyStep) {
  updateStatus({ step });
}

function sleep(ms: number): Promise<void> {
  return new Promise(r => setTimeout(r, ms));
}

function waitForTabLoad(tabId: number, timeout = 15000): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      chrome.tabs.onUpdated.removeListener(listener);
      resolve();
    }, timeout);
    function listener(id: number, info: chrome.tabs.TabChangeInfo) {
      if (id === tabId && info.status === 'complete') {
        chrome.tabs.onUpdated.removeListener(listener);
        clearTimeout(timer);
        resolve();
      }
    }
    chrome.tabs.onUpdated.addListener(listener);
  });
}

async function inject<T>(tabId: number, func: (...a: never[]) => T, args?: unknown[]): Promise<T> {
  const results = await chrome.scripting.executeScript({
    target: { tabId },
    func: func as () => T,
    ...(args ? { args } : {}),
  });
  const frame = results?.[0];
  if (!frame || frame.result === undefined) {
    throw new Error('Script injection returned no result');
  }
  return frame.result as T;
}

// ============================================================
// INJECTED FUNCTIONS (self-contained, no imports)
// ============================================================

/** Find and click the "Apply" button on a job page */
function injectedFindApplyButton(): { found: boolean; clicked: boolean; needsNewPage: boolean; debug: string[] } {
  const debug: string[] = [];

  function isVisible(el: HTMLElement): boolean {
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  // Patterns for apply buttons — ordered by specificity
  const APPLY_SELECTORS = [
    // ATS-specific
    'a[href*="#app"]',                                    // Greenhouse
    '.postings-btn-wrapper a',                            // Lever
    'button[data-automation-id="applyButton"]',           // Workday
    'a[data-automation-id="applyButton"]',                // Workday alt
    '#apply_button', '#apply-button', '.apply-button',
    'a[href*="/apply"]',
    // Generic
    'button[class*="apply"], a[class*="apply"]',
  ];

  // Try specific selectors first
  for (const sel of APPLY_SELECTORS) {
    const els = document.querySelectorAll<HTMLElement>(sel);
    for (const el of els) {
      if (!isVisible(el)) continue;
      const text = (el.textContent ?? '').toLowerCase().trim();
      if (/sign.?in|log.?in|register/i.test(text)) continue;
      debug.push(`selector "${sel}": found "${text.slice(0, 40)}"`);

      // If it's a link to another page, let the browser navigate
      if (el instanceof HTMLAnchorElement && el.href && !el.href.startsWith('javascript:') && !el.href.includes('#')) {
        debug.push(`clicking link → ${el.href.slice(0, 80)}`);
        el.click();
        return { found: true, clicked: true, needsNewPage: true, debug };
      }
      el.click();
      return { found: true, clicked: true, needsNewPage: false, debug };
    }
  }

  // Fallback: find by text content
  const APPLY_TEXT_RE = /^(apply|apply now|apply for this job|apply for this position|submit application|apply to this job|i'm interested|apply externally|easy apply|quick apply)$/i;
  const allClickable = document.querySelectorAll<HTMLElement>('button, a, [role="button"]');
  debug.push(`text scan: ${allClickable.length} clickable elements`);

  for (const el of allClickable) {
    if (!isVisible(el)) continue;
    const text = (el.textContent ?? '').trim();
    if (APPLY_TEXT_RE.test(text)) {
      debug.push(`text match: "${text}" tag=${el.tagName}`);
      if (el instanceof HTMLAnchorElement && el.href && !el.href.startsWith('javascript:') && !el.href.includes('#')) {
        el.click();
        return { found: true, clicked: true, needsNewPage: true, debug };
      }
      el.click();
      return { found: true, clicked: true, needsNewPage: false, debug };
    }
  }

  // Dump visible buttons for debugging
  const btnDump: string[] = [];
  for (const el of allClickable) {
    const text = (el.textContent ?? '').trim();
    if (text && text.length < 60 && isVisible(el)) {
      btnDump.push(`"${text}" (${el.tagName})`);
    }
  }
  debug.push(`all visible buttons: ${btnDump.slice(0, 20).join(' | ')}`);

  return { found: false, clicked: false, needsNewPage: false, debug };
}

/** Detect all form fields on the page */
function injectedDetectForm(): {
  fields: Array<{
    selector: string;
    type: string;
    label: string;
    name: string;
    required: boolean;
    placeholder: string;
    options: string[];
    currentValue: string;
  }>;
  hasFileUpload: boolean;
  nextButtonSelector: string | null;
  submitButtonSelector: string | null;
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
    const name = el.getAttribute('name');
    if (name) return `${el.tagName.toLowerCase()}[name="${CSS.escape(name)}"]`;
    const tid = el.getAttribute('data-testid');
    if (tid) return `[data-testid="${CSS.escape(tid)}"]`;
    const al = el.getAttribute('aria-label');
    if (al) return `[aria-label="${CSS.escape(al)}"]`;
    const cls = Array.from(el.classList).slice(0, 3).map(c => `.${CSS.escape(c)}`).join('');
    return `${el.tagName.toLowerCase()}${cls}`;
  }

  function getLabel(el: HTMLElement): string {
    // 1. <label for="id">
    if (el.id) {
      const lbl = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
      if (lbl) return (lbl.textContent ?? '').trim();
    }
    // 2. Closest <label> parent
    const parent = el.closest('label');
    if (parent) return (parent.textContent ?? '').replace((el.textContent ?? ''), '').trim();
    // 3. Sibling label or parent's label
    const container = el.closest('.field, .form-group, .form-field, [class*="field"], [class*="input"], div');
    if (container) {
      const lbl = container.querySelector('label, .label, [class*="label"]');
      if (lbl && lbl !== el) return (lbl.textContent ?? '').trim();
    }
    // 4. aria-label / placeholder
    return el.getAttribute('aria-label') || (el as HTMLInputElement).placeholder || el.getAttribute('name') || '';
  }

  const fields: Array<{
    selector: string; type: string; label: string; name: string;
    required: boolean; placeholder: string; options: string[]; currentValue: string;
  }> = [];

  // Scan inputs, textareas, selects
  const formEls = document.querySelectorAll<HTMLElement>('input, textarea, select');
  debug.push(`found ${formEls.length} form elements`);

  let hasFileUpload = false;

  for (const el of formEls) {
    if (!isVisible(el)) continue;
    const input = el as HTMLInputElement;
    const type = input.type?.toLowerCase() || el.tagName.toLowerCase();

    // Skip hidden, submit, button types
    if (['hidden', 'submit', 'button', 'image', 'reset'].includes(type)) continue;

    if (type === 'file') {
      hasFileUpload = true;
      fields.push({
        selector: buildSel(el), type: 'file', label: getLabel(el),
        name: input.name || '', required: input.required, placeholder: '',
        options: [], currentValue: '',
      });
      continue;
    }

    const label = getLabel(el);
    const options: string[] = [];
    if (el.tagName === 'SELECT') {
      const select = el as HTMLSelectElement;
      for (const opt of select.options) {
        if (opt.value) options.push(opt.text.trim());
      }
    }

    fields.push({
      selector: buildSel(el),
      type: type === 'textarea' ? 'textarea' : type,
      label,
      name: input.name || '',
      required: input.required,
      placeholder: input.placeholder || '',
      options,
      currentValue: input.value || '',
    });
  }

  debug.push(`${fields.length} visible form fields (file=${hasFileUpload})`);
  for (const f of fields.slice(0, 10)) {
    debug.push(`  [${f.type}] "${f.label.slice(0, 40)}" name=${f.name} req=${f.required}`);
  }

  // Find Next / Continue button
  let nextButtonSelector: string | null = null;
  let submitButtonSelector: string | null = null;
  const NEXT_RE = /^(next|continue|proceed|save.*(continue|next)|next step)$/i;
  const SUBMIT_RE = /^(submit|submit application|apply|send application|complete)$/i;

  const buttons = document.querySelectorAll<HTMLElement>('button, input[type="submit"], a[role="button"]');
  for (const btn of buttons) {
    if (!isVisible(btn)) continue;
    const text = (btn.textContent ?? '').trim();
    if (NEXT_RE.test(text)) {
      nextButtonSelector = buildSel(btn);
      debug.push(`next button: "${text}" → ${nextButtonSelector}`);
    }
    if (SUBMIT_RE.test(text)) {
      submitButtonSelector = buildSel(btn);
      debug.push(`submit button: "${text}" → ${submitButtonSelector}`);
    }
  }

  return { fields, hasFileUpload, nextButtonSelector, submitButtonSelector, debug };
}

/** Fill form fields with provided values */
function injectedFillFields(args: { mappings: Array<{ selector: string; value: string; type: string }> }): { filled: string[]; failed: string[]; debug: string[] } {
  const debug: string[] = [];
  const filled: string[] = [];
  const failed: string[] = [];

  for (const m of args.mappings) {
    const el = document.querySelector<HTMLElement>(m.selector);
    if (!el) {
      debug.push(`NOT FOUND: ${m.selector}`);
      failed.push(m.selector);
      continue;
    }

    try {
      if (m.type === 'select') {
        const select = el as HTMLSelectElement;
        // Try exact match first, then partial
        let matched = false;
        for (const opt of select.options) {
          if (opt.text.trim().toLowerCase() === m.value.toLowerCase() ||
              opt.value.toLowerCase() === m.value.toLowerCase()) {
            select.value = opt.value;
            matched = true;
            break;
          }
        }
        if (!matched) {
          for (const opt of select.options) {
            if (opt.text.toLowerCase().includes(m.value.toLowerCase())) {
              select.value = opt.value;
              matched = true;
              break;
            }
          }
        }
        select.dispatchEvent(new Event('change', { bubbles: true }));
        debug.push(`SELECT ${m.selector}: ${matched ? 'matched' : 'no match'} "${m.value}"`);

      } else if (m.type === 'checkbox' || m.type === 'radio') {
        const input = el as HTMLInputElement;
        input.checked = m.value === 'true' || m.value === 'yes' || m.value === '1';
        input.dispatchEvent(new Event('change', { bubbles: true }));
        debug.push(`CHECK ${m.selector}: ${input.checked}`);

      } else {
        // text, email, tel, url, textarea — use native setter for React compat
        const input = el as HTMLInputElement;
        const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        const nativeSetter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
        if (nativeSetter) {
          nativeSetter.call(el, m.value);
        } else {
          input.value = m.value;
        }
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        el.dispatchEvent(new Event('blur', { bubbles: true }));
        debug.push(`SET ${m.selector}: "${m.value.slice(0, 40)}"`);
      }
      filled.push(m.selector);
    } catch (err) {
      debug.push(`ERROR ${m.selector}: ${(err as Error).message}`);
      failed.push(m.selector);
    }
  }

  return { filled, failed, debug };
}

/** Upload a file to an input[type=file] */
function injectedUploadFile(args: { base64: string; filename: string; mimeType: string }): { uploaded: boolean; debug: string[] } {
  const debug: string[] = [];
  const fileInput = document.querySelector<HTMLInputElement>('input[type="file"]');
  if (!fileInput) {
    debug.push('no input[type=file] found');
    return { uploaded: false, debug };
  }

  try {
    // Decode base64 to binary
    const binary = atob(args.base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    const blob = new Blob([bytes], { type: args.mimeType });
    const file = new File([blob], args.filename, { type: args.mimeType });

    const dt = new DataTransfer();
    dt.items.add(file);
    fileInput.files = dt.files;
    fileInput.dispatchEvent(new Event('change', { bubbles: true }));
    debug.push(`uploaded "${args.filename}" (${bytes.length} bytes)`);
    return { uploaded: true, debug };
  } catch (err) {
    debug.push(`upload error: ${(err as Error).message}`);
    return { uploaded: false, debug };
  }
}

/** Click a button by selector */
function injectedClickButton(args: { selector: string }): { clicked: boolean } {
  const el = document.querySelector<HTMLElement>(args.selector);
  if (!el) return { clicked: false };
  el.scrollIntoView({ block: 'center' });
  el.click();
  return { clicked: true };
}

// ============================================================
// FIELD MAPPING (deterministic, no LLM for common fields)
// ============================================================

interface FieldInfo {
  selector: string; type: string; label: string; name: string;
  required: boolean; placeholder: string; options: string[]; currentValue: string;
}

function mapFieldDeterministic(
  field: FieldInfo,
  resume: ParsedResume,
): { value: string; matched: boolean } {
  const label = (field.label + ' ' + field.name + ' ' + field.placeholder).toLowerCase();

  // Name fields
  if (/\bfirst.?name\b/.test(label)) {
    return { value: resume.name.split(' ')[0] || '', matched: true };
  }
  if (/\blast.?name\b|surname/.test(label)) {
    const parts = resume.name.split(' ');
    return { value: parts.slice(1).join(' ') || '', matched: true };
  }
  if (/\bfull.?name\b|^name$/.test(label) && field.type !== 'file') {
    return { value: resume.name, matched: true };
  }

  // Contact
  if (/\bemail\b/.test(label)) return { value: resume.email, matched: true };
  if (/\bphone\b|\bmobile\b|\bcell\b/.test(label)) return { value: resume.phone, matched: true };
  if (/\blinkedin\b/.test(label)) return { value: resume.linkedin || '', matched: true };
  if (/\bwebsite\b|\bportfolio\b|\bgithub\b|\bpersonal.?url\b/.test(label)) {
    return { value: resume.website || '', matched: true };
  }

  // Location / address
  if (/\bcity\b|\bcurrent.?location\b/.test(label)) {
    const lastExp = resume.experience?.[0];
    return { value: lastExp?.description?.match(/\b\w+,\s*\w{2}\b/)?.[0] || '', matched: false };
  }

  // Work authorization — default yes
  if (/\bauthoriz(e|ation)\b.*work\b|\blegally.*work\b|\beligible.*work\b/.test(label)) {
    if (field.type === 'select' || field.type === 'radio') {
      return { value: 'Yes', matched: true };
    }
    return { value: 'Yes', matched: true };
  }

  // Sponsorship — default no
  if (/\bsponsorship\b|\bvisa\b/.test(label)) {
    return { value: 'No', matched: true };
  }

  return { value: '', matched: false };
}

// ============================================================
// MAIN FLOW
// ============================================================

export function getAutoApplyStatus(): AutoApplyStatus {
  return { ...currentStatus };
}

export async function cancelAutoApply(): Promise<void> {
  log('Cancelled by user');
  setStep('idle');
  if (activeTabId) {
    try { await chrome.tabs.remove(activeTabId); } catch { /* */ }
    activeTabId = null;
  }
  updateStatus({ tabId: null });
}

export async function confirmSubmit(): Promise<void> {
  if (currentStatus.step !== 'review' || !activeTabId) return;

  setStep('submitting');
  log('User confirmed — submitting application...');

  // Re-detect form to get the submit button
  const form = await inject(activeTabId, injectedDetectForm);
  if (form.submitButtonSelector) {
    await inject(activeTabId, injectedClickButton, [{ selector: form.submitButtonSelector }]);
    log('Clicked submit button');
  } else {
    log('No submit button found — please submit manually in the tab');
  }

  await sleep(2000);
  setStep('done');
  log('Application process complete');
}

export async function startAutoApply(
  job: Job,
  resume: ParsedResume,
  llmClient: LLMClient,
): Promise<AutoApplyStatus> {
  // Reset state
  currentStatus = {
    step: 'opening', log: [], error: null, tabId: null, formFields: 0, filledFields: 0,
  };
  activeTabId = null;

  try {
    await runApplyFlow(job, resume, llmClient);
  } catch (err) {
    const msg = (err as Error).message;
    log(`Error: ${msg}`);
    updateStatus({ step: 'error', error: msg });
  }

  return currentStatus;
}

async function runApplyFlow(job: Job, resume: ParsedResume, llmClient: LLMClient): Promise<void> {
  // Step 1: Open job page
  setStep('opening');
  log(`Opening ${job.url}`);
  const tab = await chrome.tabs.create({ url: job.url, active: true });
  if (!tab.id) throw new Error('Failed to create tab');
  activeTabId = tab.id;
  updateStatus({ tabId: tab.id });
  await waitForTabLoad(tab.id);
  await sleep(3000);

  // Step 2: Find and click Apply button
  setStep('finding_apply');
  log('Looking for Apply button...');

  let applyResult = await inject(tab.id, injectedFindApplyButton);
  for (const d of applyResult.debug) log(`  ${d}`);

  if (!applyResult.found) {
    // Maybe we're already on the application form
    log('No Apply button found — checking if form is already visible...');
  } else {
    log(`Clicked Apply button (needsNewPage=${applyResult.needsNewPage})`);
    if (applyResult.needsNewPage) {
      await waitForTabLoad(tab.id);
    }
    await sleep(3000);

    // Some sites open apply in a new tab — check for it
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tabs[0]?.id && tabs[0].id !== tab.id) {
      activeTabId = tabs[0].id;
      updateStatus({ tabId: tabs[0].id });
      log(`Apply opened in new tab ${tabs[0].id}`);
    }
  }

  // Step 3: Detect form — loop for multi-step forms
  const MAX_STEPS = 5;
  for (let step = 0; step < MAX_STEPS; step++) {
    setStep('detecting_form');
    log(`Detecting form fields (step ${step + 1})...`);

    const form = await inject(activeTabId!, injectedDetectForm);
    for (const d of form.debug) log(`  ${d}`);

    if (form.fields.length === 0 && step === 0) {
      // Maybe a modal appeared — wait and retry
      await sleep(2000);
      const retry = await inject(activeTabId!, injectedDetectForm);
      if (retry.fields.length === 0) {
        log('No form fields found on page');
        setStep('review');
        log('Please fill out the form manually in the tab, then click Submit');
        return;
      }
      form.fields.push(...retry.fields);
      form.hasFileUpload = form.hasFileUpload || retry.hasFileUpload;
      form.nextButtonSelector = form.nextButtonSelector || retry.nextButtonSelector;
      form.submitButtonSelector = form.submitButtonSelector || retry.submitButtonSelector;
    }

    updateStatus({ formFields: form.fields.length });

    // Step 4: Map fields to resume data
    setStep('filling');
    log(`Filling ${form.fields.length} fields...`);

    const mappings: Array<{ selector: string; value: string; type: string }> = [];
    const unmapped: FieldInfo[] = [];

    for (const field of form.fields) {
      if (field.type === 'file') continue; // handled separately
      if (field.currentValue && field.currentValue.length > 0) {
        log(`  Skipping "${field.label.slice(0, 30)}" — already filled`);
        continue;
      }

      const result = mapFieldDeterministic(field, resume);
      if (result.matched && result.value) {
        mappings.push({ selector: field.selector, value: result.value, type: field.type });
      } else if (field.required) {
        unmapped.push(field);
      }
    }

    // Use LLM for unmapped required fields + cover letter
    if (unmapped.length > 0) {
      log(`${unmapped.length} required fields need LLM help...`);
      for (const field of unmapped) {
        const label = field.label || field.name || field.placeholder;
        const isCoverLetter = /cover.?letter|additional.?info|why.*(interest|apply|join)|tell.*about/i.test(label);

        if (isCoverLetter) {
          log(`  Generating cover letter for "${label.slice(0, 30)}"...`);
          const cl = await generateCoverLetter(llmClient, resume, job);
          mappings.push({ selector: field.selector, value: cl, type: field.type });
        } else {
          // Ask LLM for a short answer
          log(`  Asking LLM: "${label.slice(0, 40)}"...`);
          const answer = await answerFieldWithLLM(llmClient, label, field.options, resume, job);
          if (answer) {
            mappings.push({ selector: field.selector, value: answer, type: field.type });
          }
        }
      }
    }

    // Fill the fields
    if (mappings.length > 0) {
      const fillResult = await inject(activeTabId!, injectedFillFields, [{ mappings }]);
      for (const d of fillResult.debug) log(`  ${d}`);
      updateStatus({ filledFields: (currentStatus.filledFields || 0) + fillResult.filled.length });
      log(`Filled ${fillResult.filled.length}/${mappings.length} fields`);
    }

    // Step 5: Upload resume if needed
    if (form.hasFileUpload) {
      setStep('uploading_resume');
      log('Uploading resume...');
      const pdfBase64 = await getResumePdf();
      if (pdfBase64) {
        const uploadResult = await inject(activeTabId!, injectedUploadFile, [{
          base64: pdfBase64,
          filename: 'resume.pdf',
          mimeType: 'application/pdf',
        }]);
        for (const d of uploadResult.debug) log(`  ${d}`);
      } else {
        log('No resume PDF saved — skipping file upload');
      }
    }

    // Step 6: Check for Next button (multi-step form)
    if (form.nextButtonSelector) {
      log('Multi-step form — clicking Next...');
      await inject(activeTabId!, injectedClickButton, [{ selector: form.nextButtonSelector }]);
      await sleep(2000);
      continue; // loop to next step
    }

    // No Next button — we're on the final step
    break;
  }

  // Step 7: Pause for user review
  setStep('review');
  log('Form filled! Review the application in the tab, then click Submit below.');
}

async function answerFieldWithLLM(
  client: LLMClient,
  label: string,
  options: string[],
  resume: ParsedResume,
  job: Job,
): Promise<string> {
  const optionsText = options.length > 0 ? `\nOptions: ${options.join(', ')}` : '';
  const prompt = `You are filling out a job application form. Answer this field concisely.

Field: "${label}"${optionsText}

Candidate: ${resume.name}, ${resume.email}
Skills: ${(resume.skills || []).join(', ')}
Experience: ${(resume.experience || []).map(e => `${e.title} at ${e.company}`).join('; ')}

Job: ${job.title} at ${job.company}

Rules:
- If it's a yes/no question about work authorization, answer "Yes"
- If it's about visa sponsorship needed, answer "No"
- If it asks for years of experience, calculate from the resume
- If it has specific options, pick the best matching one
- Keep answers short and factual
- If you truly cannot determine the answer, respond with just "SKIP"

Answer (just the value, nothing else):`;

  try {
    const answer = await client.chat(
      [{ role: 'user', content: prompt }],
      { useSmallModel: true, temperature: 0.1, maxTokens: 200 },
    );
    const trimmed = answer.trim();
    if (trimmed === 'SKIP' || !trimmed) return '';
    return trimmed;
  } catch {
    return '';
  }
}
