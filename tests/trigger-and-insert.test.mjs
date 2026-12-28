import test from 'node:test';
import assert from 'node:assert/strict';
import {
  detectSlashTrigger,
  extractDraftWithoutTrigger,
  formatMcpRoutingHint,
  buildOfficialPillTokens,
  composeInsertion,
} from '../src/injected/trigger.mjs';

test('detectSlashTrigger triggers at start of input and after whitespace/newlines/NBSP', () => {
  const atStart = detectSlashTrigger('//', 2);
  assert.equal(atStart.active, true);
  assert.equal(atStart.query, '');
  assert.equal(atStart.startOffset, 0);
  assert.equal(atStart.endOffset, 2);

  const withQuery = detectSlashTrigger('//front', 7);
  assert.equal(withQuery.active, true);
  assert.equal(withQuery.query, 'front');

  const midSentence = detectSlashTrigger('请帮我重构登录页面 //ui 保持简洁', 14);
  assert.equal(midSentence.active, true);
  assert.equal(midSentence.query, 'ui');
  assert.equal(midSentence.startOffset, 10);
  assert.equal(midSentence.endOffset, 14);

  const afterNewline = detectSlashTrigger('第一行需求\n//mcp', 11);
  assert.equal(afterNewline.active, true);
  assert.equal(afterNewline.query, 'mcp');

  const afterNbsp = detectSlashTrigger('草稿文本\u00A0//dev', 10);
  assert.equal(afterNbsp.active, true);
  assert.equal(afterNbsp.query, 'dev');

  // Caret positioned in middle of //frontend token captures entire token cleanly
  const midToken = detectSlashTrigger('检查 //frontend 样式', 8);
  assert.equal(midToken.active, true);
  assert.equal(midToken.query, 'frontend');
  assert.equal(midToken.startOffset, 3);
  assert.equal(midToken.endOffset, 13);
});

test('detectSlashTrigger excludes URLs, file paths, triple slashes, and IME composition', () => {
  const httpsUrl = detectSlashTrigger('请打开 https://example.com/test', 12);
  assert.equal(httpsUrl.active, false);

  const httpsEnd = detectSlashTrigger('访问 https://example.com', 22);
  assert.equal(httpsEnd.active, false);

  const httpUrl = detectSlashTrigger('http://127.0.0.1:8080', 21);
  assert.equal(httpUrl.active, false);

  const fileUrl = detectSlashTrigger('查看 file:///tmp/demo.md', 22);
  assert.equal(fileUrl.active, false);

  const inlinePath = detectSlashTrigger('路径 /usr/local//bin 异常', 18);
  assert.equal(inlinePath.active, false);

  const doubleSlashPath = detectSlashTrigger('//path/to/file', 14);
  assert.equal(doubleSlashPath.active, false);
  assert.equal(doubleSlashPath.shouldDismiss, true);

  const tripleSlash = detectSlashTrigger('///', 3);
  assert.equal(tripleSlash.active, false);
  assert.equal(tripleSlash.shouldDismiss, true);

  const midTriple = detectSlashTrigger('注释 /// 保留', 6);
  assert.equal(midTriple.active, false);
  assert.equal(midTriple.shouldDismiss, true);

  // Caret moved left inside /// must still reject
  const caretInsideTriple = detectSlashTrigger('///', 2);
  assert.equal(caretInsideTriple.active, false);

  // IME composing state never triggers
  const imeActive = detectSlashTrigger('//nihao', 7, { isComposing: true });
  assert.equal(imeActive.active, false);
  assert.equal(imeActive.reason, 'composing');

  // Dismissed token stays suppressed until changed
  const first = detectSlashTrigger('测试 //foo', 8);
  assert.equal(first.active, true);
  const dismissed = detectSlashTrigger('测试 //foo', 8, {
    dismissedTokenKey: first.tokenKey,
  });
  assert.equal(dismissed.active, false);
  assert.equal(dismissed.reason, 'dismissed');
});

test('extractDraftWithoutTrigger removes only //<query> and keeps user draft', () => {
  const text = '帮我审查无障碍对比度 //a11y 并生成报告';
  const trig = detectSlashTrigger(text, 17);
  assert.equal(trig.active, true);
  assert.equal(extractDraftWithoutTrigger(text, trig), '帮我审查无障碍对比度 并生成报告');
});

test('composeInsertion prepends multiple Skills to start, strips //<query>, and merges MCP hints', () => {
  const text = '请分析当前页面性能瓶颈 //perf 并给出优化清单';
  const trig = detectSlashTrigger(text, 18);
  assert.equal(trig.active, true);

  const res = composeInsertion({
    fullText: text,
    triggerStart: trig.startOffset,
    triggerEnd: trig.endOffset,
    selectedItems: [
      { kind: 'skill', name: 'perf-audit', slashInsertable: true },
      { kind: 'skill', name: 'code-review', slashInsertable: true },
      { kind: 'mcp', name: 'browser-inspector' },
      { kind: 'mcp', name: 'doc-lookup' },
    ],
  });

  assert.equal(
    res.text,
    '/perf-audit /code-review 请分析当前页面性能瓶颈 并给出优化清单 [优先使用 MCP: browser-inspector, doc-lookup]'
  );

  // Second // invocation in the same draft deduplicates & merges both leading Skills and MCP tag!
  const secondDraft = `${res.text} //extra`;
  const trig2 = detectSlashTrigger(secondDraft, secondDraft.length);
  assert.equal(trig2.active, true);

  const res2 = composeInsertion({
    fullText: secondDraft,
    triggerStart: trig2.startOffset,
    triggerEnd: trig2.endOffset,
    selectedItems: [
      { kind: 'skill', name: 'code-review', slashInsertable: true }, // duplicate
      { kind: 'skill', name: 'security-check', slashInsertable: true },
      { kind: 'mcp', name: 'browser-inspector' }, // duplicate
      { kind: 'mcp', name: 'trace-runner' },
      { kind: 'mcp', name: 'exported-srv', exportedSkillName: 'mcp-exported-srv' },
    ],
  });

  assert.equal(
    res2.text,
    '/perf-audit /code-review /security-check /mcp-exported-srv 请分析当前页面性能瓶颈 并给出优化清单 [优先使用 MCP: browser-inspector, doc-lookup, trace-runner]'
  );
});

test('composeInsertion handles empty draft and custom MCP templates cleanly', () => {
  const emptySkillOnly = composeInsertion({
    fullText: '//ui',
    triggerStart: 0,
    triggerEnd: 4,
    selectedItems: [{ kind: 'skill', name: 'design-tokens', slashInsertable: true }],
  });
  assert.equal(emptySkillOnly.text, '/design-tokens ');
  assert.equal(emptySkillOnly.caretOffset, '/design-tokens '.length);

  const customTpl = formatMcpRoutingHint(['alpha', 'beta'], '(Use MCP: {list})');
  assert.equal(customTpl, '(Use MCP: alpha, beta)');
});

test('buildOfficialPillTokens emits native slashCommand, plugin, and textBlock tokens with deduplication', () => {
  const tokens = buildOfficialPillTokens([
    { kind: 'skill', name: 'sample-skill', slashInsertable: true },
    { kind: 'skill', name: '/sample-skill', slashInsertable: true }, // duplicate
    { kind: 'skill', name: 'auto-only', slashInsertable: false }, // excluded
    {
      kind: 'mcp',
      name: 'docs-srv',
      pluginName: 'docs-kit',
      pluginDisplayName: 'Docs Kit',
      pluginPath: '/opt/plugins/docs-kit',
      pluginMcpCount: 1,
    },
    {
      kind: 'mcp',
      name: 'viewer-a',
      pluginName: 'sci-bundle',
      pluginDisplayName: 'Sci Bundle',
      pluginPath: '/opt/plugins/sci-bundle',
      pluginMcpCount: 2,
    },
    {
      kind: 'mcp',
      name: 'viewer-b',
      pluginName: 'sci-bundle',
      pluginDisplayName: 'Sci Bundle',
      pluginPath: '/opt/plugins/sci-bundle',
      pluginMcpCount: 2,
    },
    { kind: 'mcp', name: 'standalone-search' },
    { kind: 'mcp', name: 'exported-srv', exportedSkillName: 'mcp-exported-srv' },
  ]);

  assert.deepEqual(
    tokens.map((t) => [t.kind, t.label]),
    [
      ['skill', 'sample-skill'],
      ['plugin', 'Docs Kit'],
      ['plugin', 'Sci Bundle'],
      ['mcp', 'MCP: viewer-a'],
      ['mcp', 'MCP: viewer-b'],
      ['mcp', 'MCP: standalone-search'],
      ['skill', 'mcp-exported-srv'],
    ]
  );

  assert.equal(tokens[0].markdown, '[sample-skill](slashCommand;sample-skill)');
  assert.equal(tokens[1].markdown, '[Docs Kit](plugin;/opt/plugins/docs-kit)');
  assert.equal(
    tokens[5].markdown,
    '[MCP: standalone-search](textBlock;label:MCP%3A%20standalone-search:%E4%BC%98%E5%85%88%E4%BD%BF%E7%94%A8%20MCP%20%E6%9C%8D%E5%8A%A1%20standalone-search)'
  );
  assert.equal(tokens[6].markdown, '[mcp-exported-srv](slashCommand;mcp-exported-srv)');

  // Direct plugin item emits official plugin pill and deduplicates against plugin-backed MCP
  const pluginTokens = buildOfficialPillTokens([
    {
      kind: 'plugin',
      name: 'docs-kit',
      pluginDisplayName: 'Docs Kit',
      pluginPath: '/opt/plugins/docs-kit',
    },
    {
      kind: 'mcp',
      name: 'docs-srv',
      pluginName: 'docs-kit',
      pluginDisplayName: 'Docs Kit',
      pluginPath: '/opt/plugins/docs-kit',
      pluginMcpCount: 1,
    },
  ]);
  assert.deepEqual(
    pluginTokens.map((t) => [t.kind, t.markdown]),
    [['plugin', '[Docs Kit](plugin;/opt/plugins/docs-kit)']]
  );

  // Plain-text fallback for plugin item keeps clear bracket hint
  const fallback = composeInsertion({
    fullText: '帮我查询文档 //docs',
    triggerStart: 7,
    triggerEnd: 13,
    selectedItems: [{ kind: 'plugin', name: 'docs-kit', displayName: 'Docs Kit' }],
  });
  assert.equal(fallback.text, '帮我查询文档 [优先使用插件: Docs Kit]');

  // Rule & Custom Agent items produce clean textBlock pills and plain-text hints
  const metaTokens = buildOfficialPillTokens([
    { kind: 'rule', name: 'GEMINI.md', definitionPath: '/opt/GEMINI.md' },
    { kind: 'agent', name: 'reviewer' },
  ]);
  assert.deepEqual(
    metaTokens.map((t) => [t.kind, t.label]),
    [['rule', 'Rule: GEMINI.md'], ['agent', 'Agent: reviewer']]
  );
  const metaFallback = composeInsertion({
    fullText: '//r',
    triggerStart: 0,
    triggerEnd: 3,
    selectedItems: [
      { kind: 'rule', name: 'GEMINI.md' },
      { kind: 'agent', name: 'reviewer' },
    ],
  });
  assert.equal(metaFallback.text, '[参考规则: GEMINI.md] [优先使用 Agent: reviewer] ');
});
