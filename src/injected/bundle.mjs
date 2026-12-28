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
  composeInsertion,
} from './trigger.mjs';
import {
  splitIdentifierParts,
  tokenizeBilingual,
  cleanDraftForRecommendation,
  scoreQueryFilter,
  createRanker,
} from '../ranker/bm25.mjs';
import { DEFAULT_MCP_TEMPLATE } from '../config.mjs';

export const HOST_ELEMENT_ID = 'agy-slash-multi-picker-host';
export const GLOBAL_NAMESPACE = '__agySlashMultiPicker';
export const RUNTIME_VERSION = '0.1.2';

/**
 * Self-contained runtime factory executed inside the renderer window (or a simulated window in tests).
 * Must not depend on outer module closures when serialized via `.toString()`.
 */
export function runtimeFactory(deps, initialPayload) {
  const {
    HOST_ID,
    NAMESPACE,
    VERSION,
    SHADOW_CSS,
    detectTriggerFn,
    extractDraftFn,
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
        // Ignore Lexical's dummy trailing <br> inside an otherwise empty paragraph
        const parent = el.parentNode;
        const isDummyBr =
          parent &&
          parent.childNodes.length === 1 &&
          isBlockElement(parent);
        if (!isDummyBr) {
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
        const isDummyBr = parent && parent.childNodes.length === 1 && isBlockElement(parent);
        if (!isDummyBr) {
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

  async function execRangeEdit(editorEl, startOffset, endOffset, insertText) {
    const startPt = resolveDomPointAtLinearOffset(editorEl, startOffset);
    const endPt = resolveDomPointAtLinearOffset(editorEl, endOffset);
    if (!setDomSelectionRange(startPt, endPt)) return false;
    await waitForEditorSync();

    const beforeText = readEditorSnapshot(editorEl).text;
    const expectedText =
      beforeText.slice(0, startOffset) + insertText + beforeText.slice(endOffset);

    if (typeof doc.execCommand === 'function') {
      const ok =
        insertText === ''
          ? doc.execCommand('delete', false)
          : doc.execCommand('insertText', false, insertText);
      if (ok) {
        await waitForEditorSync();
        const afterText = readEditorSnapshot(editorEl).text;
        if (
          afterText === expectedText ||
          afterText.replace(/\u00A0/g, ' ') === expectedText.replace(/\u00A0/g, ' ')
        ) {
          return true;
        }
      }
    }

    // Standard plain-text paste fallback (handled natively by Lexical's paste listener)
    if (
      insertText !== '' &&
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
        const afterPaste = readEditorSnapshot(editorEl).text;
        if (
          afterPaste === expectedText ||
          afterPaste.replace(/\u00A0/g, ' ') === expectedText.replace(/\u00A0/g, ' ')
        ) {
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

    // Primary path: surgical reverse-order DOM Range + selectionchange + execCommand/paste edits
    // Preserves inline @mention decorator pills, multiline breaks, undo stack, and React state
    // without touching any private/minified Lexical internals!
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
  // ---------------------------------------------------------------------------
  const CATEGORIES = ['recommended', 'skill', 'mcp'];
  const CATEGORY_LABELS = {
    recommended: '推荐',
    skill: 'Skill',
    mcp: 'MCP',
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
    activeIndex: 0,
    selectedMap: new Map(), // id -> item
    visibleResults: [],
  };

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

  surface.innerHTML = `
    <div class="header">
      <div class="query-box">
        <span class="slash-glyph">//</span>
        <span class="context-dot" hidden></span>
        <span class="query-text is-placeholder"></span>
      </div>
      <div class="tabs" role="tablist">
        <button type="button" class="tab-btn" data-tab="recommended" role="tab" aria-selected="true">
          <span>推荐</span><span class="tab-count" data-count="recommended"></span>
        </button>
        <button type="button" class="tab-btn" data-tab="skill" role="tab" aria-selected="false">
          <span>Skill</span><span class="tab-count" data-count="skill"></span>
        </button>
        <button type="button" class="tab-btn" data-tab="mcp" role="tab" aria-selected="false">
          <span>MCP</span><span class="tab-count" data-count="mcp"></span>
        </button>
      </div>
    </div>
    <ul class="list"></ul>
    <div class="selected-tray" hidden>
      <div class="chips"></div>
      <button type="button" class="apply-btn"></button>
    </div>
    <div class="footer">
      <div class="hints">
        <span class="hint"><kbd>↑</kbd><kbd>↓</kbd>移动</span>
        <span class="hint"><kbd>Space</kbd>多选</span>
        <span class="hint"><kbd>Tab</kbd>分类</span>
        <span class="hint"><kbd>Esc</kbd>关闭</span>
      </div>
      <span class="enter-action"></span>
    </div>
  `;

  shadow.append(styleEl, surface);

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
    contextDot: surface.querySelector('.context-dot'),
    tabBtns: [...surface.querySelectorAll('.tab-btn')],
    list: surface.querySelector('.list'),
    tray: surface.querySelector('.selected-tray'),
    chips: surface.querySelector('.chips'),
    applyBtn: surface.querySelector('.apply-btn'),
    enterAction: surface.querySelector('.enter-action'),
  };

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
    const refLeft = anchorRect ? Math.max(editorRect.left, anchorRect.left - 16) : editorRect.left;
    const vw = win.innerWidth || 1024;
    const vh = win.innerHeight || 768;
    const panelWidth = Math.min(500, vw - 24);
    const left = Math.max(12, Math.min(refLeft, vw - panelWidth - 12));

    const spaceAbove = editorRect.top - 12;
    const spaceBelow = vh - editorRect.bottom - 12;
    const preferAbove = spaceAbove >= 250 || spaceAbove >= spaceBelow;

    if (preferAbove) {
      const bottomPx = Math.max(12, vh - editorRect.top + 8);
      return {
        placement: 'above',
        left: `${Math.round(left)}px`,
        bottom: `${Math.round(bottomPx)}px`,
        top: 'auto',
        maxHeight: `${Math.max(190, Math.min(410, Math.floor(spaceAbove - 6)))}px`,
      };
    }

    const topPx = Math.min(vh - 180, editorRect.bottom + 8);
    return {
      placement: 'below',
      left: `${Math.round(left)}px`,
      top: `${Math.round(Math.max(12, topPx))}px`,
      bottom: 'auto',
      maxHeight: `${Math.max(190, Math.min(410, Math.floor(spaceBelow - 6)))}px`,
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

  function renderUI() {
    if (!state.isOpen || !state.activeTrigger) return;
    ensureHostMounted();
    surface.dataset.theme = detectActiveTheme();

    const query = state.activeTrigger.query || '';
    const fullSnapshot = readEditorSnapshot(state.activeEditor);
    const draftContext = extractDraftFn(fullSnapshot.text, state.activeTrigger);
    const cleanedDraft = cleanDraftForRecommendation(draftContext);
    const includeNonSlash = Boolean(state.payload?.config?.includeAutoSkills);

    // Header query display
    if (query) {
      domRefs.queryText.textContent = query;
      domRefs.queryText.classList.remove('is-placeholder');
      domRefs.contextDot.hidden = true;
    } else if (cleanedDraft) {
      domRefs.queryText.textContent = '基于当前草稿智能推荐';
      domRefs.queryText.classList.add('is-placeholder');
      domRefs.contextDot.hidden = false;
    } else {
      domRefs.queryText.textContent = '输入关键词筛选 Skill 或 MCP…';
      domRefs.queryText.classList.add('is-placeholder');
      domRefs.contextDot.hidden = true;
    }

    // Compute exact counts per category (without capping badge counts at 80)
    const countLimit = Math.max(500, (state.payload.items || []).length + 1);
    for (const cat of CATEGORIES) {
      const catResults = state.ranker.rank({
        draftText: draftContext,
        query,
        category: cat,
        includeNonSlashSkills: includeNonSlash,
        usageOverride: state.payload.usageMap,
        limit: countLimit,
      });
      if (cat === state.category) {
        state.visibleResults = catResults.slice(0, 36);
      }
      const countEl = surface.querySelector(`[data-count="${cat}"]`);
      if (countEl) countEl.textContent = String(catResults.length);
    }

    for (const btn of domRefs.tabBtns) {
      const selected = btn.dataset.tab === state.category;
      btn.setAttribute('aria-selected', selected ? 'true' : 'false');
    }

    if (state.activeIndex >= state.visibleResults.length) {
      state.activeIndex = Math.max(0, state.visibleResults.length - 1);
    }

    // Candidate rows
    if (state.visibleResults.length === 0) {
      const label = CATEGORY_LABELS[state.category] || '能力';
      domRefs.list.innerHTML = `
        <li class="empty">
          <div class="empty-title">${query ? `未找到匹配 “${escapeHtml(query)}” 的 ${label}` : `暂无可用 ${label}`}</div>
          <div class="empty-sub">${query ? '按 Tab 切换其他分类，或删减关键词重试' : '请确认 ~/.gemini/config 下已配置 Skills 或 MCP'}</div>
        </li>
      `;
    } else {
      domRefs.list.innerHTML = state.visibleResults
        .map(({ item }, idx) => {
          const isChecked = state.selectedMap.has(item.id);
          const isActive = idx === state.activeIndex;
          const isSkill = item.kind === 'skill';
          const prefix = isSkill ? '/' : '◈';
          const kindText = isSkill ? 'Skill' : 'MCP';
          return `
            <li class="row"
                role="option"
                data-idx="${idx}"
                data-id="${escapeHtml(item.id)}"
                data-kind="${escapeHtml(item.kind)}"
                data-active="${isActive ? 'true' : 'false'}"
                data-checked="${isChecked ? 'true' : 'false'}"
                aria-selected="${isChecked ? 'true' : 'false'}">
              <span class="check" data-action="toggle" data-idx="${idx}">
                <svg viewBox="0 0 12 12"><polyline points="2.2 6.3 5 9.1 9.8 3.2"></polyline></svg>
              </span>
              <div class="row-main">
                <div class="row-top">
                  <span class="item-title">
                    <span class="kind-prefix">${prefix}</span>
                    <span>${highlightName(item.name, query)}</span>
                  </span>
                  <span class="badges">
                    <span class="badge-source">${escapeHtml(item.sourceLabel || '')}</span>
                    <span class="badge-kind">${kindText}</span>
                  </span>
                </div>
                <div class="item-desc">${escapeHtml(item.description || '')}</div>
              </div>
            </li>
          `;
        })
        .join('');

      const activeRow = domRefs.list.querySelector('.row[data-active="true"]');
      if (activeRow && typeof activeRow.scrollIntoView === 'function') {
        activeRow.scrollIntoView({ block: 'nearest' });
      }
    }

    // Selected tray
    const selectedCount = state.selectedMap.size;
    if (selectedCount > 0) {
      domRefs.tray.hidden = false;
      domRefs.chips.innerHTML = [...state.selectedMap.values()]
        .map((item) => {
          const prefix = item.kind === 'skill' ? '/' : '◈ ';
          return `
            <span class="chip" data-kind="${escapeHtml(item.kind)}" data-remove-id="${escapeHtml(item.id)}" title="点击移除">
              <span>${prefix}${escapeHtml(item.name)}</span>
              <span class="chip-x">×</span>
            </span>
          `;
        })
        .join('');
      domRefs.applyBtn.textContent = `插入已选 (${selectedCount}) ↵`;
      domRefs.enterAction.innerHTML = `<kbd>Enter</kbd> 插入 ${selectedCount} 项`;
    } else {
      domRefs.tray.hidden = true;
      domRefs.chips.innerHTML = '';
      domRefs.enterAction.innerHTML =
        state.visibleResults.length > 0 ? '<kbd>Enter</kbd> 插入当前项' : '';
    }

    positionSurface();
  }

  function openPopup(editorEl, trigger) {
    const wasOpen = state.isOpen;
    state.isOpen = true;
    state.activeEditor = editorEl;
    state.activeTrigger = trigger;

    if (!wasOpen) {
      state.activeIndex = 0;
      state.category = 'recommended';
      state.selectedMap.clear();
      // Prevents AgentInputBox's capture-phase document pointerdown guard from blurring editor on click
      host.setAttribute('data-select-popup', '');
      host.setAttribute('aria-hidden', 'false');
      surface.hidden = false;
      renderUI();
      const raf = win.requestAnimationFrame || ((cb) => setTimeout(cb, 0));
      raf(() => {
        if (state.isOpen) surface.dataset.open = 'true';
      });
    } else {
      renderUI();
    }
  }

  function closePopup({ markDismissed = false } = {}) {
    if (markDismissed && state.activeTrigger?.tokenKey) {
      state.dismissedTokenKey = state.activeTrigger.tokenKey;
    }
    state.isOpen = false;
    state.activeTrigger = null;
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
    const tpl = state.payload?.config?.mcpTemplate || DEFAULT_MCP_TEMPLATE;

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

        if (target.closest('.apply-btn')) {
          confirmSelection();
          return;
        }

        const toggleBox = target.closest('[data-action="toggle"]');
        if (toggleBox) {
          toggleIndexSelection(Number(toggleBox.getAttribute('data-idx')));
          return;
        }

        const row = target.closest('.row[data-idx]');
        if (row) {
          const idx = Number(row.getAttribute('data-idx'));
          if (state.selectedMap.size > 0) {
            toggleIndexSelection(idx);
          } else {
            state.activeIndex = idx;
            confirmSelection();
          }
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

        if (e.key === 'Tab' && !e.metaKey && !e.ctrlKey && !e.altKey) {
          e.preventDefault();
          e.stopImmediatePropagation();
          const curIdx = CATEGORIES.indexOf(state.category);
          const delta = e.shiftKey ? -1 : 1;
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
    'ArrowUp', 'ArrowDown',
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
      rebuildRanker();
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
        SHADOW_CSS: PICKER_SHADOW_STYLES,
        detectTriggerFn: detectSlashTrigger,
        extractDraftFn: extractDraftWithoutTrigger,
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
  ${composeInsertion.toString()}

  const factory = ${runtimeFactory.toString()};
  return factory(
    {
      HOST_ID: ${JSON.stringify(HOST_ELEMENT_ID)},
      NAMESPACE: ${JSON.stringify(GLOBAL_NAMESPACE)},
      VERSION: ${JSON.stringify(RUNTIME_VERSION)},
      SHADOW_CSS: ${JSON.stringify(PICKER_SHADOW_STYLES)},
      detectTriggerFn: detectSlashTrigger,
      extractDraftFn: extractDraftWithoutTrigger,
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
