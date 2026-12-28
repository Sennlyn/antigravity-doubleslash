import test from 'node:test';
import assert from 'node:assert/strict';
import { createRanker, tokenizeBilingual } from '../src/ranker/bm25.mjs';

const SAMPLE_ITEMS = [
  {
    id: 'skill:a11y-audit',
    kind: 'skill',
    name: 'a11y-audit',
    description: '网页无障碍审计：检查 ARIA 标签、键盘焦点与颜色对比度',
    fullDescription: 'Accessibility debugging and ARIA color contrast audit on web pages.',
    source: 'global',
    sourceLabel: '全局',
    slashInsertable: true,
    keywords: ['a11y-audit', 'accessibility', 'aria', 'contrast'],
  },
  {
    id: 'skill:dataset-extractor',
    kind: 'skill',
    name: 'dataset-extractor',
    description: '从科学论文 PDF 中提取实验数据表格并整理为结构化 JSON',
    fullDescription: 'Extract structured datasets and tables from scientific literature papers.',
    source: 'plugin',
    sourceLabel: '插件 · literature',
    slashInsertable: true,
    keywords: ['dataset-extractor', 'paper', 'table', 'json'],
  },
  {
    id: 'skill:ts-type-migration',
    kind: 'skill',
    name: 'ts-type-migration',
    description: 'TypeScript 单元测试类型重构与断言清理',
    fullDescription: 'Migrate TypeScript unit tests to strict type helpers.',
    source: 'global',
    sourceLabel: '全局',
    slashInsertable: true,
    keywords: ['ts-type-migration', 'typescript', 'test'],
  },
  {
    id: 'skill:hidden-auto',
    kind: 'skill',
    name: 'hidden-auto',
    description: '仅自动触发的内部技能',
    source: 'global',
    sourceLabel: '全局',
    slashInsertable: false,
    keywords: ['hidden-auto'],
  },
  {
    id: 'mcp:browser-devtools',
    kind: 'mcp',
    name: 'browser-devtools',
    description: '浏览器网络请求抓包、控制台日志与性能追踪',
    fullDescription: 'Inspect network requests, console messages, DOM elements, and performance traces.',
    source: 'global',
    sourceLabel: '全局配置 · 18 工具',
    slashInsertable: true,
    keywords: ['browser-devtools', 'list_network_requests', 'take_screenshot', 'performance'],
  },
  {
    id: 'plugin:wiki-suite',
    kind: 'plugin',
    name: 'wiki-suite',
    displayName: 'Wiki Suite',
    description: '知识库整套插件包',
    source: 'plugin',
    sourceLabel: '插件 · 4 Skill · 1 MCP',
    pluginName: 'wiki-suite',
    pluginDisplayName: 'Wiki Suite',
    pluginPath: '/opt/plugins/wiki-suite',
    slashInsertable: true,
    keywords: ['wiki-suite', 'docs'],
  },
  {
    id: 'mcp:doc-wiki',
    kind: 'mcp',
    name: 'doc-wiki',
    description: '团队知识库文档检索、会议纪要与周报同步',
    fullDescription: 'Search workspace knowledge wiki pages and meeting notes.',
    source: 'plugin',
    sourceLabel: '插件 · wiki · 12 工具',
    slashInsertable: true,
    keywords: ['doc-wiki', 'meeting', 'notes', 'wiki'],
  },
];

test('tokenizeBilingual splits camelCase, English words, and Chinese bigrams', () => {
  const tokens = tokenizeBilingual('checkColorContrast 论文表格');
  assert.ok(tokens.includes('check'));
  assert.ok(tokens.includes('color'));
  assert.ok(tokens.includes('contrast'));
  assert.ok(tokens.includes('论文'));
  assert.ok(tokens.includes('文表'));
  assert.ok(tokens.includes('表格'));
});

test('BM25 ranker recommends matching capabilities from Chinese and English draft context', () => {
  const ranker = createRanker(SAMPLE_ITEMS);

  // Chinese draft about scientific papers & tables
  const zhRanked = ranker.rank({
    draftText: '请帮我从这几篇科学论文里提取实验数据表格',
    query: '',
    category: 'recommended',
  });
  assert.equal(zhRanked[0].item.name, 'dataset-extractor');

  // English draft about network requests and performance trace
  const enRanked = ranker.rank({
    draftText: 'debug slow network requests and capture a performance trace in the browser',
    query: '',
    category: 'recommended',
  });
  assert.equal(enRanked[0].item.name, 'browser-devtools');

  // Non-slash skills are excluded by default
  assert.ok(!zhRanked.some((r) => r.item.name === 'hidden-auto'));
});

test('Ranker filters strictly by //<query>, supports acronym subsequence, and honors category tabs', () => {
  const ranker = createRanker(SAMPLE_ITEMS);

  // Acronym subsequence 'bd' matches 'browser-devtools'
  const subseq = ranker.rank({ draftText: '', query: 'bd', category: 'recommended' });
  assert.ok(subseq.some((r) => r.item.name === 'browser-devtools'));

  // Chinese query filter
  const zhQuery = ranker.rank({ draftText: '', query: '无障碍', category: 'skill' });
  assert.equal(zhQuery.length, 1);
  assert.equal(zhQuery[0].item.name, 'a11y-audit');

  // Category tab isolation (Skills & Rules excludes plugin-owned skills)
  const srOnly = ranker.rank({ draftText: '', query: '', category: 'skill_rule' });
  assert.ok(srOnly.every((r) => r.item.kind === 'rule' || (r.item.kind === 'skill' && r.item.source !== 'plugin')));
  assert.ok(!srOnly.some((r) => r.item.name === 'dataset-extractor'));
  const mcpOnly = ranker.rank({ draftText: '', query: '', category: 'mcp' });
  assert.ok(mcpOnly.every((r) => r.item.kind === 'mcp'));
  const pluginOnly = ranker.rank({ draftText: '', query: '', category: 'plugin' });
  assert.equal(pluginOnly.length, 1);
  assert.equal(pluginOnly[0].item.kind, 'plugin');

  // Unmatched query yields empty array for clear empty state
  const none = ranker.rank({ draftText: '随便写点草稿', query: 'zzzz_nonexistent_999' });
  assert.equal(none.length, 0);
});

test('Ranker incorporates usage frequency and workspace signals', () => {
  const ranker = createRanker(SAMPLE_ITEMS, {
    workspaceSignals: ['typescript'],
    usageMap: {
      'mcp:doc-wiki': { count: 25, updatedAt: Date.now() },
    },
  });

  const emptyDraft = ranker.rank({ draftText: '', query: '', category: 'recommended' });
  // Frequently used doc-wiki and workspace-matched ts-type-migration rank at top when draft is empty
  const topTwoNames = emptyDraft.slice(0, 2).map((r) => r.item.name);
  assert.ok(topTwoNames.includes('doc-wiki'));
  assert.ok(topTwoNames.includes('ts-type-migration'));
});

test('Ranker places Antigravity built-in items first inside each category tab when browsing', () => {
  const ranker = createRanker([
    { id: 'plugin:aaa-other', kind: 'plugin', name: 'aaa-other', description: 'Third party plugin', slashInsertable: true, officialTier: 0 },
    { id: 'plugin:zzz-other', kind: 'plugin', name: 'zzz-other', description: 'Downloaded plugin', slashInsertable: true, officialTier: 0 },
    { id: 'plugin:mmm-builtin', kind: 'plugin', name: 'mmm-builtin', description: 'Builtin plugin', slashInsertable: true, officialTier: 1 },
    { id: 'mcp:aaa-ext', kind: 'mcp', name: 'aaa-ext', description: 'External MCP', slashInsertable: true, officialTier: 0 },
    { id: 'mcp:zzz-builtin', kind: 'mcp', name: 'zzz-builtin', description: 'Builtin MCP', slashInsertable: true, officialTier: 1 },
  ]);

  const plugins = ranker.rank({ draftText: '', query: '', category: 'plugin' });
  assert.deepEqual(
    plugins.map((r) => r.item.name),
    ['mmm-builtin', 'aaa-other', 'zzz-other']
  );

  const mcps = ranker.rank({ draftText: '', query: '', category: 'mcp' });
  assert.deepEqual(
    mcps.map((r) => r.item.name),
    ['zzz-builtin', 'aaa-ext']
  );
});
