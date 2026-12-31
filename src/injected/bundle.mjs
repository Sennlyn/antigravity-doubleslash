/**
 * Builds the self-contained, idempotent, zero-side-effect browser runtime bundle
 * (`window.__agySlashMultiPicker`) and also exports `installPickerRuntime` for Node DOM tests.
 *
 * All selector probing and editor state synchronization rules live in this single module
 * so future Antigravity Desktop updates only ever require changing one place.
 */

import { PICKER_SHADOW_STYLES } from './ui-styles.mjs';
import {
  isTriggerWhitespace,
  detectSlashTrigger,
  extractDraftWithoutTrigger,
  formatMcpRoutingHint,
  buildOfficialPillTokens,
  composeInsertion,
} from './trigger.mjs';
import {
  CJK_STOP_CHARS,
  INTENT_CONCEPTS,
  expandIntentTokens,
  splitIdentifierParts,
  tokenizeBilingual,
  cleanDraftForRecommendation,
  scoreQueryFilter,
  createRanker,
} from '../ranker/bm25.mjs';
import { DEFAULT_MCP_TEMPLATE } from '../config.mjs';

export const HOST_ELEMENT_ID = 'agy-slash-multi-picker-host';
export const GLOBAL_NAMESPACE = '__agySlashMultiPicker';
export const RUNTIME_VERSION = '0.9.7';

/**
 * Self-contained runtime factory executed inside the renderer window (or a simulated window in tests).
 * Must not depend on outer module closures when serialized via `.toString()`.
 */
export function runtimeFactory(deps, initialPayload) {
  const {
    HOST_ID,
    NAMESPACE,
    VERSION,
    DEFAULT_MCP_TPL,
    SHADOW_CSS,
    detectTriggerFn,
    extractDraftFn,
    buildOfficialPillTokensFn,
    composeInsertionFn,
    createRankerFn,
  } = deps;

  const win = typeof window !== 'undefined' ? window : globalThis;
  const doc = win.document;
  if (!doc) return null;

  // Guard 1: Only mount in top-level frame, never inside child iframes
  try {
    if (win.top && win !== win.top) return null;
  } catch {
    return null;
  }

  // Guard 2: Verify this is an Antigravity Desktop Hub UI window (or explicit test harness)
  function isAntigravityHubEnvironment() {
    try {
      if (win.__AGY_PICKER_TEST_ENV__ === true) return true;
      if (win.__APP_CONFIG__ && win.__APP_CONFIG__.productName === 'antigravity') return true;
      if (win.electronNative || win.nativeStorage || win.agyComputerPreview) return true;
      if (
        doc.querySelector(
          '[data-testid="agent-input-box"], #antigravity\\.agentSidePanelInputBox'
        )
      ) {
        return true;
      }
      return false;
    } catch {
      return false;
    }
  }

  if (!isAntigravityHubEnvironment()) {
    return null;
  }

  // Idempotent reuse: same version hot-updates catalog & config without re-binding listeners;
  // newer version cleanly tears down the previous instance before re-mounting.
  const existing = win[NAMESPACE];
  if (
    existing &&
    existing.mounted === true &&
    existing.version === VERSION &&
    typeof existing.updatePayload === 'function'
  ) {
    existing.updatePayload(initialPayload);
    return existing;
  }
  if (existing && typeof existing.destroy === 'function') {
    try {
      existing.destroy();
    } catch {
      // Ignore cleanup errors from older versions
    }
  }

  // ---------------------------------------------------------------------------
  // Centralized Chat Composer Selector Detection (Single Source of Truth)
  // ---------------------------------------------------------------------------
  const EXCLUDED_ANCESTOR_SELECTOR = [
    '.monaco-editor',
    '.xterm',
    'select',
    '[role="dialog"]',
    '[role="alertdialog"]',
    '[aria-modal="true"]',
    '.no-focus-agent-input',
    `#${HOST_ID}`,
  ].join(', ');

  const PRIMARY_COMPOSER_CONTAINERS = [
    '[data-testid="agent-input-box"]',
    '#antigravity\\.agentSidePanelInputBox',
    '[data-testid*="agent-input"]',
    '[id*="agentSidePanelInputBox"]',
  ];

  function resolveMainChatComposerFromTarget(target) {
    try {
      if (!target || typeof target !== 'object') return null;
      const el = target.nodeType === 3 ? target.parentElement : target;
      if (!el || typeof el.closest !== 'function') return null;
      if (el.closest(EXCLUDED_ANCESTOR_SELECTOR)) return null;

      // Primary match: Lexical contenteditable or textarea inside known AgentInputBox container
      for (const containerSel of PRIMARY_COMPOSER_CONTAINERS) {
        const box = el.closest(containerSel);
        if (box) {
          const lexical = el.closest('[data-lexical-editor="true"][contenteditable="true"]');
          if (lexical && box.contains(lexical)) return lexical;
          const editable = el.closest('[contenteditable="true"], textarea');
          if (editable && box.contains(editable)) return editable;
        }
      }

      // Secondary resilient fallback if future Antigravity renames container testId:
      // Must be a Lexical root editor with role combobox/textbox, NOT an <input>, and accompanied by bottom toolbar
      const lexicalRoot = el.closest('[data-lexical-editor="true"][contenteditable="true"]');
      if (lexicalRoot) {
        const role = lexicalRoot.getAttribute('role');
        if (role === 'combobox' || role === 'textbox') {
          const parentCard = lexicalRoot.parentElement && lexicalRoot.parentElement.parentElement;
          if (
            parentCard &&
            parentCard.querySelector('[data-testid="input-box-bottom-toolbar"], [data-lexical-placeholder="true"]')
          ) {
            return lexicalRoot;
          }
        }
      }

      return null;
    } catch {
      return null;
    }
  }

  function probeComposerStatus() {
    try {
      for (const sel of PRIMARY_COMPOSER_CONTAINERS) {
        const container = doc.querySelector(sel);
        if (container) {
          const editor = container.querySelector(
            '[data-lexical-editor="true"][contenteditable="true"], [contenteditable="true"], textarea'
          );
          if (editor) {
            return {
              found: true,
              containerSelector: sel,
              editorTag: editor.tagName.toLowerCase(),
              isLexical: editor.getAttribute('data-lexical-editor') === 'true' || Boolean(editor.__lexicalEditor),
            };
          }
        }
      }
      const fallbackLexical = doc.querySelector('[data-lexical-editor="true"][contenteditable="true"]');
      if (fallbackLexical && resolveMainChatComposerFromTarget(fallbackLexical)) {
        return {
          found: true,
          containerSelector: 'fallback-lexical',
          editorTag: fallbackLexical.tagName.toLowerCase(),
          isLexical: true,
        };
      }
      return { found: false };
    } catch {
      return { found: false };
    }
  }

  // ---------------------------------------------------------------------------
  // Editor Text & Caret Offset Extraction (Supports <textarea> & Lexical/contenteditable)
  // ---------------------------------------------------------------------------
  function isBlockElement(node) {
    if (!node || node.nodeType !== 1) return false;
    const tag = node.tagName;
    return tag === 'P' || tag === 'DIV' || tag === 'LI' || tag === 'PRE' || tag === 'BLOCKQUOTE';
  }

  function isDummyLexicalBr(el) {
    if (!el || el.tagName !== 'BR') return false;
    // Antigravity/Lexical inserts `<br data-lexical-managed-linebreak="true">` after `<br>` or decorator pills
    if (el.getAttribute && el.getAttribute('data-lexical-managed-linebreak') === 'true') {
      return true;
    }
    const parent = el.parentNode;
    return Boolean(parent && parent.childNodes.length === 1 && isBlockElement(parent));
  }

  function readEditorSnapshot(editorEl) {
    if (!editorEl) return { text: '', caretOffset: 0 };

    if (editorEl.tagName === 'TEXTAREA' || editorEl.tagName === 'INPUT') {
      const text = String(editorEl.value || '');
      const caretOffset =
        typeof editorEl.selectionEnd === 'number' ? editorEl.selectionEnd : text.length;
      return { text, caretOffset };
    }

    // ContentEditable / Lexical DOM traversal that maps DOM Selection accurately to linear string offset
    const sel = doc.getSelection ? doc.getSelection() : null;
    const focusNode = sel && editorEl.contains(sel.focusNode) ? sel.focusNode : null;
    const focusOffset = sel ? sel.focusOffset : 0;

    let text = '';
    let caretOffset = null;
    let blockCount = 0;

    function walk(node) {
      if (node === focusNode && node.nodeType === 1 && focusOffset === 0) {
        caretOffset = text.length;
      }

      if (node.nodeType === 3) {
        const val = node.nodeValue || '';
        if (node === focusNode) {
          caretOffset = text.length + Math.min(val.length, Math.max(0, focusOffset));
        }
        text += val;
        return;
      }

      if (node.nodeType !== 1) return;

      const el = node;
      if (el !== editorEl && isBlockElement(el)) {
        if (blockCount > 0) text += '\n';
        blockCount += 1;
      }

      if (el.tagName === 'BR') {
        if (!isDummyLexicalBr(el)) {
          text += '\n';
        }
        return;
      }

      // Atomic decorator pills (e.g. @file mentions / skill pills)
      if (el !== editorEl && el.getAttribute('contenteditable') === 'false') {
        const pillText = (el.textContent || '').trim() || '@item';
        text += pillText;
        if (focusNode && el.contains(focusNode)) {
          caretOffset = text.length;
        }
        return;
      }

      const children = el.childNodes;
      for (let i = 0; i < children.length; i += 1) {
        if (el === focusNode && i === focusOffset) {
          caretOffset = text.length;
        }
        walk(children[i]);
      }
      if (el === focusNode && focusOffset >= children.length) {
        caretOffset = text.length;
      }
    }

    walk(editorEl);
    if (caretOffset === null) caretOffset = text.length;
    return { text, caretOffset };
  }

  // ---------------------------------------------------------------------------
  // Framework-Safe Editor Writeback (React <textarea>, ContentEditable, Lexical)
  // ---------------------------------------------------------------------------
  function resolveDomPointAtLinearOffset(editorEl, targetOffset) {
    const safeTarget = Math.max(0, targetOffset);
    let consumed = 0;
    let blockCount = 0;
    let result = null;
    let lastTextPoint = null;
    let firstTextPoint = null;

    function walk(node) {
      if (result) return;
      if (node.nodeType === 3) {
        const len = (node.nodeValue || '').length;
        if (!firstTextPoint) firstTextPoint = { node, offset: 0 };
        lastTextPoint = { node, offset: len };
        if (safeTarget <= consumed + len) {
          result = { node, offset: Math.max(0, safeTarget - consumed) };
          return;
        }
        consumed += len;
        return;
      }
      if (node.nodeType !== 1) return;

      const el = node;
      if (el !== editorEl && isBlockElement(el)) {
        if (blockCount > 0) {
          if (safeTarget === consumed) {
            const p = el.parentNode;
            if (p) {
              const idx = Array.prototype.indexOf.call(p.childNodes, el);
              result = { node: p, offset: Math.max(0, idx) };
              return;
            }
          }
          consumed += 1;
        }
        blockCount += 1;
      }

      if (el.tagName === 'BR') {
        const parent = el.parentNode;
        if (!isDummyLexicalBr(el)) {
          if (safeTarget === consumed && parent) {
            const idx = Array.prototype.indexOf.call(parent.childNodes, el);
            result = { node: parent, offset: Math.max(0, idx) };
            return;
          }
          consumed += 1;
        }
        return;
      }

      // Atomic decorator pills (e.g. @file mentions)
      if (el !== editorEl && el.getAttribute('contenteditable') === 'false') {
        const len = ((el.textContent || '').trim() || '@item').length;
        const parent = el.parentNode;
        if (parent) {
          const idx = Array.prototype.indexOf.call(parent.childNodes, el);
          if (safeTarget <= consumed) {
            result = { node: parent, offset: Math.max(0, idx) };
            return;
          }
          if (safeTarget <= consumed + len) {
            result = { node: parent, offset: idx + 1 };
            return;
          }
        }
        consumed += len;
        return;
      }

      for (let i = 0; i < el.childNodes.length; i += 1) {
        walk(el.childNodes[i]);
        if (result) return;
      }
    }

    walk(editorEl);
    if (result) return result;
    if (safeTarget === 0 && firstTextPoint) return firstTextPoint;
    if (lastTextPoint) return lastTextPoint;
    return { node: editorEl, offset: editorEl.childNodes.length };
  }

  function setDomSelectionRange(startPt, endPt) {
    const sel = doc.getSelection ? doc.getSelection() : null;
    if (!sel || typeof doc.createRange !== 'function') return false;
    const range = doc.createRange();
    range.setStart(startPt.node, startPt.offset);
    range.setEnd(endPt.node, endPt.offset);
    sel.removeAllRanges();
    sel.addRange(range);
    try {
      const EvCtor = win.Event;
      if (typeof EvCtor === 'function') {
        doc.dispatchEvent(new EvCtor('selectionchange'));
      }
    } catch {
      // Ignore synthetic selectionchange failure
    }
    return true;
  }

  function setDomCaretAtLinearOffset(editorEl, targetOffset) {
    try {
      const pt = resolveDomPointAtLinearOffset(editorEl, targetOffset);
      setDomSelectionRange(pt, pt);
    } catch {
      // Non-fatal
    }
  }

  function waitForEditorSync() {
    return new Promise((resolve) => {
      const raf = win.requestAnimationFrame;
      if (typeof raf === 'function') {
        raf(() => {
          const st = win.setTimeout || setTimeout;
          st(resolve, 16);
        });
      } else {
        resolve();
      }
    });
  }

  function matchesNormalizedText(actual, expected) {
    return (
      actual === expected ||
      actual.replace(/\u00A0/g, ' ') === expected.replace(/\u00A0/g, ' ')
    );
  }

  async function execRangeEdit(editorEl, startOffset, endOffset, insertText) {
    const startPt = resolveDomPointAtLinearOffset(editorEl, startOffset);
    const endPt = resolveDomPointAtLinearOffset(editorEl, endOffset);
    if (!setDomSelectionRange(startPt, endPt)) return false;
    await waitForEditorSync();

    const beforeText = readEditorSnapshot(editorEl).text;
    const expectedText =
      beforeText.slice(0, startOffset) + insertText + beforeText.slice(endOffset);

    const isLexicalEditor =
      editorEl.getAttribute?.('data-lexical-editor') === 'true' || Boolean(editorEl.__lexicalEditor);

    // For Lexical deletions, dispatch `beforeinput(deleteContentBackward)` FIRST:
    // In Chromium + Lexical, `execCommand('delete')` can return `true` as a silent no-op and leave
    // selection shifted when deleting an entire text node right after `<br>` or a decorator pill.
    if (insertText === '') {
      if (isLexicalEditor && typeof win.InputEvent === 'function') {
        try {
          const delEv = new win.InputEvent('beforeinput', {
            inputType: 'deleteContentBackward',
            bubbles: true,
            cancelable: true,
          });
          editorEl.dispatchEvent(delEv);
          await waitForEditorSync();
          if (matchesNormalizedText(readEditorSnapshot(editorEl).text, expectedText)) {
            return true;
          }
        } catch {
          // Fall through to execCommand fallbacks
        }
      }

      if (
        typeof doc.execCommand === 'function' &&
        matchesNormalizedText(readEditorSnapshot(editorEl).text, beforeText)
      ) {
        try {
          const freshStart = resolveDomPointAtLinearOffset(editorEl, startOffset);
          const freshEnd = resolveDomPointAtLinearOffset(editorEl, endOffset);
          setDomSelectionRange(freshStart, freshEnd);
          await waitForEditorSync();
          const ok = doc.execCommand('delete', false);
          if (ok) {
            await waitForEditorSync();
            if (matchesNormalizedText(readEditorSnapshot(editorEl).text, expectedText)) {
              return true;
            }
          }
        } catch {
          // Fall through
        }
      }

      if (
        typeof doc.execCommand === 'function' &&
        matchesNormalizedText(readEditorSnapshot(editorEl).text, beforeText)
      ) {
        try {
          const freshStart = resolveDomPointAtLinearOffset(editorEl, startOffset);
          const freshEnd = resolveDomPointAtLinearOffset(editorEl, endOffset);
          setDomSelectionRange(freshStart, freshEnd);
          await waitForEditorSync();
          const okEmpty = doc.execCommand('insertText', false, '');
          if (okEmpty) {
            await waitForEditorSync();
            if (matchesNormalizedText(readEditorSnapshot(editorEl).text, expectedText)) {
              return true;
            }
          }
        } catch {
          // Ignore and return false
        }
      }
      return false;
    }

    if (typeof doc.execCommand === 'function') {
      const ok = doc.execCommand('insertText', false, insertText);
      if (ok) {
        await waitForEditorSync();
        if (matchesNormalizedText(readEditorSnapshot(editorEl).text, expectedText)) {
          return true;
        }
      }
    }

    // Standard plain-text paste fallback (handled natively by Lexical's paste listener)
    if (
      typeof win.DataTransfer === 'function' &&
      typeof win.ClipboardEvent === 'function'
    ) {
      try {
        setDomSelectionRange(startPt, endPt);
        await waitForEditorSync();
        const dt = new win.DataTransfer();
        dt.setData('text/plain', insertText);
        const pasteEv = new win.ClipboardEvent('paste', {
          clipboardData: dt,
          bubbles: true,
          cancelable: true,
        });
        editorEl.dispatchEvent(pasteEv);
        await waitForEditorSync();
        if (matchesNormalizedText(readEditorSnapshot(editorEl).text, expectedText)) {
          return true;
        }
      } catch {
        // Ignore and continue to next fallback
      }
    }

    return false;
  }

  function escapeRegexLocal(str) {
    return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function findMcpHintSpan(text, template) {
    const tpl = typeof template === 'string' && template.trim() ? template.trim() : '[优先使用 MCP: <list>]';
    let regex = /\[(?:优先使用\s*MCP|Prefer\s*MCP)\s*[:：]\s*([^\]]+)\]/i;
    const placeholderMatch = /^(.*?)(?:<list>|\{list\})(.*)$/.exec(tpl);
    if (placeholderMatch && (placeholderMatch[1] || placeholderMatch[2])) {
      regex = new RegExp(
        `${escapeRegexLocal(placeholderMatch[1])}(.+?)${escapeRegexLocal(placeholderMatch[2])}`
      );
    }
    const m = regex.exec(text);
    if (!m) return null;
    return { start: m.index, end: m.index + m[0].length, raw: m[0] };
  }

  function computeTriggerDeleteSpan(text, trigStart, trigEnd) {
    const safeStart = Math.max(0, Math.min(trigStart, text.length));
    const safeEnd = Math.max(safeStart, Math.min(trigEnd, text.length));
    const prevCh = safeStart > 0 ? text[safeStart - 1] : '';
    const nextCh = safeEnd < text.length ? text[safeEnd] : '';
    const prevIsSpace = prevCh === ' ' || prevCh === '\t' || prevCh === '\u00A0';
    const nextIsSpace = nextCh === ' ' || nextCh === '\t' || nextCh === '\u00A0';

    if (prevIsSpace && nextIsSpace) {
      return { start: safeStart, end: safeEnd + 1 };
    }
    if (!prevCh && nextIsSpace) {
      return { start: safeStart, end: safeEnd + 1 };
    }
    if (!nextCh && prevIsSpace) {
      return { start: safeStart - 1, end: safeEnd };
    }
    return { start: safeStart, end: safeEnd };
  }

  async function applySurgicalEdits(editorEl, trigger, composed, mcpTemplate) {
    const initialText = readEditorSnapshot(editorEl).text;
    const edits = [];

    // 1. Prepend newly added /skills (after any existing leading /skill sequence)
    const addedSkills = (composed.AddedSkills || []).filter(Boolean);
    if (addedSkills.length > 0) {
      const existingLeadMatch = /^([ \t]*)((?:\/[A-Za-z0-9_.:-]+(?:[ \t]+|$))+)/.exec(
        initialText.replace(/\u00A0/g, ' ')
      );
      const existingSkillSet = new Set();
      let insertAt = 0;
      if (existingLeadMatch) {
        const toks = existingLeadMatch[2].trim().split(/[ \t]+/).filter(Boolean);
        for (const t of toks) existingSkillSet.add(t.replace(/^\/+/, ''));
        insertAt = existingLeadMatch[0].length;
      }
      const uniqueNew = [];
      for (const s of addedSkills) {
        const clean = String(s).trim().replace(/^\/+/, '');
        if (clean && !existingSkillSet.has(clean)) {
          existingSkillSet.add(clean);
          uniqueNew.push(clean);
        }
      }
      if (uniqueNew.length > 0) {
        const insertStr = uniqueNew.map((s) => `/${s}`).join(' ');
        const needLeadingSpace =
          insertAt > 0 && !/[ \t]$/.test(initialText.slice(0, insertAt));
        const needTrailingSpace =
          insertAt === trigger.startOffset ||
          (insertAt < initialText.length && !/^[ \t\r\n]/.test(initialText.slice(insertAt)));
        // Ensure a space separates skill prefix from body text even when trigger immediately follows
        const tailChar =
          insertAt === trigger.startOffset ? '' : initialText.slice(insertAt, insertAt + 1);
        const spaceAfter =
          needTrailingSpace || (insertAt === trigger.startOffset && trigger.endOffset < initialText.length && !/^[ \t\r\n]/.test(initialText.slice(trigger.endOffset))) || (!tailChar && !composed.bodyText)
            ? ' '
            : '';
        edits.push({
          start: insertAt,
          end: insertAt,
          text: `${needLeadingSpace ? ' ' : ''}${insertStr}${spaceAfter}`,
        });
      }
    }

    // 2. Remove active //<query> token (collapsing redundant space cleanly)
    const delSpan = computeTriggerDeleteSpan(initialText, trigger.startOffset, trigger.endOffset);
    edits.push({ start: delSpan.start, end: delSpan.end, text: '' });

    // 3. Replace or append MCP routing hint at the end
    if (composed.mcpHint) {
      const hintSpan = findMcpHintSpan(initialText, mcpTemplate);
      if (hintSpan && hintSpan.start >= delSpan.end) {
        edits.push({ start: hintSpan.start, end: hintSpan.end, text: composed.mcpHint });
      } else if (!hintSpan) {
        const endPos = initialText.length;
        const textBeforeEnd =
          delSpan.end === endPos ? initialText.slice(0, delSpan.start) : initialText;
        const needSpaceBefore =
          textBeforeEnd.length > 0 && !/[\s\u00A0]$/.test(textBeforeEnd);
        edits.push({
          start: endPos,
          end: endPos,
          text: `${needSpaceBefore ? ' ' : ''}${composed.mcpHint}`,
        });
      }
    }

    // Apply edits strictly in descending offset order, awaiting Lexical reconciliation between steps
    edits.sort((a, b) => b.start - a.start || b.end - a.end);

    let allOk = true;
    for (const edit of edits) {
      if (edit.start > edit.end) continue;
      if (!(await execRangeEdit(editorEl, edit.start, edit.end, edit.text))) {
        allOk = false;
        break;
      }
    }

    // Ensure trailing space after lone leading skill on empty draft
    if (allOk && !composed.bodyText && composed.skillPrefix && !composed.mcpHint) {
      const cur = readEditorSnapshot(editorEl).text;
      if (cur === composed.skillPrefix) {
        await execRangeEdit(editorEl, cur.length, cur.length, ' ');
      }
    }

    return allOk;
  }

  function collectExistingOfficialPills(editorEl) {
    const existingKeys = new Set();
    try {
      const decorators = editorEl.querySelectorAll
        ? editorEl.querySelectorAll('[data-lexical-decorator="true"]')
        : [];
      for (const dec of decorators) {
        const uriEl = dec.querySelector ? dec.querySelector('[data-uri]') : null;
        const uri = uriEl ? uriEl.getAttribute('data-uri') || '' : '';
        const text = (dec.textContent || '').trim();
        const isSkill = Boolean(
          dec.querySelector && dec.querySelector('[data-testid="skill-scope-item-pill"]')
        );
        if (isSkill && text) {
          existingKeys.add(`skill:${text.toLowerCase()}`);
        }
        if (uri) {
          existingKeys.add(uri.toLowerCase());
          if (uri.startsWith('plugin:')) {
            existingKeys.add(uri);
          } else if (uri.startsWith('label:')) {
            existingKeys.add(`textBlock:${uri.slice('label:'.length).toLowerCase()}`);
          } else if (uri.includes('/SKILL.md') && text) {
            existingKeys.add(`skill:${text.toLowerCase()}`);
          }
        }
      }
    } catch {
      // Ignore
    }
    return existingKeys;
  }

  function findLeadingPillsEndOffset(editorEl) {
    try {
      const firstPara = editorEl.firstElementChild;
      if (!firstPara || !firstPara.childNodes) return 0;
      let offset = 0;
      for (const child of firstPara.childNodes) {
        if (child.nodeType === 1 && child.getAttribute('contenteditable') === 'false') {
          offset += ((child.textContent || '').trim() || '@item').length;
          continue;
        }
        if (child.nodeType === 1 && child.getAttribute('data-lexical-text') === 'true') {
          const val = child.textContent || '';
          if (/^[ \t\u00A0]+$/.test(val)) {
            offset += val.length;
            continue;
          }
          break;
        }
        if (child.nodeType === 3) {
          const val = child.nodeValue || '';
          if (/^[ \t\u00A0]+$/.test(val)) {
            offset += val.length;
            continue;
          }
          break;
        }
        break;
      }
      return offset;
    } catch {
      return 0;
    }
  }

  function dispatchOfficialPillPaste(editorEl, markdownText) {
    if (typeof win.DataTransfer !== 'function' || typeof win.ClipboardEvent !== 'function') {
      return false;
    }
    const dt = new win.DataTransfer();
    dt.setData('text/plain', markdownText);
    const pasteEv = new win.ClipboardEvent('paste', {
      clipboardData: dt,
      bubbles: true,
      cancelable: true,
    });
    editorEl.dispatchEvent(pasteEv);
    return pasteEv.defaultPrevented === true;
  }

  async function applyOfficialPillsInsertion(editorEl, trigger, selectedItems) {
    if (typeof win.DataTransfer !== 'function' || typeof win.ClipboardEvent !== 'function') {
      return false;
    }
    if (!editorEl.__lexicalEditor && !editorEl.closest?.('[data-testid="agent-input-box"]')) {
      return false;
    }

    const allTokens = buildOfficialPillTokensFn(selectedItems);
    if (allTokens.length === 0) return false;

    const existingKeys = collectExistingOfficialPills(editorEl);
    const tokensToInsert = allTokens.filter(
      (tok) =>
        !existingKeys.has(tok.key) &&
        !(tok.dataUri && existingKeys.has(tok.dataUri)) &&
        !(tok.dataUri && existingKeys.has(tok.dataUri.toLowerCase()))
    );

    const initialText = readEditorSnapshot(editorEl).text;
    const delSpan = computeTriggerDeleteSpan(initialText, trigger.startOffset, trigger.endOffset);
    const isReplacingEntireInput = delSpan.start === 0 && delSpan.end === initialText.length;

    // All selected items already exist as official pills: just delete //<query>
    if (tokensToInsert.length === 0) {
      return execRangeEdit(editorEl, delSpan.start, delSpan.end, '');
    }

    const markdownJoined = tokensToInsert.map((t) => t.markdown).join(' ');

    // Case 1: Empty draft (input only contained `//<query>`) -> atomic single paste replaces `//<query>`
    if (isReplacingEntireInput) {
      const startPt = resolveDomPointAtLinearOffset(editorEl, 0);
      const endPt = resolveDomPointAtLinearOffset(editorEl, initialText.length);
      if (!setDomSelectionRange(startPt, endPt)) return false;
      await waitForEditorSync();
      const handled = dispatchOfficialPillPaste(editorEl, `${markdownJoined} `);
      if (!handled) return false;
      await waitForEditorSync();
      return true;
    }

    // Case 2: Non-empty draft -> delete //<query> first, then paste official pills after existing leading pills
    const leadEndBefore = findLeadingPillsEndOffset(editorEl);
    const deleted = await execRangeEdit(editorEl, delSpan.start, delSpan.end, '');
    if (!deleted) return false;

    // Compute exact offset right after existing leading pills (adjusted if trigger was before/inside)
    const leadEndAfter = findLeadingPillsEndOffset(editorEl);
    const insertAt = Math.min(leadEndAfter, leadEndBefore);
    const afterDeleteText = readEditorSnapshot(editorEl).text;
    const needLeadingSpace =
      insertAt > 0 && !/[\s\u00A0]$/.test(afterDeleteText.slice(0, insertAt));
    const needTrailingSpace =
      insertAt < afterDeleteText.length
        ? !/^[\s\u00A0]/.test(afterDeleteText.slice(insertAt))
        : true;
    const pasteString = `${needLeadingSpace ? ' ' : ''}${markdownJoined}${needTrailingSpace ? ' ' : ''}`;

    const insertPt = resolveDomPointAtLinearOffset(editorEl, insertAt);
    if (!setDomSelectionRange(insertPt, insertPt)) return false;
    await waitForEditorSync();
    const handled = dispatchOfficialPillPaste(editorEl, pasteString);
    if (!handled) return false;
    await waitForEditorSync();

    // Place caret neatly after pasted pills + trailing space when body starts with whitespace, or at end of draft
    const finalText = readEditorSnapshot(editorEl).text;
    setDomCaretAtLinearOffset(editorEl, finalText.length);
    return true;
  }

  async function applyInsertionToEditor(editorEl, trigger, selectedItems, mcpTemplate) {
    const snapshot = readEditorSnapshot(editorEl);
    const composed = composeInsertionFn({
      fullText: snapshot.text,
      triggerStart: trigger.startOffset,
      triggerEnd: trigger.endOffset,
      selectedItems,
      mcpTemplate,
    });

    // Path A: Native <textarea> / <input> controlled React value setter
    if (editorEl.tagName === 'TEXTAREA' || editorEl.tagName === 'INPUT') {
      const proto =
        editorEl.tagName === 'TEXTAREA'
          ? win.HTMLTextAreaElement?.prototype
          : win.HTMLInputElement?.prototype;
      const descriptor = proto ? Object.getOwnPropertyDescriptor(proto, 'value') : null;
      if (descriptor && typeof descriptor.set === 'function') {
        descriptor.set.call(editorEl, composed.text);
      } else {
        editorEl.value = composed.text;
      }
      if (typeof editorEl.setSelectionRange === 'function') {
        editorEl.setSelectionRange(composed.caretOffset, composed.caretOffset);
      }
      const EvCtor = win.InputEvent || win.Event;
      editorEl.dispatchEvent(
        new EvCtor('input', { bubbles: true, cancelable: false, inputType: 'insertText', data: composed.text })
      );
      return composed;
    }

    // Path B: Lexical / ContentEditable
    if (typeof editorEl.focus === 'function') {
      editorEl.focus({ preventScroll: true });
    }

    const cfg = state.payload?.config || {};
    const usingDefaultMcpTpl =
      !cfg.mcpTemplate || cfg.mcpTemplate.trim() === (DEFAULT_MCP_TPL || '[优先使用 MCP: <list>]');
    const preferOfficialPills = cfg.plainTextInsert !== true && usingDefaultMcpTpl;

    // Primary path (default): paste native Antigravity official pills via Lexical's built-in `J_b` paste handler
    // Produces genuine `skill-scope-item-pill`, `plugin` pill (with real logos/tooltips), and `textBlock` MCP pills!
    if (preferOfficialPills) {
      let pastedOfficial = false;
      try {
        pastedOfficial = await applyOfficialPillsInsertion(editorEl, trigger, selectedItems);
      } catch {
        pastedOfficial = false;
      }
      if (pastedOfficial) {
        return composed;
      }
    }

    // Fallback path: surgical reverse-order DOM Range + selectionchange + execCommand/paste plain-text edits
    let synced = false;
    try {
      synced = await applySurgicalEdits(editorEl, trigger, composed, mcpTemplate);
    } catch {
      synced = false;
    }

    // Secondary fallback: full text replacement via text-node range + execCommand / paste
    if (!synced) {
      try {
        const curLen = readEditorSnapshot(editorEl).text.length;
        synced = await execRangeEdit(editorEl, 0, curLen, composed.text);
      } catch {
        synced = false;
      }
    }

    // Last-resort fallback for non-Lexical plain contenteditable in mock/legacy hosts
    if (!synced) {
      editorEl.textContent = composed.text;
      const EvCtor = win.InputEvent || win.Event;
      editorEl.dispatchEvent(
        new EvCtor('input', { bubbles: true, inputType: 'insertText', data: composed.text })
      );
    }

    setDomCaretAtLinearOffset(editorEl, composed.caretOffset);
    return composed;
  }

  // ---------------------------------------------------------------------------
  // Shadow DOM Floating UI & Pure Keyboard / Pointer State Machine
  // Mirrors Antigravity's Installed page taxonomy: Plugins | Skills & Rules | Custom Agents | MCP Servers
  // ---------------------------------------------------------------------------
  const CATEGORIES = ['recommended', 'plugin', 'skill_rule', 'mcp', 'agent'];
  const CATEGORY_LABELS = {
    recommended: '推荐',
    plugin: 'Plugins',
    skill_rule: 'Skills & Rules',
    agent: 'Custom Agents',
    mcp: 'MCP Servers',
  };

  const state = {
    payload: initialPayload || { items: [], workspaceSignals: [], usageMap: {}, config: {} },
    ranker: null,
    isOpen: false,
    isComposing: false,
    isApplying: false,
    lastCompositionEndAt: 0,
    activeEditor: null,
    activeTrigger: null,
    dismissedTokenKey: null,
    category: 'recommended',
    langMode:
      initialPayload?.config?.defaultLang === 'en' || initialPayload?.config?.translateEnabled === false
        ? 'en'
        : 'zh',
    recommendMode: initialPayload?.config?.recommendMode === 'ai' ? 'ai' : 'local',
    aiState: 'idle', // 'idle' | 'loading' | 'ready' | 'fallback' | 'unconfigured'
    aiPicksMap: new Map(), // id -> { score, reason }
    aiSummary: '',
    aiLatencyMs: 0,
    aiError: '',
    activeDraftKey: '',
    showMoreLocal: false,
    translationState: initialPayload?.config?.translationState || 'idle',
    activeIndex: 0,
    selectedMap: new Map(), // id -> item
    visibleResults: [],
    lastRowClick: { id: null, at: 0 },
  };

  const requestedTranslateIds = new Set();
  let translateReqTimer = null;
  let aiReqTimer = null;
  let lastAiSentKey = '';
  const aiClientCache = new Map(); // draftKey -> { picks, summary, latencyMs }

  function buildDraftKey(draftText) {
    const clean = cleanDraftForRecommendation(draftText || '');
    return clean.slice(0, 300);
  }

  function scheduleAiRecommend(draftContext, query) {
    try {
      clearTimeout(aiReqTimer);
      aiReqTimer = null;
      if (state.recommendMode !== 'ai' || !state.isOpen) return;
      if (query && query.trim()) return;
      const cleaned = cleanDraftForRecommendation(draftContext || '');
      if (cleaned.length < 3) {
        state.aiState = 'idle';
        state.aiPicksMap.clear();
        state.aiSummary = '';
        state.activeDraftKey = '';
        return;
      }

      const key = buildDraftKey(draftContext);
      if (state.activeDraftKey !== key) {
        state.showMoreLocal = false;
      }
      state.activeDraftKey = key;

      if (aiClientCache.has(key)) {
        const hit = aiClientCache.get(key);
        state.aiPicksMap = new Map(hit.picks.map((p) => [p.id, { score: p.score, reason: p.reason }]));
        state.aiSummary = hit.summary || '';
        state.aiLatencyMs = hit.latencyMs || 0;
        state.aiState = 'ready';
        state.aiError = '';
        return;
      }

      if (state.payload?.config?.aiConfigured === false) {
        state.aiState = 'unconfigured';
        state.aiError = state.payload?.config?.aiStatusReason || '未配置 AI 模型';
        return;
      }
      if (typeof win.__agyPickerRequestAiRecommend !== 'function') {
        state.aiState = 'fallback';
        state.aiError = '需 start 常驻模式启用 AI 推荐';
        return;
      }
      if (lastAiSentKey === key) return;

      state.aiState = 'loading';
      aiReqTimer = setTimeout(() => {
        aiReqTimer = null;
        if (!state.isOpen || state.recommendMode !== 'ai') return;
        if (state.activeDraftKey !== key) return;
        lastAiSentKey = key;
        const attachedIds = [];
        try {
          if (state.activeEditor && typeof state.activeEditor.querySelectorAll === 'function') {
            for (const el of state.activeEditor.querySelectorAll('[data-uri]')) {
              const u = el.getAttribute('data-uri') || '';
              if (u.startsWith('plugin:')) attachedIds.push(u);
            }
          }
        } catch {
          // Ignore
        }
        try {
          win.__agyPickerRequestAiRecommend(
            JSON.stringify({
              draftKey: key,
              draftText: cleaned,
              attachedIds,
            })
          );
        } catch {
          state.aiState = 'fallback';
        }
      }, 160);
    } catch {
      state.aiState = 'fallback';
    }
  }

  function scheduleRealtimeTranslateForVisible() {
    try {
      if (state.langMode !== 'zh') return;
      if (state.payload?.config?.translateEnabled === false) return;
      if (typeof win.__agyPickerRequestTranslate !== 'function') return;
      const missing = [];
      for (const entry of state.visibleResults) {
        const it = entry.item;
        if (!it || it.zhDescription || requestedTranslateIds.has(it.id)) continue;
        const desc = String(it.description || '');
        if (/^提供\s*\d+\s*个工具：/.test(desc.trim())) continue;
        // Skip strings already predominantly Chinese
        const cjk = (desc.match(/[\u3400-\u9FFF]/g) || []).length;
        const asc = (desc.match(/[A-Za-z]/g) || []).length;
        if (asc < 4 || (cjk + asc > 0 && cjk / (cjk + asc) >= 0.35)) continue;
        missing.push(it.id);
      }
      if (missing.length === 0) return;
      clearTimeout(translateReqTimer);
      translateReqTimer = setTimeout(() => {
        translateReqTimer = null;
        if (state.langMode !== 'zh') return;
        const toSend = missing.filter((id) => !requestedTranslateIds.has(id)).slice(0, 24);
        if (toSend.length === 0) return;
        for (const id of toSend) requestedTranslateIds.add(id);
        state.translationState = 'loading';
        if (domRefs.transStatus) domRefs.transStatus.hidden = false;
        try {
          win.__agyPickerRequestTranslate(JSON.stringify(toSend));
        } catch {
          // Ignore
        }
      }, 120);
    } catch {
      // Non-fatal
    }
  }

  function rebuildRanker() {
    state.ranker = createRankerFn(state.payload.items || [], {
      workspaceSignals: state.payload.workspaceSignals || [],
      usageMap: state.payload.usageMap || {},
    });
  }
  rebuildRanker();

  // Create isolated Shadow DOM host
  const existingHost = doc.getElementById(HOST_ID);
  if (existingHost) existingHost.remove();

  const host = doc.createElement('div');
  host.id = HOST_ID;
  host.setAttribute('aria-hidden', 'true');

  const shadow = host.attachShadow({ mode: 'open' });
  const styleEl = doc.createElement('style');
  styleEl.textContent = SHADOW_CSS;

  const surface = doc.createElement('div');
  surface.className = 'surface';
  surface.setAttribute('role', 'listbox');
  surface.setAttribute('aria-multiselectable', 'true');
  surface.hidden = true;

  // Unified inline SVGs (consistent stroke weight, zero Unicode glyph icons)
  const SVG_ICONS = {
    skill:
      '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="2.2" y="2.2" width="5" height="5" rx="1.4"/><rect x="8.8" y="2.2" width="5" height="5" rx="1.4"/><rect x="2.2" y="8.8" width="5" height="5" rx="1.4"/><path d="M11.3 8.8v5M8.8 11.3h5"/></svg>',
    mcp:
      '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="3.8" cy="8" r="1.8"/><circle cx="12.2" cy="4.2" r="1.8"/><circle cx="12.2" cy="11.8" r="1.8"/><path d="M5.5 7.2l4.9-2.2M5.5 8.8l4.9 2.2"/></svg>',
    plugin:
      '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6.4 3.4a1.6 1.6 0 1 1 3.2 0V4.5h2.2a1.2 1.2 0 0 1 1.2 1.2v2.1h-1a1.5 1.5 0 1 0 0 3h1v2.1a1.2 1.2 0 0 1-1.2 1.2H4.2A1.2 1.2 0 0 1 3 12.9V10.8h1a1.5 1.5 0 1 0 0-3H3V5.7a1.2 1.2 0 0 1 1.2-1.2h2.2z"/></svg>',
    rule:
      '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 2.5h5.5L12.5 5.5v8a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-10a1 1 0 0 1 1-1z"/><path d="M9.5 2.5v3h3M5.5 8.5h5M5.5 11h3.5"/></svg>',
    agent:
      '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="5.5" r="2.5"/><path d="M3.2 13.2a4.8 4.8 0 0 1 9.6 0"/></svg>',
    close:
      '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M3 3l6 6M9 3l-6 6"/></svg>',
    check:
      '<svg viewBox="0 0 12 12" aria-hidden="true"><polyline points="2.2 6.3 5 9.1 9.8 3.2"></polyline></svg>',
  };

  surface.innerHTML = `
    <div class="header">
      <div class="query-box">
        <span class="slash-pill">//</span>
        <div class="query-meta">
          <span class="query-text is-placeholder"></span>
          <span class="context-badge" hidden>草稿推荐</span>
        </div>
      </div>
      <div class="header-controls">
        <span class="trans-status" hidden><span class="trans-spinner"></span><span>翻译中</span></span>
        <span class="ai-status" hidden></span>
        <div class="segmented mode-seg" role="group" aria-label="推荐模式">
          <span class="seg-thumb" data-thumb="mode"></span>
          <button type="button" class="mode-btn" data-mode="local" aria-pressed="true">本地</button>
          <button type="button" class="mode-btn" data-mode="ai" aria-pressed="false">AI</button>
        </div>
        <div class="segmented lang-seg" role="group" aria-label="说明语言">
          <span class="seg-thumb" data-thumb="lang"></span>
          <button type="button" class="lang-btn" data-lang="zh" aria-pressed="true">中</button>
          <button type="button" class="lang-btn" data-lang="en" aria-pressed="false">EN</button>
        </div>
        <div class="segmented tab-seg" role="tablist" aria-label="能力分类">
          <span class="seg-thumb" data-thumb="tab"></span>
          <button type="button" class="tab-btn" data-tab="recommended" role="tab" aria-selected="true">
            <span>推荐</span><span class="tab-count" data-count="recommended"></span>
          </button>
          <button type="button" class="tab-btn" data-tab="plugin" role="tab" aria-selected="false">
            <span>Plugins</span><span class="tab-count" data-count="plugin"></span>
          </button>
          <button type="button" class="tab-btn" data-tab="skill_rule" role="tab" aria-selected="false">
            <span>Skills &amp; Rules</span><span class="tab-count" data-count="skill_rule"></span>
          </button>
          <button type="button" class="tab-btn" data-tab="mcp" role="tab" aria-selected="false">
            <span>MCP</span><span class="tab-count" data-count="mcp"></span>
          </button>
          <button type="button" class="tab-btn" data-tab="agent" role="tab" aria-selected="false">
            <span>Agents</span><span class="tab-count" data-count="agent"></span>
          </button>
        </div>
      </div>
    </div>
    <div class="col-head" aria-hidden="true">
      <span class="col-head-check">选</span>
      <span class="col-head-name">名称与类型</span>
      <span class="col-head-desc">功能说明</span>
      <span class="col-head-source">来源</span>
    </div>
    <ul class="list"></ul>
    <div class="tray">
      <div class="tray-left"></div>
      <button type="button" class="apply-btn"></button>
    </div>
    <div class="footer">
      <div class="hints">
        <span class="hint"><kbd>↑</kbd><kbd>↓</kbd>移动</span>
        <span class="hint"><kbd>Space</kbd>勾选</span>
        <span class="hint"><kbd>←</kbd><kbd>→</kbd>分类</span>
        <span class="hint"><kbd>Esc</kbd>关闭</span>
      </div>
      <span class="footer-right">单击多选 · 双击直接插入</span>
    </div>
  `;

  const popover = doc.createElement('div');
  popover.className = 'desc-popover';
  popover.setAttribute('role', 'tooltip');
  popover.hidden = true;
  popover.innerHTML = '<div class="popover-head"><span class="popover-title"></span><span class="popover-meta"></span></div><div class="popover-reason" hidden></div><div class="popover-body"></div><div class="popover-origin" hidden></div>';

  shadow.append(styleEl, surface, popover);

  const popoverRefs = {
    title: popover.querySelector('.popover-title'),
    meta: popover.querySelector('.popover-meta'),
    reason: popover.querySelector('.popover-reason'),
    body: popover.querySelector('.popover-body'),
    origin: popover.querySelector('.popover-origin'),
  };
  let hoverPopoverTimer = null;
  let hoveredDescEl = null;

  function hideDescPopover() {
    clearTimeout(hoverPopoverTimer);
    hoverPopoverTimer = null;
    hoveredDescEl = null;
    popover.dataset.open = 'false';
    popover.hidden = true;
  }

  function showDescPopover(cellEl, item, reasonText = '') {
    try {
      if (!state.isOpen || !cellEl || !item) return;
      const clampEl = cellEl.querySelector('.desc-clamp');
      if (!clampEl) return;
      const overflows =
        clampEl.scrollHeight > clampEl.clientHeight + 1 ||
        clampEl.scrollWidth > clampEl.clientWidth + 1;
      if (!overflows && !reasonText) return;

      const fullText =
        state.langMode === 'zh' && item.zhDescription
          ? item.zhDescription
          : item.description || '';
      const originText = item.originUrl || item.originLabel || '';
      if (!fullText && !reasonText && !originText) return;

      popover.dataset.theme = surface.dataset.theme || 'dark';
      if (popoverRefs.title) popoverRefs.title.textContent = item.displayName || item.name || '';
      if (popoverRefs.meta) popoverRefs.meta.textContent = item.sourceLabel || '';
      if (popoverRefs.reason) {
        popoverRefs.reason.textContent = reasonText || '';
        popoverRefs.reason.hidden = !reasonText;
      }
      if (popoverRefs.body) popoverRefs.body.textContent = fullText;
      if (popoverRefs.origin) {
        popoverRefs.origin.textContent = originText ? `出处：${originText}` : '';
        popoverRefs.origin.hidden = !originText;
      }

      popover.hidden = false;
      const rect = cellEl.getBoundingClientRect();
      const vw = win.innerWidth || 1024;
      const vh = win.innerHeight || 768;
      const popW = Math.min(460, vw - 32);
      popover.style.width = `${Math.round(popW)}px`;

      const left = Math.max(16, Math.min(rect.left, vw - popW - 16));
      const popH = Math.min(popover.offsetHeight || 160, 320);
      const spaceBelow = vh - rect.bottom - 16;
      const spaceAbove = rect.top - 16;
      const top =
        spaceBelow >= popH || spaceBelow >= spaceAbove
          ? Math.min(vh - popH - 16, rect.bottom + 6)
          : Math.max(16, rect.top - popH - 6);

      popover.style.left = `${Math.round(left)}px`;
      popover.style.top = `${Math.round(top)}px`;
      const raf = win.requestAnimationFrame || ((cb) => setTimeout(cb, 0));
      raf(() => {
        if (hoveredDescEl === cellEl && state.isOpen) {
          popover.dataset.open = 'true';
        }
      });
    } catch {
      hideDescPopover();
    }
  }

  function ensureHostMounted() {
    if (!host.isConnected && doc.body) {
      doc.body.appendChild(host);
    }
  }
  if (doc.body) {
    ensureHostMounted();
  } else {
    doc.addEventListener('DOMContentLoaded', ensureHostMounted, { once: true });
  }

  const domRefs = {
    queryText: surface.querySelector('.query-text'),
    contextBadge: surface.querySelector('.context-badge'),
    transStatus: surface.querySelector('.trans-status'),
    aiStatus: surface.querySelector('.ai-status'),
    tabBtns: [...surface.querySelectorAll('.tab-btn')],
    langBtns: [...surface.querySelectorAll('.lang-btn')],
    modeBtns: [...surface.querySelectorAll('.mode-btn')],
    tabThumb: surface.querySelector('[data-thumb="tab"]'),
    langThumb: surface.querySelector('[data-thumb="lang"]'),
    modeThumb: surface.querySelector('[data-thumb="mode"]'),
    colHeadDesc: surface.querySelector('.col-head-desc'),
    list: surface.querySelector('.list'),
    trayLeft: surface.querySelector('.tray-left'),
    applyBtn: surface.querySelector('.apply-btn'),
    footerRight: surface.querySelector('.footer-right'),
  };

  function syncSegmentedThumbs() {
    try {
      const moveThumb = (thumbEl, activeBtn) => {
        if (!thumbEl || !activeBtn) return;
        const left = activeBtn.offsetLeft;
        const width = activeBtn.offsetWidth;
        if (width > 0) {
          thumbEl.style.width = `${width}px`;
          thumbEl.style.transform = `translate3d(${left}px, 0, 0)`;
        }
      };
      moveThumb(
        domRefs.tabThumb,
        domRefs.tabBtns.find((b) => b.dataset.tab === state.category)
      );
      moveThumb(
        domRefs.langThumb,
        domRefs.langBtns.find((b) => b.dataset.lang === state.langMode)
      );
      moveThumb(
        domRefs.modeThumb,
        domRefs.modeBtns.find((b) => b.dataset.mode === state.recommendMode)
      );
    } catch {
      // Non-fatal in minimal mock DOM
    }
  }

  function detectActiveTheme() {
    try {
      const html = doc.documentElement;
      const body = doc.body;
      if (body && (body.classList.contains('dark') || body.classList.contains('theme-dark'))) return 'dark';
      if (body && (body.classList.contains('light') || body.classList.contains('theme-light'))) return 'light';
      if (html.classList.contains('dark') || html.classList.contains('theme-dark')) return 'dark';
      if (html.classList.contains('light') || html.classList.contains('theme-light')) return 'light';
      const inlineScheme = html.style.colorScheme;
      if (inlineScheme === 'light' || inlineScheme === 'dark') return inlineScheme;
      const bg = win.getComputedStyle ? win.getComputedStyle(body || html).backgroundColor : '';
      const rgb = bg && bg.match(/\d+/g);
      if (rgb && rgb.length >= 3) {
        const lum = (Number(rgb[0]) * 299 + Number(rgb[1]) * 587 + Number(rgb[2]) * 114) / 1000;
        if (Number(rgb[3] ?? 1) > 0) return lum > 140 ? 'light' : 'dark';
      }
      if (win.matchMedia && win.matchMedia('(prefers-color-scheme: light)').matches) {
        return 'light';
      }
    } catch {
      // Fallback dark
    }
    return 'dark';
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function highlightName(name, query) {
    const safeName = String(name || '');
    const q = String(query || '').trim();
    if (!q) return escapeHtml(safeName);
    const idx = safeName.toLowerCase().indexOf(q.toLowerCase());
    if (idx === -1) return escapeHtml(safeName);
    return (
      escapeHtml(safeName.slice(0, idx)) +
      '<mark>' +
      escapeHtml(safeName.slice(idx, idx + q.length)) +
      '</mark>' +
      escapeHtml(safeName.slice(idx + q.length))
    );
  }

  function computeAnchorPosition(editorEl) {
    let anchorRect = null;
    try {
      const sel = doc.getSelection ? doc.getSelection() : null;
      if (sel && sel.rangeCount > 0 && editorEl.contains(sel.anchorNode)) {
        const range = sel.getRangeAt(0).cloneRange();
        range.collapse(true);
        const rects = range.getClientRects ? range.getClientRects() : [];
        if (rects && rects.length > 0 && (rects[0].width > 0 || rects[0].height > 0)) {
          anchorRect = rects[0];
        } else {
          const br = range.getBoundingClientRect();
          if (br && (br.top > 0 || br.left > 0)) anchorRect = br;
        }
      }
    } catch {
      anchorRect = null;
    }

    const boxContainer =
      (typeof editorEl.closest === 'function' &&
        (editorEl.closest('[data-testid="agent-input-box"]') ||
          editorEl.closest('#antigravity\\.agentSidePanelInputBox'))) ||
      editorEl;
    const editorRect = boxContainer.getBoundingClientRect();
    const vw = win.innerWidth || 1024;
    const vh = win.innerHeight || 768;
    const panelWidth = Math.min(930, vw - 28);
    // Align cleanly centered above the wider composer box, clamped safely inside viewport
    const idealLeft = editorRect.left + (editorRect.width - panelWidth) / 2;
    const left = Math.max(14, Math.min(idealLeft, vw - panelWidth - 14));

    const spaceAbove = editorRect.top - 14;
    const spaceBelow = vh - editorRect.bottom - 14;
    const preferAbove = spaceAbove >= 280 || spaceAbove >= spaceBelow;

    if (preferAbove) {
      const bottomPx = Math.max(14, vh - editorRect.top + 10);
      return {
        placement: 'above',
        left: `${Math.round(left)}px`,
        bottom: `${Math.round(bottomPx)}px`,
        top: 'auto',
        maxHeight: `${Math.max(260, Math.min(560, Math.floor(spaceAbove - 6)))}px`,
      };
    }

    const topPx = Math.min(vh - 220, editorRect.bottom + 10);
    return {
      placement: 'below',
      left: `${Math.round(left)}px`,
      top: `${Math.round(Math.max(14, topPx))}px`,
      bottom: 'auto',
      maxHeight: `${Math.max(260, Math.min(560, Math.floor(spaceBelow - 6)))}px`,
    };
  }

  function positionSurface() {
    if (!state.isOpen || !state.activeEditor) return;
    const pos = computeAnchorPosition(state.activeEditor);
    surface.dataset.placement = pos.placement;
    surface.style.left = pos.left;
    surface.style.top = pos.top;
    surface.style.bottom = pos.bottom;
    surface.style.maxHeight = pos.maxHeight;
  }

  function splitSourceParts(sourceLabel) {
    const raw = String(sourceLabel || '').trim();
    if (!raw) return { main: '本地', sub: '' };
    const idx = raw.lastIndexOf(' · ');
    if (idx !== -1 && /工具/.test(raw.slice(idx + 3))) {
      return {
        main: raw.slice(0, idx).replace(/^插件\s*·\s*/, '插件 '),
        sub: raw.slice(idx + 3),
      };
    }
    return {
      main: raw.replace(/^插件\s*·\s*/, '插件 '),
      sub: '',
    };
  }

  function resolveItemLogoUrl(item) {
    if (!item || !item.logoKey) return '';
    const map = state.payload && state.payload.logoMap;
    const url = map && typeof map[item.logoKey] === 'string' ? map[item.logoKey] : '';
    if (!url) return '';
    if (url.startsWith('data:image/') || url.startsWith('https://')) return url;
    return '';
  }

  function renderUI() {
    if (!state.isOpen || !state.activeTrigger) return;
    ensureHostMounted();
    surface.dataset.theme = detectActiveTheme();

    const query = state.activeTrigger.query || '';
    const fullSnapshot = readEditorSnapshot(state.activeEditor);
    const draftContext = extractDraftFn(fullSnapshot.text, state.activeTrigger);
    const cleanedDraft = cleanDraftForRecommendation(draftContext);
    const includeNonSlash = Boolean(state.payload?.config?.includeAutoSkills);

    // Schedule optional AI recommendation when in AI mode
    scheduleAiRecommend(draftContext, query);

    // Header query display
    if (query) {
      domRefs.queryText.textContent = query;
      domRefs.queryText.classList.remove('is-placeholder');
      domRefs.contextBadge.hidden = true;
    } else if (cleanedDraft) {
      domRefs.queryText.textContent =
        state.recommendMode === 'ai' && state.aiSummary ? state.aiSummary : '推荐能力';
      domRefs.queryText.classList.add('is-placeholder');
      domRefs.contextBadge.hidden = true;
    } else {
      domRefs.queryText.textContent = '常用推荐 · 输入关键词筛选';
      domRefs.queryText.classList.add('is-placeholder');
      domRefs.contextBadge.hidden = true;
    }

    // AI status badge
    if (domRefs.aiStatus) {
      if (state.recommendMode === 'ai' && !query && cleanedDraft.length >= 3) {
        if (state.aiState === 'loading') {
          domRefs.aiStatus.hidden = false;
          domRefs.aiStatus.dataset.state = 'loading';
          domRefs.aiStatus.innerHTML = '<span class="trans-spinner"></span><span>AI 分析中</span>';
        } else if (state.aiState === 'ready' && state.aiPicksMap.size > 0) {
          domRefs.aiStatus.hidden = false;
          domRefs.aiStatus.dataset.state = 'ready';
          const sec = state.aiLatencyMs > 0 ? ` ${(state.aiLatencyMs / 1000).toFixed(1)}s` : '';
          domRefs.aiStatus.textContent = `AI 精选${sec}`;
        } else if (state.aiState === 'unconfigured') {
          domRefs.aiStatus.hidden = false;
          domRefs.aiStatus.dataset.state = 'warn';
          domRefs.aiStatus.textContent = '未配置 AI';
          domRefs.aiStatus.setAttribute('title', state.aiError || '请在设置中配置 AI 模型');
        } else if (state.aiState === 'fallback') {
          domRefs.aiStatus.hidden = false;
          domRefs.aiStatus.dataset.state = 'warn';
          domRefs.aiStatus.textContent = '已回退本地';
          domRefs.aiStatus.setAttribute('title', state.aiError || '');
        } else {
          domRefs.aiStatus.hidden = true;
        }
      } else {
        domRefs.aiStatus.hidden = true;
      }
    }

    // Translation indicator
    if (domRefs.transStatus) {
      domRefs.transStatus.hidden = !(state.langMode === 'zh' && state.translationState === 'loading');
    }
    if (domRefs.colHeadDesc) {
      domRefs.colHeadDesc.textContent = state.langMode === 'zh' ? '功能说明（中文）' : '功能说明（原文）';
    }

    // Language & mode buttons
    for (const btn of domRefs.langBtns) {
      btn.setAttribute('aria-pressed', btn.dataset.lang === state.langMode ? 'true' : 'false');
    }
    for (const btn of domRefs.modeBtns) {
      btn.setAttribute('aria-pressed', btn.dataset.mode === state.recommendMode ? 'true' : 'false');
    }

    // Helper: group entries cleanly in Plugins / Skills / MCP Servers / Agents / Rules order
    const GROUP_ORDER = ['plugin', 'skill', 'mcp', 'agent', 'rule'];
    const GROUP_META = {
      plugin: { label: 'Plugins', sub: '插件' },
      skill: { label: 'Skills', sub: '技能' },
      mcp: { label: 'MCP Servers', sub: 'MCP 服务' },
      agent: { label: 'Agents', sub: '智能体' },
      rule: { label: 'Rules', sub: '规则' },
    };

    function getUsageCount(entry) {
      const u = (state.payload.usageMap || {})[entry.item.id];
      return typeof u === 'number' ? u : typeof u?.count === 'number' ? u.count : 0;
    }

    function pickFrequentPerKind(entries, { minPerKind = 2, maxPerKind = 5 } = {}) {
      const buckets = new Map();
      for (const entry of entries) {
        const k = GROUP_ORDER.includes(entry.item.kind) ? entry.item.kind : 'skill';
        if (!buckets.has(k)) buckets.set(k, []);
        buckets.get(k).push(entry);
      }
      const picked = [];
      for (const k of GROUP_ORDER) {
        const list = buckets.get(k);
        if (!list || list.length === 0) continue;
        const sorted = [...list].sort((a, b) => {
          const uDiff = (b.usageBonus || 0) - (a.usageBonus || 0);
          if (Math.abs(uDiff) > 0.001) return uDiff;
          return (b.score || 0) - (a.score || 0);
        });
        const used = sorted.filter((e) => getUsageCount(e) > 0);
        if (used.length >= minPerKind) {
          picked.push(...used.slice(0, maxPerKind));
        } else {
          picked.push(...sorted.slice(0, Math.min(minPerKind, sorted.length)));
        }
      }
      return picked;
    }

    function pickLocalShortlist(entries, maxTotal = 9, maxPerKind = 3) {
      const counts = new Map();
      const kept = [];
      for (const entry of entries) {
        if (kept.length >= maxTotal) break;
        const k = entry.item.kind || 'skill';
        const c = counts.get(k) || 0;
        if (c >= maxPerKind) continue;
        counts.set(k, c + 1);
        kept.push(entry);
      }
      return kept;
    }

    function buildGroupedSections(entries, { sortByAi = false } = {}) {
      const buckets = new Map();
      for (const entry of entries) {
        const k = GROUP_ORDER.includes(entry.item.kind) ? entry.item.kind : 'skill';
        if (!buckets.has(k)) buckets.set(k, []);
        buckets.get(k).push(entry);
      }
      const sections = [];
      for (const k of GROUP_ORDER) {
        const list = buckets.get(k);
        if (!list || list.length === 0) continue;
        if (sortByAi) {
          list.sort((a, b) => (b.aiScore || 0) - (a.aiScore || 0));
        }
        sections.push({
          key: k,
          label: GROUP_META[k].label,
          sub: GROUP_META[k].sub,
          items: list,
        });
      }
      return sections;
    }

    // Compute counts & active tab display sections
    const countLimit = Math.max(500, (state.payload.items || []).length + 1);
    const aiReady =
      !query &&
      state.recommendMode === 'ai' &&
      state.aiPicksMap.size > 0;
    let displaySections = [];
    let expandFooter = null; // { label, action }

    for (const cat of CATEGORIES) {
      const catResults = state.ranker.rank({
        draftText: draftContext,
        query,
        category: cat,
        includeNonSlashSkills: includeNonSlash,
        usageOverride: state.payload.usageMap,
        limit: countLimit,
      });

      let tabBadgeCount = catResults.length;
      if (cat === 'recommended') {
        if (aiReady) {
          const picked = [];
          const rest = [];
          for (const entry of catResults) {
            const pick = state.aiPicksMap.get(entry.item.id);
            if (pick) {
              picked.push({
                ...entry,
                aiPick: true,
                aiScore: pick.score,
                aiReason: pick.reason || '',
              });
            } else {
              rest.push(entry);
            }
          }
          const frequentExtras = rest
            .filter((e) => getUsageCount(e) > 0)
            .sort((a, b) => (b.usageBonus || 0) - (a.usageBonus || 0))
            .slice(0, 4)
            .map((e) => ({ ...e, isFrequentExtra: true }));
          const frequentIdSet = new Set(frequentExtras.map((e) => e.item.id));
          const remainingLocal = rest.filter((e) => !frequentIdSet.has(e.item.id));

          tabBadgeCount = picked.length + frequentExtras.length;
          if (state.category === 'recommended') {
            const aiSections = buildGroupedSections(picked, { sortByAi: true });
            const baseSections = [...aiSections];
            if (frequentExtras.length > 0) {
              baseSections.push({
                key: 'frequent-extras',
                label: '常用推荐',
                sub: '最近高频使用',
                items: frequentExtras,
              });
            }
            const extraLocal = pickLocalShortlist(remainingLocal, 8, 3);
            if (state.showMoreLocal && extraLocal.length > 0) {
              const localSections = buildGroupedSections(extraLocal).map((s) => ({
                ...s,
                key: `local-${s.key}`,
                sub: `${s.sub} · 本地补充`,
              }));
              displaySections = [...baseSections, ...localSections];
              expandFooter = { label: '收起本地补充', action: 'toggle-more-local' };
            } else {
              displaySections = baseSections;
              if (extraLocal.length > 0) {
                expandFooter = {
                  label: `展开更多本地候选 (${extraLocal.length})`,
                  action: 'toggle-more-local',
                };
              }
            }
          }
        } else if (!query) {
          const isEmptyDraft = !cleanedDraft;
          const shortlist = isEmptyDraft
            ? pickFrequentPerKind(catResults, { minPerKind: 2, maxPerKind: 5 })
            : pickLocalShortlist(catResults, 9, 3);
          tabBadgeCount = shortlist.length;
          if (state.category === 'recommended') {
            if (state.showMoreLocal) {
              displaySections = buildGroupedSections(catResults.slice(0, 30));
              if (catResults.length > shortlist.length) {
                expandFooter = {
                  label: isEmptyDraft ? '仅显示常用推荐' : '仅显示精选推荐',
                  action: 'toggle-more-local',
                };
              }
            } else {
              displaySections = buildGroupedSections(shortlist).map((s) =>
                isEmptyDraft ? { ...s, sub: `${s.sub} · 常用` } : s
              );
              if (catResults.length > shortlist.length) {
                expandFooter = {
                  label: `展开更多本地候选 (前 ${Math.min(30, catResults.length)} 项)`,
                  action: 'toggle-more-local',
                };
              }
            }
          }
        } else {
          // Explicit //query search inside Recommended: still grouped, capped at 30
          const limited = catResults.slice(0, 30);
          tabBadgeCount = catResults.length;
          if (state.category === 'recommended') {
            displaySections = buildGroupedSections(limited);
          }
        }
      } else if (cat === state.category) {
        const limited = catResults.slice(0, 40);
        if (cat === 'skill_rule') {
          const hasSkill = limited.some((e) => e.item.kind === 'skill');
          const hasRule = limited.some((e) => e.item.kind === 'rule');
          displaySections =
            hasSkill && hasRule
              ? buildGroupedSections(limited)
              : [{ key: 'flat', label: '', sub: '', items: limited }];
        } else {
          displaySections = [{ key: 'flat', label: '', sub: '', items: limited }];
        }
      }

      const countEl = surface.querySelector(`[data-count="${cat}"]`);
      if (countEl) countEl.textContent = String(tabBadgeCount);
    }

    // Flatten rendered sections so keyboard navigation indices match DOM 1:1
    const flattened = [];
    for (const sec of displaySections) {
      for (const entry of sec.items) {
        flattened.push(entry);
      }
    }
    state.visibleResults = flattened;

    for (const btn of domRefs.tabBtns) {
      const selected = btn.dataset.tab === state.category;
      btn.setAttribute('aria-selected', selected ? 'true' : 'false');
    }

    if (state.activeIndex >= state.visibleResults.length) {
      state.activeIndex = Math.max(0, state.visibleResults.length - 1);
    }

    // Helper: filter noisy generic tags ("文本匹配", "高频使用", "官方内置") while keeping useful semantic hints
    function pickSubTag(entry) {
      if (entry.aiPick) return { text: 'AI', isAi: true };
      if (entry.isFrequentExtra) return { text: '常用', isAi: false };
      if (state.category === 'recommended' && Array.isArray(entry.reasons) && entry.reasons.length > 0) {
        const r = String(entry.reasons[0] || '');
        if (/^意图[:：]/.test(r)) return { text: r.replace(/^意图[:：]\s*/, ''), isAi: false };
      }
      return null;
    }

    function renderRowHtml(entry, idx) {
      const { item } = entry;
      const isChecked = state.selectedMap.has(item.id);
      const isActive = idx === state.activeIndex;
      const isSkill = item.kind === 'skill';
      const isPlugin = item.kind === 'plugin';
      const isRule = item.kind === 'rule';
      const isAgent = item.kind === 'agent';
      const isPluginBackedMcp = item.kind === 'mcp' && Boolean(item.pluginPath);
      const badgeTone = isPlugin || isPluginBackedMcp
        ? 'plugin'
        : isRule
          ? 'rule'
          : isAgent
            ? 'agent'
            : item.kind;
      const iconSvg = isSkill
        ? SVG_ICONS.skill
        : isRule
          ? SVG_ICONS.rule
          : isAgent
            ? SVG_ICONS.agent
            : isPlugin || isPluginBackedMcp
              ? SVG_ICONS.plugin
              : SVG_ICONS.mcp;
      const logoUrl = resolveItemLogoUrl(item);
      const iconHtml = logoUrl
        ? `<span class="kind-icon has-logo" data-fallback-kind="${escapeHtml(badgeTone)}"><img src="${escapeHtml(logoUrl)}" alt="" referrerpolicy="no-referrer" decoding="async" /></span>`
        : `<span class="kind-icon">${iconSvg}</span>`;
      const kindLabel = isSkill
        ? 'Skill'
        : isRule
          ? 'Rule'
          : isAgent
            ? 'Agent'
            : isPlugin
              ? 'Plugin'
              : isPluginBackedMcp
                ? 'Plugin MCP'
                : 'MCP';
      const isAiPick = Boolean(entry.aiPick);
      const subTag = pickSubTag(entry);
      const descText =
        state.langMode === 'zh' && item.zhDescription
          ? item.zhDescription
          : item.description || '';
      const src = splitSourceParts(item.sourceLabel);

      const officialTag =
        item.officialTier >= 1 || item.isOfficial
          ? 'builtin'
          : '';
      const sourceSubText = item.originLabel || src.sub || '';
      const sourceTitle = item.originUrl
        ? `${item.sourceLabel || ''} · ${item.originUrl}`
        : item.sourceLabel || '';

      const descInnerHtml =
        isAiPick && entry.aiReason
          ? `<span class="ai-reason-inline">${escapeHtml(entry.aiReason)}</span><span class="desc-sep"> · </span>${highlightName(descText, query)}`
          : highlightName(descText, query);

      return `
        <li class="row"
            role="option"
            data-idx="${idx}"
            data-id="${escapeHtml(item.id)}"
            data-kind="${escapeHtml(item.kind)}"
            data-badge-tone="${escapeHtml(badgeTone)}"
            data-official="${officialTag}"
            data-ai="${isAiPick ? 'true' : 'false'}"
            data-active="${isActive ? 'true' : 'false'}"
            data-checked="${isChecked ? 'true' : 'false'}"
            aria-selected="${isChecked ? 'true' : 'false'}">
          <button type="button" class="check-hit" data-action="toggle" data-idx="${idx}" tabindex="-1" aria-label="勾选 ${escapeHtml(item.name)}">
            <span class="check" aria-hidden="true">${SVG_ICONS.check}</span>
          </button>
          <div class="cell-name">
            ${iconHtml}
            <div class="name-stack">
              <span class="item-name" title="${escapeHtml(item.name)}">${highlightName(item.name, query)}</span>
              <span class="item-kind-sub">${kindLabel}${subTag ? `<span class="reason-tag${subTag.isAi ? ' is-ai' : ''}">${escapeHtml(subTag.text)}</span>` : ''}</span>
            </div>
          </div>
          <div class="cell-desc" data-idx="${idx}">
            <span class="desc-clamp">${descInnerHtml}<span class="cell-desc-mobile-source">${escapeHtml(src.main)}</span></span>
          </div>
          <div class="cell-source">
            <span class="source-pill" data-official="${officialTag}" title="${escapeHtml(sourceTitle)}">${escapeHtml(src.main)}</span>
            ${sourceSubText ? `<span class="source-sub" title="${escapeHtml(item.originUrl || sourceSubText)}">${escapeHtml(sourceSubText)}</span>` : ''}
          </div>
        </li>
      `;
    }

    // Multi-column candidate rows (with clean monochrome section headers)
    if (state.visibleResults.length === 0) {
      const label = CATEGORY_LABELS[state.category] || '能力';
      const emptyHint = query
        ? '按 ←/→ 切换其他分类，或删减关键词重试'
        : state.category === 'agent'
          ? '可将自定义 Agent (.md/.json) 放入 ~/.gemini/config/agents/ 或 .agents/agents/'
          : '请确认 ~/.gemini/config 下已配置对应内容';
      domRefs.list.innerHTML = `
        <li class="empty">
          <div class="empty-title">${query ? `未找到匹配 “${escapeHtml(query)}” 的 ${label}` : `暂无已安装的 ${label}`}</div>
          <div class="empty-sub">${emptyHint}</div>
        </li>
      `;
    } else {
      let runningIdx = 0;
      const htmlParts = [];
      let renderedGroups = 0;
      for (const sec of displaySections) {
        if (sec.label) {
          htmlParts.push(`
            <li class="group-header${renderedGroups > 0 ? ' is-spaced' : ''}" role="presentation">
              <span class="group-header-label">${escapeHtml(sec.label)}${sec.sub ? `<span class="group-header-sub">${escapeHtml(sec.sub)}</span>` : ''}</span>
              <span class="group-header-count">${sec.items.length}</span>
            </li>
          `);
          renderedGroups += 1;
        }
        for (const entry of sec.items) {
          htmlParts.push(renderRowHtml(entry, runningIdx));
          runningIdx += 1;
        }
      }
      if (expandFooter) {
        htmlParts.push(`
          <li class="expand-row" role="presentation">
            <button type="button" class="expand-btn" data-action="${escapeHtml(expandFooter.action)}">${escapeHtml(expandFooter.label)}</button>
          </li>
        `);
      }
      domRefs.list.innerHTML = htmlParts.join('');

      const activeRow = domRefs.list.querySelector('.row[data-active="true"]');
      if (activeRow && typeof activeRow.scrollIntoView === 'function') {
        activeRow.scrollIntoView({ block: 'nearest' });
      }
    }

    // Docked fixed-height tray (prevents vertical layout jump when checking first item!)
    const selectedCount = state.selectedMap.size;
    if (selectedCount > 0) {
      domRefs.trayLeft.innerHTML = [...state.selectedMap.values()]
        .map((item) => {
          const isPluginMcp = item.kind === 'mcp' && Boolean(item.pluginPath);
          const tone = isPluginMcp ? 'plugin' : item.kind;
          const chipLogo = resolveItemLogoUrl(item);
          return `
            <button type="button" class="chip" data-kind="${escapeHtml(item.kind)}" data-badge-tone="${escapeHtml(tone)}" data-remove-id="${escapeHtml(item.id)}" title="点击移除 ${escapeHtml(item.name)}">
              ${chipLogo ? `<img class="chip-logo" src="${escapeHtml(chipLogo)}" alt="" referrerpolicy="no-referrer" />` : ''}
              <span>${escapeHtml(item.name)}</span>
              ${SVG_ICONS.close}
            </button>
          `;
        })
        .join('');
      domRefs.applyBtn.disabled = false;
      domRefs.applyBtn.textContent = `插入已选 (${selectedCount}) ↵`;
      if (domRefs.footerRight) {
        domRefs.footerRight.textContent = `Enter 批量插入 ${selectedCount} 项`;
      }
    } else {
      domRefs.trayLeft.innerHTML =
        '<span class="tray-idle-text">点击方框或条目多选，已选胶囊会固定显示在这里</span>';
      domRefs.applyBtn.disabled = state.visibleResults.length === 0;
      domRefs.applyBtn.textContent = '插入当前项 ↵';
      if (domRefs.footerRight) {
        domRefs.footerRight.textContent = '单击多选 · 双击直接插入';
      }
    }

    hideDescPopover();
    positionSurface();
    syncSegmentedThumbs();
    scheduleRealtimeTranslateForVisible();
  }

  function openPopup(editorEl, trigger) {
    const wasOpen = state.isOpen;
    state.isOpen = true;
    state.activeEditor = editorEl;
    state.activeTrigger = trigger;

    if (!wasOpen) {
      state.activeIndex = 0;
      state.category = 'recommended';
      state.showMoreLocal = false;
      state.selectedMap.clear();
      // Prevents AgentInputBox's capture-phase document pointerdown guard from blurring editor on click
      host.setAttribute('data-select-popup', '');
      host.setAttribute('aria-hidden', 'false');
      surface.hidden = false;
      renderUI();
      const raf = win.requestAnimationFrame || ((cb) => setTimeout(cb, 0));
      raf(() => {
        if (state.isOpen) {
          surface.dataset.open = 'true';
          syncSegmentedThumbs();
        }
      });
    } else {
      renderUI();
    }
  }

  function closePopup({ markDismissed = false } = {}) {
    hideDescPopover();
    clearTimeout(aiReqTimer);
    aiReqTimer = null;
    if (markDismissed && state.activeTrigger?.tokenKey) {
      state.dismissedTokenKey = state.activeTrigger.tokenKey;
    }
    state.isOpen = false;
    state.activeTrigger = null;
    state.showMoreLocal = false;
    state.selectedMap.clear();
    surface.dataset.open = 'false';
    surface.hidden = true;
    host.removeAttribute('data-select-popup');
    host.setAttribute('aria-hidden', 'true');
  }

  function recordUsageSelection(items) {
    try {
      const ids = items.map((it) => it.id).filter(Boolean);
      if (ids.length === 0) return;
      const now = Date.now();
      state.payload.usageMap = state.payload.usageMap || {};
      for (const id of ids) {
        const prev = state.payload.usageMap[id];
        const prevCount =
          typeof prev === 'number' ? prev : typeof prev?.count === 'number' ? prev.count : 0;
        state.payload.usageMap[id] = { count: prevCount + 1, updatedAt: now };
      }
      if (typeof win.__agyPickerRecordUsage === 'function') {
        win.__agyPickerRecordUsage(JSON.stringify(ids));
      }
    } catch {
      // Non-fatal
    }
  }

  async function confirmSelection() {
    if (!state.isOpen || !state.activeEditor || !state.activeTrigger) return;
    let chosen = [...state.selectedMap.values()];
    if (chosen.length === 0 && state.visibleResults[state.activeIndex]) {
      chosen = [state.visibleResults[state.activeIndex].item];
    }
    if (chosen.length === 0) {
      closePopup({ markDismissed: true });
      return;
    }

    const editorEl = state.activeEditor;
    const trigger = state.activeTrigger;
    const tpl = state.payload?.config?.mcpTemplate || DEFAULT_MCP_TPL;

    closePopup({ markDismissed: false });
    state.dismissedTokenKey = null;

    state.isApplying = true;
    try {
      await applyInsertionToEditor(editorEl, trigger, chosen, tpl);
    } finally {
      state.isApplying = false;
    }
    recordUsageSelection(chosen);
  }

  function toggleIndexSelection(idx) {
    const entry = state.visibleResults[idx];
    if (!entry) return;
    const { item } = entry;
    if (state.selectedMap.has(item.id)) {
      state.selectedMap.delete(item.id);
    } else {
      state.selectedMap.set(item.id, item);
    }
    state.activeIndex = idx;
    renderUI();
  }

  function evaluateCurrentInputState() {
    try {
      if (state.isComposing || state.isApplying) return;
      const activeEl = doc.activeElement;
      const composer = resolveMainChatComposerFromTarget(activeEl);
      if (!composer) {
        if (state.isOpen) closePopup();
        return;
      }

      const snapshot = readEditorSnapshot(composer);
      const trigger = detectTriggerFn(snapshot.text, snapshot.caretOffset, {
        isComposing: state.isComposing,
        dismissedTokenKey: state.dismissedTokenKey,
      });

      if (state.dismissedTokenKey && trigger.tokenKey !== state.dismissedTokenKey && !trigger.active) {
        state.dismissedTokenKey = null;
      }

      if (trigger.active) {
        openPopup(composer, trigger);
      } else if (state.isOpen) {
        closePopup();
      }
    } catch {
      // Fail-safe silent degradation: never block native chat input
      if (state.isOpen) closePopup();
    }
  }

  // ---------------------------------------------------------------------------
  // Event Listeners (Minimal Intrusion, AbortController-Scoped for Instant Teardown)
  // ---------------------------------------------------------------------------
  const abortController = new AbortController();
  const { signal } = abortController;

  // Graceful fallback to unified inline SVG if any official logo image fails to load offline
  surface.addEventListener(
    'error',
    (e) => {
      try {
        const img = e.target;
        if (!img || img.tagName !== 'IMG') return;
        const wrap = img.closest('.kind-icon');
        if (wrap) {
          const kind = wrap.getAttribute('data-fallback-kind') || 'skill';
          wrap.classList.remove('has-logo');
          wrap.innerHTML = SVG_ICONS[kind] || SVG_ICONS.skill;
        } else {
          img.remove();
        }
      } catch {
        // Ignore
      }
    },
    { capture: true, signal }
  );

  // Hover popover for truncated descriptions (delegated, zero per-row listener leak)
  if (domRefs.list) {
    domRefs.list.addEventListener(
      'pointerover',
      (e) => {
        try {
          const target = e.target instanceof win.Element ? e.target : null;
          const cell = target ? target.closest('.cell-desc') : null;
          if (!cell || cell === hoveredDescEl) return;
          hideDescPopover();
          hoveredDescEl = cell;
          const idx = Number(cell.getAttribute('data-idx'));
          const entry = state.visibleResults[idx];
          if (!entry) return;
          hoverPopoverTimer = setTimeout(() => {
            if (hoveredDescEl === cell) {
              const reasonText = entry.aiPick && entry.aiReason
                ? `AI 推荐：${entry.aiReason}`
                : Array.isArray(entry.reasons) && entry.reasons.length > 0
                  ? `匹配依据：${entry.reasons.join(' · ')}`
                  : '';
              showDescPopover(cell, entry.item, reasonText);
            }
          }, 180);
        } catch {
          hideDescPopover();
        }
      },
      { signal }
    );
    domRefs.list.addEventListener(
      'pointerout',
      (e) => {
        try {
          if (!hoveredDescEl) return;
          const rel = e.relatedTarget instanceof win.Element ? e.relatedTarget : null;
          if (rel && hoveredDescEl.contains(rel)) return;
          hideDescPopover();
        } catch {
          hideDescPopover();
        }
      },
      { signal }
    );
    domRefs.list.addEventListener(
      'scroll',
      () => {
        if (hoveredDescEl) hideDescPopover();
      },
      { passive: true, signal }
    );
  }

  // Shadow DOM pointer interactions (keep focus inside composer!)
  surface.addEventListener(
    'pointerdown',
    (e) => {
      e.preventDefault();
    },
    { signal }
  );

  surface.addEventListener(
    'click',
    (e) => {
      try {
        const target = e.target instanceof win.Element ? e.target : null;
        if (!target) return;

        const modeBtn = target.closest('.mode-btn');
        if (modeBtn && modeBtn.dataset.mode) {
          const nextMode = modeBtn.dataset.mode === 'ai' ? 'ai' : 'local';
          state.recommendMode = nextMode;
          state.showMoreLocal = false;
          state.activeIndex = 0;
          lastAiSentKey = '';
          if (nextMode === 'local') {
            clearTimeout(aiReqTimer);
            aiReqTimer = null;
            state.aiState = 'idle';
            state.aiPicksMap.clear();
            state.aiSummary = '';
          }
          try {
            if (typeof win.__agyPickerSetRecommendMode === 'function') {
              win.__agyPickerSetRecommendMode(JSON.stringify({ mode: nextMode }));
            }
          } catch {
            // Ignore
          }
          renderUI();
          return;
        }

        const langBtn = target.closest('.lang-btn');
        if (langBtn && langBtn.dataset.lang) {
          if (langBtn.dataset.lang === 'zh' && state.translationState === 'offline') {
            requestedTranslateIds.clear();
          }
          state.langMode = langBtn.dataset.lang;
          renderUI();
          return;
        }

        const tabBtn = target.closest('.tab-btn');
        if (tabBtn && tabBtn.dataset.tab) {
          state.category = tabBtn.dataset.tab;
          state.activeIndex = 0;
          renderUI();
          return;
        }

        const removeChip = target.closest('[data-remove-id]');
        if (removeChip) {
          state.selectedMap.delete(removeChip.getAttribute('data-remove-id'));
          renderUI();
          return;
        }

        if (target.closest('[data-action="toggle-more-local"]')) {
          state.showMoreLocal = !state.showMoreLocal;
          state.activeIndex = 0;
          renderUI();
          return;
        }

        if (target.closest('.apply-btn')) {
          confirmSelection();
          return;
        }

        const toggleBox = target.closest('[data-action="toggle"]');
        if (toggleBox) {
          state.lastRowClick = { id: null, at: 0 };
          toggleIndexSelection(Number(toggleBox.getAttribute('data-idx')));
          return;
        }

        const row = target.closest('.row[data-idx]');
        if (row) {
          const idx = Number(row.getAttribute('data-idx'));
          const entry = state.visibleResults[idx];
          const now = Date.now();
          if (entry && state.lastRowClick.id === entry.item.id && now - state.lastRowClick.at < 350) {
            state.lastRowClick = { id: null, at: 0 };
            if (!state.selectedMap.has(entry.item.id)) {
              state.selectedMap.set(entry.item.id, entry.item);
            }
            state.activeIndex = idx;
            confirmSelection();
            return;
          }
          state.lastRowClick = { id: entry ? entry.item.id : null, at: now };
          toggleIndexSelection(idx);
        }
      } catch {
        closePopup();
      }
    },
    { signal }
  );

  // Composition tracking (never trigger or consume keys during Chinese/Japanese/Korean IME!)
  win.addEventListener(
    'compositionstart',
    () => {
      state.isComposing = true;
    },
    { capture: true, signal }
  );

  win.addEventListener(
    'compositionend',
    (e) => {
      state.isComposing = false;
      state.lastCompositionEndAt = Date.now();
      if (resolveMainChatComposerFromTarget(e.target) || state.isOpen) {
        scheduleEvaluate();
      }
    },
    { capture: true, signal }
  );

  // Capture-phase keydown: strictly zero interference when popup is closed or IME is composing!
  win.addEventListener(
    'keydown',
    (e) => {
      try {
        if (!state.isOpen || state.isComposing || e.isComposing || e.keyCode === 229) {
          return;
        }

        const composer = resolveMainChatComposerFromTarget(doc.activeElement);
        if (!composer) {
          closePopup();
          return;
        }

        if (e.key === 'ArrowDown' && !e.metaKey && !e.ctrlKey && !e.altKey) {
          e.preventDefault();
          e.stopImmediatePropagation();
          if (state.visibleResults.length > 0) {
            state.activeIndex = (state.activeIndex + 1) % state.visibleResults.length;
            renderUI();
          }
          return;
        }

        if (e.key === 'ArrowUp' && !e.metaKey && !e.ctrlKey && !e.altKey) {
          e.preventDefault();
          e.stopImmediatePropagation();
          if (state.visibleResults.length > 0) {
            state.activeIndex =
              (state.activeIndex - 1 + state.visibleResults.length) % state.visibleResults.length;
            renderUI();
          }
          return;
        }

        if ((e.key === ' ' || e.code === 'Space') && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey) {
          e.preventDefault();
          e.stopImmediatePropagation();
          if (state.visibleResults.length > 0) {
            toggleIndexSelection(state.activeIndex);
          }
          return;
        }

        if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey) {
          e.preventDefault();
          e.stopImmediatePropagation();
          const curIdx = CATEGORIES.indexOf(state.category);
          const delta = e.key === 'ArrowLeft' ? -1 : 1;
          state.category = CATEGORIES[(curIdx + delta + CATEGORIES.length) % CATEGORIES.length];
          state.activeIndex = 0;
          renderUI();
          return;
        }

        if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey) {
          e.preventDefault();
          e.stopImmediatePropagation();
          confirmSelection();
          return;
        }

        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopImmediatePropagation();
          closePopup({ markDismissed: true });
        }
      } catch {
        closePopup();
      }
    },
    { capture: true, signal }
  );

  // React to input, beforeinput, and keyup in CAPTURE phase (purely read-only, zero preventDefault/stopPropagation).
  // Capture phase is required because Lexical calls stopPropagation() on `input` and preventDefault() on `beforeinput`
  // before events can bubble to `document`.
  let rafPending = false;
  function scheduleEvaluate() {
    if (rafPending || state.isApplying) return;
    rafPending = true;
    const schedule = win.requestAnimationFrame || ((cb) => setTimeout(cb, 0));
    schedule(() => {
      rafPending = false;
      evaluateCurrentInputState();
    });
  }

  const NON_TRIGGER_KEYUPS = new Set([
    'Shift', 'Control', 'Alt', 'Meta', 'CapsLock',
    'Enter', 'Escape', 'Tab',
    'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
  ]);

  doc.addEventListener(
    'beforeinput',
    (e) => {
      if (state.isApplying || e.isComposing || state.isComposing) return;
      if (resolveMainChatComposerFromTarget(e.target) || state.isOpen) {
        scheduleEvaluate();
      }
    },
    { capture: true, signal }
  );

  doc.addEventListener(
    'input',
    (e) => {
      if (state.isApplying || e.isComposing || state.isComposing) return;
      if (resolveMainChatComposerFromTarget(e.target) || state.isOpen) {
        scheduleEvaluate();
      }
    },
    { capture: true, signal }
  );

  doc.addEventListener(
    'keyup',
    (e) => {
      if (state.isApplying || e.isComposing || state.isComposing) return;
      if (NON_TRIGGER_KEYUPS.has(e.key)) return;
      if (e.key === ' ' && state.isOpen) return;
      if (resolveMainChatComposerFromTarget(e.target) || state.isOpen) {
        scheduleEvaluate();
      }
    },
    { capture: true, signal }
  );

  doc.addEventListener(
    'pointerdown',
    (e) => {
      if (!state.isOpen) return;
      if (e.target === host || host.contains(e.target)) return;
      // Clicked outside floating panel
      const clickedComposer = resolveMainChatComposerFromTarget(e.target);
      if (!clickedComposer) {
        closePopup();
      } else {
        scheduleEvaluate();
      }
    },
    { signal }
  );

  win.addEventListener(
    'blur',
    () => {
      if (state.isOpen) closePopup();
    },
    { signal }
  );

  win.addEventListener(
    'resize',
    () => {
      if (state.isOpen) positionSurface();
    },
    { passive: true, signal }
  );

  // ---------------------------------------------------------------------------
  // Public Namespace API (`window.__agySlashMultiPicker`)
  // ---------------------------------------------------------------------------
  const api = {
    version: VERSION,
    mounted: true,
    updatePayload(nextPayload) {
      if (!nextPayload || typeof nextPayload !== 'object') return;
      state.payload = {
        ...state.payload,
        ...nextPayload,
        usageMap: {
          ...(state.payload.usageMap || {}),
          ...(nextPayload.usageMap || {}),
        },
      };
      if (nextPayload.config && nextPayload.config.translationState) {
        state.translationState = nextPayload.config.translationState;
      }
      if (nextPayload.config && nextPayload.config.recommendMode) {
        state.recommendMode = nextPayload.config.recommendMode === 'ai' ? 'ai' : 'local';
      }
      rebuildRanker();
      if (state.isOpen) renderUI();
    },
    applyAiRecommendations(msg) {
      if (!msg || typeof msg !== 'object') return;
      if (msg.draftKey && state.activeDraftKey && msg.draftKey !== state.activeDraftKey) {
        return; // Discard stale response from an earlier draft
      }
      if (msg.ok && !msg.fallback && Array.isArray(msg.picks)) {
        state.aiPicksMap = new Map(msg.picks.map((p) => [p.id, { score: p.score, reason: p.reason || '' }]));
        state.aiSummary = msg.summary || '';
        state.aiLatencyMs = msg.latencyMs || 0;
        state.aiState = 'ready';
        state.aiError = '';
        if (msg.draftKey) {
          aiClientCache.set(msg.draftKey, {
            picks: msg.picks,
            summary: state.aiSummary,
            latencyMs: state.aiLatencyMs,
          });
        }
      } else if (msg.fallback) {
        state.aiState = state.payload?.config?.aiConfigured === false ? 'unconfigured' : 'fallback';
        state.aiError = msg.error || 'AI 暂不可用，已回退本地匹配';
      }
      if (state.isOpen) renderUI();
    },
    applyTranslations(msg) {
      if (!msg || typeof msg !== 'object') return;
      const map = msg.translations || {};
      let updated = false;
      const items = state.payload.items || [];
      for (const item of items) {
        if (Object.prototype.hasOwnProperty.call(map, item.id) && map[item.id]) {
          item.zhDescription = map[item.id];
          updated = true;
        }
      }
      if (msg.translationState) {
        state.translationState = msg.translationState;
      }
      if (updated) {
        rebuildRanker();
      }
      if (state.isOpen) renderUI();
    },
    getStatus() {
      return {
        mounted: true,
        version: VERSION,
        isOpen: state.isOpen,
        itemCount: (state.payload?.items || []).length,
        composer: probeComposerStatus(),
      };
    },
    close() {
      closePopup();
    },
    evaluateNow() {
      evaluateCurrentInputState();
    },
    destroy() {
      hideDescPopover();
      clearTimeout(aiReqTimer);
      aiReqTimer = null;
      clearTimeout(translateReqTimer);
      translateReqTimer = null;
      requestedTranslateIds.clear();
      try {
        closePopup();
      } catch {
        // Ignore
      }
      abortController.abort();
      if (host.isConnected) {
        host.remove();
      }
      api.mounted = false;
      try {
        if (win[NAMESPACE] === api) {
          delete win[NAMESPACE];
        }
      } catch {
        win[NAMESPACE] = undefined;
      }
      return true;
    },
  };

  win[NAMESPACE] = api;
  return api;
}

/**
 * Installs the picker directly inside a given window/global environment (used by tests).
 */
export function installPickerRuntimeInWindow(targetWindow, payload) {
  const prevWin = globalThis.window;
  const prevDoc = globalThis.document;
  try {
    globalThis.window = targetWindow;
    globalThis.document = targetWindow.document;
    return runtimeFactory(
      {
        HOST_ID: HOST_ELEMENT_ID,
        NAMESPACE: GLOBAL_NAMESPACE,
        VERSION: RUNTIME_VERSION,
        DEFAULT_MCP_TPL: DEFAULT_MCP_TEMPLATE,
        SHADOW_CSS: PICKER_SHADOW_STYLES,
        detectTriggerFn: detectSlashTrigger,
        extractDraftFn: extractDraftWithoutTrigger,
        buildOfficialPillTokensFn: buildOfficialPillTokens,
        composeInsertionFn: composeInsertion,
        createRankerFn: createRanker,
      },
      payload
    );
  } finally {
    globalThis.window = prevWin;
    globalThis.document = prevDoc;
  }
}

/**
 * Generates a self-contained IIFE JavaScript bundle string for CDP `Page.addScriptToEvaluateOnNewDocument`
 * and `Runtime.evaluate`. Zero external fetches, zero global leaks outside `window.__agySlashMultiPicker`.
 */
export function buildInjectedScript(payload) {
  const safeJsonPayload = JSON.stringify(payload || {}).replace(/<\//g, '<\\/');

  return `(() => {
"use strict";
try {
  const DEFAULT_MCP_TEMPLATE = ${JSON.stringify(DEFAULT_MCP_TEMPLATE)};
  const CJK_REGEX = /[\\u3400-\\u9FFF\\uF900-\\uFAFF]/;
  const CJK_RUN_REGEX = /[\\u3400-\\u9FFF\\uF900-\\uFAFF]+/g;
  const ASCII_WORD_REGEX = /[A-Za-z0-9]+/g;
  const EN_STOPWORDS = new Set([
    "a","an","and","are","as","at","be","by","for","from","in","into",
    "is","it","of","on","or","that","the","this","to","use","when","with","you","your","can","will"
  ]);
  const CJK_STOP_CHARS = new Set(${JSON.stringify([...CJK_STOP_CHARS])});

  const INTENT_CONCEPTS = ${JSON.stringify(INTENT_CONCEPTS)};
  ${expandIntentTokens.toString()}
  ${splitIdentifierParts.toString()}
  ${tokenizeBilingual.toString()}
  ${cleanDraftForRecommendation.toString()}
  function isAcronymSubsequence(queryLower, targetNameLower) {
    if (!queryLower || queryLower.length < 2) return false;
    const segments = targetNameLower.split(/[-_./:]+/).filter(Boolean);
    if (segments.length >= 2) {
      const initials = segments.map((s) => s[0]).join("");
      if (initials.startsWith(queryLower)) return true;
    }
    if (queryLower.length > 8) return false;
    let qi = 0;
    for (let ti = 0; ti < targetNameLower.length && qi < queryLower.length; ti += 1) {
      if (targetNameLower[ti] === queryLower[qi]) qi += 1;
    }
    return qi === queryLower.length;
  }
  ${scoreQueryFilter.toString()}
  function getUsageBonus(usageEntry) {
    if (!usageEntry) return 0;
    const count = typeof usageEntry === "number" ? usageEntry : typeof usageEntry.count === "number" ? usageEntry.count : 0;
    if (count <= 0) return 0;
    let recencyFactor = 1;
    if (usageEntry && typeof usageEntry.updatedAt === "number") {
      const ageDays = Math.max(0, (Date.now() - usageEntry.updatedAt) / (1000 * 60 * 60 * 24));
      recencyFactor = 1 / (1 + ageDays / 30);
    }
    return Math.log1p(count) * (0.65 + 0.35 * recencyFactor);
  }
  ${createRanker.toString()}
  ${isTriggerWhitespace.toString()}
  ${detectSlashTrigger.toString()}
  ${extractDraftWithoutTrigger.toString()}
  ${formatMcpRoutingHint.toString()}
  function escapeRegExp(str) {
    return str.replace(/[.*+?^\${}()|[\\]\\\\]/g, "\\\\$&");
  }
  function extractExistingMcpHint(text, template = DEFAULT_MCP_TEMPLATE) {
    const tpl = typeof template === "string" && template.trim() ? template.trim() : DEFAULT_MCP_TEMPLATE;
    let regex = /\\[(?:优先使用\\s*MCP|Prefer\\s*MCP)\\s*[:：]\\s*([^\\]]+)\\]/i;
    const placeholderMatch = /^(.*?)(?:<list>|\\{list\\})(.*)$/.exec(tpl);
    if (placeholderMatch && (placeholderMatch[1] || placeholderMatch[2])) {
      const pre = escapeRegExp(placeholderMatch[1]);
      const post = escapeRegExp(placeholderMatch[2]);
      regex = new RegExp(pre + "(.+?)" + post);
    }
    const m = regex.exec(text);
    if (!m) return { existingMcps: [], strippedText: text };
    const existingMcps = m[1].split(/[,，]/).map((s) => s.trim()).filter(Boolean);
    const before = text.slice(0, m.index).replace(/[ \\t]+$/, "");
    const after = text.slice(m.index + m[0].length).replace(/^[ \\t]+/, "");
    const strippedText = before && after ? before + " " + after : before + after;
    return { existingMcps, strippedText };
  }
  ${buildOfficialPillTokens.toString()}
  ${composeInsertion.toString()}

  const factory = ${runtimeFactory.toString()};
  return factory(
    {
      HOST_ID: ${JSON.stringify(HOST_ELEMENT_ID)},
      NAMESPACE: ${JSON.stringify(GLOBAL_NAMESPACE)},
      VERSION: ${JSON.stringify(RUNTIME_VERSION)},
      DEFAULT_MCP_TPL: ${JSON.stringify(DEFAULT_MCP_TEMPLATE)},
      SHADOW_CSS: ${JSON.stringify(PICKER_SHADOW_STYLES)},
      detectTriggerFn: detectSlashTrigger,
      extractDraftFn: extractDraftWithoutTrigger,
      buildOfficialPillTokensFn: buildOfficialPillTokens,
      composeInsertionFn: composeInsertion,
      createRankerFn: createRanker,
    },
    ${safeJsonPayload}
  );
} catch (_err) {
  return null;
}
})();`;
}
