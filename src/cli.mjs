#!/usr/bin/env node
import fs from 'node:fs';
import { parseCliArgs, DEFAULT_CDP_PORT, DEFAULT_MCP_TEMPLATE } from './config.mjs';
import { discoverCapabilities } from './discovery/scanner.mjs';
import {
  TranslationStore,
  applyCachedTranslations,
  translateMissingDescriptions,
  hashTranslationSource,
  splitTranslatableSegment,
  shouldSkipTranslation,
} from './discovery/translator.mjs';
import { createRanker } from './ranker/bm25.mjs';
import { AiRecommender, listProviderModels, probeLocalOllama, resolveAiConfig } from './ranker/ai-recommender.mjs';
import { PickerDaemon, detachFromAntigravity } from './cdp/client.mjs';
import { runDoctor, formatDoctorReport } from './launcher/doctor.mjs';

function printHelp() {
  console.log(`DoubleSlash (antigravity-doubleslash) — Antigravity 桌面端输入框 // 多选推荐器 (零侵入 CDP)

用法:
  node src/cli.mjs [command] [options]

命令:
  start      常驻守护模式：自动连接 Antigravity 主窗口并监听本地 Skill/MCP 变更 (默认)
  attach     单次挂载模式：向当前已打开的 Antigravity 主窗口注入/更新推荐器后退出
  doctor     环境自检：检查 Node 版本、安全边界、CDP 端口、主窗口识别与 Skill/MCP 索引
  detach     一键卸载：立即调用所有窗口的 destroy() 移除 DOM 宿主节点与事件监听
  index      只读列出当前扫描到的本地 Skills 与已脱敏 MCP 服务摘要
  translate   预热/刷新本地能力说明的谷歌中文翻译缓存
  prune-cache 清理 translations-zh.json 中已失效的旧版本翻译条目
  ai-test      测试 AI 智能推荐接口连通性（不读取聊天记录）
  list-models  从所选 AI 提供商实时拉取当前 API Key 可用的模型列表
  ollama-probe 检测本机 Ollama 是否可用并列出已安装模型
  help        显示帮助说明

选项:
  -p, --port <port>              本地 CDP 调试端口 (默认: ${DEFAULT_CDP_PORT}，或环境变量 AGY_CDP_PORT)
      --host <host>              仅允许本地回环地址 127.0.0.1 / localhost / ::1 (默认: 127.0.0.1)
      --mcp-template <tpl>       勾选 MCP 时的提示模板 (默认: "${DEFAULT_MCP_TEMPLATE}")
  -w, --workspace <path>         可选：附加扫描指定工作区下的 .agents/skills 与工作区特征
      --include-auto-skills      在候选列表中包含 disable-slash-command: true 的技能
      --plain-text               插入纯文本 /skill 与 MCP 提示（关闭默认官方胶囊格式）
      --default-lang <lang>      面板默认说明语言 zh 或 en (默认: zh，环境变量 AGY_DEFAULT_LANG)
      --recommend-mode <mode>    推荐模式 local 或 ai (默认: local，环境变量 AGY_RECOMMEND_MODE)
      --ai-provider <provider>   AI 提供商 ollama|openai-compatible|gemini|anthropic
      --ai-base-url <url>        自定义 AI 接口 Base URL (远程须使用 https://)
      --ai-model <model>         模型名称（API Key 仅通过环境变量 AGY_AI_API_KEY 传入）
      --ai-timeout <ms>          AI 超时毫秒数 (1500-20000，默认 6000)
      --ai-max-items <n>         AI 返回推荐数量上限 (3-12，默认 6)
      --ai-thinking-level <lvl>  思考强度 auto|minimal|low|medium|high|xhigh (默认 auto)
      --ai-custom-hint <text>    可选：补充推荐偏好说明
      --no-translate             禁用谷歌翻译联网请求（严格保持 100% 本地离线模式）
      --json                     以 JSON 格式输出 (适用于 doctor / index / detach / prune-cache / ai-test)
  -h, --help                 显示帮助说明
`);
}

async function main() {
  let options;
  try {
    options = parseCliArgs(process.argv.slice(2), process.env);
  } catch (err) {
    console.error(`[agy-picker] 参数错误: ${err.message}`);
    process.exitCode = 1;
    return;
  }

  if (options.help || options.command === 'help') {
    printHelp();
    return;
  }

  if (options.command === 'translate') {
    const store = new TranslationStore();
    store.load();
    const catalog = discoverCapabilities({ workspaceDir: options.workspace });
    const pre = applyCachedTranslations(catalog.items, store);
    console.log(
      `[doubleslash] 已命中缓存 ${pre.translatedCount} 条，待翻译英文说明 ${pre.pendingCount} 条（仅发送脱敏后的简短描述）…`
    );
    const res = await translateMissingDescriptions(catalog.items, store, {
      onBatch: (_delta, progress) => {
        process.stdout.write(
          `\r[doubleslash] 正在翻译进度: ${progress.translated}/${progress.total}`
        );
      },
    });
    if (pre.pendingCount > 0) process.stdout.write('\n');
    console.log(
      `[doubleslash] 翻译完成: 新增 ${res.translated} 条，失败 ${res.failed} 条${res.offline ? '（网络不可达，已降级保留原文）' : ''}。缓存位置: ${store.filePath}`
    );
    return;
  }

  if (options.command === 'list-models') {
    const res = await listProviderModels(options);
    if (options.json) {
      console.log(JSON.stringify(res, null, 2));
    } else if (res.ok) {
      console.log(`[doubleslash] ${res.provider} 可用模型 (${res.models.length}):`);
      for (const m of res.models) console.log(`  - ${m}`);
    } else {
      console.error(`[doubleslash] 拉取模型失败: ${res.error || '未知错误'}`);
      process.exitCode = 1;
    }
    return;
  }

  if (options.command === 'ollama-probe') {
    const res = await probeLocalOllama({ baseUrl: options.aiBaseUrl || 'http://127.0.0.1:11434' });
    if (options.json) {
      console.log(JSON.stringify(res, null, 2));
    } else if (res.available) {
      console.log(`[doubleslash] 检测到本机 Ollama，可用模型 (${res.models.length}): ${res.models.join(', ') || '无'}`);
    } else {
      console.log('[doubleslash] 未检测到运行中的本机 Ollama (127.0.0.1:11434)。');
    }
    return;
  }

  if (options.command === 'ai-test') {
    const cfg = resolveAiConfig(options);
    const catalog = discoverCapabilities({ workspaceDir: options.workspace });
    const ranker = createRanker(catalog.items, { workspaceSignals: catalog.workspaceSignals });
    const recommender = new AiRecommender();
    const res = await recommender.recommend({
      options,
      draftText: '帮我审查一下前端页面样式并截图检查控制台报错',
      items: catalog.items,
      ranker,
      workspaceSignals: catalog.workspaceSignals,
      skipCache: true,
    });
    const out = {
      ok: Boolean(res.ok && !res.fallback),
      configured: cfg.configured,
      provider: cfg.provider,
      model: cfg.model,
      latencyMs: res.latencyMs || 0,
      summary: res.summary || '',
      picks: res.picks || [],
      error: res.error || '',
    };
    if (options.json) {
      console.log(JSON.stringify(out, null, 2));
    } else if (out.ok) {
      console.log(`[doubleslash] AI 推荐测试通过 (${out.provider} / ${out.model} · ${out.latencyMs}ms): ${out.summary}`);
      for (const p of out.picks) {
        console.log(`  - ${p.id} (${p.score.toFixed(2)}) ${p.reason}`);
      }
    } else {
      console.error(`[doubleslash] AI 推荐测试失败: ${out.error || '未知错误'}`);
      process.exitCode = 1;
    }
    return;
  }

  if (options.command === 'prune-cache') {
    const store = new TranslationStore();
    store.load();
    const beforeBytes = fs.existsSync(store.filePath) ? fs.statSync(store.filePath).size : 0;
    const beforeCount = Object.keys(store.entries).length;
    const catalog = discoverCapabilities({ workspaceDir: options.workspace });
    const activeHashes = new Set();
    for (const item of catalog.items) {
      if (!item || item.kind === 'rule' || typeof item.description !== 'string') continue;
      const { body } = splitTranslatableSegment(item.description);
      if (!shouldSkipTranslation(body)) activeHashes.add(hashTranslationSource(body));
    }
    const nextEntries = {};
    for (const [k, v] of Object.entries(store.entries)) {
      if (activeHashes.has(k)) nextEntries[k] = v;
    }
    store.entries = nextEntries;
    if (beforeCount > 0 || fs.existsSync(store.filePath)) {
      store.save();
    }
    const afterCount = Object.keys(nextEntries).length;
    const afterBytes = fs.existsSync(store.filePath) ? fs.statSync(store.filePath).size : 0;
    const result = {
      filePath: store.filePath,
      beforeCount,
      afterCount,
      removedCount: Math.max(0, beforeCount - afterCount),
      savedBytes: Math.max(0, beforeBytes - afterBytes),
    };
    if (options.json) {
      console.log(JSON.stringify(result, null, 2));
    } else {
      console.log(
        `[doubleslash] 缓存清理完成: ${beforeCount} -> ${afterCount} 条（移除 ${result.removedCount} 条失效记录，节省 ${result.savedBytes} B）。`
      );
    }
    return;
  }

  if (options.command === 'index' || options.command === 'list') {
    const catalog = discoverCapabilities({ workspaceDir: options.workspace });
    if (options.json) {
      console.log(JSON.stringify(catalog, null, 2));
      return;
    }
    console.log(
      `Plugins: ${catalog.stats.totalPlugins || 0} (官方 ${catalog.stats.officialPluginCount || 0}) · Skills & Rules: ${catalog.stats.skillsAndRulesCount ?? catalog.stats.slashSkills} (含规则 ${catalog.stats.totalRules || 0}；另插件内 Skill ${Math.max(0, (catalog.stats.totalSkills || 0) - (catalog.stats.standaloneSkillCount || 0))}) · Custom Agents: ${catalog.stats.totalAgents || 0} · MCP Servers: ${catalog.stats.totalMcps}`
    );
    for (const p of catalog.plugins || []) {
      console.log(`  [Plugin] ${p.name.padEnd(32)} [${p.sourceLabel}] ${p.description}`);
    }
    for (const s of catalog.skills) {
      const flag = s.slashInsertable ? `/${s.name}` : `(${s.name} · 仅自动触发)`;
      console.log(`  [Skill]  ${flag.padEnd(32)} [${s.sourceLabel}] ${s.description}`);
    }
    for (const r of catalog.rules || []) {
      console.log(`  [Rule]   ${r.name.padEnd(32)} [${r.sourceLabel}] ${r.description}`);
    }
    for (const a of catalog.agents || []) {
      console.log(`  [Agent]  ${a.name.padEnd(32)} [${a.sourceLabel}] ${a.description}`);
    }
    for (const m of catalog.mcps) {
      console.log(`  [MCP]    ${m.name.padEnd(32)} [${m.sourceLabel}] ${m.description}`);
    }
    return;
  }

  if (options.command === 'doctor') {
    const report = await runDoctor(options);
    if (options.json) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      console.log(formatDoctorReport(report));
    }
    if (!report.ok) process.exitCode = 1;
    return;
  }

  if (options.command === 'detach' || options.command === 'clean') {
    try {
      const res = await detachFromAntigravity({ host: options.host, port: options.port });
      if (options.json) {
        console.log(JSON.stringify(res, null, 2));
      } else {
        console.log(
          `[agy-picker] 卸载完成：已清理 ${res.detachedCount} 个 Antigravity 主窗口中的 // 推荐器宿主节点与事件监听。`
        );
      }
    } catch (err) {
      console.error(
        `[agy-picker] 无法连接到 ${options.host}:${options.port} 执行在线卸载 (${err.message})。若客户端已关闭则无需额外清理。`
      );
      process.exitCode = 1;
    }
    return;
  }

  if (options.command === 'attach') {
    const daemon = new PickerDaemon(options);
    try {
      const res = await daemon.syncTargetsOnce({ keepAlive: false, quiet: options.json });
      if (options.json) {
        console.log(
          JSON.stringify(
            {
              attachedCount: res.attached.length,
              skippedCount: res.skippedCount,
              stats: res.stats,
            },
            null,
            2
          )
        );
      } else if (res.attached.length === 0) {
        console.error(
          `[agy-picker] 未找到可挂载的 Antigravity 主窗口（已跳过 ${res.skippedCount} 个非主窗口 target）。`
        );
        process.exitCode = 1;
      } else {
        console.log(
          `[agy-picker] 单次挂载成功：已注入 ${res.attached.length} 个主窗口（注意：单次 attach 模式下刷新窗口后需重新运行，日常推荐使用 start 常驻模式）。`
        );
      }
    } catch (err) {
      console.error(`[agy-picker] 挂载失败: ${err.message}`);
      process.exitCode = 1;
    }
    return;
  }

  if (options.command === 'start') {
    const daemon = new PickerDaemon(options);
    let shuttingDown = false;
    const shutdown = async () => {
      if (shuttingDown) return;
      shuttingDown = true;
      console.log('\n[agy-picker] 正在退出并卸载页面注入…');
      await daemon.stop({ detachFromPages: true });
      process.exit(0);
    };

    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);

    if (options.exitOnStdinEof) {
      process.stdin.resume();
      process.stdin.on('end', shutdown);
      process.stdin.on('close', shutdown);
    }

    await daemon.start();
    return;
  }

  console.error(`[agy-picker] 未知命令 "${options.command}"。使用 --help 查看用法。`);
  process.exitCode = 1;
}

main();
