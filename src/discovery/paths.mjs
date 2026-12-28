import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * Resolves all read-only discovery paths dynamically from os.homedir() and optional workspace.
 * Explicitly excludes deprecated ~/.gemini/antigravity/skills/ and forbids ~/.gemini/config/config.json.
 */
export function resolveDiscoveryPaths({ homedir = os.homedir(), workspaceDir = '' } = {}) {
  const resolvedHome = path.resolve(homedir);
  const geminiDir = path.join(resolvedHome, '.gemini');
  const configDir = path.join(geminiDir, 'config');
  const antigravityDir = path.join(geminiDir, 'antigravity');

  const forbiddenConfigJson = path.resolve(configDir, 'config.json');
  const deprecatedSkillsDir = path.resolve(antigravityDir, 'skills');

  const globalSkillDirs = [
    path.join(configDir, 'skills'),
    path.join(geminiDir, 'skills'),
    path.join(geminiDir, 'antigravity-cli', 'skills'),
  ];

  const builtinSkillDirs = [
    path.join(antigravityDir, 'builtin', 'skills'),
    path.join(geminiDir, 'antigravity-cli', 'builtin', 'skills'),
  ];

  const globalPluginsDir = path.join(configDir, 'plugins');

  const builtinPluginsDirs = [
    path.join(antigravityDir, 'builtin', 'plugins'),
    path.join(geminiDir, 'antigravity-cli', 'builtin', 'plugins'),
  ];

  const mcpConfigFiles = [
    path.join(configDir, 'mcp_config.json'),
  ];

  const mcpMetadataDir = path.join(antigravityDir, 'mcp');

  const globalRuleFiles = [
    path.join(configDir, 'GEMINI.md'),
    path.join(geminiDir, 'GEMINI.md'),
    path.join(configDir, 'AGENTS.md'),
  ];
  const globalRuleDirs = [
    path.join(configDir, 'rules'),
    path.join(geminiDir, 'rules'),
  ];

  const globalAgentDirs = [
    path.join(configDir, 'agents'),
    path.join(geminiDir, 'agents'),
  ];
  const builtinAgentDirs = [
    path.join(antigravityDir, 'builtin', 'agents'),
    path.join(geminiDir, 'antigravity-cli', 'builtin', 'agents'),
  ];

  const workspaceSkillDirs = [];
  const workspacePluginDirs = [];
  const workspaceRuleFiles = [];
  const workspaceRuleDirs = [];
  const workspaceAgentDirs = [];
  const resolvedWorkspace = workspaceDir ? path.resolve(workspaceDir) : '';

  if (resolvedWorkspace) {
    workspaceRuleFiles.push(
      path.join(resolvedWorkspace, 'GEMINI.md'),
      path.join(resolvedWorkspace, 'AGENTS.md')
    );
    for (const marker of ['.agents', '.agent', '_agents', '_agent']) {
      workspaceSkillDirs.push(path.join(resolvedWorkspace, marker, 'skills'));
      workspacePluginDirs.push(path.join(resolvedWorkspace, marker, 'plugins'));
      workspaceRuleDirs.push(path.join(resolvedWorkspace, marker, 'rules'));
      workspaceAgentDirs.push(path.join(resolvedWorkspace, marker, 'agents'));
    }
  }

  return {
    homedir: resolvedHome,
    workspaceDir: resolvedWorkspace,
    forbiddenConfigJson,
    deprecatedSkillsDir,
    globalSkillDirs,
    builtinSkillDirs,
    globalPluginsDir,
    builtinPluginsDirs,
    mcpConfigFiles,
    mcpMetadataDir,
    globalRuleFiles,
    globalRuleDirs,
    globalAgentDirs,
    builtinAgentDirs,
    workspaceSkillDirs,
    workspacePluginDirs,
    workspaceRuleFiles,
    workspaceRuleDirs,
    workspaceAgentDirs,
  };
}

/**
 * Hard safety guard: blocks any read attempt targeting ~/.gemini/config/config.json.
 */
export function assertAllowedReadPath(targetPath, { homedir = os.homedir() } = {}) {
  const resolvedTarget = path.resolve(targetPath);
  const forbidden = path.resolve(homedir, '.gemini', 'config', 'config.json');
  if (resolvedTarget === forbidden) {
    throw new Error('Access to ~/.gemini/config/config.json is strictly prohibited by security policy.');
  }
  try {
    if (fs.existsSync(forbidden) && fs.existsSync(resolvedTarget)) {
      const realForbidden = fs.realpathSync(forbidden);
      const realTarget = fs.realpathSync(resolvedTarget);
      if (realTarget === realForbidden) {
        throw new Error(
          'Access to ~/.gemini/config/config.json (via symlink) is strictly prohibited by security policy.'
        );
      }
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes('strictly prohibited')) {
      throw err;
    }
  }
  return resolvedTarget;
}

export function safeReadTextFile(filePath, { homedir = os.homedir(), maxBytes = 512 * 1024 } = {}) {
  const resolved = assertAllowedReadPath(filePath, { homedir });
  try {
    const stat = fs.statSync(resolved);
    if (!stat.isFile() || stat.size > maxBytes) return null;
    return fs.readFileSync(resolved, 'utf8');
  } catch {
    return null;
  }
}
