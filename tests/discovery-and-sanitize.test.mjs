import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { assertAllowedReadPath, safeReadTextFile } from '../src/discovery/paths.mjs';
import { parseJsonc, parseSkillFrontmatter, extractConciseSummary } from '../src/discovery/frontmatter.mjs';
import {
  discoverCapabilities,
  loadUserDescriptionOverrides,
  resolveLogoAsset,
  UsageStore,
} from '../src/discovery/scanner.mjs';

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'agy-picker-discovery-'));
}

test('hard security guard blocks reading ~/.gemini/config/config.json directly or via symlink', (t) => {
  const fakeHome = makeTempDir();
  t.after(() => fs.rmSync(fakeHome, { recursive: true, force: true }));

  const cfgDir = path.join(fakeHome, '.gemini', 'config');
  fs.mkdirSync(cfgDir, { recursive: true });
  const forbiddenFile = path.join(cfgDir, 'config.json');
  fs.writeFileSync(forbiddenFile, '{"secret":"do-not-read"}', 'utf8');

  assert.throws(
    () => assertAllowedReadPath(forbiddenFile, { homedir: fakeHome }),
    /strictly prohibited/
  );
  assert.throws(
    () => safeReadTextFile(forbiddenFile, { homedir: fakeHome }),
    /strictly prohibited/
  );

  const symlinkPath = path.join(fakeHome, 'alias-config.json');
  fs.symlinkSync(forbiddenFile, symlinkPath);
  assert.throws(
    () => safeReadTextFile(symlinkPath, { homedir: fakeHome }),
    /strictly prohibited/
  );
});

test('parseJsonc and parseSkillFrontmatter support comments, trailing commas, and folded YAML', () => {
  const parsed = parseJsonc(`{
    // comment with https://example.com//inside
    "name": "sample-bundle", /* inline block */
    "suggestedPrompts": ["one", "two",],
  }`);
  assert.equal(parsed.name, 'sample-bundle');
  assert.deepEqual(parsed.suggestedPrompts, ['one', 'two']);

  const { attributes } = parseSkillFrontmatter(`---
name: folded-skill
description: >-
  First line of folded summary
  second line of folded summary.
disable-slash-command: true
---
# Heading
Body text`);
  assert.equal(attributes.name, 'folded-skill');
  assert.equal(
    attributes.description,
    'First line of folded summary second line of folded summary.'
  );
  assert.equal(attributes['disable-slash-command'], true);
});

test('discoverCapabilities scans Skills/Plugins/MCPs, strips all secrets, and skips deprecated/broken items', (t) => {
  const fakeHome = makeTempDir();
  const fakeWorkspace = makeTempDir();
  t.after(() => {
    fs.rmSync(fakeHome, { recursive: true, force: true });
    fs.rmSync(fakeWorkspace, { recursive: true, force: true });
  });

  // 1. Global standalone skill + auto-only skill
  const globalSkillA = path.join(fakeHome, '.gemini', 'config', 'skills', 'alpha-review');
  fs.mkdirSync(globalSkillA, { recursive: true });
  fs.writeFileSync(
    path.join(globalSkillA, 'SKILL.md'),
    `---\nname: alpha-review\ndescription: Review branch diffs against coding standards.\n---\n`,
    'utf8'
  );

  const autoOnlySkill = path.join(fakeHome, '.gemini', 'skills', 'internal-guard');
  fs.mkdirSync(autoOnlySkill, { recursive: true });
  fs.writeFileSync(
    path.join(autoOnlySkill, 'SKILL.md'),
    `---\nname: internal-guard\ndescription: Background policy helper.\ndisable-slash-command: true\n---\n`,
    'utf8'
  );

  // 2. Deprecated directory that MUST NOT be scanned
  const deprecatedSkill = path.join(fakeHome, '.gemini', 'antigravity', 'skills', 'legacy-ghost');
  fs.mkdirSync(deprecatedSkill, { recursive: true });
  fs.writeFileSync(
    path.join(deprecatedSkill, 'SKILL.md'),
    `---\nname: legacy-ghost\ndescription: Should never be indexed.\n---\n`,
    'utf8'
  );

  // 3. Enabled plugin (JSONC), disabled plugin, and corrupt plugin manifest
  const pluginsRoot = path.join(fakeHome, '.gemini', 'config', 'plugins');
  const enabledPlugin = path.join(pluginsRoot, 'data-kit');
  fs.mkdirSync(path.join(enabledPlugin, 'skills', 'schema-check'), { recursive: true });
  fs.writeFileSync(
    path.join(enabledPlugin, 'plugin.json'),
    `{\n  // JSONC manifest\n  "name": "data-kit",\n  "description": "Data modeling toolkit",\n}`,
    'utf8'
  );
  fs.writeFileSync(
    path.join(enabledPlugin, 'skills', 'schema-check', 'SKILL.md'),
    `---\nname: schema-check\ndescription: Validate SQL and migration schemas.\n---\n`,
    'utf8'
  );
  fs.writeFileSync(
    path.join(enabledPlugin, 'mcp_config.json'),
    JSON.stringify({
      mcpServers: {
        'data-kit-db': {
          command: 'npx',
          args: ['-y', 'db-mcp', '--token=SUPER_SECRET_ARG_TOKEN'],
          env: { DB_PASSWORD: 'ULTRA_SECRET_DB_PASSWORD_123' },
        },
      },
    }),
    'utf8'
  );

  const disabledPlugin = path.join(pluginsRoot, 'off-bundle');
  fs.mkdirSync(path.join(disabledPlugin, 'skills', 'off-skill'), { recursive: true });
  fs.writeFileSync(
    path.join(disabledPlugin, 'plugin.json'),
    `{"name": "off-bundle", "disabled": true}`,
    'utf8'
  );
  fs.writeFileSync(
    path.join(disabledPlugin, 'skills', 'off-skill', 'SKILL.md'),
    `---\nname: off-skill\ndescription: Disabled plugin skill.\n---\n`,
    'utf8'
  );

  const corruptPlugin = path.join(pluginsRoot, 'broken-bundle');
  fs.mkdirSync(corruptPlugin, { recursive: true });
  fs.writeFileSync(path.join(corruptPlugin, 'plugin.json'), `{invalid json...`, 'utf8');

  // 4. Global mcp_config.json packed with sensitive credentials that MUST be stripped
  fs.writeFileSync(
    path.join(fakeHome, '.gemini', 'config', 'mcp_config.json'),
    JSON.stringify({
      mcpServers: {
        'browser-driver': {
          command: '/usr/local/bin/driver',
          env: {
            API_KEY: 'sk-proj-THIS_MUST_NEVER_APPEAR_IN_INDEX_99999',
            SECRET_TOKEN: 'ghp_THIS_MUST_NEVER_APPEAR_EITHER_8888888',
          },
          headers: {
            Authorization: 'Bearer TOP_SECRET_HEADER_JWT_77777',
          },
          description: 'Automate pages with Bearer accidental_inline_secret_666',
        },
      },
    }),
    'utf8'
  );

  // 5. MCP tool schemas & corrupt schema resilience
  const mcpMetaDir = path.join(fakeHome, '.gemini', 'antigravity', 'mcp', 'browser-driver');
  fs.mkdirSync(mcpMetaDir, { recursive: true });
  fs.writeFileSync(
    path.join(mcpMetaDir, 'take_snapshot.json'),
    JSON.stringify({
      name: 'take_snapshot',
      description: 'Capture accessibility snapshot of current page.',
    }),
    'utf8'
  );
  fs.writeFileSync(path.join(mcpMetaDir, 'corrupt_tool.json'), '{not-json', 'utf8');

  // 6. Workspace skill & workspace tsconfig.json signal
  const wsSkillDir = path.join(fakeWorkspace, '.agents', 'skills', 'ws-deploy');
  fs.mkdirSync(wsSkillDir, { recursive: true });
  fs.writeFileSync(
    path.join(wsSkillDir, 'SKILL.md'),
    `---\nname: ws-deploy\ndescription: Deploy staging preview.\n---\n`,
    'utf8'
  );
  fs.writeFileSync(path.join(fakeWorkspace, 'tsconfig.json'), '{}', 'utf8');

  const catalog = discoverCapabilities({
    homedir: fakeHome,
    workspaceDir: fakeWorkspace,
    queryPluginList: () => null, // Simulate environment without `agy` CLI
  });

  const skillNames = catalog.skills.map((s) => s.name);
  assert.ok(skillNames.includes('alpha-review'));
  assert.ok(skillNames.includes('schema-check'));
  assert.ok(skillNames.includes('ws-deploy'));
  assert.ok(skillNames.includes('internal-guard'));
  assert.ok(!skillNames.includes('legacy-ghost'), 'deprecated skills dir must not be scanned');
  assert.ok(!skillNames.includes('off-skill'), 'disabled plugin skill must be skipped');

  const internalGuard = catalog.skills.find((s) => s.name === 'internal-guard');
  assert.equal(internalGuard.slashInsertable, false);

  const mcpNames = catalog.mcps.map((m) => m.name);
  assert.deepEqual(mcpNames, ['browser-driver', 'data-kit-db']);

  assert.ok(catalog.workspaceSignals.includes('typescript'));

  // Verify ZERO leakage of any secret across entire serialized catalog
  const serialized = JSON.stringify(catalog);
  for (const forbidden of [
    'SUPER_SECRET_ARG_TOKEN',
    'ULTRA_SECRET_DB_PASSWORD_123',
    'THIS_MUST_NEVER_APPEAR',
    'TOP_SECRET_HEADER_JWT_77777',
    'accidental_inline_secret_666',
    'DB_PASSWORD',
    'SECRET_TOKEN',
  ]) {
    assert.ok(
      !serialized.includes(forbidden),
      `Serialized catalog leaked sensitive string: ${forbidden}`
    );
  }
});

test('discoverCapabilities degrades cleanly to empty catalog when user has zero config directories', (t) => {
  const emptyHome = makeTempDir();
  t.after(() => fs.rmSync(emptyHome, { recursive: true, force: true }));

  const catalog = discoverCapabilities({
    homedir: emptyHome,
    queryPluginList: () => null,
  });

  assert.deepEqual(catalog.items, []);
  assert.equal(catalog.stats.totalSkills, 0);
  assert.equal(catalog.stats.totalMcps, 0);
});

test('resolveLogoAsset allows https URLs and sanitized local images, rejects traversal and unsafe schemes', (t) => {
  const dir = makeTempDir();
  const outsideDir = makeTempDir();
  t.after(() => {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(outsideDir, { recursive: true, force: true });
  });

  // Safe https URL allowed; http and javascript rejected
  assert.equal(resolveLogoAsset('https://example.com/logo.svg', dir), 'https://example.com/logo.svg');
  assert.equal(resolveLogoAsset('http://example.com/logo.svg', dir), '');
  assert.equal(resolveLogoAsset('javascript:alert(1)', dir), '');
  assert.equal(resolveLogoAsset('/etc/passwd', dir), '');

  // Local SVG sanitized (scripts & event handlers stripped) and encoded as base64 data URI
  const assetsDir = path.join(dir, 'assets');
  fs.mkdirSync(assetsDir, { recursive: true });
  fs.writeFileSync(
    path.join(assetsDir, 'icon.svg'),
    '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>evil()</script><circle cx="8" cy="8" r="6"/></svg>',
    'utf8'
  );
  const dataUri = resolveLogoAsset('assets/icon.svg', dir);
  assert.ok(dataUri.startsWith('data:image/svg+xml;base64,'));
  const decoded = Buffer.from(dataUri.split(',')[1], 'base64').toString('utf8');
  assert.ok(!decoded.includes('<script'));
  assert.ok(!decoded.includes('onload='));
  assert.ok(decoded.includes('<circle'));

  // Traversal outside plugin directory MUST be rejected
  fs.writeFileSync(path.join(outsideDir, 'escape.svg'), '<svg/>', 'utf8');
  assert.equal(
    resolveLogoAsset(path.relative(dir, path.join(outsideDir, 'escape.svg')), dir),
    ''
  );
});

test('UsageStore persists selection frequency and survives corrupt files', (t) => {
  const dataDir = makeTempDir();
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));

  const store = new UsageStore({ dataDir });
  store.recordSelection(['skill:alpha-review', 'mcp:browser-driver']);
  store.recordSelection(['skill:alpha-review']);

  const storeReloaded = new UsageStore({ dataDir });
  const snap = storeReloaded.load();
  assert.equal(snap['skill:alpha-review'].count, 2);
  assert.equal(snap['mcp:browser-driver'].count, 1);

  // Corrupt usage.json gracefully falls back to empty object
  fs.writeFileSync(path.join(dataDir, 'usage.json'), '{broken', 'utf8');
  const storeRecovered = new UsageStore({ dataDir });
  assert.deepEqual(storeRecovered.load(), {});
});

test('extractConciseSummary keeps full multi-sentence descriptions and user descriptions.json overrides safely', (t) => {
  const fakeHome = makeTempDir();
  const dataDir = makeTempDir();
  t.after(() => {
    fs.rmSync(fakeHome, { recursive: true, force: true });
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  const longDesc =
    'This skill coordinates multi-step repository verification with strict safety boundaries. It parses schemas cleanly, avoids truncating relevant guidance at 130 characters, and emits structured diagnostic summaries for reviewers.';
  const kept = extractConciseSummary(longDesc);
  assert.equal(kept, longDesc);
  assert.ok(!kept.includes('…'));

  // Missing or corrupt descriptions.json degrades cleanly
  assert.deepEqual(loadUserDescriptionOverrides({ dataDir }), {});
  fs.writeFileSync(path.join(dataDir, 'descriptions.json'), '{invalid', 'utf8');
  assert.deepEqual(loadUserDescriptionOverrides({ dataDir }), {});

  // Valid override applies and redacts inline credentials
  const mcpDir = path.join(fakeHome, '.gemini', 'antigravity', 'mcp', 'sample-srv');
  fs.mkdirSync(mcpDir, { recursive: true });
  fs.writeFileSync(
    path.join(mcpDir, 'run_task.json'),
    JSON.stringify({ name: 'run_task', description: 'Run a task.' }),
    'utf8'
  );
  fs.writeFileSync(
    path.join(dataDir, 'descriptions.json'),
    JSON.stringify({
      'mcp:sample-srv': '官方示例服务说明 Bearer secret_token_should_redact_123',
    }),
    'utf8'
  );

  const catalog = discoverCapabilities({
    homedir: fakeHome,
    dataDir,
    queryPluginList: () => null,
  });
  const srv = catalog.mcps.find((m) => m.name === 'sample-srv');
  assert.ok(srv);
  assert.equal(srv.description, '官方示例服务说明 [REDACTED]');
  assert.ok(!srv.description.includes('secret_token_should_redact'));
});
