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

function scanSkillsDirectory(skillsRoot, { source, sourceLabel, pluginName = '', homedir, visited }) {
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
    const summary = extractConciseSummary(rawDesc, redactInlineSecrets(body), 130);

    const trimmedFull = rawDesc ? rawDesc.slice(0, 320) : '';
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

/**
 * Discovers all local Skills, Plugins, and MCP servers in read-only mode with full fault tolerance.
 */
export function discoverCapabilities({
  homedir = os.homedir(),
  workspaceDir = '',
  queryPluginList = defaultQueryAgyPluginList,
} = {}) {
  const paths = resolveDiscoveryPaths({ homedir, workspaceDir });
  const cliPlugins = typeof queryPluginList === 'function' ? queryPluginList() : null;

  // Map CLI plugin enabled states by directory basename and manifest name
  const cliPluginState = new Map();
  const cliMcpServers = new Map();
  if (Array.isArray(cliPlugins)) {
    for (const entry of cliPlugins) {
      if (!entry || typeof entry !== 'object') continue;
      const enabled = entry.enabled !== false;
      if (typeof entry.name === 'string' && entry.name.trim()) {
        cliPluginState.set(`name:${entry.name.trim()}`, enabled);
      }
      if (typeof entry.path === 'string' && entry.path.trim()) {
        cliPluginState.set(`dir:${path.basename(entry.path.trim())}`, enabled);
      }
      if (enabled && Array.isArray(entry.mcpServers)) {
        for (const serverName of entry.mcpServers) {
          if (typeof serverName === 'string' && serverName.trim()) {
            cliMcpServers.set(serverName.trim(), typeof entry.name === 'string' ? entry.name : '');
          }
        }
      }
    }
  }

  const visitedSkillRealpaths = new Set();
  const rawSkills = [];
  const rawMcpEntries = new Map(); // serverName -> { name, source, sourceLabel, pluginName, description }

  const registerMcp = (serverName, info) => {
    if (!serverName) return;
    const existing = rawMcpEntries.get(serverName);
    if (!existing) {
      rawMcpEntries.set(serverName, info);
    } else {
      if (!existing.description && info.description) existing.description = info.description;
      if (existing.source === 'metadata' && info.source !== 'metadata') {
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

      // Determine enabled state
      let enabled = manifest.disabled !== true;
      if (cliPluginState.has(`dir:${pDir.name}`)) {
        enabled = cliPluginState.get(`dir:${pDir.name}`);
      } else if (cliPluginState.has(`name:${pluginName}`)) {
        enabled = cliPluginState.get(`name:${pluginName}`);
      }
      if (!enabled) continue;

      const sourceLabel = scope === 'workspace' ? `工作区插件 · ${pluginName}` : `插件 · ${pluginName}`;

      const pluginSkills = scanSkillsDirectory(path.join(pDir.path, 'skills'), {
        source: scope === 'workspace' ? 'workspace' : 'plugin',
        sourceLabel,
        pluginName,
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
            description: srv.description || (typeof manifest.description === 'string' ? extractConciseSummary(redactInlineSecrets(manifest.description), '', 120) : ''),
            source: scope === 'workspace' ? 'workspace' : 'plugin',
            sourceLabel,
            pluginName,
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
  for (const [serverName, pluginName] of cliMcpServers.entries()) {
    registerMcp(serverName, {
      name: serverName,
      description: '',
      source: pluginName ? 'plugin' : 'global',
      sourceLabel: pluginName ? `插件 · ${pluginName}` : '全局',
      pluginName,
    });
  }

  // 6. Enrich with ~/.gemini/antigravity/mcp/<serverName>/ tool schemas & instructions.md
  const metadataByServer = scanMcpMetadataDirectory(paths.mcpMetadataDir, { homedir });
  for (const [serverName, meta] of metadataByServer.entries()) {
    if (!rawMcpEntries.has(serverName) && (meta.tools.length > 0 || meta.instructionsSummary)) {
      registerMcp(serverName, {
        name: serverName,
        description: meta.instructionsSummary,
        source: 'metadata',
        sourceLabel: '本地 MCP',
        pluginName: '',
      });
    }
  }

  const mcps = [];
  for (const [serverName, entry] of rawMcpEntries.entries()) {
    const meta = metadataByServer.get(serverName);
    const tools = meta ? meta.tools : [];
    const toolNames = tools.map((t) => t.name);
    const toolPreview = toolNames.slice(0, 4).join(', ');
    let summary = entry.description || (meta ? meta.instructionsSummary : '');
    if (!summary && tools.length > 0) {
      const firstToolWithSummary = tools.find((t) => t.summary);
      summary = firstToolWithSummary
        ? `${tools.length} 个工具（${toolPreview}${tools.length > 4 ? '…' : ''}）：${firstToolWithSummary.summary}`
        : `提供 ${tools.length} 个 MCP 工具：${toolPreview}${tools.length > 4 ? '…' : ''}`;
    }
    if (!summary) {
      summary = `MCP 服务 ${serverName}`;
    }

    // Check if an enabled slash-insertable skill explicitly exports this exact MCP prompt/skill name
    const matchingExportedSkill = skills.find(
      (s) => s.slashInsertable && s.name.toLowerCase() === `mcp-${serverName.toLowerCase()}`
    );

    const toolDescCorpus = tools
      .slice(0, 25)
      .map((t) => `${t.name} ${t.summary}`)
      .join(' ');

    const cleanSummary = extractConciseSummary(summary, '', 130);
    mcps.push({
      id: `mcp:${serverName}`,
      kind: 'mcp',
      name: serverName,
      displayName: serverName,
      description: cleanSummary,
      fullDescription: toolDescCorpus.trim().slice(0, 360),
      source: entry.source === 'metadata' ? 'global' : entry.source,
      sourceLabel:
        tools.length > 0 ? `${entry.sourceLabel} · ${tools.length} 工具` : entry.sourceLabel,
      pluginName: entry.pluginName || '',
      toolCount: tools.length,
      keywords: [serverName, entry.pluginName, ...toolNames.slice(0, 30)].filter(Boolean),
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
    workspaceSignals,
    stats: {
      totalSkills: skills.length,
      slashSkills: skills.filter((s) => s.slashInsertable).length,
      autoOnlySkills: skills.filter((s) => !s.slashInsertable).length,
      totalMcps: mcps.length,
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
