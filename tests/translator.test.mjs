import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  shouldSkipTranslation,
  splitTranslatableSegment,
  TranslationStore,
  applyCachedTranslations,
  translateMissingDescriptions,
} from '../src/discovery/translator.mjs';

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'agy-picker-trans-'));
}

test('shouldSkipTranslation skips already-Chinese summaries and tiny fragments', () => {
  assert.equal(shouldSkipTranslation('网页无障碍审计：检查 ARIA 标签与对比度'), true);
  assert.equal(shouldSkipTranslation('MCP 服务 demo'), true);
  assert.equal(shouldSkipTranslation('提供 9 个工具：load_structure, highlight_region'), true);
  assert.equal(shouldSkipTranslation('UI'), true);
  assert.equal(shouldSkipTranslation('Inspect network requests and console messages.'), false);
  assert.equal(shouldSkipTranslation('Search docs and return structured markdown.'), false);
});

test('splitTranslatableSegment keeps MCP tool list prefix untranslated and redacts inline secrets', () => {
  const mcpSeg = splitTranslatableSegment(
    '12 个工具（list_pages, click, hover）：Inspect page DOM and Bearer SECRET_SHOULD_REDACT_12345'
  );
  assert.equal(mcpSeg.prefix, '12 个工具（list_pages, click, hover）： ');
  assert.equal(mcpSeg.body, 'Inspect page DOM and [REDACTED]');
  assert.ok(!mcpSeg.body.includes('SECRET_SHOULD_REDACT'));
});

test('translateMissingDescriptions batches via POST, preserves long text, caches persistently, and falls back offline', async (t) => {
  const dataDir = makeTempDir();
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));

  const store = new TranslationStore({ dataDir });
  const longEnglishDesc =
    'Analyze complex multi-module repositories thoroughly, generate verified architecture summaries without truncating important caveats, validate all API boundaries, and report concrete remediation steps for every discovered regression across frontend and backend services.';
  const items = [
    {
      id: 'skill:alpha',
      kind: 'skill',
      name: 'alpha',
      description: 'Review code diffs for style and correctness.',
    },
    {
      id: 'mcp:beta',
      kind: 'mcp',
      name: 'beta',
      description: '4 个工具（search, fetch）：Search web documents quickly.',
    },
    {
      id: 'skill:long-doc',
      kind: 'skill',
      name: 'long-doc',
      description: longEnglishDesc,
    },
    {
      id: 'skill:zh-native',
      kind: 'skill',
      name: 'zh-native',
      description: '已经是中文说明的本地技能',
    },
  ];

  const calledQueries = [];
  const mockFetch = async (url, opts = {}) => {
    assert.equal(opts.method, 'POST', 'Google Translate requests must use POST to avoid HTTP 414 truncation');
    assert.match(String(opts.headers?.['Content-Type'] || ''), /application\/x-www-form-urlencoded/i);
    assert.equal(new URL(url).searchParams.get('q'), null, 'Query text must be sent in POST body, not URL');
    const q = new URLSearchParams(String(opts.body || '')).get('q') || '';
    calledQueries.push(q);
    const lines = q.split('\n').map((l) => {
      if (l.includes('Review code diffs')) return '审查代码变更的风格与正确性。';
      if (l.includes('Search web documents')) return '快速检索网页文档。';
      if (l.includes('Analyze complex multi-module')) {
        return '全面分析复杂多模块仓库，在不截断关键注意事项的前提下生成经验证的架构摘要，校验全部 API 边界，并针对前后端服务中发现的每项回归问题给出具体修复步骤。';
      }
      return l;
    });
    return {
      ok: true,
      async json() {
        return [lines.map((l, i) => [l + (i < lines.length - 1 ? '\n' : '')])];
      },
    };
  };

  const deltas = [];
  const res = await translateMissingDescriptions(items, store, {
    fetchFn: mockFetch,
    delayMs: 0,
    onBatch: (delta) => deltas.push(delta),
  });

  assert.equal(res.translated, 3);
  assert.equal(res.offline, false);
  assert.equal(calledQueries.length, 1, 'Should batch all English descriptions into one POST call');
  assert.equal(items[0].zhDescription, '审查代码变更的风格与正确性。');
  assert.equal(items[1].zhDescription, '4 个工具（search, fetch）： 快速检索网页文档。');
  assert.ok(items[2].zhDescription.includes('具体修复步骤。'));
  assert.ok(!items[2].zhDescription.includes('…'));
  assert.equal(deltas.length, 1);

  // Reload store from disk and verify zero extra network calls on cache hit
  const reloadedStore = new TranslationStore({ dataDir });
  const freshItems = items.map((it) => ({ ...it, zhDescription: '' }));
  const cacheStats = applyCachedTranslations(freshItems, reloadedStore);
  assert.equal(cacheStats.translatedCount, 3);
  assert.equal(cacheStats.pendingCount, 0);
  assert.equal(freshItems[0].zhDescription, '审查代码变更的风格与正确性。');

  // Offline resilience: failing fetch degrades cleanly without throwing
  const offlineItems = [
    { id: 'skill:offline-test', kind: 'skill', name: 'off', description: 'Unique offline summary A.' },
    { id: 'skill:offline-test-2', kind: 'skill', name: 'off2', description: 'Unique offline summary B.' },
  ];
  const offRes = await translateMissingDescriptions(offlineItems, reloadedStore, {
    fetchFn: async () => {
      throw new Error('network down');
    },
    batchMaxItems: 1,
    delayMs: 0,
  });
  assert.equal(offRes.offline, true);
  assert.equal(offRes.translated, 0);

  // Corrupt cache recovery
  fs.writeFileSync(path.join(dataDir, 'translations-zh.json'), '{corrupt', 'utf8');
  const recovered = new TranslationStore({ dataDir });
  assert.deepEqual(recovered.load(), {});
});
