import fs from 'node:fs';
import path from 'node:path';
import { parseJsonc, extractConciseSummary } from './frontmatter.mjs';
import { safeReadTextFile } from './paths.mjs';

const SECRET_PATTERNS = [
  /\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi,
  /\bsk-[A-Za-z0-9_-]{12,}\b/g,
  /\bAIza[0-9A-Za-z_-]{20,}\b/g,
  /\bgh[pousr]_[A-Za-z0-9]{16,}\b/g,
  /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g,
  /\bglpat-[A-Za-z0-9_-]{12,}\b/g,
  /([?&](?:token|api_key|apikey|key|secret|password|access_token)=)[^&\s]+/gi,
];

/**
 * Redacts any inline credential patterns that might appear in free-form description text.
 */
export function redactInlineSecrets(text) {
  if (typeof text !== 'string' || !text) return '';
  let sanitized = text;
  for (const pattern of SECRET_PATTERNS) {
    sanitized = sanitized.replace(pattern, (_match, prefix) =>
      typeof prefix === 'string' && prefix.startsWith('?') ? `${prefix}[REDACTED]` : '[REDACTED]'
    );
  }
  return sanitized;
}

/**
 * Parses mcp_config.json strictly stripping env, headers, args, command, url, token, key, and all credentials.
 * Retains ONLY server key name and an optional redacted human description.
 */
export function extractSafeMcpServersFromConfigText(rawText) {
  if (typeof rawText !== 'string' || !rawText.trim()) return [];
  let parsed;
  try {
    parsed = parseJsonc(rawText);
  } catch {
    return [];
  }
  if (!parsed || typeof parsed !== 'object') return [];

  const container =
    (parsed.mcpServers && typeof parsed.mcpServers === 'object' && !Array.isArray(parsed.mcpServers)
      ? parsed.mcpServers
      : null) ||
    (parsed.servers && typeof parsed.servers === 'object' && !Array.isArray(parsed.servers)
      ? parsed.servers
      : null);

  if (!container) return [];

  const results = [];
  for (const [serverName, rawSpec] of Object.entries(container)) {
    const trimmedName = serverName.trim();
    if (!trimmedName) continue;
    if (rawSpec && typeof rawSpec === 'object' && rawSpec.disabled === true) {
      continue;
    }
    const rawDesc =
      rawSpec && typeof rawSpec === 'object' && typeof rawSpec.description === 'string'
        ? redactInlineSecrets(rawSpec.description)
        : '';
    results.push({
      name: trimmedName,
      description: extractConciseSummary(rawDesc, '', 1200),
    });
  }
  return results;
}

/**
 * Reads ~/.gemini/antigravity/mcp/<serverName>/ tool schemas (*.json) and instructions.md
 * to build rich, credential-free tool metadata for BM25 recommendation.
 */
export function scanMcpMetadataDirectory(mcpMetadataDir, { homedir } = {}) {
  const byServer = new Map();
  if (!mcpMetadataDir) return byServer;

  let entries;
  try {
    entries = fs.readdirSync(mcpMetadataDir, { withFileTypes: true });
  } catch {
    return byServer;
  }

  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    const serverDir = path.join(mcpMetadataDir, entry.name);
    let isDir = entry.isDirectory();
    if (!isDir && entry.isSymbolicLink()) {
      try {
        isDir = fs.statSync(serverDir).isDirectory();
      } catch {
        isDir = false;
      }
    }
    if (!isDir) continue;

    let files;
    try {
      files = fs.readdirSync(serverDir, { withFileTypes: true });
    } catch {
      continue;
    }

    const tools = [];
    let instructionsSummary = '';

    for (const file of files) {
      if (file.name.startsWith('.')) continue;
      const fullPath = path.join(serverDir, file.name);
      if (file.name === 'instructions.md') {
        const md = safeReadTextFile(fullPath, { homedir, maxBytes: 128 * 1024 });
        if (md) {
          instructionsSummary = extractConciseSummary('', redactInlineSecrets(md), 800);
        }
        continue;
      }

      if (!file.name.endsWith('.json')) continue;
      const rawJson = safeReadTextFile(fullPath, { homedir, maxBytes: 256 * 1024 });
      if (!rawJson) continue;
      try {
        const schema = parseJsonc(rawJson);
        if (!schema || typeof schema !== 'object') continue;
        const toolName =
          typeof schema.name === 'string' && schema.name.trim()
            ? schema.name.trim()
            : path.basename(file.name, '.json');
        const firstLine =
          typeof schema.description === 'string'
            ? redactInlineSecrets(schema.description.split(/\r?\n/)[0] || '')
            : '';
        tools.push({
          name: toolName,
          summary: extractConciseSummary(firstLine, '', 360),
        });
      } catch {
        // Ignore corrupt schema file cleanly
      }
    }

    byServer.set(entry.name, {
      serverName: entry.name,
      instructionsSummary,
      tools,
    });
  }

  return byServer;
}
