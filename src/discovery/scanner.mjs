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

function scanSkillsDirectory(
  skillsRoot,
  {
    source,
    sourceLabel,
    pluginName = '',
    pluginDisplayName = '',
    pluginPath = '',
    pluginLogoKey = '',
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
    if (typeof attributes.logo === 'string' && attributes.logo.trim()) {
      const resolvedSkillLogo = resolveLogoAsset(attributes.logo, sub.path);
      if (resolvedSkillLogo) {
        logoKey = registerLogo(`skill:${cleanName}`, resolvedSkillLogo);
      }
    }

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
      source, // 'workspace' | 'global' | 'plugin'
      sourceLabel,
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

/**
 * Discovers all local Skills, Plugins, and MCP servers in read-only mode with full fault tolerance.
 */
export function discoverCapabilities({
  homedir = os.homedir(),
  workspaceDir = '',
  dataDir = '',
  queryPluginList = defaultQueryAgyPluginList,
} = {}) {
  const paths = resolveDiscoveryPaths({ homedir, workspaceDir });
  const descriptionOverrides = loadUserDescriptionOverrides({ dataDir, homedir });
  const cliPlugins = typeof queryPluginList === 'function' ? queryPluginList() : null;

  // Map CLI plugin enabled states by directory basename and manifest name
  const cliPluginState = new Map();
  const cliMcpServers = new Map(); // serverName -> { pluginName, pluginPath, pluginDisplayName }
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
            // Prefer non-generic server key; namespace if collided (e.g. two plugins declaring "host")
            const mapKey = cliMcpServers.has(key) && pName ? `${pName}_${key}` : key;
            cliMcpServers.set(mapKey, {
              rawServerName: key,
              pluginName: pName,
              pluginPath: pPath,
              pluginDisplayName: pName,
              pluginMcpCount: entry.mcpServers.length,
            });
          }
        }
      }
    }
  }

  const visitedSkillRealpaths = new Set();
  const rawSkills = [];
  const rawMcpEntries = new Map(); // serverName -> { name, source, sourceLabel, pluginName, pluginDisplayName, pluginPath, pluginLogoKey, pluginMcpCount, description }
  const logoMap = {}; // deduplicated logoKey -> https:// URL or safe data:image/... URI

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

      const resolvedPluginLogo =
        typeof manifest.logo === 'string' ? resolveLogoAsset(manifest.logo, pDir.path) : '';
      const pluginLogoKey = resolvedPluginLogo
        ? registerLogo(`plugin:${scope}:${pluginName}`, resolvedPluginLogo)
        : '';

      const sourceLabel =
        scope === 'workspace' ? `工作区插件 · ${pluginDisplayName}` : `插件 · ${pluginDisplayName}`;

      const pluginSkills = scanSkillsDirectory(path.join(pDir.path, 'skills'), {
        source: scope === 'workspace' ? 'workspace' : 'plugin',
        sourceLabel,
        pluginName,
        pluginDisplayName,
        pluginPath,
        pluginLogoKey,
        registerLogo,
        homedir,
        visited: visitedSkillRealpaths,
      });
      rawSkills.push(...pluginSkills);

      const pluginMcpRaw = safeReadTextFile(path.join(pDir.path, 'mcp_config.json'), { homedir });
      if (pluginMcpRaw) {
        const servers = extractSafeMcpServersFromConfigText(pluginMcpRaw);
        for (const srv of servers) {
          registerMcp(srv.name, {
            name: srv.name,
            description:
              srv.description ||
              (typeof manifest.description === 'string'
                ? extractConciseSummary(redactInlineSecrets(manifest.description), '', 1000)
                : ''),
            source: scope === 'workspace' ? 'workspace' : 'plugin',
            sourceLabel,
            pluginName,
            pluginDisplayName,
            pluginPath,
            pluginLogoKey,
            pluginMcpCount: servers.length,
          });
        }
      }
    }
  };

  // 1. Workspace skills & workspace plugins (highest priority)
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
        sourceLabel: '全局',
        registerLogo,
        homedir,
        visited: visitedSkillRealpaths,
      })
    );
  }

  // 3. Global plugins
  scanPluginsRoot(paths.globalPluginsDir, 'global');

  // Deduplicate skills preserving discovery precedence (workspace -> global -> plugin)
  const skillMap = new Map();
  for (const skill of rawSkills) {
    if (!skillMap.has(skill.name)) {
      skillMap.set(skill.name, skill);
    }
  }
  const skills = [...skillMap.values()];

  // 4. Global mcp_config.json files (strictly sanitized)
  for (const mcpCfgPath of paths.mcpConfigFiles) {
    const raw = safeReadTextFile(mcpCfgPath, { homedir });
    if (!raw) continue;
    const servers = extractSafeMcpServersFromConfigText(raw);
    for (const srv of servers) {
      registerMcp(srv.name, {
        name: srv.name,
        description: srv.description,
        source: 'global',
        sourceLabel: '全局配置',
        pluginName: '',
      });
    }
  }

  // 5. CLI-reported enabled plugin MCP servers
  for (const [serverKey, info] of cliMcpServers.entries()) {
    const targetName = info.rawServerName && !rawMcpEntries.has(info.rawServerName)
      ? info.rawServerName
      : serverKey;
    registerMcp(targetName, {
      name: targetName,
      description: '',
      source: info.pluginName ? 'plugin' : 'global',
      sourceLabel: info.pluginDisplayName ? `插件 · ${info.pluginDisplayName}` : '全局',
      pluginName: info.pluginName || '',
      pluginDisplayName: info.pluginDisplayName || info.pluginName || '',
      pluginPath: info.pluginPath || '',
      pluginMcpCount: info.pluginMcpCount || 1,
    });
  }

  // 6. Enrich with ~/.gemini/antigravity/mcp/<serverName>/ tool schemas & instructions.md
  //    Match both bare `<serverName>` and plugin-namespaced `<pluginName>_<serverName>` directories,
  //    and avoid registering duplicate standalone entries for already-claimed namespaced dirs.
  const metadataByServer = scanMcpMetadataDirectory(paths.mcpMetadataDir, { homedir });
  const claimedMetadataKeys = new Set();

  for (const [serverName, entry] of rawMcpEntries.entries()) {
    const namespacedKey = entry.pluginName ? `${entry.pluginName}_${serverName}` : '';
    if (namespacedKey && metadataByServer.has(namespacedKey)) {
      claimedMetadataKeys.add(namespacedKey);
    } else if (metadataByServer.has(serverName)) {
      claimedMetadataKeys.add(serverName);
    }
  }

  for (const [metaKey, meta] of metadataByServer.entries()) {
    if (claimedMetadataKeys.has(metaKey)) continue;
    if (!rawMcpEntries.has(metaKey) && (meta.tools.length > 0 || meta.instructionsSummary)) {
      registerMcp(metaKey, {
        name: metaKey,
        description: meta.instructionsSummary,
        source: 'metadata',
        sourceLabel: '本地 MCP',
        pluginName: '',
        pluginDisplayName: '',
        pluginPath: '',
        pluginMcpCount: 0,
      });
    }
  }

  // Apply optional user-local official descriptions override to skills (e.g. from ~/.local/share/agy-slash-multi-picker/descriptions.json)
  for (const s of skills) {
    if (descriptionOverrides[s.id]) {
      s.description = descriptionOverrides[s.id];
    }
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

  skills.sort((a, b) => a.name.localeCompare(b.name));
  mcps.sort((a, b) => a.name.localeCompare(b.name));

  const workspaceSignals = detectWorkspaceSignals(paths.workspaceDir);

  return {
    items: [...skills, ...mcps],
    skills,
    mcps,
    logoMap,
    workspaceSignals,
    stats: {
      totalSkills: skills.length,
      slashSkills: skills.filter((s) => s.slashInsertable).length,
      autoOnlySkills: skills.filter((s) => !s.slashInsertable).length,
      totalMcps: mcps.length,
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
