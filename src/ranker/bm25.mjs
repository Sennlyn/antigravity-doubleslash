/**
 * Pure zero-dependency Bilingual BM25 + Prefix/Subsequence/CJK Ranker.
 * Safe to run identically in Node.js and inside the browser-injected IIFE.
 */

const CJK_REGEX = /[\u3400-\u9FFF\uF900-\uFAFF]/;
const CJK_RUN_REGEX = /[\u3400-\u9FFF\uF900-\uFAFF]+/g;
const ASCII_WORD_REGEX = /[A-Za-z0-9]+/g;

const EN_STOPWORDS = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'by', 'for', 'from', 'in', 'into',
  'is', 'it', 'of', 'on', 'or', 'that', 'the', 'this', 'to', 'use', 'when', 'with',
  'you', 'your', 'can', 'will',
]);

export const CJK_STOP_CHARS = new Set([
  '我', '你', '他', '她', '它', '们', '的', '了', '吗', '呢', '吧', '啊', '呀', '哦', '嘛',
  '个', '些', '这', '那', '是', '在', '有', '就', '都', '也', '还', '要', '会', '能', '可',
  '帮', '把', '被', '给', '让', '向', '跟', '和', '与', '或', '及', '等', '着', '过', '来',
  '去', '说', '做', '用', '看', '下', '上', '里', '中', '再', '先', '很', '太', '多', '少',
]);

/**
 * Generic bilingual intent concept groups for enhanced zero-token local recommendation.
 * Contains domain concepts only — zero personal plugin or MCP server names.
 */
export const INTENT_CONCEPTS = [
  { label: '追问澄清', cues: ['问我', '提问', '追问', '反问', '拷问', '盘问', '采访', '访谈', '面试', '向我提问', '问几个', '多问', '问清楚', '理清思路', '理清需求', '梳理需求', '需求确认', '对齐需求', '对齐方案', '压力测试', '头脑风暴', '问卷', '澄清', '聊清楚', '确认细节', '拿不准', '不知道怎么选', '纠结', 'grill', 'interview', 'questionnaire', 'clarify', 'clarification', 'stress-test', 'relentless', 'question', 'questions', 'sharpen', 'elicit', 'alignment', 'brainstorm', 'socratic'] },
  { label: '界面设计', cues: ['页面', '界面', '样式', '布局', '配色', '美观', '太丑', '好看', '前端', '设计稿', '组件', '响应式', '动画', 'ui', 'ux', 'css', 'tailwind', 'layout', 'design', 'frontend', 'component', 'styling'] },
  { label: '排错调试', cues: ['报错', '错误', '异常', '崩溃', '调试', '排查', '卡顿', '慢', '不工作', '修复', '修bug', 'bug', 'debug', 'error', 'crash', 'stack', 'exception', 'regression', 'slow', 'leak', 'trace', 'fix'] },
  { label: '浏览器自动化', cues: ['网页', '浏览器', '打开网站', '点一下', '点击', '填写', '表单', '截图', '抓取', '登录', '网站', 'browser', 'webpage', 'screenshot', 'click', 'form', 'navigate', 'automation', 'dom', 'network', 'devtools'] },
  { label: '文档与接口', cues: ['文档', '接口', '手册', '用法', '参数', '版本', 'sdk', 'api', 'docs', 'documentation', 'library', 'framework', 'reference', 'readme', 'wiki'] },
  { label: '测试验证', cues: ['测试', '单测', '回归', '用例', '断言', '覆盖率', '验收', 'test', 'testing', 'unit', 'e2e', 'tdd', 'qa', 'assert', 'spec'] },
  { label: '代码审查与重构', cues: ['审查', '重构', '优化代码', '规范', '评审', '提交', '分支', '合并', 'review', 'refactor', 'pr', 'diff', 'lint', 'commit', 'git', 'github'] },
  { label: '规划与推理', cues: ['规划', '计划', '拆解', '思考', '推理', '架构', '权衡', '方案设计', 'plan', 'architecture', 'reasoning', 'thinking', 'decision', 'tradeoff', 'spec'] },
  { label: '多代理协作', cues: ['并行', '多开', '分工', '团队', '协作', '工作流', '自动化流程', 'swarm', 'parallel', 'multi-agent', 'workflow', 'orchestrate', 'team'] },
  { label: '论文与文献', cues: ['论文', '文献', '期刊', '引文', '综述', '临床', '预印本', '数据集', 'paper', 'literature', 'pubmed', 'arxiv', 'biorxiv', 'citation', 'clinical', 'trial'] },
  { label: '生物与化学', cues: ['蛋白', '基因', '突变', '分子', '化合物', '药靶', '结构', '序列', 'protein', 'gene', 'variant', 'molecule', 'compound', 'ligand', 'chemistry', 'alphafold', 'pdb', 'dna', 'rna'] },
  { label: '图像与音视频', cues: ['画图', '生图', '海报', '配图', '修图', '视频', '剪辑', '音频', '配音', '语音', '音乐', 'image', 'poster', 'video', 'audio', 'speech', 'tts', 'voice', 'music', 'gif'] },
  { label: '办公文档', cues: ['表格', '幻灯片', '演示文稿', '报告', '汇报', '简历', '导出', '提取', 'pdf', 'docx', 'word', 'xlsx', 'excel', 'pptx', 'slides', 'ppt', 'presentation', 'spreadsheet'] },
  { label: '邮件与协作工具', cues: ['邮件', '邮箱', '收件箱', '云盘', '文档库', '笔记', '知识库', '周报', '会议', '日程', '任务', 'email', 'mail', 'drive', 'workspace', 'calendar', 'meeting', 'notes'] },
  { label: '数据库与后端', cues: ['数据库', '表结构', '查询', '迁移', '鉴权', '登录态', '部署', '上线', '云函数', 'sql', 'postgres', 'firestore', 'firebase', 'database', 'schema', 'auth', 'deploy', 'hosting'] },
  { label: '联网检索', cues: ['搜索', '搜一下', '查询', '最新', '官网', '联网', '查资料', 'search', 'web', 'lookup', 'news', 'research', 'url'] },
  { label: '逆向与二进制', cues: ['逆向', '反编译', '二进制', '汇编', '抓包', '固件', '协议', 'binary', 'reverse', 'decompile', 'apk', 'wasm', 'pcap', 'firmware'] },
];

export function expandIntentTokens(cleanedDraft) {
  if (typeof cleanedDraft !== 'string' || !cleanedDraft.trim()) {
    return { expandedTokens: [], matchedConcepts: [] };
  }
  const lower = cleanedDraft.toLowerCase();
  const expandedTokens = [];
  const matchedConcepts = [];
  const seen = new Set();

  for (const group of INTENT_CONCEPTS) {
    let hit = false;
    for (const cue of group.cues) {
      if (lower.includes(cue)) {
        hit = true;
        break;
      }
    }
    if (!hit) continue;
    matchedConcepts.push(group.label);
    for (const cue of group.cues) {
      if (/^[a-z0-9-]+$/.test(cue) && cue.length >= 2 && !seen.has(cue)) {
        seen.add(cue);
        expandedTokens.push({ token: cue, label: group.label });
      }
    }
  }
  return { expandedTokens, matchedConcepts };
}

export function splitIdentifierParts(word) {
  if (!word) return [];
  const expanded = word.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase();
  return expanded.split(/[^a-z0-9]+/).filter(Boolean);
}

/**
 * Tokenizes English identifiers (word boundaries + camelCase/kebab splits) and Chinese text
 * (CJK character bigrams + unigrams for single-char recall).
 */
export function tokenizeBilingual(text, { dropStopwords = true } = {}) {
  if (typeof text !== 'string' || !text) return [];
  const tokens = [];

  // 1. ASCII / English words (plus camelCase splits)
  const rawWords = text.replace(/([a-z0-9])([A-Z])/g, '$1 $2').match(ASCII_WORD_REGEX);
  if (rawWords) {
    for (const raw of rawWords) {
      const lower = raw.toLowerCase();
      if (dropStopwords && EN_STOPWORDS.has(lower)) continue;
      tokens.push(lower);
    }
  }

  // 2. Preserve hyphenated/underscored full tokens (e.g. chrome-devtools)
  const compoundMatches = text.toLowerCase().match(/[a-z0-9]+(?:[-_][a-z0-9]+)+/g);
  if (compoundMatches) {
    for (const cmp of compoundMatches) {
      tokens.push(cmp);
    }
  }

  // 3. CJK character bigrams + filtered unigrams (skip ultra-common pronouns/particles to prevent noise)
  const cjkRuns = text.match(CJK_RUN_REGEX);
  if (cjkRuns) {
    for (const run of cjkRuns) {
      if (run.length === 1) {
        if (!dropStopwords || !CJK_STOP_CHARS.has(run)) {
          tokens.push(run);
        }
      } else {
        for (let i = 0; i < run.length - 1; i += 1) {
          tokens.push(run.slice(i, i + 2));
        }
        for (let i = 0; i < run.length; i += 1) {
          const ch = run[i];
          if (!dropStopwords || !CJK_STOP_CHARS.has(ch)) {
            tokens.push(ch);
          }
        }
      }
    }
  }

  return tokens;
}

/**
 * Strips existing leading /skill commands and trailing [优先使用 MCP: ...] routing tags
 * from draft text so recommendation focuses on the user's actual task intent.
 */
export function cleanDraftForRecommendation(draftText) {
  if (typeof draftText !== 'string' || !draftText) return '';
  let cleaned = draftText;
  // Remove leading /skill-a /skill-b sequence
  cleaned = cleaned.replace(/^\s*(?:\/[A-Za-z0-9_.:-]+(?:\s+|$))+/, '');
  // Remove MCP routing bracket hints
  cleaned = cleaned.replace(/\[(?:优先使用\s*MCP|Prefer\s*MCP)\s*[:：][^\]]*\]/gi, ' ');
  return cleaned.trim();
}

function isAcronymSubsequence(queryLower, targetNameLower) {
  if (!queryLower || queryLower.length < 2) return false;
  const segments = targetNameLower.split(/[-_./:]+/).filter(Boolean);
  if (segments.length >= 2) {
    const initials = segments.map((s) => s[0]).join('');
    if (initials.startsWith(queryLower)) return true;
  }
  // Subsequence across word boundaries or name chars (capped length for precision)
  if (queryLower.length > 8) return false;
  let qi = 0;
  for (let ti = 0; ti < targetNameLower.length && qi < queryLower.length; ti += 1) {
    if (targetNameLower[ti] === queryLower[qi]) qi += 1;
  }
  return qi === queryLower.length;
}

/**
 * Evaluates live //<query> filter match quality.
 * Returns 0 when the item does not match a non-empty query.
 */
export function scoreQueryFilter(item, rawQuery) {
  const q = typeof rawQuery === 'string' ? rawQuery.trim().toLowerCase() : '';
  if (!q) return 1;

  const nameLower = (item.name || '').toLowerCase();
  const displayLower = (item.displayName || '').toLowerCase();
  const descLower = `${item.zhDescription || ''} ${item.description || ''} ${item.fullDescription || ''}`.toLowerCase();
  const keywordJoined = Array.isArray(item.keywords) ? item.keywords.join(' ').toLowerCase() : '';

  if (nameLower === q) return 120;
  if (nameLower.startsWith(q)) return 95 - Math.min(20, (nameLower.length - q.length) * 0.4);

  const segments = nameLower.split(/[-_./:]+/).filter(Boolean);
  if (segments.some((seg) => seg.startsWith(q))) return 80;

  if (nameLower.includes(q) || displayLower.includes(q)) return 68;

  if (!CJK_REGEX.test(q) && isAcronymSubsequence(q, nameLower)) return 52;

  if (keywordJoined.includes(q)) return 44;
  if (descLower.includes(q)) return 34;

  // Multi-token or CJK bigram overlap fallback for query
  const qTokens = tokenizeBilingual(q, { dropStopwords: false });
  if (qTokens.length > 1) {
    let matched = 0;
    for (const tok of qTokens) {
      if (nameLower.includes(tok) || keywordJoined.includes(tok) || descLower.includes(tok)) {
        matched += 1;
      }
    }
    const ratio = matched / qTokens.length;
    if (ratio >= 0.75) return 26 * ratio;
  }

  return 0;
}

function getUsageBonus(usageEntry) {
  if (!usageEntry) return 0;
  const count =
    typeof usageEntry === 'number'
      ? usageEntry
      : typeof usageEntry.count === 'number'
        ? usageEntry.count
        : 0;
  if (count <= 0) return 0;
  let recencyFactor = 1;
  if (usageEntry && typeof usageEntry.updatedAt === 'number') {
    const ageDays = Math.max(0, (Date.now() - usageEntry.updatedAt) / (1000 * 60 * 60 * 24));
    recencyFactor = 1 / (1 + ageDays / 30);
  }
  return Math.log1p(count) * (0.65 + 0.35 * recencyFactor);
}

export function createRanker(
  items = [],
  { workspaceSignals = [], usageMap = {} } = {}
) {
  const k1 = 1.5;
  const b = 0.72;
  const wsSignalSet = new Set((workspaceSignals || []).map((s) => String(s).toLowerCase()));

  const docs = items.map((item) => {
    const nameTokens = tokenizeBilingual(item.name || '', { dropStopwords: false });
    const kwTokens = tokenizeBilingual(
      `${(item.keywords || []).join(' ')} ${item.pluginDisplayName || ''}`,
      { dropStopwords: false }
    );
    const descTokens = tokenizeBilingual(
      `${item.zhDescription || ''} ${item.description || ''} ${item.fullDescription || ''}`,
      {
        dropStopwords: true,
      }
    );

    // Weighted term frequency bag
    const tf = new Map();
    const addTokens = (toks, weight) => {
      for (const tok of toks) {
        const isSingleCjk = tok.length === 1 && CJK_REGEX.test(tok);
        const w = isSingleCjk ? weight * 0.45 : weight;
        tf.set(tok, (tf.get(tok) || 0) + w);
      }
    };

    addTokens(nameTokens, 3.4);
    addTokens(kwTokens, 2.1);
    addTokens(descTokens, 1.15);

    let docLen = 0;
    for (const val of tf.values()) docLen += val;

    // Workspace signal bonus
    let wsBonus = 0;
    if (wsSignalSet.size > 0) {
      for (const sig of wsSignalSet) {
        if (tf.has(sig)) wsBonus += 0.55;
      }
      wsBonus = Math.min(wsBonus, 1.65);
    }

    return {
      item,
      tf,
      keys: [...tf.keys()],
      docLen: Math.max(docLen, 1),
      wsBonus,
    };
  });

  const N = Math.max(docs.length, 1);
  const avgDocLen =
    docs.reduce((acc, d) => acc + d.docLen, 0) / N || 1;

  const df = new Map();
  for (const doc of docs) {
    for (const term of doc.tf.keys()) {
      df.set(term, (df.get(term) || 0) + 1);
    }
  }

  const idf = (term) => {
    const n = df.get(term) || 0;
    return Math.log(1 + (N - n + 0.5) / (n + 0.5));
  };

  function scoreDraftBm25(doc, draftTokens, rawDraftLower) {
    if (draftTokens.length === 0) return 0;
    let score = 0;
    for (const qTerm of draftTokens) {
      let termFreq = doc.tf.get(qTerm) || 0;
      // English prefix match fallback for >=3 char tokens
      if (termFreq === 0 && qTerm.length >= 3 && !CJK_REGEX.test(qTerm)) {
        for (const key of doc.keys) {
          if (key.startsWith(qTerm)) {
            termFreq += (doc.tf.get(key) || 0) * 0.55;
          }
        }
      }
      if (termFreq <= 0) continue;

      const termIdf = idf(qTerm);
      const norm = termFreq * (k1 + 1) / (termFreq + k1 * (1 - b + b * (doc.docLen / avgDocLen)));
      score += termIdf * norm;
    }

    // Direct mention of item name inside draft gets strong boost
    const itemNameLower = (doc.item.name || '').toLowerCase();
    if (itemNameLower.length >= 3 && rawDraftLower.includes(itemNameLower)) {
      score += 4.5;
    }
    return score;
  }

  function rank({
    draftText = '',
    query = '',
    category = 'recommended', // 'recommended' | 'plugin' | 'skill_rule' | 'skill' | 'agent' | 'mcp'
    includeNonSlashSkills = false,
    usageOverride = null,
    limit = 40,
  } = {}) {
    const activeUsage = usageOverride || usageMap || {};
    const cleanedDraft = cleanDraftForRecommendation(draftText);
    const rawDraftLower = cleanedDraft.toLowerCase();
    const draftTokens = [...new Set(tokenizeBilingual(cleanedDraft, { dropStopwords: true }))];
    const hasQuery = Boolean(query && query.trim());

    const hasRuleIntent = /规则|规范|约束|全局指令|rule|guideline|gemini\.md|agents\.md/i.test(cleanedDraft);
    const { expandedTokens, matchedConcepts } = expandIntentTokens(cleanedDraft);
    const literalTokenSet = new Set(draftTokens);
    const expandedTermLabels = new Map();
    for (const entry of expandedTokens) {
      if (!literalTokenSet.has(entry.token) && !expandedTermLabels.has(entry.token)) {
        expandedTermLabels.set(entry.token, entry.label);
      }
    }
    const expandedTokenList = [...expandedTermLabels.keys()];
    const urlBoostCue = /https?:\/\//i.test(cleanedDraft);

    const scored = [];
    for (const doc of docs) {
      const { item } = doc;
      if (item.kind === 'skill' && !item.slashInsertable && !includeNonSlashSkills) {
        continue;
      }
      if (category === 'plugin' && item.kind !== 'plugin') continue;
      if (category === 'skill' && item.kind !== 'skill') continue;
      if (
        category === 'skill_rule' &&
        !(
          item.kind === 'rule' ||
          (item.kind === 'skill' && item.source !== 'plugin')
        )
      ) {
        continue;
      }
      if (category === 'agent' && item.kind !== 'agent') continue;
      if (category === 'mcp' && item.kind !== 'mcp') continue;

      const qScore = scoreQueryFilter(item, query);
      if (hasQuery && qScore <= 0) continue;

      const draftScore = scoreDraftBm25(doc, draftTokens, rawDraftLower);
      const intentScore =
        expandedTokenList.length > 0
          ? scoreDraftBm25(doc, expandedTokenList, '') * 0.52
          : 0;

      // Determine concise human-readable local match reason(s)
      let matchedIntentLabel = '';
      if (intentScore > 0.25) {
        for (const tok of expandedTokenList) {
          if (doc.tf.has(tok)) {
            matchedIntentLabel = expandedTermLabels.get(tok) || '';
            if (matchedIntentLabel) break;
          }
        }
      }

      const usageBonus = getUsageBonus(activeUsage[item.id]);
      const sourceBonus = item.source === 'workspace' ? 0.35 : 0;
      const officialTier = item.officialTier || (item.isOfficial ? 1 : 0);
      const officialBoost =
        officialTier >= 1
          ? category === 'recommended' ? 0.35 : 1.4
          : 0;
      const rulePenalty =
        category === 'recommended' && item.kind === 'rule' && !hasRuleIntent && !hasQuery ? -1.4 : 0;
      const urlCueBonus =
        urlBoostCue &&
        (doc.tf.has('browser') || doc.tf.has('web') || doc.tf.has('url') || doc.tf.has('fetch') || doc.tf.has('search'))
          ? 0.9
          : 0;

      const totalScore =
        (hasQuery ? qScore * 1.4 : 0) +
        draftScore * 2.2 +
        intentScore * 1.85 +
        urlCueBonus +
        usageBonus * 1.25 +
        doc.wsBonus +
        sourceBonus +
        officialBoost +
        rulePenalty;

      const reasons = [];
      if (draftScore >= 0.8) reasons.push('文本匹配');
      else if (matchedIntentLabel) reasons.push(`意图: ${matchedIntentLabel}`);
      if (urlCueBonus > 0 && reasons.length === 0) reasons.push('网页链接');
      if (doc.wsBonus > 0.3) reasons.push('工作区匹配');
      if (usageBonus > 0.7) reasons.push('常用');
      if (officialTier >= 1) reasons.push('官方内置');

      scored.push({
        item,
        score: totalScore,
        draftScore: draftScore + intentScore,
        intentScore,
        queryScore: qScore,
        usageBonus,
        officialTier,
        reasons: reasons.slice(0, 2),
        matchedConcepts,
      });
    }

    scored.sort((a, bItem) => {
      // In dedicated category tabs (Skill / Plugin / MCP) without explicit query,
      // place Antigravity built-in & official entries first when neither item strongly matches draft text.
      if (category !== 'recommended' && !hasQuery) {
        const strongA = a.draftScore >= 0.5;
        const strongB = bItem.draftScore >= 0.5;
        if (strongA === strongB && a.officialTier !== bItem.officialTier) {
          return bItem.officialTier - a.officialTier;
        }
      }
      if (Math.abs(bItem.score - a.score) > 1e-6) return bItem.score - a.score;
      if (a.officialTier !== bItem.officialTier) return bItem.officialTier - a.officialTier;
      return a.item.name.localeCompare(bItem.item.name);
    });

    // Soft diversity ordering inside 'recommended' when browsing draft recommendations:
    // keep at most 2 skills from the same plugin inside the top 8 so MCPs & other domains surface cleanly.
    if (category === 'recommended' && !hasQuery && draftTokens.length > 0 && scored.length > 8) {
      const top = [];
      const deferred = [];
      const pluginCounts = new Map();
      for (const entry of scored) {
        const pKey = entry.item.kind === 'skill' && entry.item.pluginName ? entry.item.pluginName : '';
        if (pKey && top.length < 8 && (pluginCounts.get(pKey) || 0) >= 2) {
          deferred.push(entry);
          continue;
        }
        if (pKey) pluginCounts.set(pKey, (pluginCounts.get(pKey) || 0) + 1);
        top.push(entry);
        if (top.length >= 8) break;
      }
      if (deferred.length > 0) {
        const usedIds = new Set(top.map((e) => e.item.id));
        const rest = [...deferred, ...scored.filter((e) => !usedIds.has(e.item.id) && !deferred.includes(e))];
        scored.splice(0, scored.length, ...top, ...rest);
      }
    }

    // In 'recommended' tab without explicit filter query, ensure at least a couple of top MCPs
    // remain visible near the top if scores are close or draft is empty
    if (category === 'recommended' && !hasQuery && scored.length > 6) {
      const topSlice = scored.slice(0, 6);
      const hasMcpInTop = topSlice.some((x) => x.item.kind === 'mcp');
      if (!hasMcpInTop) {
        const bestMcpIdx = scored.findIndex((x) => x.item.kind === 'mcp');
        if (bestMcpIdx > 0 && (draftTokens.length === 0 || scored[bestMcpIdx].draftScore > 0)) {
          const [bestMcp] = scored.splice(bestMcpIdx, 1);
          scored.splice(Math.min(4, scored.length), 0, bestMcp);
        }
      }
    }

    return scored.slice(0, limit);
  }

  return { rank };
}
