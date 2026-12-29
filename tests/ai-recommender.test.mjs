import test from 'node:test';
import assert from 'node:assert/strict';
import { createRanker } from '../src/ranker/bm25.mjs';
import {
  resolveAiConfig,
  selectCandidatePool,
  buildAiUserPrompt,
  parseAndValidateAiResponse,
  listProviderModels,
  AiRecommender,
} from '../src/ranker/ai-recommender.mjs';

test('Enhanced local ranker bridges Chinese intent phrasing to English capabilities and emits match reasons', () => {
  const items = [
    {
      id: 'skill:visual-kit',
      kind: 'skill',
      name: 'visual-kit',
      description: 'Polish frontend UI components, layout spacing, and CSS styling.',
      slashInsertable: true,
      keywords: ['frontend', 'ui', 'css'],
    },
    {
      id: 'skill:db-helper',
      kind: 'skill',
      name: 'db-helper',
      description: 'Write SQL queries and database schema migrations.',
      slashInsertable: true,
      keywords: ['sql', 'database'],
    },
    {
      id: 'rule:global:GEMINI.md',
      kind: 'rule',
      name: 'GEMINI.md',
      description: 'Global personal styling and behavior notes.',
      slashInsertable: true,
      keywords: ['GEMINI.md', 'rule'],
    },
  ];

  const ranker = createRanker(items);
  // Colloquial Chinese phrasing with ZERO literal English word overlap with visual-kit
  const ranked = ranker.rank({
    draftText: '帮我修一下这个页面样式太丑了，调整一下美观度',
    query: '',
    category: 'recommended',
  });
  assert.equal(ranked[0].item.name, 'visual-kit');
  assert.ok(ranked[0].reasons.some((r) => r.includes('意图: 界面设计')));
  // Raw rules should be ranked after matching capabilities when user did not ask for rules
  const ruleIdx = ranked.findIndex((r) => r.item.kind === 'rule');
  assert.ok(ruleIdx > 0);
});

test('resolveAiConfig allows HTTP only on loopback and requires HTTPS and API keys for remote providers', () => {
  const localOllama = resolveAiConfig({ aiProvider: 'ollama' });
  assert.equal(localOllama.configured, true);
  assert.equal(localOllama.requiresApiKey, false);

  const insecureRemote = resolveAiConfig({
    aiProvider: 'openai-compatible',
    aiBaseUrl: 'http://example.com/v1',
    aiApiKey: 'sk-test-123456',
  });
  assert.equal(insecureRemote.configured, false);
  assert.match(insecureRemote.statusReason, /https/i);

  const missingKey = resolveAiConfig({
    aiProvider: 'gemini',
    aiApiKey: '',
  });
  assert.equal(missingKey.configured, false);
  assert.match(missingKey.statusReason, /API Key/i);

  const validOpenAi = resolveAiConfig({
    aiProvider: 'openai-compatible',
    aiBaseUrl: 'https://api.example.com/v1/',
    aiModel: 'mini-model',
    aiApiKey: 'sk-valid-key',
  });
  assert.equal(validOpenAi.configured, true);
  assert.equal(validOpenAi.baseUrl, 'https://api.example.com/v1');
});

test('selectCandidatePool never leaks rule file content or inline secrets, and caps pool size', () => {
  const pool = selectCandidatePool(
    [
      {
        id: 'rule:global:GEMINI.md',
        kind: 'rule',
        name: 'GEMINI.md',
        description: 'SECRET_PERSONAL_RULE_BODY Bearer SECRET_XYZ_999',
        slashInsertable: true,
      },
      {
        id: 'mcp:sample-srv',
        kind: 'mcp',
        name: 'sample-srv',
        description: 'Inspect pages with Bearer SECRET_TOKEN_ABC_123',
        slashInsertable: true,
      },
    ],
    'check rule and inspect page',
    null,
    { maxCandidates: 10 }
  );

  const serialized = JSON.stringify(pool);
  assert.ok(!serialized.includes('SECRET_PERSONAL_RULE_BODY'));
  assert.ok(!serialized.includes('SECRET_XYZ_999'));
  assert.ok(!serialized.includes('SECRET_TOKEN_ABC_123'));
  const ruleEntry = pool.find((c) => c.id === 'rule:global:GEMINI.md');
  assert.equal(ruleEntry.summary, 'Rule file GEMINI.md');
});

test('parseAndValidateAiResponse strips markdown fences and drops hallucinated IDs', () => {
  const validIds = new Set(['plugin:alpha', 'mcp:beta']);
  const raw = '```json\n{"summary":"建议搭配使用","picks":[{"id":"plugin:alpha","score":0.94,"reason":"核心能力"},{"id":"mcp:invented","score":0.99,"reason":"幻觉"},{"id":"mcp:beta","score":1.8,"reason":"调试工具"},{"id":"plugin:alpha","score":0.5,"reason":"重复"}]}\n```';
  const parsed = parseAndValidateAiResponse(raw, validIds, 5);
  assert.equal(parsed.summary, '建议搭配使用');
  assert.deepEqual(parsed.picks, [
    { id: 'plugin:alpha', score: 0.94, reason: '核心能力' },
    { id: 'mcp:beta', score: 1, reason: '调试工具' },
  ]);
});

test('AiRecommender caches in memory, sends Gemini key in header (not URL), and falls back cleanly on errors', async () => {
  let callCount = 0;
  let capturedUrl = '';
  let capturedHeaders = null;
  const mockFetch = async (url, opts) => {
    callCount += 1;
    capturedUrl = String(url);
    capturedHeaders = opts.headers;
    return {
      ok: true,
      async json() {
        return {
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      summary: '已匹配前端工具',
                      picks: [{ id: 'skill:ui-kit', score: 0.92, reason: '优化页面样式' }],
                    }),
                  },
                ],
              },
            },
          ],
        };
      },
    };
  };

  const recommender = new AiRecommender({ fetchFn: mockFetch });
  const options = { aiProvider: 'gemini', aiApiKey: 'test-key-secret-value', aiModel: 'gemini-2.5-flash' };
  const items = [{ id: 'skill:ui-kit', kind: 'skill', name: 'ui-kit', description: 'UI layout kit.', slashInsertable: true }];

  const first = await recommender.recommend({ options, draftText: '优化页面样式', items, catalogVersion: 'v1' });
  assert.equal(first.ok, true);
  assert.equal(first.cached, false);
  assert.equal(first.picks.length, 1);
  assert.ok(!capturedUrl.includes('test-key-secret-value'), 'API key must NOT appear in URL query string');
  assert.equal(capturedHeaders['x-goog-api-key'], 'test-key-secret-value');

  // Second identical draft hits in-memory LRU cache (zero extra network calls)
  const second = await recommender.recommend({ options, draftText: '优化页面样式', items, catalogVersion: 'v1' });
  assert.equal(second.cached, true);
  assert.equal(callCount, 1);

  // Offline / HTTP failure gracefully returns fallback: true
  const failing = new AiRecommender({
    fetchFn: async () => {
      throw new Error('offline');
    },
  });
  const fb = await failing.recommend({ options, draftText: '另一段草稿', items, catalogVersion: 'v1' });
  assert.equal(fb.ok, false);
  assert.equal(fb.fallback, true);
});

test('Gemini Helium sends minimal thinkingLevel and skips thought parts in response JSON', async () => {
  let sentBody = null;
  const mockFetch = async (_url, opts) => {
    sentBody = JSON.parse(opts.body);
    return {
      ok: true,
      async json() {
        return {
          candidates: [
            {
              content: {
                parts: [
                  { thought: true, text: 'internal reasoning {not json}' },
                  { text: JSON.stringify({ summary: '低延迟命中', picks: [{ id: 'mcp:dev', score: 0.9, reason: '调试' }] }) },
                ],
              },
            },
          ],
        };
      },
    };
  };

  const recommender = new AiRecommender({ fetchFn: mockFetch });
  const res = await recommender.recommend({
    options: { aiProvider: 'gemini', aiModel: 'gemini-helium', aiApiKey: 'test-key-xyz' },
    draftText: '调试一下页面',
    items: [{ id: 'mcp:dev', kind: 'mcp', name: 'dev', description: 'Debug pages.', slashInsertable: true }],
    catalogVersion: 'v2',
  });
  assert.deepEqual(sentBody.generationConfig.thinkingConfig, { thinkingLevel: 'minimal' });
  assert.equal(res.ok, true);
  assert.equal(res.summary, '低延迟命中');
  assert.equal(res.picks[0].id, 'mcp:dev');
});

test('User-selected thinking level maps cleanly across Gemini, OpenAI, and Anthropic, and listProviderModels filters non-chat models', async () => {
  const captured = [];
  const mockFetch = async (url, opts) => {
    captured.push({ url: String(url), headers: opts.headers, body: opts.body ? JSON.parse(opts.body) : null });
    if (String(url).includes('/models?pageSize=200')) {
      return {
        ok: true,
        async json() {
          return {
            models: [
              { name: 'models/gemini-helium', supportedGenerationMethods: ['generateContent'] },
              { name: 'models/gemini-embedding-2', supportedGenerationMethods: ['embedContent'] },
              { name: 'models/gemini-tts-1', supportedGenerationMethods: ['generateContent'] },
              { name: 'models/gemini-4-hydrogen', supportedGenerationMethods: ['generateContent'] },
            ],
          };
        },
      };
    }
    if (String(url).includes('/messages')) {
      return { ok: true, async json() { return { content: [{ type: 'text', text: '{"summary":"ok","picks":[]}' }] }; } };
    }
    if (String(url).includes('/chat/completions')) {
      return { ok: true, async json() { return { choices: [{ message: { content: '{"summary":"ok","picks":[]}' } }] }; } };
    }
    return { ok: true, async json() { return { candidates: [{ content: { parts: [{ text: '{"summary":"ok","picks":[]}' }] } }] }; } };
  };

  const modelsRes = await listProviderModels(
    { aiProvider: 'gemini', aiApiKey: 'key-secret-123' },
    { fetchFn: mockFetch }
  );
  assert.equal(modelsRes.ok, true);
  assert.deepEqual(modelsRes.models, ['gemini-4-hydrogen', 'gemini-helium']);
  assert.ok(!captured[0].url.includes('key-secret-123'));
  assert.equal(captured[0].headers['x-goog-api-key'], 'key-secret-123');

  const rec = new AiRecommender({ fetchFn: mockFetch });
  const items = [{ id: 'skill:demo', kind: 'skill', name: 'demo', description: 'demo', slashInsertable: true }];
  await rec.recommend({
    options: { aiProvider: 'gemini', aiModel: 'gemini-2.5-flash', aiThinkingLevel: 'medium', aiApiKey: 'k' },
    draftText: 'test gemini budget',
    items,
    catalogVersion: '1',
  });
  assert.deepEqual(captured.at(-1).body.generationConfig.thinkingConfig, { thinkingBudget: 4096 });

  await rec.recommend({
    options: { aiProvider: 'anthropic', aiModel: 'claude-sonnet-5-6', aiThinkingLevel: 'low', aiApiKey: 'k' },
    draftText: 'test anthropic effort',
    items,
    catalogVersion: '1',
  });
  assert.deepEqual(captured.at(-1).body.output_config, { effort: 'low' });

  await rec.recommend({
    options: { aiProvider: 'openai-compatible', aiModel: 'gpt-6.3-astra', aiThinkingLevel: 'xhigh', aiApiKey: 'k' },
    draftText: 'test openai reasoning',
    items,
    catalogVersion: '1',
  });
  assert.equal(captured.at(-1).body.reasoning_effort, 'xhigh');
});

test('Questioning intent phrases surface interview skills and balanced AI pool prevents plugin/MCP starvation', () => {
  const plugins = Array.from({ length: 40 }, (_, i) => ({
    id: `plugin:p-${i}`,
    kind: 'plugin',
    name: `p-${i}`,
    description: `Generic plugin number ${i}`,
    slashInsertable: true,
  }));
  const mcps = Array.from({ length: 40 }, (_, i) => ({
    id: `mcp:m-${i}`,
    kind: 'mcp',
    name: `m-${i}`,
    description: `Generic MCP server number ${i}`,
    slashInsertable: true,
  }));
  const interviewSkills = [
    {
      id: 'skill:interview-plan',
      kind: 'skill',
      name: 'interview-plan',
      description: 'A relentless interview to sharpen a plan or design.',
      slashInsertable: true,
    },
    {
      id: 'skill:stress-test-design',
      kind: 'skill',
      name: 'stress-test-design',
      description: 'Clarify requirements and stress-test decisions with focused questions.',
      slashInsertable: true,
    },
  ];
  const noisyDoc = {
    id: 'mcp:noisy-pronoun',
    kind: 'mcp',
    name: 'noisy-pronoun',
    description: '我是一个普通工具，帮个忙处理数据。',
    slashInsertable: true,
  };

  const items = [...plugins, ...mcps, noisyDoc, ...interviewSkills];
  const ranker = createRanker(items);
  const ranked = ranker.rank({ draftText: '问我', category: 'recommended' });
  assert.equal(ranked[0].item.id, 'skill:interview-plan');
  assert.equal(ranked[1].item.id, 'skill:stress-test-design');
  assert.ok(ranked[0].reasons.some((r) => r.includes('追问澄清')));

  const pool = selectCandidatePool(items, '问我几个问题理清需求', ranker, { maxCandidates: 72 });
  assert.equal(pool.length, 72);
  const poolIds = new Set(pool.map((p) => p.id));
  assert.ok(poolIds.has('skill:interview-plan'), 'High-signal skill must not be starved by plugins/MCPs');
  assert.ok(poolIds.has('skill:stress-test-design'));

  const promptObj = JSON.parse(
    buildAiUserPrompt({ draftText: '问我几个问题理清需求', candidates: pool, maxItems: 6 })
  );
  assert.ok(promptObj.matchedLocalIntents.includes('追问澄清'));
});
