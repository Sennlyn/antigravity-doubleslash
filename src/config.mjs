import os from 'node:os';
import path from 'node:path';

export const DEFAULT_CDP_HOST = '127.0.0.1';
export const DEFAULT_CDP_PORT = 9223;
export const DEFAULT_MCP_TEMPLATE = '[优先使用 MCP: <list>]';
export const DEFAULT_POLL_INTERVAL_MS = 2500;
export const DEFAULT_AI_TIMEOUT_MS = 6000;
export const DEFAULT_AI_MAX_ITEMS = 6;

export function normalizeAiThinkingLevel(value) {
  const v = String(value || '').trim().toLowerCase();
  if (['minimal', 'low', 'medium', 'high', 'xhigh'].includes(v)) return v;
  return 'auto';
}

export const AI_PROVIDER_DEFAULTS = {
  ollama: {
    baseUrl: 'http://127.0.0.1:11434/v1',
    model: 'qwen2.5:7b',
    requiresApiKey: false,
  },
  'openai-compatible': {
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-6-luna',
    requiresApiKey: true,
  },
  gemini: {
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    model: 'gemini-helium',
    requiresApiKey: true,
  },
  anthropic: {
    baseUrl: 'https://api.anthropic.com/v1',
    model: 'claude-haiku-5-5',
    requiresApiKey: true,
  },
};

export function normalizeRecommendMode(value) {
  const v = String(value || '').trim().toLowerCase();
  return v === 'ai' ? 'ai' : 'local';
}

export function normalizeAiProvider(value) {
  const v = String(value || '').trim().toLowerCase();
  if (v === 'openai' || v === 'openai-compat' || v === 'openai-compatible') return 'openai-compatible';
  if (v === 'gemini' || v === 'google') return 'gemini';
  if (v === 'anthropic' || v === 'claude') return 'anthropic';
  return 'ollama';
}

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

/**
 * Ensures CDP only ever binds/connects to local loopback, never 0.0.0.0 or remote hosts.
 */
export function isLoopbackHost(host) {
  if (typeof host !== 'string') return false;
  const normalized = host.trim().toLowerCase();
  return LOOPBACK_HOSTS.has(normalized);
}

export function assertLoopbackHost(host) {
  if (!isLoopbackHost(host)) {
    throw new Error(
      `Security boundary violation: CDP host must be loopback (127.0.0.1 / localhost / ::1), got "${host}".`
    );
  }
  return host.trim();
}

export function parsePort(value, fallback = DEFAULT_CDP_PORT) {
  if (value === undefined || value === null || value === '') return fallback;
  const num = Number.parseInt(String(value), 10);
  if (!Number.isInteger(num) || num < 1 || num > 65535) {
    throw new Error(`Invalid port "${value}". Expected an integer between 1 and 65535.`);
  }
  return num;
}

/**
 * Resolves user-level standard data directory (XDG / platform standard).
 * Never writes inside the project repository or Antigravity installation directory.
 */
export function resolveUserDataDir({
  platform = process.platform,
  env = process.env,
  homedir = os.homedir(),
} = {}) {
  if (env.AGY_PICKER_DATA_DIR && env.AGY_PICKER_DATA_DIR.trim()) {
    return path.resolve(env.AGY_PICKER_DATA_DIR.trim());
  }
  if (env.XDG_DATA_HOME && env.XDG_DATA_HOME.trim()) {
    return path.join(path.resolve(env.XDG_DATA_HOME.trim()), 'agy-slash-multi-picker');
  }
  if (platform === 'win32') {
    const base =
      env.LOCALAPPDATA && env.LOCALAPPDATA.trim()
        ? path.resolve(env.LOCALAPPDATA.trim())
        : path.join(homedir, 'AppData', 'Local');
    return path.join(base, 'agy-slash-multi-picker');
  }
  return path.join(homedir, '.local', 'share', 'agy-slash-multi-picker');
}

export function parseCliArgs(argv = process.argv.slice(2), env = process.env) {
  const args = [...argv];
  let command = 'start';
  if (args.length > 0 && !args[0].startsWith('-')) {
    command = args.shift();
  }

  const options = {
    command,
    host: env.AGY_CDP_HOST || DEFAULT_CDP_HOST,
    port: parsePort(env.AGY_CDP_PORT, DEFAULT_CDP_PORT),
    mcpTemplate: env.AGY_MCP_TEMPLATE || DEFAULT_MCP_TEMPLATE,
    plainTextInsert: env.AGY_PLAIN_TEXT === '1' || env.AGY_PLAIN_TEXT === 'true',
    translateEnabled: env.AGY_NO_TRANSLATE !== '1' && env.AGY_NO_TRANSLATE !== 'true',
    defaultLang:
      env.AGY_DEFAULT_LANG === 'en' || env.AGY_NO_TRANSLATE === '1' || env.AGY_NO_TRANSLATE === 'true'
        ? 'en'
        : 'zh',
    workspace: env.AGY_PICKER_WORKSPACE ? path.resolve(env.AGY_PICKER_WORKSPACE) : '',
    recommendMode: normalizeRecommendMode(env.AGY_RECOMMEND_MODE),
    aiProvider: normalizeAiProvider(env.AGY_AI_PROVIDER),
    aiBaseUrl: String(env.AGY_AI_BASE_URL || '').trim(),
    aiModel: String(env.AGY_AI_MODEL || '').trim(),
    aiApiKey: String(env.AGY_AI_API_KEY || '').trim(),
    aiTimeoutMs: Math.min(20000, Math.max(1500, Number.parseInt(env.AGY_AI_TIMEOUT_MS || '', 10) || DEFAULT_AI_TIMEOUT_MS)),
    aiMaxItems: Math.min(12, Math.max(3, Number.parseInt(env.AGY_AI_MAX_ITEMS || '', 10) || DEFAULT_AI_MAX_ITEMS)),
    aiThinkingLevel: normalizeAiThinkingLevel(env.AGY_AI_THINKING_LEVEL),
    aiCustomHint: String(env.AGY_AI_CUSTOM_HINT || '').trim(),
    pollIntervalMs: DEFAULT_POLL_INTERVAL_MS,
    includeAutoSkills: false,
    exitOnStdinEof: false,
    json: false,
    help: false,
  };

  for (let i = 0; i < args.length; i += 1) {
    const token = args[i];
    if (token === '-h' || token === '--help') {
      options.help = true;
    } else if (token === '--json') {
      options.json = true;
    } else if (token === '--include-auto-skills') {
      options.includeAutoSkills = true;
    } else if (token === '--exit-on-stdin-eof') {
      options.exitOnStdinEof = true;
    } else if (token === '--plain-text') {
      options.plainTextInsert = true;
    } else if (token === '--no-translate') {
      options.translateEnabled = false;
    } else if (token === '--translate') {
      options.translateEnabled = true;
    } else if (token === '--default-lang') {
      const lang = String(args[++i] || '').toLowerCase();
      options.defaultLang = lang === 'en' ? 'en' : 'zh';
    } else if (token.startsWith('--default-lang=')) {
      const lang = token.slice('--default-lang='.length).toLowerCase();
      options.defaultLang = lang === 'en' ? 'en' : 'zh';
    } else if (token === '--recommend-mode') {
      options.recommendMode = normalizeRecommendMode(args[++i]);
    } else if (token.startsWith('--recommend-mode=')) {
      options.recommendMode = normalizeRecommendMode(token.slice('--recommend-mode='.length));
    } else if (token === '--ai-provider') {
      options.aiProvider = normalizeAiProvider(args[++i]);
    } else if (token.startsWith('--ai-provider=')) {
      options.aiProvider = normalizeAiProvider(token.slice('--ai-provider='.length));
    } else if (token === '--ai-base-url') {
      options.aiBaseUrl = String(args[++i] || '').trim();
    } else if (token.startsWith('--ai-base-url=')) {
      options.aiBaseUrl = token.slice('--ai-base-url='.length).trim();
    } else if (token === '--ai-model') {
      options.aiModel = String(args[++i] || '').trim();
    } else if (token.startsWith('--ai-model=')) {
      options.aiModel = token.slice('--ai-model='.length).trim();
    } else if (token === '--ai-timeout') {
      const ms = Number.parseInt(args[++i] || '', 10);
      if (Number.isInteger(ms)) options.aiTimeoutMs = Math.min(20000, Math.max(1500, ms));
    } else if (token.startsWith('--ai-timeout=')) {
      const ms = Number.parseInt(token.slice('--ai-timeout='.length), 10);
      if (Number.isInteger(ms)) options.aiTimeoutMs = Math.min(20000, Math.max(1500, ms));
    } else if (token === '--ai-max-items') {
      const n = Number.parseInt(args[++i] || '', 10);
      if (Number.isInteger(n)) options.aiMaxItems = Math.min(12, Math.max(3, n));
    } else if (token.startsWith('--ai-max-items=')) {
      const n = Number.parseInt(token.slice('--ai-max-items='.length), 10);
      if (Number.isInteger(n)) options.aiMaxItems = Math.min(12, Math.max(3, n));
    } else if (token === '--ai-thinking-level') {
      options.aiThinkingLevel = normalizeAiThinkingLevel(args[++i]);
    } else if (token.startsWith('--ai-thinking-level=')) {
      options.aiThinkingLevel = normalizeAiThinkingLevel(token.slice('--ai-thinking-level='.length));
    } else if (token === '--ai-custom-hint') {
      options.aiCustomHint = String(args[++i] || '').trim();
    } else if (token.startsWith('--ai-custom-hint=')) {
      options.aiCustomHint = token.slice('--ai-custom-hint='.length).trim();
    } else if (token === '--once') {
      options.command = 'attach';
    } else if (token === '--port' || token === '-p') {
      options.port = parsePort(args[++i]);
    } else if (token.startsWith('--port=')) {
      options.port = parsePort(token.slice('--port='.length));
    } else if (token === '--host') {
      options.host = args[++i] || '';
    } else if (token.startsWith('--host=')) {
      options.host = token.slice('--host='.length);
    } else if (token === '--mcp-template') {
      options.mcpTemplate = args[++i] ?? DEFAULT_MCP_TEMPLATE;
    } else if (token.startsWith('--mcp-template=')) {
      options.mcpTemplate = token.slice('--mcp-template='.length);
    } else if (token === '--workspace' || token === '-w') {
      options.workspace = args[++i] ? path.resolve(args[i]) : '';
    } else if (token.startsWith('--workspace=')) {
      const val = token.slice('--workspace='.length);
      options.workspace = val ? path.resolve(val) : '';
    } else if (token === '--interval') {
      const ms = Number.parseInt(args[++i] || '', 10);
      if (Number.isInteger(ms) && ms >= 500) options.pollIntervalMs = ms;
    } else if (token.startsWith('--interval=')) {
      const ms = Number.parseInt(token.slice('--interval='.length), 10);
      if (Number.isInteger(ms) && ms >= 500) options.pollIntervalMs = ms;
    }
  }

  options.host = assertLoopbackHost(options.host);
  return options;
}
