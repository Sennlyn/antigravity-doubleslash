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

  // 3. CJK character bigrams + unigrams
  const cjkRuns = text.match(CJK_RUN_REGEX);
  if (cjkRuns) {
    for (const run of cjkRuns) {
      if (run.length === 1) {
        tokens.push(run);
      } else {
        for (let i = 0; i < run.length - 1; i += 1) {
          tokens.push(run.slice(i, i + 2));
        }
        for (let i = 0; i < run.length; i += 1) {
          tokens.push(run[i]);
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
    const kwTokens = tokenizeBilingual((item.keywords || []).join(' '), { dropStopwords: false });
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
      const usageBonus = getUsageBonus(activeUsage[item.id]);
      const sourceBonus = item.source === 'workspace' ? 0.35 : 0;
      const officialTier = item.officialTier || (item.isOfficial ? 1 : 0);
      const officialBoost =
        category === 'recommended'
          ? officialTier === 2 ? 0.35 : officialTier === 1 ? 0.2 : 0
          : officialTier === 2 ? 1.4 : officialTier === 1 ? 0.9 : 0;

      const totalScore =
        (hasQuery ? qScore * 1.4 : 0) +
        draftScore * 2.2 +
        usageBonus * 1.25 +
        doc.wsBonus +
        sourceBonus +
        officialBoost;

      scored.push({
        item,
        score: totalScore,
        draftScore,
        queryScore: qScore,
        usageBonus,
        officialTier,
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
