import crypto from 'node:crypto';
import {
  AI_PROVIDER_DEFAULTS,
  DEFAULT_AI_MAX_ITEMS,
  DEFAULT_AI_TIMEOUT_MS,
  isLoopbackHost,
  normalizeAiProvider,
  normalizeAiThinkingLevel,
} from '../config.mjs';
import { redactInlineSecrets } from '../discovery/mcp.mjs';
import { expandIntentTokens } from './bm25.mjs';

const SYSTEM_PROMPT = [
  'You are a precision tool-routing engine inside an IDE chat composer.',
  'Given the user draft for THIS turn, workspace signals, soft local intent hints, and a list of available capabilities (plugin, skill, mcp, agent, rule), select ONLY the capabilities that directly improve this turn.',
  'Decision Rules:',
  '1. Understand spoken intent, not just literal keywords:',
  '   - Asking to be questioned, interviewed, grilled, clarified, or stress-tested (e.g. "问我", "追问", "拷问", "问几个问题", "帮我理清", "拿不准", "对齐方案") -> strongly prioritize interactive interviewing / grilling / questionnaire / clarification skills.',
  '   - UI / layout / visual polish ("太丑", "配色", "排版", "响应式") -> UI/design/CSS skills.',
  '   - Bugs / console errors / regressions ("报错", "排查", "慢") -> debugging or browser inspection tools.',
  '   - Docs / APIs / papers / media / office files -> specialized domain tools over generic helpers.',
  '2. Prefer specialized tools over broad generic tools. Do NOT pick a generic reasoning/thinking MCP merely because the draft contains words like "问题", "问我", "思考", or "方案" when specialized interactive skills exist in candidates.',
  '3. Surface complementary variants when genuinely helpful: if 2-4 closely related skills/variants directly fit the explicit request (e.g. a quick interview skill and a doc-capturing interview variant, or a skill paired with an inspection MCP), include them so the user can choose.',
  '4. Quality over padding: calibrate score honestly (0.90-1.00 = exact fit; 0.75-0.89 = strong fit/variant; omit items below 0.70). Returning 1-3 sharp picks beats padding to maxPicks with weak matches.',
  '5. Do not recommend items listed in alreadyAttachedIds unless essential.',
  '6. Copy every "id" verbatim from candidates. Never invent or alter IDs.',
  'Output Format:',
  '- Return ONLY valid JSON (no markdown fences, no commentary).',
  '- "summary": concise Simplified Chinese phrase describing the turn intent (<= 24 chars).',
  '- "reason": concrete Simplified Chinese phrase explaining what THIS tool does for THIS turn (<= 20 chars). Avoid generic filler like "适合当前任务" or "与需求相关".',
  'Schema: {"summary":"string","picks":[{"id":"string","score":0.0,"reason":"string"}]}',
].join('\n');

export function hashDraftContext({
  draftText,
  catalogVersion,
  workspaceSignals = [],
  attachedIds = [],
  provider,
  model,
  thinkingLevel = 'auto',
  customHint = '',
  maxItems = DEFAULT_AI_MAX_ITEMS,
}) {
  const h = crypto.createHash('sha256');
  h.update(String(draftText || '').trim());
  h.update('\0');
  h.update(String(catalogVersion || ''));
  h.update('\0');
  h.update(workspaceSignals.join(','));
  h.update('\0');
  h.update([...attachedIds].sort().join(','));
  h.update('\0');
  h.update(`${provider}:${model}:${thinkingLevel}:${maxItems}`);
  h.update('\0');
  h.update(String(customHint || '').trim());
  return h.digest('hex').slice(0, 20);
}

/**
 * Validates and resolves AI provider configuration.
 * Enforces HTTPS for remote endpoints (plain HTTP is allowed strictly on loopback).
 */
export function resolveAiConfig(options = {}) {
  const provider = normalizeAiProvider(options.aiProvider);
  const preset = AI_PROVIDER_DEFAULTS[provider] || AI_PROVIDER_DEFAULTS.ollama;
  const rawBaseUrl = String(options.aiBaseUrl || '').trim() || preset.baseUrl;
  const baseUrl = rawBaseUrl.replace(/\/+$/, '');
  const model = String(options.aiModel || '').trim() || preset.model;
  const apiKey = String(options.aiApiKey || '').trim();
  const timeoutMs = Math.min(20000, Math.max(1500, Number(options.aiTimeoutMs) || DEFAULT_AI_TIMEOUT_MS));
  const maxItems = Math.min(12, Math.max(3, Number(options.aiMaxItems) || DEFAULT_AI_MAX_ITEMS));
  const thinkingLevel = normalizeAiThinkingLevel(options.aiThinkingLevel);
  const customHint = String(options.aiCustomHint || '').trim().slice(0, 240);

  let urlValid = false;
  let urlError = '';
  try {
    const parsed = new URL(baseUrl);
    if (parsed.protocol === 'https:') {
      urlValid = true;
    } else if (parsed.protocol === 'http:' && isLoopbackHost(parsed.hostname)) {
      urlValid = true;
    } else {
      urlError = '远程 AI 接口必须使用 https://（仅本地回环地址允许 http://）';
    }
  } catch {
    urlError = `无效的 AI Base URL: ${baseUrl}`;
  }

  const missingKey = preset.requiresApiKey && !apiKey;
  const configured = urlValid && !missingKey && Boolean(model);
  const statusReason = !urlValid
    ? urlError
    : missingKey
      ? `缺少 ${provider} API Key（请在设置中填写或设置环境变量 AGY_AI_API_KEY）`
      : !model
        ? '未指定模型名称'
        : '';

  return {
    provider,
    baseUrl,
    model,
    apiKey,
    requiresApiKey: preset.requiresApiKey,
    timeoutMs,
    maxItems,
    thinkingLevel,
    customHint,
    configured,
    statusReason,
  };
}

/**
 * Selects a balanced, high-signal candidate pool (<= maxCandidates) so neither large Plugin/MCP
 * sets nor large Skill libraries starve each other out, while never leaking rule file contents.
 */
export function selectCandidatePool(items = [], draftText = '', ranker = null, { maxCandidates = 72 } = {}) {
  const byId = new Map();
  const pushItem = (item) => {
    if (!item || !item.id || byId.has(item.id)) return false;
    if (item.kind === 'skill' && item.slashInsertable === false) return false;
    byId.set(item.id, item);
    return true;
  };

  const hasRuleIntent = /规则|规范|约束|rule|guideline|gemini\.md|agents\.md/i.test(draftText || '');
  const rankedEntries =
    ranker && typeof ranker.rank === 'function'
      ? ranker.rank({ draftText, query: '', category: 'recommended', limit: Math.max(maxCandidates * 3, 200) })
      : items.map((item) => ({ item }));

  // 1. Reserve top cross-type matches from local BM25 + intent expansion first
  //    (ensures specialized Skills like interview/grill skills always reach the AI even with 35+ plugins/MCPs)
  let topCount = 0;
  for (const entry of rankedEntries) {
    if (topCount >= 28 || byId.size >= maxCandidates) break;
    if (entry.item?.kind === 'rule' && !hasRuleIntent) continue;
    if (pushItem(entry.item)) topCount += 1;
  }

  // 2. Fair per-kind quotas ordered by relevance (prevents plugins+MCPs from starving Skills)
  const quotas = [
    { kind: 'skill', max: 20 },
    { kind: 'plugin', max: 14 },
    { kind: 'mcp', max: 14 },
    { kind: 'agent', max: 6 },
  ];
  for (const { kind, max } of quotas) {
    let added = 0;
    for (const entry of rankedEntries) {
      if (byId.size >= maxCandidates || added >= max) break;
      if (entry.item?.kind !== kind) continue;
      if (pushItem(entry.item)) added += 1;
    }
  }

  // 3. Fill any remaining slots in ranked order (skipping rules unless explicitly requested)
  for (const entry of rankedEntries) {
    if (byId.size >= maxCandidates) break;
    if (entry.item?.kind === 'rule' && !hasRuleIntent) continue;
    pushItem(entry.item);
  }

  return [...byId.values()].slice(0, maxCandidates).map((it) => {
    // NEVER send user rule file contents (e.g. private GEMINI.md text) to external AI!
    const rawSummary =
      it.kind === 'rule'
        ? `Rule file ${it.name}`
        : String(it.zhDescription || it.description || '').replace(/\s+/g, ' ').trim();
    const safeSummary = redactInlineSecrets(rawSummary).slice(0, 140);
    const entry = {
      id: it.id,
      kind: it.kind,
      name: it.displayName && it.kind === 'plugin' ? it.displayName : it.name,
      summary: safeSummary,
    };
    if (it.isOfficial || (it.officialTier || 0) > 0) entry.builtin = true;
    return entry;
  });
}

export function buildAiUserPrompt({
  draftText,
  candidates,
  workspaceSignals = [],
  attachedIds = [],
  topUsedIds = [],
  customHint = '',
  maxItems = 6,
}) {
  const safeDraft = redactInlineSecrets(String(draftText || '').trim()).slice(0, 1200);
  const { matchedConcepts } = expandIntentTokens(safeDraft);
  const payload = {
    draft: safeDraft,
    maxPicks: maxItems,
    matchedLocalIntents: matchedConcepts.length > 0 ? matchedConcepts.slice(0, 4) : undefined,
    workspaceSignals: workspaceSignals.slice(0, 10),
    alreadyAttachedIds: attachedIds.slice(0, 12),
    frequentlyUsedIds: topUsedIds.slice(0, 6),
    userPreferenceHint: customHint ? redactInlineSecrets(customHint).slice(0, 240) : undefined,
    candidates,
  };
  return JSON.stringify(payload);
}

export function extractJsonObject(rawText) {
  if (typeof rawText !== 'string') return null;
  const trimmed = rawText.trim();
  if (!trimmed) return null;

  try {
    return JSON.parse(trimmed);
  } catch {
    // Strip markdown ```json fences or surrounding commentary
  }

  const fenceMatch = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  if (fenceMatch && fenceMatch[1]) {
    try {
      return JSON.parse(fenceMatch[1].trim());
    } catch {
      // Continue
    }
  }

  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    try {
      return JSON.parse(trimmed.slice(firstBrace, lastBrace + 1));
    } catch {
      return null;
    }
  }
  return null;
}

export function parseAndValidateAiResponse(rawText, validIdSet, maxItems = DEFAULT_AI_MAX_ITEMS) {
  const parsed = extractJsonObject(rawText);
  if (!parsed || typeof parsed !== 'object') {
    return { picks: [], summary: '' };
  }

  const rawPicks = Array.isArray(parsed.picks)
    ? parsed.picks
    : Array.isArray(parsed.recommendations)
      ? parsed.recommendations
      : [];

  const picks = [];
  const seen = new Set();
  for (const entry of rawPicks) {
    if (!entry || typeof entry !== 'object') continue;
    const id = typeof entry.id === 'string' ? entry.id.trim() : '';
    if (!id || seen.has(id) || (validIdSet && !validIdSet.has(id))) continue;
    seen.add(id);

    const rawScore = Number(entry.score);
    const score = Number.isFinite(rawScore) ? Math.max(0, Math.min(1, rawScore)) : 0.7;
    const reason =
      typeof entry.reason === 'string'
        ? entry.reason.replace(/\s+/g, ' ').trim().slice(0, 36)
        : '';
    picks.push({ id, score, reason });
    if (picks.length >= maxItems) break;
  }

  const summary =
    typeof parsed.summary === 'string'
      ? parsed.summary.replace(/\s+/g, ' ').trim().slice(0, 72)
      : '';

  return { picks, summary };
}

export async function probeLocalOllama({
  baseUrl = 'http://127.0.0.1:11434',
  fetchFn = globalThis.fetch,
  timeoutMs = 700,
} = {}) {
  if (typeof fetchFn !== 'function') return { available: false, models: [] };
  const cleanOrigin = String(baseUrl || 'http://127.0.0.1:11434').replace(/\/v1\/?$/, '').replace(/\/+$/, '');
  let parsed;
  try {
    parsed = new URL(cleanOrigin);
    if (!isLoopbackHost(parsed.hostname)) return { available: false, models: [] };
  } catch {
    return { available: false, models: [] };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchFn(`${cleanOrigin}/api/tags`, { signal: controller.signal });
    if (!res.ok) return { available: false, models: [] };
    const json = await res.json();
    const models = Array.isArray(json?.models)
      ? json.models.map((m) => (typeof m?.name === 'string' ? m.name : '')).filter(Boolean)
      : [];
    return { available: true, models };
  } catch {
    return { available: false, models: [] };
  } finally {
    clearTimeout(timer);
  }
}

async function readErrorSnippet(res) {
  try {
    const raw = await res.text();
    if (!raw) return '';
    try {
      const parsed = JSON.parse(raw);
      const msg = parsed?.error?.message || parsed?.message || '';
      if (typeof msg === 'string' && msg.trim()) return msg.trim().slice(0, 180);
    } catch {
      // Plain text error body
    }
    return raw.replace(/\s+/g, ' ').trim().slice(0, 180);
  } catch {
    return '';
  }
}

function buildGeminiThinkingConfig(model, requestedLevel = 'auto') {
  const m = String(model || '').toLowerCase();
  if (m.startsWith('gemini-2.0') || m.startsWith('gemini-1.5')) return null;
  const level = requestedLevel === 'auto' ? 'minimal' : requestedLevel;
  if (m.startsWith('gemini-2.5')) {
    const budgetMap = {
      minimal: 0,
      low: 1024,
      medium: 4096,
      high: 8192,
      xhigh: 24576,
    };
    return { thinkingBudget: budgetMap[level] ?? 0 };
  }
  // Gemini 3/4/Helium/Hydrogen/Carbon/Neon default to high thinking; minimal gives sub-second routing
  return { thinkingLevel: level };
}

function mapOpenAiReasoningEffort(model, requestedLevel = 'auto') {
  const isReasoningModel = /^(o\d|gpt-[56])/i.test(String(model || '').trim());
  if (requestedLevel === 'auto') {
    return isReasoningModel ? 'low' : '';
  }
  if (requestedLevel === 'xhigh') {
    return /^gpt-6/i.test(String(model || '').trim()) ? 'xhigh' : 'high';
  }
  return requestedLevel;
}

function mapAnthropicEffort(requestedLevel = 'auto') {
  if (requestedLevel === 'auto' || requestedLevel === 'minimal') return 'low';
  return requestedLevel; // 'low' | 'medium' | 'high' | 'xhigh'
}

export async function listProviderModels(options = {}, { fetchFn = globalThis.fetch, timeoutMs = 8000 } = {}) {
  const cfg = resolveAiConfig(options);
  if (!cfg.configured && cfg.requiresApiKey && !cfg.apiKey) {
    return { ok: false, provider: cfg.provider, models: [], error: cfg.statusReason };
  }
  if (cfg.provider === 'ollama') {
    const res = await probeLocalOllama({ baseUrl: cfg.baseUrl, fetchFn, timeoutMs: Math.min(timeoutMs, 2000) });
    return {
      ok: res.available,
      provider: 'ollama',
      models: res.models,
      error: res.available ? '' : '未检测到运行中的 Ollama (127.0.0.1:11434)',
    };
  }
  if (typeof fetchFn !== 'function') {
    return { ok: false, provider: cfg.provider, models: [], error: 'fetch API unavailable' };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    let url = '';
    const headers = { Accept: 'application/json' };
    if (cfg.provider === 'gemini') {
      url = `${cfg.baseUrl}/models?pageSize=200`;
      headers['x-goog-api-key'] = cfg.apiKey;
    } else if (cfg.provider === 'anthropic') {
      url = `${cfg.baseUrl}/models?limit=100`;
      headers['x-api-key'] = cfg.apiKey;
      headers['anthropic-version'] = '2023-06-01';
    } else {
      url = `${cfg.baseUrl}/models`;
      if (cfg.apiKey) headers.Authorization = `Bearer ${cfg.apiKey}`;
    }

    const res = await fetchFn(url, { method: 'GET', headers, signal: controller.signal });
    if (!res.ok) {
      const snippet = await readErrorSnippet(res);
      return {
        ok: false,
        provider: cfg.provider,
        models: [],
        error: `${cfg.provider} HTTP ${res.status}${snippet ? `: ${snippet}` : ''}`,
      };
    }

    const json = await res.json();
    let models = [];
    if (cfg.provider === 'gemini') {
      models = (Array.isArray(json?.models) ? json.models : [])
        .filter((m) => {
          const methods = Array.isArray(m?.supportedGenerationMethods) ? m.supportedGenerationMethods : [];
          if (methods.length > 0 && !methods.includes('generateContent')) return false;
          const id = String(m?.name || '').replace(/^models\//, '');
          return Boolean(id) && !/(embedding|imagen|veo|tts|aqa|bison|gecko)/i.test(id);
        })
        .map((m) => String(m.name).replace(/^models\//, ''));
    } else {
      models = (Array.isArray(json?.data) ? json.data : [])
        .map((m) => (typeof m?.id === 'string' ? m.id.trim() : ''))
        .filter((id) => Boolean(id) && !/(whisper|tts|embedding|dall-e|moderation|realtime|audio|transcribe|sora)/i.test(id));
    }

    const unique = [...new Set(models)].sort((a, b) => a.localeCompare(b));
    return { ok: true, provider: cfg.provider, models: unique, error: '' };
  } catch (err) {
    return {
      ok: false,
      provider: cfg.provider,
      models: [],
      error: err?.name === 'AbortError' ? `拉取模型超时 (>${timeoutMs}ms)` : err?.message || '拉取模型失败',
    };
  } finally {
    clearTimeout(timer);
  }
}

async function callProviderJson(cfg, userPrompt, { fetchFn = globalThis.fetch, signal } = {}) {
  if (typeof fetchFn !== 'function') {
    throw new Error('fetch API unavailable');
  }

  if (cfg.provider === 'gemini') {
    const url = `${cfg.baseUrl}/models/${encodeURIComponent(cfg.model)}:generateContent`;
    const sendGemini = (thinkingConfig) => {
      const generationConfig = {
        temperature: 0.1,
        responseMimeType: 'application/json',
      };
      if (thinkingConfig) {
        generationConfig.thinkingConfig = thinkingConfig;
      }
      return fetchFn(url, {
        method: 'POST',
        signal,
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': cfg.apiKey,
        },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
          contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
          generationConfig,
        }),
      });
    };

    const initialThinking = buildGeminiThinkingConfig(cfg.model, cfg.thinkingLevel);
    let res = await sendGemini(initialThinking);
    if (!res.ok && res.status === 400 && initialThinking) {
      const snippet = await readErrorSnippet(res);
      if (/thinking/i.test(snippet)) {
        // Fallback cleanly if this Gemini model does not support the chosen thinkingConfig field
        const altThinking = initialThinking.thinkingLevel ? { thinkingBudget: 0 } : null;
        res = await sendGemini(altThinking);
        if (!res.ok && res.status === 400 && altThinking) {
          const snippet2 = await readErrorSnippet(res);
          if (/thinking/i.test(snippet2)) {
            res = await sendGemini(null);
          } else {
            throw new Error(`Gemini HTTP 400${snippet2 ? `: ${snippet2}` : ''}`);
          }
        }
      } else {
        throw new Error(`Gemini HTTP 400${snippet ? `: ${snippet}` : ''}`);
      }
    }
    if (!res.ok) {
      const snippet = await readErrorSnippet(res);
      throw new Error(`Gemini HTTP ${res.status}${snippet ? `: ${snippet}` : ''}`);
    }
    const json = await res.json();
    return (
      json?.candidates?.[0]?.content?.parts
        ?.filter((p) => p?.thought !== true && typeof p?.text === 'string')
        .map((p) => p.text)
        .join('') || ''
    );
  }

  if (cfg.provider === 'anthropic') {
    const sendAnthropic = (effort) => {
      const body = {
        model: cfg.model,
        max_tokens: 1024,
        temperature: 0.1,
        system: SYSTEM_PROMPT,
        messages: [{ role: 'user', content: userPrompt }],
      };
      if (effort) {
        body.output_config = { effort };
      }
      return fetchFn(`${cfg.baseUrl}/messages`, {
        method: 'POST',
        signal,
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': cfg.apiKey,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify(body),
      });
    };

    const effort = mapAnthropicEffort(cfg.thinkingLevel);
    let res = await sendAnthropic(effort);
    if (!res.ok && res.status === 400 && effort) {
      const snippet = await readErrorSnippet(res);
      if (/output_config|effort/i.test(snippet)) {
        res = await sendAnthropic('');
      } else {
        throw new Error(`Anthropic HTTP 400${snippet ? `: ${snippet}` : ''}`);
      }
    }
    if (!res.ok) {
      const snippet = await readErrorSnippet(res);
      throw new Error(`Anthropic HTTP ${res.status}${snippet ? `: ${snippet}` : ''}`);
    }
    const json = await res.json();
    return (
      json?.content
        ?.map((b) => (b?.type === 'text' && typeof b.text === 'string' ? b.text : ''))
        .join('') || ''
    );
  }

  // OpenAI-compatible & Ollama (/v1/chat/completions)
  const headers = { 'Content-Type': 'application/json' };
  if (cfg.apiKey) headers.Authorization = `Bearer ${cfg.apiKey}`;
  const reasoningEffort = mapOpenAiReasoningEffort(cfg.model, cfg.thinkingLevel);
  const baseBody = {
    model: cfg.model,
    temperature: 0.1,
    max_tokens: 512,
    messages: [
      { role: 'system', content: SYSTEM_PROMPT },
      { role: 'user', content: userPrompt },
    ],
  };

  const withOptions = {
    ...baseBody,
    response_format: { type: 'json_object' },
    ...(reasoningEffort ? { reasoning_effort: reasoningEffort } : {}),
  };

  let res = await fetchFn(`${cfg.baseUrl}/chat/completions`, {
    method: 'POST',
    signal,
    headers,
    body: JSON.stringify(withOptions),
  });

  // Fallback without response_format / reasoning_effort if model or proxy rejects them
  if (res.status === 400 || res.status === 422) {
    res = await fetchFn(`${cfg.baseUrl}/chat/completions`, {
      method: 'POST',
      signal,
      headers,
      body: JSON.stringify(baseBody),
    });
  }

  if (!res.ok) {
    const snippet = await readErrorSnippet(res);
    throw new Error(`${cfg.provider} HTTP ${res.status}${snippet ? `: ${snippet}` : ''}`);
  }
  const json = await res.json();
  const content = json?.choices?.[0]?.message?.content;
  return typeof content === 'string' ? content : '';
}

/**
 * In-memory (never persisted to disk) AI recommender with LRU cache, secret redaction,
 * strict candidate ID allowlisting, and automatic abort of superseded draft requests.
 */
export class AiRecommender {
  constructor({ fetchFn = globalThis.fetch, ttlMs = 10 * 60 * 1000, maxCacheSize = 50 } = {}) {
    this.fetchFn = fetchFn;
    this.ttlMs = ttlMs;
    this.maxCacheSize = maxCacheSize;
    this.cache = new Map(); // cacheKey -> { value, expiresAt }
    this.activeController = null;
  }

  cancelActive() {
    if (this.activeController) {
      this.activeController.abort();
      this.activeController = null;
    }
  }

  getCached(key) {
    const entry = this.cache.get(key);
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) {
      this.cache.delete(key);
      return null;
    }
    // Refresh LRU position
    this.cache.delete(key);
    this.cache.set(key, entry);
    return entry.value;
  }

  setCached(key, value) {
    if (this.cache.size >= this.maxCacheSize) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey) this.cache.delete(oldestKey);
    }
    this.cache.set(key, { value, expiresAt: Date.now() + this.ttlMs });
  }

  async recommend({
    options,
    draftText,
    items = [],
    ranker = null,
    workspaceSignals = [],
    attachedIds = [],
    topUsedIds = [],
    catalogVersion = '',
    skipCache = false,
  }) {
    const cfg = resolveAiConfig(options);
    if (!cfg.configured) {
      return {
        ok: false,
        fallback: true,
        error: cfg.statusReason,
        provider: cfg.provider,
        model: cfg.model,
        picks: [],
        summary: '',
        latencyMs: 0,
      };
    }

    const cleanDraft = String(draftText || '').trim();
    if (cleanDraft.length < 3) {
      return {
        ok: true,
        skipped: true,
        provider: cfg.provider,
        model: cfg.model,
        picks: [],
        summary: '',
        latencyMs: 0,
      };
    }

    const cacheKey = hashDraftContext({
      draftText: cleanDraft,
      catalogVersion,
      workspaceSignals,
      attachedIds,
      provider: cfg.provider,
      model: cfg.model,
      thinkingLevel: cfg.thinkingLevel,
      customHint: cfg.customHint,
      maxItems: cfg.maxItems,
    });

    if (!skipCache) {
      const hit = this.getCached(cacheKey);
      if (hit) {
        return { ...hit, cached: true };
      }
    }

    this.cancelActive();
    const controller = new AbortController();
    this.activeController = controller;
    const timeoutId = setTimeout(() => controller.abort(), cfg.timeoutMs);
    const start = Date.now();

    try {
      const candidates = selectCandidatePool(items, cleanDraft, ranker, { maxCandidates: 72 });
      const validIdSet = new Set(candidates.map((c) => c.id));
      const userPrompt = buildAiUserPrompt({
        draftText: cleanDraft,
        candidates,
        workspaceSignals,
        attachedIds,
        topUsedIds,
        customHint: cfg.customHint,
        maxItems: cfg.maxItems,
      });

      const rawText = await callProviderJson(cfg, userPrompt, {
        fetchFn: this.fetchFn,
        signal: controller.signal,
      });
      const parsed = parseAndValidateAiResponse(rawText, validIdSet, cfg.maxItems);
      const result = {
        ok: true,
        fallback: false,
        cached: false,
        provider: cfg.provider,
        model: cfg.model,
        picks: parsed.picks,
        summary: parsed.summary,
        latencyMs: Date.now() - start,
      };
      this.setCached(cacheKey, result);
      return result;
    } catch (err) {
      const aborted = err?.name === 'AbortError' && this.activeController !== controller;
      if (aborted) {
        return { ok: false, aborted: true, picks: [], summary: '', latencyMs: Date.now() - start };
      }
      const isTimeout = err?.name === 'AbortError';
      return {
        ok: false,
        fallback: true,
        error: isTimeout ? `AI 响应超时 (>${cfg.timeoutMs}ms)` : err?.message || 'AI 请求失败',
        provider: cfg.provider,
        model: cfg.model,
        picks: [],
        summary: '',
        latencyMs: Date.now() - start,
      };
    } finally {
      clearTimeout(timeoutId);
      if (this.activeController === controller) {
        this.activeController = null;
      }
    }
  }
}
