import fs from 'node:fs';
import http from 'node:http';
import { EventEmitter } from 'node:events';
import { assertLoopbackHost } from '../config.mjs';
import { LoopbackWebSocket } from './ws.mjs';
import {
  analyzeBrowserVersion,
  filterCandidateTargets,
  redactTargetUrl,
} from './targets.mjs';
import { buildInjectedScript, GLOBAL_NAMESPACE } from '../injected/bundle.mjs';
import { discoverCapabilities, UsageStore } from '../discovery/scanner.mjs';
import {
  TranslationStore,
  applyCachedTranslations,
  translateMissingDescriptions,
} from '../discovery/translator.mjs';
import { resolveDiscoveryPaths } from '../discovery/paths.mjs';
import { createRanker } from '../ranker/bm25.mjs';
import { AiRecommender, resolveAiConfig } from '../ranker/ai-recommender.mjs';

export function fetchCdpJson(host, port, endpointPath, { timeoutMs = 2500 } = {}) {
  assertLoopbackHost(host);
  return new Promise((resolve, reject) => {
    const req = http.get(
      {
        hostname: host,
        port,
        path: endpointPath,
        timeout: timeoutMs,
      },
      (res) => {
        if (res.statusCode !== 200) {
          res.resume();
          reject(new Error(`CDP HTTP ${res.statusCode} on ${endpointPath}`));
          return;
        }
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          try {
            const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
            resolve(parsed);
          } catch (err) {
            reject(new Error(`Invalid JSON from CDP ${endpointPath}: ${err.message}`));
          }
        });
      }
    );
    req.on('timeout', () => {
      req.destroy(new Error(`CDP request to ${host}:${port}${endpointPath} timed out`));
    });
    req.on('error', (err) => reject(err));
  });
}

/**
 * Lightweight CDP JSON-RPC session over LoopbackWebSocket.
 */
export class CdpSession extends EventEmitter {
  constructor(wsUrl) {
    super();
    this.wsUrl = wsUrl;
    this.ws = null;
    this.nextId = 1;
    this.pending = new Map();
    this.closed = false;
  }

  connect({ timeoutMs = 4000 } = {}) {
    return new Promise((resolve, reject) => {
      const ws = new LoopbackWebSocket(this.wsUrl, { handshakeTimeoutMs: timeoutMs });
      this.ws = ws;
      let settled = false;

      ws.once('open', () => {
        settled = true;
        resolve(this);
      });

      ws.on('error', (err) => {
        if (!settled) {
          settled = true;
          reject(err);
        }
      });

      ws.on('message', (raw) => {
        let msg;
        try {
          msg = JSON.parse(raw);
        } catch {
          return;
        }
        if (typeof msg.id === 'number') {
          const entry = this.pending.get(msg.id);
          if (!entry) return;
          this.pending.delete(msg.id);
          clearTimeout(entry.timer);
          if (msg.error) {
            entry.reject(new Error(msg.error.message || JSON.stringify(msg.error)));
          } else {
            entry.resolve(msg.result);
          }
          return;
        }
        if (typeof msg.method === 'string') {
          this.emit('event', msg);
          this.emit(msg.method, msg.params || {});
        }
      });

      ws.on('close', () => {
        this.closed = true;
        for (const [, entry] of this.pending.entries()) {
          clearTimeout(entry.timer);
          entry.reject(new Error('CDP WebSocket closed before response arrived.'));
        }
        this.pending.clear();
        this.emit('close');
      });
    });
  }

  send(method, params = {}, { timeoutMs = 5000 } = {}) {
    if (this.closed || !this.ws || this.ws.readyState !== 1) {
      return Promise.reject(new Error(`Cannot send ${method}: CDP session is closed.`));
    }
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP command ${method} timed out after ${timeoutMs}ms.`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      try {
        this.ws.send(JSON.stringify({ id, method, params }));
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(err);
      }
    });
  }

  close() {
    this.closed = true;
    if (this.ws) {
      this.ws.close();
    }
  }
}

const RUNTIME_HUB_PROBE_EXPRESSION = `(() => {
  try {
    if (window.top && window !== window.top) return { isHub: false, reason: "iframe" };
    const appProduct = window.__APP_CONFIG__ && window.__APP_CONFIG__.productName;
    const hasPreloadGlobals = Boolean(
      window.electronNative || window.nativeStorage || window.agyComputerPreview
    );
    const hasComposerContainer = Boolean(
      document.querySelector('[data-testid="agent-input-box"], #antigravity\\\\.agentSidePanelInputBox')
    );
    const isHub = appProduct === "antigravity" || hasPreloadGlobals || hasComposerContainer;
    if (!isHub) {
      return { isHub: false, reason: "not-antigravity-hub" };
    }
    const composerEditor = document.querySelector(
      '[data-testid="agent-input-box"] [data-lexical-editor="true"], #antigravity\\\\.agentSidePanelInputBox [data-lexical-editor="true"], [data-lexical-editor="true"][contenteditable="true"]'
    );
    return {
      isHub: true,
      appVersion: (window.__APP_CONFIG__ && window.__APP_CONFIG__.appVersion) || "",
      hasPreloadGlobals,
      composerFound: Boolean(composerEditor),
      editorTag: composerEditor ? composerEditor.tagName.toLowerCase() : "",
      isLexical: Boolean(composerEditor && (composerEditor.getAttribute("data-lexical-editor") === "true" || composerEditor.__lexicalEditor)),
      pickerMounted: Boolean(window.${GLOBAL_NAMESPACE} && window.${GLOBAL_NAMESPACE}.mounted),
    };
  } catch (e) {
    return { isHub: false, reason: "probe-exception" };
  }
})()`;

/**
 * Verifies via read-only Runtime.evaluate that a loopback page target is genuinely an
 * Antigravity Desktop Hub window (and never a localhost dev app opened inside the browser pane).
 */
export async function probeHubWindowTarget(session) {
  const evalRes = await session.send('Runtime.evaluate', {
    expression: RUNTIME_HUB_PROBE_EXPRESSION,
    returnByValue: true,
  });
  return evalRes?.result?.value || { isHub: false, reason: 'empty-result' };
}

/**
 * Injects or hot-updates the picker into a single verified target.
 */
export async function attachSessionToHubTarget(
  target,
  payload,
  {
    onUsageSelection = null,
    onRequestTranslate = null,
    onRequestAiRecommend = null,
    onSetRecommendMode = null,
    keepAlive = true,
  } = {}
) {
  const session = new CdpSession(target.webSocketDebuggerUrl);
  await session.connect();

  try {
    const probe = await probeHubWindowTarget(session);
    if (!probe.isHub) {
      session.close();
      return { attached: false, targetId: target.id, reason: probe.reason || 'not-hub', probe };
    }

    await session.send('Page.enable');
    await session.send('Runtime.enable');

    const hasBindings =
      typeof onUsageSelection === 'function' ||
      typeof onRequestTranslate === 'function' ||
      typeof onRequestAiRecommend === 'function' ||
      typeof onSetRecommendMode === 'function';

    if (keepAlive && hasBindings) {
      const bindNames = [
        [onUsageSelection, '__agyPickerRecordUsage'],
        [onRequestTranslate, '__agyPickerRequestTranslate'],
        [onRequestAiRecommend, '__agyPickerRequestAiRecommend'],
        [onSetRecommendMode, '__agyPickerSetRecommendMode'],
      ];
      for (const [handler, name] of bindNames) {
        if (typeof handler === 'function') {
          try {
            await session.send('Runtime.addBinding', { name });
          } catch {
            // Already registered
          }
        }
      }
      session.on('Runtime.bindingCalled', (params) => {
        if (!params || typeof params.payload !== 'string') return;
        if (params.name === '__agyPickerRecordUsage' && typeof onUsageSelection === 'function') {
          try {
            const ids = JSON.parse(params.payload);
            if (Array.isArray(ids)) onUsageSelection(ids);
          } catch {
            // Ignore malformed payload
          }
        } else if (
          params.name === '__agyPickerRequestTranslate' &&
          typeof onRequestTranslate === 'function'
        ) {
          try {
            const ids = JSON.parse(params.payload);
            if (Array.isArray(ids)) onRequestTranslate(ids);
          } catch {
            // Ignore malformed payload
          }
        } else if (
          params.name === '__agyPickerRequestAiRecommend' &&
          typeof onRequestAiRecommend === 'function'
        ) {
          try {
            const req = JSON.parse(params.payload);
            if (req && typeof req === 'object') onRequestAiRecommend(req);
          } catch {
            // Ignore malformed payload
          }
        } else if (
          params.name === '__agyPickerSetRecommendMode' &&
          typeof onSetRecommendMode === 'function'
        ) {
          try {
            const req = JSON.parse(params.payload);
            if (req && typeof req.mode === 'string') onSetRecommendMode(req.mode);
          } catch {
            // Ignore malformed payload
          }
        }
      });
    }

    const scriptSource = buildInjectedScript(payload);
    const docRes = await session.send('Page.addScriptToEvaluateOnNewDocument', {
      source: scriptSource,
    });
    const scriptIdentifier = docRes?.identifier || '';

    const evalRes = await session.send('Runtime.evaluate', {
      expression: `${scriptSource}; window.${GLOBAL_NAMESPACE} ? window.${GLOBAL_NAMESPACE}.getStatus() : null`,
      returnByValue: true,
    });

    const status = evalRes?.result?.value || null;
    if (!keepAlive) {
      session.close();
    }

    return {
      attached: true,
      targetId: target.id,
      safeUrl: target.safeUrl || redactTargetUrl(target.url),
      title: target.title,
      probe,
      status,
      session: keepAlive ? session : null,
      scriptIdentifier,
    };
  } catch (err) {
    session.close();
    throw err;
  }
}

/**
 * Cleanly detaches and invokes `window.__agySlashMultiPicker.destroy()` across all active Hub windows.
 */
export async function detachFromAntigravity({ host, port }) {
  const versionInfo = await fetchCdpJson(host, port, '/json/version');
  const browserCheck = analyzeBrowserVersion(versionInfo);
  if (!browserCheck.eligible) {
    return { detachedCount: 0, skippedReason: 'not-electron-antigravity', browserCheck };
  }

  const rawTargets = await fetchCdpJson(host, port, '/json/list');
  const { candidates } = filterCandidateTargets(rawTargets);

  let detachedCount = 0;
  const details = [];

  for (const target of candidates) {
    const session = new CdpSession(target.webSocketDebuggerUrl);
    try {
      await session.connect();
      const probe = await probeHubWindowTarget(session);
      if (probe.isHub) {
        const res = await session.send('Runtime.evaluate', {
          expression: `Boolean(window.${GLOBAL_NAMESPACE} && typeof window.${GLOBAL_NAMESPACE}.destroy === "function" && window.${GLOBAL_NAMESPACE}.destroy())`,
          returnByValue: true,
        });
        const wasDestroyed = Boolean(res?.result?.value);
        if (wasDestroyed) detachedCount += 1;
        details.push({
          targetId: target.id,
          title: target.title,
          url: target.safeUrl,
          destroyed: wasDestroyed,
        });
      }
    } catch (err) {
      details.push({
        targetId: target.id,
        url: target.safeUrl,
        destroyed: false,
        error: err.message,
      });
    } finally {
      session.close();
    }
  }

  return { detachedCount, details };
}

/**
 * Long-running or one-shot CDP companion daemon that keeps all Antigravity Hub windows
 * synchronized with local Skill/MCP changes and usage frequency signals.
 */
export class PickerDaemon {
  constructor(options) {
    this.options = options;
    this.usageStore = new UsageStore();
    this.usageStore.load();
    this.translationStore = new TranslationStore();
    this.translationStore.load();
    this.catalog = null;
    this.catalogVersion = String(Date.now());
    this.aiRecommender = new AiRecommender();
    this.activeSessions = new Map(); // targetId -> { session, scriptIdentifier, safeUrl }
    this.watchers = [];
    this.pollTimer = null;
    this.reloadDebounceTimer = null;
    this.translating = false;
    this.translationState = 'idle'; // 'idle' | 'loading' | 'ready' | 'offline' | 'disabled'
    this.stopped = false;
  }

  buildPayload() {
    if (!this.catalog) {
      this.catalog = discoverCapabilities({
        workspaceDir: this.options.workspace || '',
      });
      if (this.options.translateEnabled !== false) {
        const stats = applyCachedTranslations(this.catalog.items, this.translationStore);
        this.translationState = stats.pendingCount > 0 ? 'idle' : 'ready';
      } else {
        this.translationState = 'disabled';
      }
    }
    const aiCfg = resolveAiConfig(this.options);
    return {
      items: this.catalog.items,
      logoMap: this.catalog.logoMap || {},
      workspaceSignals: this.catalog.workspaceSignals,
      usageMap: this.usageStore.getSnapshot(),
      config: {
        mcpTemplate: this.options.mcpTemplate,
        includeAutoSkills: Boolean(this.options.includeAutoSkills),
        plainTextInsert: Boolean(this.options.plainTextInsert),
        translateEnabled: this.options.translateEnabled !== false,
        defaultLang: this.options.defaultLang === 'en' ? 'en' : 'zh',
        translationState: this.translationState,
        recommendMode: this.options.recommendMode === 'ai' ? 'ai' : 'local',
        aiConfigured: aiCfg.configured,
        aiProvider: aiCfg.provider,
        aiModel: aiCfg.model,
        aiStatusReason: aiCfg.statusReason || '',
      },
    };
  }

  async broadcastAiRecommendations(msg) {
    for (const [targetId, entry] of this.activeSessions.entries()) {
      if (entry.session.closed) {
        this.activeSessions.delete(targetId);
        continue;
      }
      try {
        await entry.session.send('Runtime.evaluate', {
          expression: `window.${GLOBAL_NAMESPACE} && window.${GLOBAL_NAMESPACE}.applyAiRecommendations && window.${GLOBAL_NAMESPACE}.applyAiRecommendations(${JSON.stringify(msg)})`,
          returnByValue: true,
        });
      } catch {
        // Ignore transient disconnect
      }
    }
  }

  handleAiRecommendRequest(req = {}) {
    if (this.stopped || !this.catalog) return Promise.resolve();
    const draftKey = typeof req.draftKey === 'string' ? req.draftKey : '';
    const draftText = typeof req.draftText === 'string' ? req.draftText : '';
    const attachedIds = Array.isArray(req.attachedIds) ? req.attachedIds : [];
    if (!draftKey || draftText.trim().length < 3) return Promise.resolve();

    const usageSnapshot = this.usageStore.getSnapshot();
    const topUsedIds = Object.entries(usageSnapshot)
      .map(([id, v]) => [id, typeof v === 'number' ? v : v?.count || 0])
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([id]) => id);

    const ranker = createRanker(this.catalog.items || [], {
      workspaceSignals: this.catalog.workspaceSignals || [],
      usageMap: usageSnapshot,
    });

    return this.aiRecommender
      .recommend({
        options: this.options,
        draftText,
        items: this.catalog.items || [],
        ranker,
        workspaceSignals: this.catalog.workspaceSignals || [],
        attachedIds,
        topUsedIds,
        catalogVersion: this.catalogVersion,
      })
      .then(async (res) => {
        if (this.stopped || res.aborted || res.skipped) return;
        await this.broadcastAiRecommendations({
          draftKey,
          ok: Boolean(res.ok),
          fallback: Boolean(res.fallback),
          cached: Boolean(res.cached),
          provider: res.provider || '',
          model: res.model || '',
          picks: Array.isArray(res.picks) ? res.picks : [],
          summary: res.summary || '',
          error: res.error || '',
          latencyMs: res.latencyMs || 0,
        });
      })
      .catch(() => {});
  }

  setRecommendMode(mode) {
    const next = mode === 'ai' ? 'ai' : 'local';
    if (this.options.recommendMode === next) return;
    this.options.recommendMode = next;
    if (next !== 'ai') this.aiRecommender.cancelActive();
    this.updateNewDocumentScriptsOnly().catch(() => {});
  }

  async broadcastTranslationDelta(deltaMap, nextState) {
    if (nextState) this.translationState = nextState;
    const msg = {
      translations: deltaMap || {},
      translationState: this.translationState,
    };
    for (const [targetId, entry] of this.activeSessions.entries()) {
      if (entry.session.closed) {
        this.activeSessions.delete(targetId);
        continue;
      }
      try {
        await entry.session.send('Runtime.evaluate', {
          expression: `window.${GLOBAL_NAMESPACE} && window.${GLOBAL_NAMESPACE}.applyTranslations && window.${GLOBAL_NAMESPACE}.applyTranslations(${JSON.stringify(msg)})`,
          returnByValue: true,
        });
      } catch {
        // Ignore transient target disconnect
      }
    }
  }

  triggerRealtimeTranslationForIds(ids = []) {
    if (this.options.translateEnabled === false || this.stopped || !this.catalog) {
      return Promise.resolve();
    }
    if (!Array.isArray(ids) || ids.length === 0) return Promise.resolve();
    const idSet = new Set(ids.filter((x) => typeof x === 'string' && x.trim()));
    const targetItems = (this.catalog.items || []).filter((it) => idSet.has(it.id));
    if (targetItems.length === 0) return Promise.resolve();

    const { pendingCount } = applyCachedTranslations(targetItems, this.translationStore);
    if (pendingCount === 0) {
      const readyDelta = {};
      for (const it of targetItems) {
        if (it.zhDescription) readyDelta[it.id] = it.zhDescription;
      }
      return this.broadcastTranslationDelta(readyDelta, this.translationState);
    }

    this.broadcastTranslationDelta({}, 'loading').catch(() => {});
    return translateMissingDescriptions(targetItems, this.translationStore, {
      batchMaxItems: 12,
      delayMs: 100,
      shouldStop: () => this.stopped,
      onBatch: async (deltaMap) => {
        // Mirror translated summaries into the full catalog immediately
        for (const it of this.catalog.items || []) {
          if (deltaMap[it.id]) it.zhDescription = deltaMap[it.id];
        }
        await this.broadcastTranslationDelta(deltaMap, 'loading');
      },
    })
      .then(async (summary) => {
        const nextState = summary.offline ? 'offline' : this.translating ? 'loading' : 'ready';
        await this.broadcastTranslationDelta({}, nextState);
        if (summary.translated > 0 && !this.stopped) {
          await this.updateNewDocumentScriptsOnly();
        }
      })
      .catch(() => {});
  }

  triggerBackgroundTranslation({ log = true } = {}) {
    if (this.options.translateEnabled === false) {
      this.translationState = 'disabled';
      return Promise.resolve();
    }
    if (this.translating || this.stopped || !this.catalog) return Promise.resolve();

    const { pendingCount } = applyCachedTranslations(this.catalog.items, this.translationStore);
    if (pendingCount === 0) {
      this.translationState = 'ready';
      return Promise.resolve();
    }

    this.translating = true;
    this.translationState = 'loading';
    this.broadcastTranslationDelta({}, 'loading').catch(() => {});

    return translateMissingDescriptions(this.catalog.items, this.translationStore, {
      shouldStop: () => this.stopped,
      onBatch: async (deltaMap) => {
        await this.broadcastTranslationDelta(deltaMap, 'loading');
      },
    })
      .then(async (summary) => {
        this.translationState = summary.offline ? 'offline' : 'ready';
        await this.broadcastTranslationDelta({}, this.translationState);
        // Re-register updated new-document script with full cache for page reloads
        if (summary.translated > 0 && !this.stopped) {
          await this.updateNewDocumentScriptsOnly();
          if (log) {
            console.log(
              `[agy-picker] 谷歌翻译缓存已更新: 新增 ${summary.translated} 条中文说明${summary.offline ? '（网络不可达，其余保留原文）' : ''}`
            );
          }
        }
      })
      .catch(() => {
        this.translationState = 'offline';
      })
      .finally(() => {
        this.translating = false;
      });
  }

  async updateNewDocumentScriptsOnly() {
    const payload = this.buildPayload();
    const scriptSource = buildInjectedScript(payload);
    for (const [targetId, entry] of this.activeSessions.entries()) {
      const { session } = entry;
      if (session.closed) {
        this.activeSessions.delete(targetId);
        continue;
      }
      try {
        if (entry.scriptIdentifier) {
          await session
            .send('Page.removeScriptToEvaluateOnNewDocument', {
              identifier: entry.scriptIdentifier,
            })
            .catch(() => {});
        }
        const docRes = await session.send('Page.addScriptToEvaluateOnNewDocument', {
          source: scriptSource,
        });
        entry.scriptIdentifier = docRes?.identifier || '';
      } catch {
        // Ignore
      }
    }
  }

  async refreshCatalogAndBroadcast({ log = true } = {}) {
    this.catalog = discoverCapabilities({
      workspaceDir: this.options.workspace || '',
    });
    this.catalogVersion = String(Date.now());
    if (this.options.translateEnabled !== false) {
      applyCachedTranslations(this.catalog.items, this.translationStore);
    }
    const payload = this.buildPayload();
    const scriptSource = buildInjectedScript(payload);

    for (const [targetId, entry] of this.activeSessions.entries()) {
      const { session } = entry;
      if (session.closed) {
        this.activeSessions.delete(targetId);
        continue;
      }
      try {
        if (entry.scriptIdentifier) {
          await session
            .send('Page.removeScriptToEvaluateOnNewDocument', {
              identifier: entry.scriptIdentifier,
            })
            .catch(() => {});
        }
        const docRes = await session.send('Page.addScriptToEvaluateOnNewDocument', {
          source: scriptSource,
        });
        entry.scriptIdentifier = docRes?.identifier || '';
        await session.send('Runtime.evaluate', {
          expression: `window.${GLOBAL_NAMESPACE} && window.${GLOBAL_NAMESPACE}.updatePayload(${JSON.stringify(payload)})`,
          returnByValue: true,
        });
      } catch {
        session.close();
        this.activeSessions.delete(targetId);
      }
    }

    if (log) {
      const { stats } = this.catalog;
      console.log(
        `[agy-picker] 索引已刷新: ${stats.slashSkills} 可插入 Skills (另 ${stats.autoOnlySkills} 仅自动触发), ${stats.totalMcps} MCP 服务`
      );
    }
    this.triggerBackgroundTranslation({ log });
  }

  async syncTargetsOnce({ keepAlive = true, quiet = false } = {}) {
    const { host, port } = this.options;
    const versionInfo = await fetchCdpJson(host, port, '/json/version');
    const browserCheck = analyzeBrowserVersion(versionInfo);
    if (!browserCheck.eligible) {
      throw new Error(
        `端口 ${host}:${port} 对应的是外部浏览器 (${browserCheck.browser || 'Unknown'}) 而非 Antigravity 桌面客户端。`
      );
    }

    const rawTargets = await fetchCdpJson(host, port, '/json/list');
    const { candidates, skipped } = filterCandidateTargets(rawTargets);
    const payload = this.buildPayload();
    const attached = [];

    // Prune closed targets no longer in /json/list
    const liveIds = new Set(candidates.map((c) => c.id));
    for (const [id, entry] of this.activeSessions.entries()) {
      if (!liveIds.has(id) || entry.session.closed) {
        entry.session.close();
        this.activeSessions.delete(id);
      }
    }

    for (const target of candidates) {
      if (keepAlive && this.activeSessions.has(target.id)) {
        attached.push({
          targetId: target.id,
          safeUrl: target.safeUrl,
          reused: true,
        });
        continue;
      }

      const result = await attachSessionToHubTarget(target, payload, {
        keepAlive,
        onUsageSelection: (ids) => {
          this.usageStore.recordSelection(ids);
        },
        onRequestTranslate: (ids) => {
          this.triggerRealtimeTranslationForIds(ids).catch(() => {});
        },
        onRequestAiRecommend: (req) => {
          this.handleAiRecommendRequest(req).catch(() => {});
        },
        onSetRecommendMode: (mode) => {
          this.setRecommendMode(mode);
        },
      });

      if (result.attached) {
        if (keepAlive && result.session) {
          result.session.once('close', () => {
            this.activeSessions.delete(target.id);
          });
          this.activeSessions.set(target.id, {
            session: result.session,
            scriptIdentifier: result.scriptIdentifier,
            safeUrl: result.safeUrl,
          });
        }
        attached.push(result);
        if (!quiet) {
          console.log(
            `[agy-picker] 已挂载主窗口 (${result.title || 'Antigravity'} · ${result.safeUrl})`
          );
        }
      }
    }

    return { attached, skippedCount: skipped.length, stats: this.catalog.stats };
  }

  setupDirectoryWatchers() {
    const paths = resolveDiscoveryPaths({ workspaceDir: this.options.workspace || '' });
    const watchTargets = [
      ...(paths.builtinSkillDirs || []),
      ...(paths.builtinPluginsDirs || []),
      ...paths.globalSkillDirs,
      paths.globalPluginsDir,
      paths.mcpMetadataDir,
      ...paths.workspaceSkillDirs,
      ...paths.workspacePluginDirs,
    ];

    const triggerReload = () => {
      clearTimeout(this.reloadDebounceTimer);
      this.reloadDebounceTimer = setTimeout(() => {
        if (!this.stopped) {
          this.refreshCatalogAndBroadcast({ log: true }).catch(() => {});
        }
      }, 650);
    };

    for (const dir of watchTargets) {
      try {
        if (!fs.existsSync(dir)) continue;
        const watcher = fs.watch(dir, { persistent: false }, () => triggerReload());
        watcher.on('error', () => {});
        this.watchers.push(watcher);
      } catch {
        // fs.watch unsupported or unreadable path: ignore silently
      }
    }
  }

  async start() {
    this.stopped = false;
    this.buildPayload();
    const { stats } = this.catalog;
    console.log(
      `[agy-picker] 本地能力索引完成: ${stats.slashSkills} Skills + ${stats.totalMcps} MCP (零联网 / 只读模式)`
    );
    console.log(
      `[agy-picker] 正在监听 Antigravity CDP (${this.options.host}:${this.options.port})… 按 Ctrl+C 停止`
    );

    this.setupDirectoryWatchers();

    let lastWaitingNotice = 0;
    const tick = async () => {
      if (this.stopped) return;
      try {
        const res = await this.syncTargetsOnce({ keepAlive: true, quiet: false });
        if (res.attached.length === 0 && Date.now() - lastWaitingNotice > 15000) {
          lastWaitingNotice = Date.now();
          console.log('[agy-picker] CDP 已连通，等待 Antigravity 主窗口就绪…');
        }
      } catch (err) {
        if (Date.now() - lastWaitingNotice > 15000) {
          lastWaitingNotice = Date.now();
          console.log(
            `[agy-picker] 等待 CDP 端口 ${this.options.host}:${this.options.port} (${err.message}) — 请确认已用 ./scripts/launch-agy-cdp.sh 启动`
          );
        }
      }
    };

    await tick();
    this.pollTimer = setInterval(tick, this.options.pollIntervalMs || 2500);
    // Warm up Google Translate cache in the background without blocking startup or UI
    this.triggerBackgroundTranslation({ log: true });
  }

  async stop({ detachFromPages = false } = {}) {
    this.stopped = true;
    this.aiRecommender.cancelActive();
    clearInterval(this.pollTimer);
    clearTimeout(this.reloadDebounceTimer);

    for (const w of this.watchers) {
      try {
        w.close();
      } catch {
        // Ignore
      }
    }
    this.watchers = [];

    for (const [, entry] of this.activeSessions.entries()) {
      if (detachFromPages && !entry.session.closed) {
        try {
          if (entry.scriptIdentifier) {
            await entry.session.send('Page.removeScriptToEvaluateOnNewDocument', {
              identifier: entry.scriptIdentifier,
            });
          }
          await entry.session.send('Runtime.evaluate', {
            expression: `window.${GLOBAL_NAMESPACE} && window.${GLOBAL_NAMESPACE}.destroy()`,
          });
        } catch {
          // Ignore
        }
      }
      entry.session.close();
    }
    this.activeSessions.clear();
  }
}
