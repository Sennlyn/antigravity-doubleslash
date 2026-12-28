import os from 'node:os';
import path from 'node:path';

export const DEFAULT_CDP_HOST = '127.0.0.1';
export const DEFAULT_CDP_PORT = 9223;
export const DEFAULT_MCP_TEMPLATE = '[优先使用 MCP: <list>]';
export const DEFAULT_POLL_INTERVAL_MS = 2500;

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
    workspace: env.AGY_PICKER_WORKSPACE ? path.resolve(env.AGY_PICKER_WORKSPACE) : '',
    pollIntervalMs: DEFAULT_POLL_INTERVAL_MS,
    includeAutoSkills: false,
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
    } else if (token === '--plain-text') {
      options.plainTextInsert = true;
    } else if (token === '--no-translate') {
      options.translateEnabled = false;
    } else if (token === '--translate') {
      options.translateEnabled = true;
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
