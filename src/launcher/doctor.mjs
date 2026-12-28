import os from 'node:os';
import { isLoopbackHost, resolveUserDataDir } from '../config.mjs';
import { discoverCapabilities } from '../discovery/scanner.mjs';
import { resolveAiConfig } from '../ranker/ai-recommender.mjs';
import {
  fetchCdpJson,
  CdpSession,
  probeHubWindowTarget,
} from '../cdp/client.mjs';
import {
  analyzeBrowserVersion,
  filterCandidateTargets,
} from '../cdp/targets.mjs';

/**
 * Runs a comprehensive read-only environment, security, capability index, and CDP DOM self-check.
 */
export async function runDoctor(options) {
  const checks = [];
  let hasFailure = false;

  // 1. Node.js version (>= 18)
  const nodeVersion = process.versions.node;
  const major = Number.parseInt(nodeVersion.split('.')[0], 10);
  const nodeOk = Number.isInteger(major) && major >= 18;
  if (!nodeOk) hasFailure = true;
  checks.push({
    id: 'node-version',
    ok: nodeOk,
    label: 'Node.js 运行时',
    detail: `v${nodeVersion} (${nodeOk ? '满足 >= 18 零依赖要求' : '版本过低，需升级至 Node >= 18'})`,
  });

  // 2. Loopback & data directory boundary
  const loopbackOk = isLoopbackHost(options.host);
  if (!loopbackOk) hasFailure = true;
  const dataDir = resolveUserDataDir();
  checks.push({
    id: 'security-boundary',
    ok: loopbackOk,
    label: '本地安全边界',
    detail: `CDP 仅绑定 ${options.host}:${options.port}；频率缓存目录 ${dataDir.replace(os.homedir(), '~')}`,
  });

  // 2b. Recommendation mode check (local vs AI — never exposes API key)
  const aiCfg = resolveAiConfig(options);
  const modeIsAi = options.recommendMode === 'ai';
  checks.push({
    id: 'recommend-mode',
    ok: !modeIsAi || aiCfg.configured,
    warningOnly: modeIsAi && !aiCfg.configured,
    label: '智能推荐模式',
    detail: modeIsAi
      ? aiCfg.configured
        ? `AI 模式 (${aiCfg.provider} · ${aiCfg.model}，超时 ${aiCfg.timeoutMs}ms，失败自动回退本地)`
        : `AI 模式尚未就绪：${aiCfg.statusReason}（当前自动回退本地匹配）`
      : '本地增强语义匹配模式（零联网 · 零 Token）',
  });

  // 3. Skill & MCP discovery index
  const catalog = discoverCapabilities({
    workspaceDir: options.workspace || '',
  });
  const { stats } = catalog;
  checks.push({
    id: 'capability-index',
    ok: true,
    label: 'Antigravity 能力索引',
    detail: `Plugins ${stats.totalPlugins || 0}（官方 ${stats.officialPluginCount || 0}），Skills & Rules ${stats.skillsAndRulesCount ?? stats.slashSkills}（规则 ${stats.totalRules || 0}；推荐池另含插件内 Skill），Custom Agents ${stats.totalAgents || 0}，MCP Servers ${stats.totalMcps}${stats.usedCliPluginList ? '（已结合 agy plugin list 校验启用态）' : '（磁盘只读扫描模式）'}`,
    stats,
  });

  // 4. CDP endpoint connectivity
  let versionInfo = null;
  try {
    versionInfo = await fetchCdpJson(options.host, options.port, '/json/version', {
      timeoutMs: 1800,
    });
  } catch (err) {
    const isHttp404 = /HTTP 404/.test(err.message);
    checks.push({
      id: 'cdp-port',
      ok: false,
      warningOnly: !isHttp404,
      label: 'CDP 调试端口连通性',
      detail: isHttp404
        ? `${options.host}:${options.port} 返回 HTTP 404（通常为 Chrome 144+ 浏览器调试端口占用，非 Antigravity 桌面端）。请改用默认端口 9223 并运行 ./scripts/launch-agy-cdp.sh`
        : `未连接到 ${options.host}:${options.port} (${err.message})。请先完全退出已运行的 Antigravity，再运行 ./scripts/launch-agy-cdp.sh --port ${options.port}`,
    });
    return {
      ok: !hasFailure && !isHttp404,
      cdpReady: false,
      checks,
      stats,
    };
  }

  const browserCheck = analyzeBrowserVersion(versionInfo);
  if (!browserCheck.eligible) {
    hasFailure = true;
    checks.push({
      id: 'cdp-port',
      ok: false,
      label: 'CDP 宿主进程校验',
      detail: `端口 ${options.port} 当前运行的是外部浏览器 (${browserCheck.browser || 'Chrome'}) 而非 Antigravity 桌面端，已拒绝挂载。`,
    });
    return {
      ok: false,
      cdpReady: false,
      checks,
      stats,
    };
  }

  checks.push({
    id: 'cdp-port',
    ok: true,
    label: 'CDP 调试端口连通性',
    detail: `已连通 (${browserCheck.browser || 'Electron'})`,
  });

  // 5. Hub main window target & chat input DOM probe
  const rawTargets = await fetchCdpJson(options.host, options.port, '/json/list', {
    timeoutMs: 2000,
  });
  const { candidates, skipped } = filterCandidateTargets(rawTargets);

  const verifiedWindows = [];
  for (const candidate of candidates) {
    const session = new CdpSession(candidate.webSocketDebuggerUrl);
    try {
      await session.connect({ timeoutMs: 2500 });
      const probe = await probeHubWindowTarget(session);
      if (probe.isHub) {
        verifiedWindows.push({
          id: candidate.id,
          title: candidate.title,
          url: candidate.safeUrl,
          probe,
        });
      }
    } catch {
      // Skip unreachable target
    } finally {
      session.close();
    }
  }

  const hubOk = verifiedWindows.length > 0;
  checks.push({
    id: 'hub-window',
    ok: hubOk,
    warningOnly: !hubOk,
    label: 'Antigravity 主窗口识别',
    detail: hubOk
      ? `识别到 ${verifiedWindows.length} 个主渲染窗口（已自动过滤 ${skipped.length + (candidates.length - verifiedWindows.length)} 个非主窗口 target）`
      : `当前无已打开的主渲染窗口（共跳过 ${skipped.length} 个辅助/浏览器 target）`,
    windows: verifiedWindows,
  });

  if (hubOk) {
    const withComposer = verifiedWindows.filter((w) => w.probe.composerFound);
    const mountedCount = verifiedWindows.filter((w) => w.probe.pickerMounted).length;
    checks.push({
      id: 'composer-probe',
      ok: true,
      label: '聊天主输入框探测',
      detail:
        withComposer.length > 0
          ? `已在 ${withComposer.length}/${verifiedWindows.length} 个窗口探测到 Lexical 主输入框；当前已挂载推荐器窗口: ${mountedCount}`
          : `主窗口已就绪，当前页面尚未展开对话输入框（打开任意会话后将自动响应 //）`,
    });
  }

  return {
    ok: !hasFailure,
    cdpReady: hubOk,
    checks,
    stats,
  };
}

export function formatDoctorReport(report) {
  const lines = ['=== DoubleSlash (antigravity-doubleslash) 自检报告 (doctor) ==='];
  for (const item of report.checks) {
    const icon = item.ok ? '[OK]  ' : item.warningOnly ? '[WARN]' : '[FAIL]';
    lines.push(`${icon} ${item.label}: ${item.detail}`);
  }
  return lines.join('\n');
}
