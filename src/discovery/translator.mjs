import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { resolveUserDataDir } from '../config.mjs';
import { redactInlineSecrets } from './mcp.mjs';

const DEFAULT_TRANSLATE_ENDPOINT = 'https://translate.googleapis.com/translate_a/single';
const CJK_CHAR_REGEX = /[\u3400-\u9FFF\uF900-\uFAFF]/g;
const ASCII_LETTER_REGEX = /[A-Za-z]/g;
const MCP_TOOL_PREFIX_REGEX = /^(\d+\s*个工具（[^）]*）：)\s*(.+)$/;

export function hashTranslationSource(text) {
  return crypto.createHash('sha256').update(String(text || '')).digest('hex').slice(0, 20);
}

/**
 * Returns true if the description already reads in Chinese or contains too little English prose to translate.
 */
export function shouldSkipTranslation(text) {
  if (typeof text !== 'string') return true;
  const trimmed = text.trim();
  if (!trimmed || trimmed.length < 4) return true;
  if (/^MCP\s+服务\s+\S+$/.test(trimmed)) return true;
  if (/^提供\s*\d+\s*个工具：/.test(trimmed)) return true;

  const cjkMatches = trimmed.match(CJK_CHAR_REGEX) || [];
  const letterMatches = trimmed.match(ASCII_LETTER_REGEX) || [];
  if (letterMatches.length < 4) return true;

  const meaningfulLen = cjkMatches.length + letterMatches.length;
  if (meaningfulLen > 0 && cjkMatches.length / meaningfulLen >= 0.35) {
    return true;
  }
  return false;
}

/**
 * Splits MCP descriptions like `38 个工具（a, b）：Clicks on element` so tool names stay untranslated.
 */
export function splitTranslatableSegment(rawText) {
  const safe = redactInlineSecrets(String(rawText || '').trim());
  const prefixMatch = MCP_TOOL_PREFIX_REGEX.exec(safe);
  if (prefixMatch) {
    return {
      prefix: prefixMatch[1] + ' ',
      body: prefixMatch[2].trim(),
    };
  }
  return { prefix: '', body: safe };
}

function parseGoogleTranslateResponse(json) {
  if (!Array.isArray(json) || !Array.isArray(json[0])) return '';
  return json[0]
    .map((part) => (Array.isArray(part) && typeof part[0] === 'string' ? part[0] : ''))
    .join('')
    .trim();
}

export async function requestGoogleTranslate(
  text,
  {
    fetchFn = globalThis.fetch,
    endpoint = DEFAULT_TRANSLATE_ENDPOINT,
    targetLang = 'zh-CN',
    timeoutMs = 7000,
  } = {}
) {
  if (typeof fetchFn !== 'function') {
    throw new Error('fetch API unavailable');
  }
  const url = `${endpoint}?client=gtx&sl=auto&tl=${encodeURIComponent(targetLang)}&dt=t`;
  const body = `q=${encodeURIComponent(text)}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchFn(url, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
      },
      body,
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const json = await res.json();
    return parseGoogleTranslateResponse(json);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Persistent SHA-256-keyed cache for sanitized Chinese capability summaries.
 * Stored strictly inside user standard data dir (never in repo or Antigravity install dir).
 */
export class TranslationStore {
  constructor({ dataDir, platform, env, homedir } = {}) {
    this.dir = dataDir || resolveUserDataDir({ platform, env, homedir });
    this.filePath = path.join(this.dir, 'translations-zh.json');
    this.entries = {}; // hash -> translated string
    this._loaded = false;
  }

  load() {
    this._loaded = true;
    try {
      if (!fs.existsSync(this.filePath)) {
        this.entries = {};
        return this.entries;
      }
      const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
      if (parsed && typeof parsed === 'object' && parsed.entries && typeof parsed.entries === 'object') {
        this.entries = parsed.entries;
      } else {
        this.entries = {};
      }
    } catch {
      this.entries = {};
    }
    return this.entries;
  }

  get(sourceText) {
    if (!this._loaded) this.load();
    const key = hashTranslationSource(sourceText);
    const val = this.entries[key];
    return typeof val === 'string' && val.trim() ? val : '';
  }

  setMany(pairs) {
    if (!this._loaded) this.load();
    let changed = false;
    for (const [sourceText, translated] of pairs) {
      if (!sourceText || typeof translated !== 'string' || !translated.trim()) continue;
      const key = hashTranslationSource(sourceText);
      if (this.entries[key] !== translated.trim()) {
        this.entries[key] = translated.trim();
        changed = true;
      }
    }
    if (changed) this.save();
    return changed;
  }

  save() {
    try {
      fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
      const tmpPath = `${this.filePath}.tmp.${process.pid}`;
      fs.writeFileSync(
        tmpPath,
        JSON.stringify({ version: 1, entries: this.entries }, null, 2),
        { encoding: 'utf8', mode: 0o600 }
      );
      fs.renameSync(tmpPath, this.filePath);
    } catch {
      // Non-fatal if user data directory is read-only
    }
  }
}

/**
 * Applies cached Chinese translations to catalog items synchronously (zero latency).
 */
export function applyCachedTranslations(items = [], store) {
  let translatedCount = 0;
  let pendingCount = 0;
  for (const item of items) {
    if (!item || typeof item.description !== 'string') continue;
    if (item.kind === 'rule') {
      if (!item.zhDescription) item.zhDescription = item.description;
      continue;
    }
    const { prefix, body } = splitTranslatableSegment(item.description);
    if (shouldSkipTranslation(body)) {
      if (!item.zhDescription) item.zhDescription = item.description;
      continue;
    }
    const cached = store.get(body);
    if (cached) {
      item.zhDescription = `${prefix}${cached}`;
      translatedCount += 1;
    } else {
      pendingCount += 1;
    }
  }
  return { translatedCount, pendingCount };
}

/**
 * Batch-translates uncached sanitized English capability descriptions via Google Translate.
 * Uses polite throttling, line-count validation with single-item fallback, and full offline resilience.
 */
export async function translateMissingDescriptions(
  items = [],
  store,
  {
    fetchFn = globalThis.fetch,
    endpoint = DEFAULT_TRANSLATE_ENDPOINT,
    batchMaxItems = 10,
    batchMaxChars = 2800,
    delayMs = 200,
    onBatch = null,
    shouldStop = () => false,
  } = {}
) {
  if (!store._loaded) store.load();

  // Deduplicate unique uncached English bodies
  const pendingBodies = [];
  const seen = new Set();
  for (const item of items) {
    if (!item || typeof item.description !== 'string') continue;
    if (item.kind === 'rule') continue;
    const { body } = splitTranslatableSegment(item.description);
    if (shouldSkipTranslation(body) || store.get(body) || seen.has(body)) continue;
    seen.add(body);
    pendingBodies.push(body);
  }

  if (pendingBodies.length === 0) {
    return { translated: 0, failed: 0, offline: false };
  }

  // Group into compact newline-delimited batches
  const batches = [];
  let curBatch = [];
  let curLen = 0;
  for (const rawBody of pendingBodies) {
    const singleLine = rawBody.replace(/[\r\n]+/g, ' ').trim();
    if (
      curBatch.length > 0 &&
      (curBatch.length >= batchMaxItems || curLen + singleLine.length + 1 > batchMaxChars)
    ) {
      batches.push(curBatch);
      curBatch = [];
      curLen = 0;
    }
    curBatch.push({ rawBody, singleLine });
    curLen += singleLine.length + 1;
  }
  if (curBatch.length > 0) batches.push(curBatch);

  let translated = 0;
  let failed = 0;
  let consecutiveErrors = 0;

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  for (let bIdx = 0; bIdx < batches.length; bIdx += 1) {
    if (shouldStop()) break;
    const batch = batches[bIdx];
    const joined = batch.map((x) => x.singleLine).join('\n');
    const newPairs = [];

    try {
      const resultText = await requestGoogleTranslate(joined, { fetchFn, endpoint });
      consecutiveErrors = 0;
      const lines = resultText.split(/\r?\n/).map((l) => l.trim());

      if (lines.length === batch.length && lines.every(Boolean)) {
        for (let i = 0; i < batch.length; i += 1) {
          newPairs.push([batch[i].rawBody, lines[i]]);
        }
      } else {
        // Fallback: translate items individually if Google merged/split a line
        for (const entry of batch) {
          if (shouldStop()) break;
          try {
            const singleZh = await requestGoogleTranslate(entry.singleLine, { fetchFn, endpoint });
            if (singleZh) {
              newPairs.push([entry.rawBody, singleZh]);
            } else {
              failed += 1;
            }
          } catch {
            failed += 1;
          }
          if (delayMs > 0) await sleep(Math.min(180, delayMs));
        }
      }
    } catch {
      failed += batch.length;
      consecutiveErrors += 1;
      if (consecutiveErrors >= 2) {
        return { translated, failed, offline: true };
      }
    }

    if (newPairs.length > 0) {
      store.setMany(newPairs);
      translated += newPairs.length;

      // Update live item objects and emit delta map for instant renderer update
      const deltaMap = {};
      for (const item of items) {
        const { prefix, body } = splitTranslatableSegment(item.description);
        const zh = store.get(body);
        if (zh) {
          const formatted = `${prefix}${zh}`;
          if (item.zhDescription !== formatted) {
            item.zhDescription = formatted;
            deltaMap[item.id] = formatted;
          }
        }
      }
      if (typeof onBatch === 'function' && Object.keys(deltaMap).length > 0) {
        await onBatch(deltaMap, { translated, total: pendingBodies.length });
      }
    }

    if (bIdx < batches.length - 1 && delayMs > 0 && !shouldStop()) {
      await sleep(delayMs);
    }
  }

  return { translated, failed, offline: false };
}
