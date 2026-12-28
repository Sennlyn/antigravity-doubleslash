import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { resolveDiscoveryPaths, safeReadTextFile } from './paths.mjs';
import { parseJsonc, parseSkillFrontmatter, extractConciseSummary } from './frontmatter.mjs';
import {
  extractSafeMcpServersFromConfigText,
  redactInlineSecrets,
  scanMcpMetadataDirectory,
} from './mcp.mjs';
import { resolveUserDataDir } from '../config.mjs';

function listSubdirectories(dirPath, visitedRealpaths = new Set()) {
  let entries;
  try {
    entries = fs.readdirSync(dirPath, { withFileTypes: true });
  } catch {
    return [];
  }

  const dirs = [];
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    const full = path.join(dirPath, entry.name);
    try {
      const stat = fs.statSync(full);
      if (!stat.isDirectory()) continue;
      const real = fs.realpathSync(full);
      if (visitedRealpaths.has(real)) continue;
      visitedRealpaths.add(real);
      dirs.push({ name: entry.name, path: full, realpath: real });
    } catch {
      // Broken symlink or unreadable directory: skip silently
    }
  }
  return dirs;
}

function defaultQueryAgyPluginList() {
  try {
    const stdout = execFileSync('agy', ['plugin', 'list', '--json'], {
      encoding: 'utf8',
      timeout: 4500,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const parsed = JSON.parse(stdout);
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

const ALLOWED_LOGO_MIME = new Map([
  ['.svg', 'image/svg+xml'],
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.webp', 'image/webp'],
]);

function sanitizeSvgMarkup(svgText) {
  return String(svgText || '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, '')
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/(href|xlink:href)\s*=\s*["']\s*javascript:[^"']*["']/gi, '');
}

/**
 * Safely resolves an official plugin/skill logo declared in plugin.json or SKILL.md.
 * - Accepts https:// URLs as-is (no http:// or javascript: schemes).
 * - Resolves relative local image files strictly within baseDir (no path traversal / symlink escape),
 *   caps size at 48KB, sanitizes SVG scripts/event attrs, and encodes as data: URI.
 */
export function resolveLogoAsset(rawLogo, baseDir, { maxBytes = 48 * 1024 } = {}) {
  if (typeof rawLogo !== 'string') return '';
  const trimmed = rawLogo.trim();
  if (!trimmed) return '';

  if (/^https:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      return parsed.protocol === 'https:' ? parsed.toString() : '';
    } catch {
      return '';
    }
  }

  // Reject other URL schemes or absolute paths
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed) || path.isAbsolute(trimmed)) {
    return '';
  }
  if (!baseDir) return '';

  try {
    const baseReal = fs.realpathSync(baseDir);
    const candidate = path.resolve(baseDir, trimmed);
    if (!fs.existsSync(candidate)) return '';
    const candidateReal = fs.realpathSync(candidate);

    const rel = path.relative(baseReal, candidateReal);
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
      return '';
    }

    const ext = path.extname(candidateReal).toLowerCase();
    const mime = ALLOWED_LOGO_MIME.get(ext);
    if (!mime) return '';

    const stat = fs.statSync(candidateReal);
    if (!stat.isFile() || stat.size === 0 || stat.size > maxBytes) {
      return '';
    }

    if (ext === '.svg') {
      const rawSvg = fs.readFileSync(candidateReal, 'utf8');
      const safeSvg = sanitizeSvgMarkup(rawSvg);
      return `data:${mime};base64,${Buffer.from(safeSvg, 'utf8').toString('base64')}`;
    }

    const buf = fs.readFileSync(candidateReal);
    return `data:${mime};base64,${buf.toString('base64')}`;
  } catch {
    return '';
  }
}

function normalizeOrigin(rawValue) {
  let raw = '';
  if (typeof rawValue === 'string') {
    raw = rawValue.trim();
  } else if (rawValue && typeof rawValue === 'object' && typeof rawValue.url === 'string') {
    raw = rawValue.url.trim();
  }
  if (!raw) return { originLabel: '', originUrl: '' };

  // Convert git@github.com:owner/repo.git -> https://github.com/owner/repo
  const sshMatch = /^git@([^:/\s]+):([^/\s]+\/[^/\s#?]+?)(?:\.git)?$/i.exec(raw);
  if (sshMatch) {
    raw = `https://${sshMatch[1]}/${sshMatch[2]}`;
  }
  raw = raw.replace(/^git\+/i, '');

  if (/^https:\/\//i.test(raw)) {
    try {
      const parsed = new URL(raw);
      if (parsed.protocol !== 'https:') return { originLabel: '', originUrl: '' };
      parsed.username = '';
      parsed.password = '';
      parsed.search = '';
      parsed.hash = '';
      const hostLower = parsed.hostname.toLowerCase();
      if (hostLower === 'github.com' || hostLower === 'www.github.com') {
        const segs = parsed.pathname.split('/').filter(Boolean);
        if (segs.length >= 2) {
          const owner = segs[0];
          const repo = segs[1].replace(/\.git$/i, '');
          const cleanPath = segs.length > 2
            ? `/${owner}/${repo}/${segs.slice(2).join('/')}`
            : `/${owner}/${repo}`;
          return {
            originLabel: `${owner}/${repo}`,
            originUrl: `https://github.com${cleanPath}`,
          };
        }
      }
      const cleanUrl = parsed.toString().replace(/\/+$/, '');
      return {
        originLabel: hostLower.replace(/^www\./, ''),
        originUrl: cleanUrl,
      };
    } catch {
      return { originLabel: '', originUrl: '' };
    }
  }
  return _normalizeOriginFallback(raw);
}

function readGitOriginUrl(dirPath) {
  if (!dirPath) return { originLabel: '', originUrl: '' };
  try {
    const cfgPath = path.join(dirPath, '.git', 'config');
    if (!fs.existsSync(cfgPath)) return { originLabel: '', originUrl: '' };
    const stat = fs.lstatSync(cfgPath);
    if (!stat.isFile() || stat.size > 64 * 1024) return { originLabel: '', originUrl: '' };
    const text = fs.readFileSync(cfgPath, 'utf8');
    const secMatch = /\[remote\s+"origin"\]([\s\S]*?)(?:\n\[|$)/i.exec(text);
    if (!secMatch) return { originLabel: '', originUrl: '' };
    const urlMatch = /^\s*url\s*=\s*(.+)$/m.exec(secMatch[1]);
    if (!urlMatch) return { originLabel: '', originUrl: '' };
    return normalizeOrigin(urlMatch[1].trim());
  } catch {
    return { originLabel: '', originUrl: '' };
  }
}

function extractAuthorName(rawAuthor) {
  if (typeof rawAuthor === 'string') return redactInlineSecrets(rawAuthor).trim().slice(0, 40);
  if (rawAuthor && typeof rawAuthor === 'object' && typeof rawAuthor.name === 'string') {
    return redactInlineSecrets(rawAuthor.name).trim().slice(0, 40);
  }
  return '';
}

function loadUserOriginOverrides({ dataDir, platform, env, homedir } = {}) {
  const dir = dataDir || resolveUserDataDir({ platform, env, homedir });
  const filePath = path.join(dir, 'origins.json');
  try {
    if (!fs.existsSync(filePath)) return {};
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof k !== 'string') continue;
      if (typeof v === 'string') {
        const norm = normalizeOrigin(v);
        if (norm.originUrl || norm.originLabel) out[k] = norm;
      } else if (v && typeof v === 'object') {
        const norm = normalizeOrigin(v.url || '');
        const label = typeof v.label === 'string' && v.label.trim() ? redactInlineSecrets(v.label.trim()).slice(0, 64) : norm.originLabel;
        if (label || norm.originUrl) out[k] = { originLabel: label, originUrl: norm.originUrl };
      }
    }
    return out;
  } catch {
    return {};
  }
}

function _normalizeOriginFallback(raw) {
  if (/^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/.test(raw)) {
    const cleanSlug = raw.replace(/\.git$/i, '');
    return { originLabel: cleanSlug, originUrl: `https://github.com/${cleanSlug}` };
  }
  return { originLabel: '', originUrl: '' };
}

function scanSkillsDirectory(
  skillsRoot,
  {
    source,
    sourceLabel,
    pluginName = '',
    pluginDisplayName = '',
    pluginPath = '',
    pluginLogoKey = '',
    originLabel = '',
    originUrl = '',
    isOfficial = false,
    officialTier = 0,
    registerLogo = () => '',
    homedir,
    visited,
  }
) {
  const results = [];
  const subdirs = listSubdirectories(skillsRoot, visited);
  for (const sub of subdirs) {
    const skillMdPath = path.join(sub.path, 'SKILL.md');
    const raw = safeReadTextFile(skillMdPath, { homedir });
    if (!raw) continue;

    const { attributes, body } = parseSkillFrontmatter(raw);
    const rawName =
      typeof attributes.name === 'string' && attributes.name.trim()
        ? attributes.name.trim()
        : sub.name;
    const cleanName = rawName.startsWith('/') ? rawName.slice(1) : rawName;
    if (!cleanName) continue;

    const disableSlash =
      attributes['disable-slash-command'] === true ||
      attributes['disable-slash-command'] === 'true' ||
      attributes.disableSlashCommand === true;

    const rawDesc =
      typeof attributes.description === 'string' ? redactInlineSecrets(attributes.description) : '';
    const summary = extractConciseSummary(rawDesc, redactInlineSecrets(body), 1200);

    let logoKey = pluginLogoKey;
    const logoCandidates = [];
    if (typeof attributes.logo === 'string' && attributes.logo.trim()) {
      logoCandidates.push(attributes.logo);
    }
    logoCandidates.push('logo.svg', 'assets/logo.svg');
    for (const candidate of logoCandidates) {
      if (logoKey && candidate !== attributes.logo) break;
      const resolvedSkillLogo = resolveLogoAsset(candidate, sub.path);
      if (resolvedSkillLogo) {
        logoKey = registerLogo(`skill:${cleanName}`, resolvedSkillLogo);
        break;
      }
    }

    const skillOrigin =
      normalizeOrigin(attributes.repository).originUrl
        ? normalizeOrigin(attributes.repository)
        : normalizeOrigin(attributes.homepage).originUrl
          ? normalizeOrigin(attributes.homepage)
          : normalizeOrigin(attributes.github).originUrl
            ? normalizeOrigin(attributes.github)
            : normalizeOrigin(attributes.url).originUrl
              ? normalizeOrigin(attributes.url)
              : normalizeOrigin(attributes.source).originUrl
                ? normalizeOrigin(attributes.source)
                : readGitOriginUrl(sub.path);
    const resolvedOriginLabel =
      skillOrigin.originLabel || originLabel || extractAuthorName(attributes.author);
    const resolvedOriginUrl = skillOrigin.originUrl || originUrl || '';

    const trimmedFull = rawDesc ? rawDesc.slice(0, 1200) : '';
    results.push({
      id: `skill:${cleanName}`,
      kind: 'skill',
      name: cleanName,
      displayName:
        typeof attributes.displayName === 'string' && attributes.displayName.trim()
          ? attributes.displayName.trim()
          : cleanName,
      description: summary || `调用 /${cleanName} 技能工作流`,
      fullDescription: trimmedFull && trimmedFull !== summary ? trimmedFull : '',
      source, // 'builtin' | 'workspace' | 'global' | 'plugin'
      sourceLabel,
      originLabel: resolvedOriginLabel,
      originUrl: resolvedOriginUrl,
      isOfficial: Boolean(isOfficial && officialTier > 0),
      officialTier, // 1 = Antigravity built-in ONLY, 0 = all other (incl. marketplace downloads)
      pluginName,
      pluginDisplayName,
      pluginPath,
      logoKey,
      definitionPath: skillMdPath,
      slashInsertable: !disableSlash,
      keywords: [cleanName, pluginName].filter(Boolean),
    });
  }
  return results;
}

/**
 * Detects lightweight project signals in the active workspace for ranking boosts.
 */
export function detectWorkspaceSignals(workspaceDir) {
  const signals = new Set();
  if (!workspaceDir) return [];

  const checks = [
    ['tsconfig.json', ['typescript', 'frontend', 'web', 'node', 'shoehorn']],
    ['package.json', ['javascript', 'node', 'npm', 'web', 'frontend']],
    ['pyproject.toml', ['python', 'uv', 'pytest', 'science']],
    ['requirements.txt', ['python', 'uv']],
    ['Cargo.toml', ['rust', 'cargo']],
    ['go.mod', ['go', 'golang']],
    ['firebase.json', ['firebase', 'firestore', 'auth', 'hosting']],
    ['.firebaserc', ['firebase']],
    ['Podfile', ['ios', 'xcode', 'swift']],
  ];

  for (const [filename, tags] of checks) {
    try {
      if (fs.existsSync(path.join(workspaceDir, filename))) {
        for (const t of tags) signals.add(t);
      }
    } catch {
      // Ignore
    }
  }

  try {
    const entries = fs.readdirSync(workspaceDir);
    if (entries.some((e) => e.endsWith('.xcodeproj') || e.endsWith('.xcworkspace'))) {
      signals.add('xcode');
      signals.add('ios');
      signals.add('swift');
    }
  } catch {
    // Ignore
  }

  return [...signals];
}

export function loadUserDescriptionOverrides({ dataDir, platform, env, homedir } = {}) {
  const dir = dataDir || resolveUserDataDir({ platform, env, homedir });
  const filePath = path.join(dir, 'descriptions.json');
  try {
    if (!fs.existsSync(filePath)) return {};
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof k === 'string' && typeof v === 'string' && v.trim()) {
        out[k] = redactInlineSecrets(v.trim());
      }
    }
    return out;
  } catch {
    return {};
  }
}

function scanRuleFile(filePath, { source, sourceLabel, homedir }) {
  const raw = safeReadTextFile(filePath, { homedir, maxBytes: 128 * 1024 });
  if (!raw) return null;
  const { attributes, body } = parseSkillFrontmatter(raw);
  const baseName = path.basename(filePath);
  const titleMatch = /^#\s+(.+)$/m.exec(body || raw);
  const displayName =
    typeof attributes.name === 'string' && attributes.name.trim()
      ? attributes.name.trim()
      : titleMatch
        ? titleMatch[1].trim().slice(0, 48)
        : baseName;
  const rawDesc =
    typeof attributes.description === 'string' ? redactInlineSecrets(attributes.description) : '';
  const summary = extractConciseSummary(rawDesc, redactInlineSecrets(body || raw), 800);
  const scopePrefix = source === 'workspace' ? 'ws' : 'global';
  return {
    id: `rule:${scopePrefix}:${baseName}`,
    kind: 'rule',
    name: `${source === 'workspace' ? 'workspace/' : ''}${baseName}`,
    displayName: `${baseName}${displayName && displayName !== baseName ? ` · ${displayName}` : ''}`,
    description: summary || `规则文件 ${baseName}`,
    fullDescription: '',
    source,
    sourceLabel,
    isOfficial: false,
    officialTier: 0,
    definitionPath: filePath,
    slashInsertable: true,
    keywords: [baseName, 'rule', '规则', displayName].filter(Boolean),
  };
}

function scanAgentsDirectory(agentsDir, { source, sourceLabel, isOfficial = false, officialTier = 0, homedir }) {
  const results = [];
  let entries;
  try {
    entries = fs.readdirSync(agentsDir, { withFileTypes: true });
  } catch {
    return results;
  }
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    const full = path.join(agentsDir, entry.name);
    if (!entry.isFile() || !/\.(md|json)$/i.test(entry.name)) continue;
    const raw = safeReadTextFile(full, { homedir, maxBytes: 128 * 1024 });
    if (!raw) continue;
    const base = path.basename(entry.name, path.extname(entry.name));
    let name = base;
    let desc = '';
    if (entry.name.endsWith('.json')) {
      try {
        const parsed = parseJsonc(raw);
        if (parsed && typeof parsed === 'object') {
          if (typeof parsed.name === 'string' && parsed.name.trim()) name = parsed.name.trim();
          if (typeof parsed.description === 'string') desc = redactInlineSecrets(parsed.description);
        }
      } catch {
        continue;
      }
    } else {
      const { attributes, body } = parseSkillFrontmatter(raw);
      if (typeof attributes.name === 'string' && attributes.name.trim()) name = attributes.name.trim();
      desc = extractConciseSummary(
        typeof attributes.description === 'string' ? redactInlineSecrets(attributes.description) : '',
        redactInlineSecrets(body),
        800
      );
    }
    results.push({
      id: `agent:${name}`,
      kind: 'agent',
      name,
      displayName: name,
      description: desc || `自定义 Agent ${name}`,
      fullDescription: '',
      source,
      sourceLabel,
      isOfficial: Boolean(isOfficial || officialTier > 0),
      officialTier,
      definitionPath: full,
      slashInsertable: true,
      keywords: [name, 'agent'].filter(Boolean),
    });
  }
  return results;
}

/**
 * Discovers all local Plugins, Skills & Rules, Custom Agents, and MCP Servers matching Antigravity's
 * Installed view in read-only mode with full fault tolerance.
 */
export function discoverCapabilities({
  homedir = os.homedir(),
  workspaceDir = '',
  dataDir = '',
  queryPluginList = defaultQueryAgyPluginList,
} = {}) {
  const paths = resolveDiscoveryPaths({ homedir, workspaceDir });
  const descriptionOverrides = loadUserDescriptionOverrides({ dataDir, homedir });
  const originOverrides = loadUserOriginOverrides({ dataDir, homedir });
  const cliPlugins = typeof queryPluginList === 'function' ? queryPluginList() : null;

  // Map CLI plugin enabled states by directory basename and manifest name.
  // NOTE: Marketplace/website-downloaded plugins are classified as "other" (officialTier: 0);
  // ONLY Antigravity built-in items (~/.gemini/antigravity/builtin/) count as official.
  const cliPluginState = new Map();
  const cliMcpServers = new Map();
  if (Array.isArray(cliPlugins)) {
    for (const entry of cliPlugins) {
      if (!entry || typeof entry !== 'object') continue;
      const enabled = entry.enabled !== false;
      const pName = typeof entry.name === 'string' ? entry.name.trim() : '';
      const pPath = typeof entry.path === 'string' ? entry.path.trim() : '';
      if (pName) {
        cliPluginState.set(`name:${pName}`, enabled);
      }
      if (pPath) {
        cliPluginState.set(`dir:${path.basename(pPath)}`, enabled);
      }
      if (enabled && Array.isArray(entry.mcpServers)) {
        for (const serverName of entry.mcpServers) {
          if (typeof serverName === 'string' && serverName.trim()) {
            const key = serverName.trim();
            const mapKey = cliMcpServers.has(key) && pName ? `${pName}_${key}` : key;
            cliMcpServers.set(mapKey, {
              rawServerName: key,
              pluginName: pName,
              pluginPath: pPath,
              pluginDisplayName: pName,
              pluginMcpCount: entry.mcpServers.length,
              officialTier: 0,
            });
          }
        }
      }
    }
  }

  const visitedSkillRealpaths = new Set();
  const rawSkills = [];
  const rawPlugins = [];
  const rawRules = [];
  const rawAgents = [];
  const pluginMcpLookup = new Map(); // serverName -> plugin meta (used to enrich config/mcp_config.json entries & plugin stats)
  const rawMcpEntries = new Map(); // serverName -> active configured MCP entry from mcp_config.json
  const logoMap = {}; // deduplicated logoKey -> https:// URL or safe data:image/... URI

  const formatPluginSourceLabel = (scope, skillCount, mcpCount, officialTier = 0) => {
    const parts = [];
    if (skillCount > 0) parts.push(`${skillCount} Skill`);
    if (mcpCount > 0) parts.push(`${mcpCount} MCP`);
    const prefix =
      officialTier >= 1
        ? '官方内置'
        : scope === 'workspace'
          ? '工作区'
          : '其他';
    return parts.length > 0 ? `${prefix} · ${parts.join(' · ')}` : prefix;
  };

  const registerLogo = (key, logoUrl) => {
    if (!key || !logoUrl) return '';
    logoMap[key] = logoUrl;
    return key;
  };

  const registerMcp = (serverName, info) => {
    if (!serverName) return;
    const existing = rawMcpEntries.get(serverName);
    if (!existing) {
      rawMcpEntries.set(serverName, info);
    } else {
      if (!existing.description && info.description) existing.description = info.description;
      if (!existing.pluginLogoKey && info.pluginLogoKey) existing.pluginLogoKey = info.pluginLogoKey;
      if ((info.officialTier || 0) > (existing.officialTier || 0)) {
        existing.officialTier = info.officialTier;
        existing.isOfficial = true;
      }
      if (!existing.originLabel && info.originLabel) existing.originLabel = info.originLabel;
      if (!existing.originUrl && info.originUrl) existing.originUrl = info.originUrl;
      if (!existing.pluginPath && info.pluginPath) {
        existing.pluginPath = info.pluginPath;
        existing.pluginDisplayName = info.pluginDisplayName || info.pluginName || existing.pluginDisplayName;
        existing.pluginName = info.pluginName || existing.pluginName;
        existing.pluginMcpCount = info.pluginMcpCount || existing.pluginMcpCount || 1;
        if (existing.source === 'global' || existing.source === 'metadata') {
          existing.source = info.source;
          existing.sourceLabel = info.sourceLabel;
        }
      } else if (existing.source === 'metadata' && info.source !== 'metadata') {
        existing.source = info.source;
        existing.sourceLabel = info.sourceLabel;
        existing.pluginName = info.pluginName || existing.pluginName;
      }
    }
  };

  // Helper to scan a plugins root directory (workspace or global)
  const scanPluginsRoot = (pluginsRoot, scope) => {
    const pluginDirs = listSubdirectories(pluginsRoot, new Set());
    for (const pDir of pluginDirs) {
      const manifestRaw = safeReadTextFile(path.join(pDir.path, 'plugin.json'), { homedir });
      let manifest = {};
      if (manifestRaw) {
        try {
          const parsed = parseJsonc(manifestRaw);
          if (!parsed || typeof parsed !== 'object') continue;
          manifest = parsed;
        } catch {
          // Corrupt plugin.json: skip broken manifest per GEMINI.md §3
          continue;
        }
      } else {
        continue;
      }

      const pluginName =
        typeof manifest.name === 'string' && manifest.name.trim() ? manifest.name.trim() : pDir.name;
      const pluginDisplayName =
        typeof manifest.displayName === 'string' && manifest.displayName.trim()
          ? manifest.displayName.trim()
          : pluginName;
      const pluginPath = pDir.path;

      // Determine enabled state
      let enabled = manifest.disabled !== true;
      if (cliPluginState.has(`dir:${pDir.name}`)) {
        enabled = cliPluginState.get(`dir:${pDir.name}`);
      } else if (cliPluginState.has(`name:${pluginName}`)) {
        enabled = cliPluginState.get(`name:${pluginName}`);
      }
      if (!enabled) continue;

      // ONLY Antigravity built-in directory items count as official (tier 1).
      // Marketplace/website downloads are classified as "other" (tier 0).
      const officialTier = scope === 'builtin' ? 1 : 0;
      const isOfficial = officialTier > 0;

      const repoOrigin = normalizeOrigin(manifest.repository);
      const homeOrigin = normalizeOrigin(manifest.homepage);
      const urlOrigin = normalizeOrigin(manifest.url);
      const gitOrigin = readGitOriginUrl(pDir.path);
      const pickedOrigin =
        repoOrigin.originUrl ? repoOrigin
          : homeOrigin.originUrl ? homeOrigin
            : urlOrigin.originUrl ? urlOrigin
              : gitOrigin;
      const pluginOriginLabel = pickedOrigin.originLabel || extractAuthorName(manifest.author);
      const pluginOriginUrl = pickedOrigin.originUrl || '';

      const resolvedPluginLogo =
        typeof manifest.logo === 'string' ? resolveLogoAsset(manifest.logo, pDir.path) : '';
      const pluginLogoKey = resolvedPluginLogo
        ? registerLogo(`plugin:${scope}:${pluginName}`, resolvedPluginLogo)
        : '';

      const sourceLabel =
        officialTier >= 1
          ? `官方内置 · ${pluginDisplayName}`
          : scope === 'workspace'
            ? `工作区 · ${pluginDisplayName}`
            : `其他 · ${pluginDisplayName}`;

      const pluginSkills = scanSkillsDirectory(path.join(pDir.path, 'skills'), {
        source: scope === 'builtin' ? 'builtin' : scope === 'workspace' ? 'workspace' : 'plugin',
        sourceLabel,
        pluginName,
        pluginDisplayName,
        pluginPath,
        pluginLogoKey,
        originLabel: pluginOriginLabel,
        originUrl: pluginOriginUrl,
        isOfficial,
        officialTier,
        registerLogo,
        homedir,
        visited: visitedSkillRealpaths,
      });
      rawSkills.push(...pluginSkills);

      const pluginMcpRaw = safeReadTextFile(path.join(pDir.path, 'mcp_config.json'), { homedir });
      const servers = pluginMcpRaw ? extractSafeMcpServersFromConfigText(pluginMcpRaw) : [];
      const pluginDesc =
        typeof manifest.description === 'string'
          ? extractConciseSummary(redactInlineSecrets(manifest.description), '', 1000)
          : '';
      if (servers.length > 0) {
        for (const srv of servers) {
          pluginMcpLookup.set(srv.name, {
            name: srv.name,
            description: srv.description || pluginDesc,
            source: scope === 'builtin' ? 'builtin' : scope === 'workspace' ? 'workspace' : 'plugin',
            sourceLabel,
            originLabel: pluginOriginLabel,
            originUrl: pluginOriginUrl,
            pluginName,
            pluginDisplayName,
            pluginPath,
            pluginLogoKey,
            pluginMcpCount: servers.length,
            isOfficial,
            officialTier,
          });
        }
      }

      rawPlugins.push({
        id: `plugin:${pluginName}`,
        kind: 'plugin',
        name: pluginName,
        displayName: pluginDisplayName,
        description:
          pluginDesc ||
          (pluginSkills.length > 0 || servers.length > 0
            ? `插件套件：包含 ${pluginSkills.length} 个 Skill、${servers.length} 个 MCP 服务`
            : `插件 ${pluginDisplayName}`),
        fullDescription: '',
        source: scope === 'builtin' ? 'builtin' : scope === 'workspace' ? 'workspace' : 'plugin',
        sourceLabel: formatPluginSourceLabel(scope, pluginSkills.length, servers.length, officialTier),
        originLabel: pluginOriginLabel,
        originUrl: pluginOriginUrl,
        isOfficial,
        officialTier,
        pluginName,
        pluginDisplayName,
        pluginPath,
        pluginMcpCount: servers.length,
        skillCount: pluginSkills.length,
        mcpCount: servers.length,
        logoKey: pluginLogoKey,
        slashInsertable: true,
        keywords: [
          pluginName,
          pluginDisplayName,
          ...pluginSkills.map((s) => s.name),
          ...servers.map((s) => s.name),
        ].filter(Boolean),
      });
    }
  };

  // 0. Antigravity official built-in skills & plugins (the ONLY official tier)
  for (const builtinSkillDir of paths.builtinSkillDirs || []) {
    rawSkills.push(
      ...scanSkillsDirectory(builtinSkillDir, {
        source: 'builtin',
        sourceLabel: '官方内置',
        isOfficial: true,
        officialTier: 1,
        registerLogo,
        homedir,
        visited: visitedSkillRealpaths,
      })
    );
  }
  for (const builtinPluginDir of paths.builtinPluginsDirs || []) {
    scanPluginsRoot(builtinPluginDir, 'builtin');
  }

  // 1. Workspace skills & workspace plugins (override non-builtin names cleanly)
  for (const wsSkillDir of paths.workspaceSkillDirs) {
    rawSkills.push(
      ...scanSkillsDirectory(wsSkillDir, {
        source: 'workspace',
        sourceLabel: '工作区',
        registerLogo,
        homedir,
        visited: visitedSkillRealpaths,
      })
    );
  }
  for (const wsPluginDir of paths.workspacePluginDirs) {
    scanPluginsRoot(wsPluginDir, 'workspace');
  }

  // 2. Global standalone skills
  for (const globalSkillDir of paths.globalSkillDirs) {
    // Double-check we never scan deprecated ~/.gemini/antigravity/skills
    if (path.resolve(globalSkillDir) === paths.deprecatedSkillsDir) continue;
    rawSkills.push(
      ...scanSkillsDirectory(globalSkillDir, {
        source: 'global',
        sourceLabel: '其他',
        registerLogo,
        homedir,
        visited: visitedSkillRealpaths,
      })
    );
  }

  // 3. Global plugins
  scanPluginsRoot(paths.globalPluginsDir, 'global');

  // Deduplicate skills & plugins preserving discovery precedence (workspace -> global -> plugin)
  const skillMap = new Map();
  for (const skill of rawSkills) {
    if (!skillMap.has(skill.name)) {
      skillMap.set(skill.name, skill);
    }
  }
  const skills = [...skillMap.values()];

  const pluginMap = new Map();
  for (const plg of rawPlugins) {
    if (!pluginMap.has(plg.name)) {
      pluginMap.set(plg.name, plg);
    }
  }
  const plugins = [...pluginMap.values()];

  // 4. Global mcp_config.json servers ONLY (matches Antigravity Installed -> MCP Servers exactly)
  for (const mcpCfgPath of paths.mcpConfigFiles) {
    const raw = safeReadTextFile(mcpCfgPath, { homedir });
    if (!raw) continue;
    const servers = extractSafeMcpServersFromConfigText(raw);
    for (const srv of servers) {
      const ownerPlugin = pluginMcpLookup.get(srv.name);
      registerMcp(srv.name, {
        name: srv.name,
        description: srv.description || ownerPlugin?.description || '',
        source: ownerPlugin ? ownerPlugin.source : 'global',
        sourceLabel: ownerPlugin ? ownerPlugin.sourceLabel : '其他',
        originLabel: ownerPlugin?.originLabel || '',
        originUrl: ownerPlugin?.originUrl || '',
        pluginName: ownerPlugin?.pluginName || '',
        pluginDisplayName: ownerPlugin?.pluginDisplayName || '',
        pluginPath: ownerPlugin?.pluginPath || '',
        pluginLogoKey: ownerPlugin?.pluginLogoKey || '',
        pluginMcpCount: ownerPlugin?.pluginMcpCount || 0,
        isOfficial: Boolean(ownerPlugin?.isOfficial),
        officialTier: ownerPlugin?.officialTier || 0,
      });
    }
  }

  // 5. Enrich active MCP servers with metadata tool schemas & instructions.md
  //    (Never register stale cache dirs as active servers!)
  const metadataByServer = scanMcpMetadataDirectory(paths.mcpMetadataDir, { homedir });

  // 6. Global & workspace Rules (GEMINI.md / AGENTS.md / rules/*.md)
  const visitedRuleRealpaths = new Set();
  const addRuleIfNew = (filePath, opts) => {
    try {
      if (!fs.existsSync(filePath)) return;
      const real = fs.realpathSync(filePath);
      if (visitedRuleRealpaths.has(real)) return;
      visitedRuleRealpaths.add(real);
      const item = scanRuleFile(filePath, opts);
      if (item) rawRules.push(item);
    } catch {
      // Ignore unreadable rule file
    }
  };
  for (const rf of paths.globalRuleFiles || []) {
    addRuleIfNew(rf, {
      source: 'global',
      sourceLabel: rf.includes(`${path.sep}config${path.sep}`) ? '全局规则 · config' : '全局规则',
      homedir,
    });
  }
  for (const rd of paths.globalRuleDirs || []) {
    try {
      for (const entry of fs.readdirSync(rd, { withFileTypes: true })) {
        if (entry.isFile() && /\.(md|txt)$/i.test(entry.name) && !entry.name.startsWith('.')) {
          addRuleIfNew(path.join(rd, entry.name), { source: 'global', sourceLabel: '全局规则', homedir });
        }
      }
    } catch {
      // Ignore missing rules dir
    }
  }
  for (const rf of paths.workspaceRuleFiles || []) {
    addRuleIfNew(rf, { source: 'workspace', sourceLabel: '工作区规则', homedir });
  }
  for (const rd of paths.workspaceRuleDirs || []) {
    try {
      for (const entry of fs.readdirSync(rd, { withFileTypes: true })) {
        if (entry.isFile() && /\.(md|txt)$/i.test(entry.name) && !entry.name.startsWith('.')) {
          addRuleIfNew(path.join(rd, entry.name), { source: 'workspace', sourceLabel: '工作区规则', homedir });
        }
      }
    } catch {
      // Ignore
    }
  }

  // 7. Custom Agents (builtin / global / workspace)
  for (const ad of paths.builtinAgentDirs || []) {
    rawAgents.push(...scanAgentsDirectory(ad, { source: 'builtin', sourceLabel: '官方内置', isOfficial: true, officialTier: 1, homedir }));
  }
  for (const ad of paths.globalAgentDirs || []) {
    rawAgents.push(...scanAgentsDirectory(ad, { source: 'global', sourceLabel: '其他', homedir }));
  }
  for (const ad of paths.workspaceAgentDirs || []) {
    rawAgents.push(...scanAgentsDirectory(ad, { source: 'workspace', sourceLabel: '工作区', homedir }));
  }
  const agentMap = new Map();
  for (const ag of rawAgents) {
    if (!agentMap.has(ag.name)) agentMap.set(ag.name, ag);
  }
  const agents = [...agentMap.values()];

  // Apply optional user-local description & origin overrides to skills, plugins, rules & agents
  const applyOriginOverride = (item) => {
    const ov = originOverrides[item.id] || (item.pluginName ? originOverrides[`plugin:${item.pluginName}`] : null);
    if (ov) {
      if (ov.originLabel) item.originLabel = ov.originLabel;
      if (ov.originUrl) item.originUrl = ov.originUrl;
    }
  };
  for (const s of skills) {
    if (descriptionOverrides[s.id]) {
      s.description = descriptionOverrides[s.id];
    }
    applyOriginOverride(s);
  }
  for (const p of plugins) {
    if (descriptionOverrides[p.id]) {
      p.description = descriptionOverrides[p.id];
    }
    applyOriginOverride(p);
  }
  for (const r of rawRules) {
    if (descriptionOverrides[r.id]) {
      r.description = descriptionOverrides[r.id];
    }
    applyOriginOverride(r);
  }
  for (const a of agents) {
    if (descriptionOverrides[a.id]) {
      a.description = descriptionOverrides[a.id];
    }
    applyOriginOverride(a);
  }

  const mcps = [];
  for (const [serverName, entry] of rawMcpEntries.entries()) {
    const namespacedKey = entry.pluginName ? `${entry.pluginName}_${serverName}` : '';
    const meta =
      (namespacedKey && metadataByServer.get(namespacedKey)) ||
      metadataByServer.get(serverName) ||
      null;
    const tools = meta ? meta.tools : [];
    const toolNames = tools.map((t) => t.name);
    const toolListText = toolNames.join(', ');
    const overrideDesc =
      descriptionOverrides[`mcp:${serverName}`] ||
      (namespacedKey ? descriptionOverrides[`mcp:${namespacedKey}`] : '');
    let summary = overrideDesc || entry.description || (meta ? meta.instructionsSummary : '');
    if (!summary && tools.length > 0) {
      summary = `提供 ${tools.length} 个工具：${toolListText}`;
    }
    if (!summary) {
      summary = `MCP 服务 ${serverName}`;
    }

    // Check if an enabled slash-insertable skill explicitly exports this exact MCP prompt/skill name
    const matchingExportedSkill = skills.find(
      (s) => s.slashInsertable && s.name.toLowerCase() === `mcp-${serverName.toLowerCase()}`
    );

    const toolDescCorpus = tools
      .slice(0, 30)
      .map((t) => `${t.name} ${t.summary}`)
      .join(' ');

    const cleanSummary = extractConciseSummary(summary, '', 1200);
    const mcpOv =
      originOverrides[`mcp:${serverName}`] ||
      (namespacedKey ? originOverrides[`mcp:${namespacedKey}`] : null) ||
      (entry.pluginName ? originOverrides[`plugin:${entry.pluginName}`] : null);
    mcps.push({
      id: `mcp:${serverName}`,
      kind: 'mcp',
      name: serverName,
      displayName: serverName,
      description: cleanSummary,
      fullDescription: toolDescCorpus.trim().slice(0, 800),
      source: entry.source === 'metadata' ? 'global' : entry.source,
      sourceLabel:
        tools.length > 0 ? `${entry.sourceLabel} · ${tools.length} 工具` : entry.sourceLabel,
      originLabel: mcpOv?.originLabel || entry.originLabel || '',
      originUrl: mcpOv?.originUrl || entry.originUrl || '',
      isOfficial: Boolean(entry.isOfficial && (entry.officialTier || 0) > 0),
      officialTier: entry.officialTier || 0,
      pluginName: entry.pluginName || '',
      pluginDisplayName: entry.pluginDisplayName || '',
      pluginPath: entry.pluginPath || '',
      pluginMcpCount: entry.pluginMcpCount || 0,
      logoKey: entry.pluginLogoKey || '',
      toolCount: tools.length,
      keywords: [serverName, entry.pluginName, entry.pluginDisplayName, ...toolNames.slice(0, 30)].filter(Boolean),
      exportedSkillName: matchingExportedSkill ? matchingExportedSkill.name : '',
      slashInsertable: true,
    });
  }

  const byOfficialThenName = (a, b) => {
    const tierDiff = (b.officialTier || 0) - (a.officialTier || 0);
    if (tierDiff !== 0) return tierDiff;
    return a.name.localeCompare(b.name);
  };
  skills.sort(byOfficialThenName);
  plugins.sort(byOfficialThenName);
  rawRules.sort(byOfficialThenName);
  agents.sort(byOfficialThenName);
  mcps.sort(byOfficialThenName);

  const standaloneSkills = skills.filter((s) => s.source !== 'plugin');
  const workspaceSignals = detectWorkspaceSignals(paths.workspaceDir);

  return {
    items: [...plugins, ...skills, ...rawRules, ...agents, ...mcps],
    plugins,
    skills,
    rules: rawRules,
    agents,
    mcps,
    logoMap,
    workspaceSignals,
    stats: {
      totalPlugins: plugins.length,
      officialPluginCount: plugins.filter((p) => p.isOfficial).length,
      totalSkills: skills.length,
      standaloneSkillCount: standaloneSkills.length,
      totalRules: rawRules.length,
      skillsAndRulesCount: standaloneSkills.filter((s) => s.slashInsertable).length + rawRules.length,
      slashSkills: skills.filter((s) => s.slashInsertable).length,
      autoOnlySkills: skills.filter((s) => !s.slashInsertable).length,
      officialSkillCount: skills.filter((s) => s.isOfficial).length,
      totalAgents: agents.length,
      totalMcps: mcps.length,
      officialMcpCount: mcps.filter((m) => m.isOfficial).length,
      officialLogoCount: Object.keys(logoMap).length,
      usedCliPluginList: Array.isArray(cliPlugins),
    },
  };
}

/**
 * Persistent user-level usage frequency counter stored in standard user data directory.
 */
export class UsageStore {
  constructor({ dataDir, platform, env, homedir } = {}) {
    this.dir = dataDir || resolveUserDataDir({ platform, env, homedir });
    this.filePath = path.join(this.dir, 'usage.json');
    this.counts = {};
    this._loaded = false;
  }

  load() {
    this._loaded = true;
    try {
      if (!fs.existsSync(this.filePath)) {
        this.counts = {};
        return this.counts;
      }
      const raw = fs.readFileSync(this.filePath, 'utf8');
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && parsed.items && typeof parsed.items === 'object') {
        this.counts = parsed.items;
      } else {
        this.counts = {};
      }
    } catch {
      this.counts = {};
    }
    return this.counts;
  }

  getSnapshot() {
    if (!this._loaded) this.load();
    return { ...this.counts };
  }

  recordSelection(ids = []) {
    if (!this._loaded) this.load();
    if (!Array.isArray(ids) || ids.length === 0) return this.getSnapshot();

    const now = Date.now();
    for (const id of ids) {
      if (typeof id !== 'string' || !id.trim()) continue;
      const prev = this.counts[id];
      const prevCount =
        typeof prev === 'number'
          ? prev
          : prev && typeof prev.count === 'number'
            ? prev.count
            : 0;
      this.counts[id] = { count: prevCount + 1, updatedAt: now };
    }

    try {
      fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
      const tmpPath = `${this.filePath}.tmp.${process.pid}`;
      fs.writeFileSync(
        tmpPath,
        JSON.stringify({ version: 1, items: this.counts }, null, 2),
        { encoding: 'utf8', mode: 0o600 }
      );
      fs.renameSync(tmpPath, this.filePath);
    } catch {
      // Non-fatal if user data dir is read-only
    }
    return this.getSnapshot();
  }
}
