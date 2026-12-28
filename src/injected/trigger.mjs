/**
 * Pure `//` trigger detector and Skill/MCP insertion composer.
 * Shared identically between Node unit tests and browser runtime injection.
 */

import { DEFAULT_MCP_TEMPLATE } from '../config.mjs';

export function isTriggerWhitespace(ch) {
  return ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\u00A0';
}

/**
 * Detects whether `//<query>` is active at `caretOffset` inside `fullText`.
 * Strictly enforces:
 * - Only at start of input or immediately after whitespace (excludes https://, http://, file://, foo//bar, /a//b)
 * - Excludes IME composition state (isComposing === true)
 * - Closes on triple slash (`///`) or extra slash inside query (`//foo/bar`)
 */
export function detectSlashTrigger(
  fullText,
  caretOffset,
  { isComposing = false, dismissedTokenKey = null } = {}
) {
  if (isComposing) {
    return { active: false, reason: 'composing', shouldDismiss: false };
  }
  if (typeof fullText !== 'string' || typeof caretOffset !== 'number') {
    return { active: false, reason: 'invalid', shouldDismiss: false };
  }
  if (caretOffset < 2 || caretOffset > fullText.length) {
    return { active: false, reason: 'out-of-range', shouldDismiss: false };
  }

  // Walk backwards from caretOffset to nearest whitespace or index 0
  let tokenStart = caretOffset;
  while (tokenStart > 0 && !isTriggerWhitespace(fullText[tokenStart - 1])) {
    tokenStart -= 1;
  }

  // Walk forward from caretOffset to end of current non-whitespace token
  let tokenEnd = caretOffset;
  while (tokenEnd < fullText.length && !isTriggerWhitespace(fullText[tokenEnd])) {
    tokenEnd += 1;
  }

  // Must have at least two chars before caret within this token
  if (caretOffset - tokenStart < 2) {
    return { active: false, reason: 'short-token', shouldDismiss: false };
  }

  const fullToken = fullText.slice(tokenStart, tokenEnd);

  // Must start with '//' right at tokenStart (which is index 0 or preceded by whitespace)
  if (!fullToken.startsWith('//')) {
    return { active: false, reason: 'not-double-slash', shouldDismiss: false };
  }

  // Triple slash '///...' immediately closes and preserves literal text
  if (fullToken.startsWith('///')) {
    return { active: false, reason: 'triple-slash', shouldDismiss: true };
  }

  const query = fullToken.slice(2);
  // Any additional '/' inside the query (e.g. '//path/to/file') closes cleanly
  if (query.includes('/')) {
    return { active: false, reason: 'path-slash', shouldDismiss: true };
  }

  const tokenKey = `${tokenStart}:${fullToken}`;
  if (dismissedTokenKey && dismissedTokenKey === tokenKey) {
    return { active: false, reason: 'dismissed', shouldDismiss: false, tokenKey };
  }

  return {
    active: true,
    startOffset: tokenStart,
    endOffset: tokenEnd,
    caretOffset,
    rawToken: fullToken,
    query,
    tokenKey,
  };
}

/**
 * Removes the active `//<query>` token from `fullText` to yield pure surrounding draft text for BM25 ranking.
 */
export function extractDraftWithoutTrigger(fullText, trigger) {
  if (typeof fullText !== 'string') return '';
  if (!trigger || !trigger.active) return fullText;
  const before = fullText.slice(0, trigger.startOffset);
  const after = fullText.slice(trigger.endOffset);
  if (before.endsWith(' ') && after.startsWith(' ')) {
    return (before + after.slice(1)).trim();
  }
  return (before + after).trim();
}

export function formatMcpRoutingHint(mcpNames = [], template = DEFAULT_MCP_TEMPLATE) {
  const unique = [];
  const seen = new Set();
  for (const raw of mcpNames) {
    const clean = typeof raw === 'string' ? raw.trim() : '';
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    unique.push(clean);
  }
  if (unique.length === 0) return '';

  const tpl = typeof template === 'string' && template.trim() ? template.trim() : DEFAULT_MCP_TEMPLATE;
  const listStr = unique.join(', ');
  if (tpl.includes('<list>')) {
    return tpl.replace(/<list>/g, listStr);
  }
  if (tpl.includes('{list}')) {
    return tpl.replace(/\{list\}/g, listStr);
  }
  return `${tpl} ${listStr}`;
}

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function extractExistingMcpHint(text, template = DEFAULT_MCP_TEMPLATE) {
  const tpl = typeof template === 'string' && template.trim() ? template.trim() : DEFAULT_MCP_TEMPLATE;
  let regex = /\[(?:优先使用\s*MCP|Prefer\s*MCP)\s*[:：]\s*([^\]]+)\]/i;

  const placeholderMatch = /^(.*?)(?:<list>|\{list\})(.*)$/.exec(tpl);
  if (placeholderMatch && (placeholderMatch[1] || placeholderMatch[2])) {
    const pre = escapeRegExp(placeholderMatch[1]);
    const post = escapeRegExp(placeholderMatch[2]);
    regex = new RegExp(`${pre}(.+?)${post}`);
  }

  const m = regex.exec(text);
  if (!m) {
    return { existingMcps: [], strippedText: text };
  }

  const existingMcps = m[1]
    .split(/[,，]/)
    .map((s) => s.trim())
    .filter(Boolean);

  const before = text.slice(0, m.index).replace(/[ \t]+$/, '');
  const after = text.slice(m.index + m[0].length).replace(/^[ \t]+/, '');
  const strippedText = before && after ? `${before} ${after}` : before + after;
  return { existingMcps, strippedText };
}

/**
 * Composes final input box text after removing `//<query>`, prepending selected `/skill-a /skill-b`
 * at the very beginning of the message, and merging selected MCP servers into the routing hint.
 */
export function composeInsertion({
  fullText = '',
  triggerStart = 0,
  triggerEnd = 0,
  selectedItems = [],
  mcpTemplate = DEFAULT_MCP_TEMPLATE,
} = {}) {
  const normalizedFull = String(fullText).replace(/\u00A0/g, ' ');
  const safeStart = Math.max(0, Math.min(triggerStart, normalizedFull.length));
  const safeEnd = Math.max(safeStart, Math.min(triggerEnd, normalizedFull.length));

  const newSkills = [];
  const newMcps = [];

  for (const item of selectedItems || []) {
    if (!item || typeof item !== 'object') continue;
    if (item.kind === 'skill') {
      if (item.slashInsertable === false) continue;
      const clean = String(item.name || '').trim().replace(/^\/+/, '');
      if (clean) newSkills.push(clean);
    } else if (item.kind === 'mcp') {
      if (item.exportedSkillName && String(item.exportedSkillName).trim()) {
        newSkills.push(String(item.exportedSkillName).trim().replace(/^\/+/, ''));
      } else {
        const clean = String(item.name || '').trim();
        if (clean) newMcps.push(clean);
      }
    }
  }

  // 1. Remove `//<query>` cleanly without leaving double horizontal spaces
  let before = normalizedFull.slice(0, safeStart);
  let after = normalizedFull.slice(safeEnd);

  if (/[ \t]$/.test(before) && /^[ \t]/.test(after)) {
    after = after.replace(/^[ \t]+/, '');
  } else if (before === '') {
    after = after.replace(/^[ \t]+/, '');
  } else if (after === '') {
    before = before.replace(/[ \t]+$/, '');
  }

  const cursorAnchorInDraft = before.length;
  const draftWithoutTrigger = before + after;

  // 2. Extract any already-present leading `/skill-x /skill-y` sequence at start of draft
  const leadingSkillRegex = /^([ \t]*)((?:\/[A-Za-z0-9_.:-]+(?:[ \t]+|$))+)/;
  const leadingMatch = leadingSkillRegex.exec(draftWithoutTrigger);

  const existingSkills = [];
  let remainder = draftWithoutTrigger;
  let strippedLeadingLen = 0;

  if (leadingMatch) {
    strippedLeadingLen = leadingMatch[0].length;
    const rawTokens = leadingMatch[2].trim().split(/[ \t]+/).filter(Boolean);
    for (const tok of rawTokens) {
      existingSkills.push(tok.replace(/^\/+/, ''));
    }
    remainder = draftWithoutTrigger.slice(strippedLeadingLen);
  }

  const mergedSkills = [];
  const seenSkills = new Set();
  for (const s of [...existingSkills, ...newSkills]) {
    if (!s || seenSkills.has(s)) continue;
    seenSkills.add(s);
    mergedSkills.push(s);
  }

  // 3. Extract & merge any existing MCP routing hint block
  const { existingMcps, strippedText } = extractExistingMcpHint(remainder, mcpTemplate);
  const mergedMcps = [];
  const seenMcps = new Set();
  for (const m of [...existingMcps, ...newMcps]) {
    if (!m || seenMcps.has(m)) continue;
    seenMcps.add(m);
    mergedMcps.push(m);
  }

  const bodyText = strippedText.trim();
  const skillPrefix = mergedSkills.map((s) => `/${s}`).join(' ');
  const mcpHint = formatMcpRoutingHint(mergedMcps, mcpTemplate);

  // 4. Assemble final message string & intuitive next caret position
  const segments = [];
  if (skillPrefix) segments.push(skillPrefix);
  if (bodyText) segments.push(bodyText);
  if (mcpHint) segments.push(mcpHint);

  let finalText = segments.join(' ');
  let caretOffset = finalText.length;

  if (!bodyText) {
    if (skillPrefix && !mcpHint) {
      finalText = `${skillPrefix} `;
      caretOffset = finalText.length;
    } else if (skillPrefix && mcpHint) {
      finalText = `${skillPrefix}  ${mcpHint}`;
      caretOffset = skillPrefix.length + 1;
    } else if (!skillPrefix && mcpHint) {
      finalText = `${mcpHint} `;
      caretOffset = finalText.length;
    }
  } else {
    const relativeInBody = Math.max(
      0,
      Math.min(bodyText.length, cursorAnchorInDraft - strippedLeadingLen)
    );
    const bodyStartOffset = skillPrefix ? skillPrefix.length + 1 : 0;
    caretOffset = bodyStartOffset + relativeInBody;
  }

  return {
    text: finalText,
    caretOffset,
    skills: mergedSkills,
    AddedSkills: newSkills,
    mcps: mergedMcps,
    skillPrefix,
    mcpHint,
    bodyText,
  };
}
