import { isLoopbackHost } from '../config.mjs';

const EXCLUDED_URL_PREFIXES = [
  'devtools://',
  'chrome://',
  'chrome-extension://',
  'chrome-untrusted://',
  'agy-mcp-app://',
  'agy-browser-stream://',
  'agy-favicon://',
  'plugin://',
  'about:',
  'data:',
  'blob:',
  'view-source:',
];

const ALLOWED_TARGET_TYPES = new Set(['page', 'app']);

/**
 * Redacts #hash fragments (e.g. Antigravity's #t=<bootstrapToken>) and query secret values
 * so diagnostic logs and `doctor` output never leak session credentials.
 */
export function redactTargetUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return '';
  try {
    const parsed = new URL(rawUrl);
    if (parsed.hash) {
      parsed.hash = '#[redacted]';
    }
    if (parsed.search) {
      const cleanParams = new URLSearchParams();
      for (const key of parsed.searchParams.keys()) {
        cleanParams.set(key, '[redacted]');
      }
      parsed.search = `?${cleanParams.toString()}`;
    }
    return parsed.toString();
  } catch {
    return rawUrl.split('#')[0].split('?')[0];
  }
}

/**
 * Detects whether `/json/version` belongs to a standalone Chrome/Chromium browser
 * (e.g. Chrome automation on port 9222) rather than an Electron desktop app.
 */
export function analyzeBrowserVersion(versionInfo = {}) {
  const browser = String(versionInfo?.Browser || '');
  const ua = String(versionInfo?.['User-Agent'] || '');
  const combined = `${browser} ${ua}`;

  const isElectron = /Electron\//i.test(combined) || /Antigravity/i.test(combined);
  const isBrowserProfile = /antigravity-browser-profile/i.test(combined);
  const isStandaloneChrome = !isElectron && /\bChrome\//i.test(combined);

  return {
    browser,
    isElectron,
    isStandaloneChrome,
    isBrowserProfile,
    eligible: !isStandaloneChrome && !isBrowserProfile,
  };
}

/**
 * Pre-filters `/json/list` targets to candidate Antigravity Desktop main renderer windows.
 * Excludes external browser pages, embedded webview URLs, MCP App panels, curtain/catcher data views,
 * DevTools windows, and non-loopback targets.
 */
export function filterCandidateTargets(targets = []) {
  if (!Array.isArray(targets)) return { candidates: [], skipped: [] };

  const candidates = [];
  const skipped = [];

  for (const target of targets) {
    if (!target || typeof target !== 'object') continue;
    const id = String(target.id || '');
    const type = String(target.type || '');
    const rawUrl = String(target.url || '');
    const title = String(target.title || '');
    const wsUrl = String(target.webSocketDebuggerUrl || '');
    const safeUrl = redactTargetUrl(rawUrl);

    const reject = (reason) => {
      skipped.push({ id, type, title, url: safeUrl, reason });
    };

    if (!id || !wsUrl) {
      reject('missing-websocket-url');
      continue;
    }

    if (!ALLOWED_TARGET_TYPES.has(type)) {
      reject(`excluded-type:${type}`);
      continue;
    }

    // Validate WebSocket URL stays on loopback
    try {
      const parsedWs = new URL(wsUrl);
      if (!isLoopbackHost(parsedWs.hostname)) {
        reject('non-loopback-ws-host');
        continue;
      }
    } catch {
      reject('invalid-ws-url');
      continue;
    }

    if (!rawUrl) {
      reject('empty-url');
      continue;
    }

    const lowerUrl = rawUrl.toLowerCase();
    const matchedPrefix = EXCLUDED_URL_PREFIXES.find((p) => lowerUrl.startsWith(p));
    if (matchedPrefix) {
      reject(`excluded-scheme:${matchedPrefix}`);
      continue;
    }

    if (
      lowerUrl.includes('antigravity-browser-profile') ||
      title.toLowerCase().includes('antigravity-browser-profile')
    ) {
      reject('external-browser-profile');
      continue;
    }

    // Allow local file:// Electron shells or loopback http://127.0.0.1:<lsPort>/ Hub UIs;
    // reject any remote http(s):// web page opened in Antigravity's built-in browser!
    try {
      const parsedPage = new URL(rawUrl);
      if (parsedPage.protocol === 'http:' || parsedPage.protocol === 'https:') {
        if (!isLoopbackHost(parsedPage.hostname)) {
          reject('external-web-origin');
          continue;
        }
      } else if (parsedPage.protocol !== 'file:') {
        reject(`unsupported-protocol:${parsedPage.protocol}`);
        continue;
      }
    } catch {
      reject('unparseable-target-url');
      continue;
    }

    candidates.push({
      id,
      type,
      title,
      url: rawUrl,
      safeUrl,
      webSocketDebuggerUrl: wsUrl,
    });
  }

  return { candidates, skipped };
}
