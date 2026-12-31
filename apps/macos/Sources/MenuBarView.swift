import AppKit
import SwiftUI

struct MenuBarView: View {
    @EnvironmentObject var manager: RuntimeManager
    @Environment(\.openWindow) private var openWindow
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            headerSection
            statusBanner
            statsGrid
            modeSwitchRow
            quickControlsRow
            Divider()
            footerRow
        }
        .padding(14)
        .frame(width: 344)
        .animation(reduceMotion ? nil : .easeOut(duration: 0.18), value: manager.state)
    }

    private var headerSection: some View {
        HStack(spacing: 10) {
            ZStack {
                RoundedRectangle(cornerRadius: 8, style: .continuous)
                    .fill(Color.accentColor.opacity(0.14))
                    .frame(width: 32, height: 32)
                Text("//")
                    .font(.system(size: 13, weight: .bold, design: .monospaced))
                    .foregroundStyle(Color.accentColor)
            }
            .accessibilityHidden(true)

            VStack(alignment: .leading, spacing: 1) {
                HStack(spacing: 6) {
                    Text("DoubleSlash")
                        .font(.system(size: 14, weight: .semibold))
                    Text("v\(manager.appVersion)")
                        .font(.system(size: 10, weight: .medium, design: .monospaced))
                        .foregroundStyle(.secondary)
                        .padding(.horizontal, 5)
                        .padding(.vertical, 1)
                        .background(Color.secondary.opacity(0.12), in: Capsule())
                }
                Text("127.0.0.1:\(String(manager.settings.port)) · \(manager.settings.recommendMode == "ai" ? "AI 推荐" : "本地匹配") · \(manager.settings.translateEnabled ? "翻译开" : "纯离线")")
                    .font(.system(size: 11))
                    .foregroundStyle(.secondary)
            }

            Spacer()

            statusPill
        }
    }

    private var statusPill: some View {
        let color: Color = {
            switch manager.state {
            case .connected: return .green
            case .waitingForWindow, .starting: return .accentColor
            case .needsRestart: return .orange
            case .nodeMissing, .error: return .red
            case .notRunning, .paused: return .secondary
            }
        }()

        return HStack(spacing: 5) {
            Circle()
                .fill(color)
                .frame(width: 7, height: 7)
            Text(shortStatusLabel)
                .font(.system(size: 11, weight: .medium))
                .foregroundStyle(color == .secondary ? Color.secondary : color)
                .lineLimit(1)
        }
        .padding(.horizontal, 8)
        .padding(.vertical, 4)
        .background(color.opacity(0.12), in: Capsule())
        .accessibilityElement(children: .combine)
        .accessibilityLabel("运行状态：\(manager.state.title)")
    }

    private var shortStatusLabel: String {
        switch manager.state {
        case .connected(let n): return "已挂载 \(n)"
        case .waitingForWindow: return "等待窗口"
        case .starting: return "启动中"
        case .needsRestart: return "需重启"
        case .notRunning: return "未运行"
        case .paused: return "已暂停"
        case .nodeMissing: return "缺 Node"
        case .error: return "异常"
        }
    }

    @ViewBuilder
    private var statusBanner: some View {
        switch manager.state {
        case .needsRestart:
            actionCard(
                icon: "arrow.triangle.2.circlepath",
                tint: .orange,
                title: "检测到 Antigravity 未开启本地 CDP 端口",
                detail: "Electron 单实例锁会忽略新启动参数，需先优雅重启后才能挂载 // 推荐器。",
                buttonTitle: manager.isBusyAction ? "正在重启…" : "重启 Antigravity 并启用",
                disabled: manager.isBusyAction
            ) {
                Task { await manager.launchAntigravityWithCdp(restartIfRunning: true) }
            }
        case .notRunning:
            actionCard(
                icon: "play.circle",
                tint: .accentColor,
                title: "Antigravity 尚未运行",
                detail: "以零侵入 CDP 模式启动客户端，不会改动原应用程序包。",
                buttonTitle: manager.isBusyAction ? "正在启动…" : "以 CDP 模式启动 Antigravity",
                disabled: manager.isBusyAction
            ) {
                Task { await manager.launchAntigravityWithCdp(restartIfRunning: false) }
            }
        case .nodeMissing(let message):
            actionCard(
                icon: "exclamationmark.triangle",
                tint: .red,
                title: "缺少 Node.js 运行环境",
                detail: message,
                buttonTitle: "前往下载 Node.js",
                disabled: false
            ) {
                if let url = URL(string: "https://nodejs.org/") {
                    NSWorkspace.shared.open(url)
                }
            }
        case .error(let msg):
            actionCard(
                icon: "xmark.octagon",
                tint: .red,
                title: "连接遇到问题",
                detail: msg,
                buttonTitle: "重试检测",
                disabled: manager.isBusyAction
            ) {
                Task { await manager.refreshStatus(autoStartIfReady: true) }
            }
        default:
            if case .available(let info) = manager.updateState {
                actionCard(
                    icon: "arrow.down.circle",
                    tint: .accentColor,
                    title: "发现新版本 \(info.tagName)（当前 v\(manager.appVersion)）",
                    detail: info.notesPreview.isEmpty ? "前往 GitHub Release 下载新版 DMG 覆盖安装。" : info.notesPreview,
                    buttonTitle: info.dmgUrl != nil ? "下载 DMG 安装包" : "查看 Release",
                    disabled: false
                ) {
                    manager.openUpdateURL(info.dmgUrl ?? info.releaseUrl)
                }
            } else if !manager.actionNotice.isEmpty {
                HStack(spacing: 6) {
                    Image(systemName: "checkmark.circle")
                        .font(.system(size: 11))
                        .foregroundStyle(.secondary)
                    Text(manager.actionNotice)
                        .font(.system(size: 11))
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                    Spacer()
                }
                .padding(.horizontal, 10)
                .padding(.vertical, 6)
                .background(Color.secondary.opacity(0.08), in: RoundedRectangle(cornerRadius: 8, style: .continuous))
            }
        }
    }

    private func actionCard(
        icon: String,
        tint: Color,
        title: String,
        detail: String,
        buttonTitle: String,
        disabled: Bool,
        action: @escaping () -> Void
    ) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .top, spacing: 8) {
                Image(systemName: icon)
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundStyle(tint)
                VStack(alignment: .leading, spacing: 2) {
                    Text(title)
                        .font(.system(size: 12, weight: .semibold))
                    Text(detail)
                        .font(.system(size: 11))
                        .foregroundStyle(.secondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            Button(action: action) {
                HStack {
                    Spacer()
                    Text(buttonTitle)
                        .font(.system(size: 12, weight: .semibold))
                    Spacer()
                }
            }
            .buttonStyle(.borderedProminent)
            .tint(tint)
            .controlSize(.regular)
            .disabled(disabled)
        }
        .padding(10)
        .background(tint.opacity(0.09), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 10, style: .continuous)
                .strokeBorder(tint.opacity(0.24), lineWidth: 0.75)
        )
    }

    private var statsGrid: some View {
        let s = manager.stats
        let columns = [GridItem(.flexible(), spacing: 8), GridItem(.flexible(), spacing: 8)]
        return LazyVGrid(columns: columns, spacing: 8) {
            statTile(icon: "puzzlepiece.extension", label: "Plugins", value: s?.totalPlugins, badge: (s?.officialPluginCount ?? 0) > 0 ? "官方 \(s?.officialPluginCount ?? 0)" : nil, tint: .purple)
            statTile(icon: "sparkles", label: "Skills & Rules", value: s?.skillsAndRulesCount ?? s?.slashSkills, badge: (s?.totalRules ?? 0) > 0 ? "规则 \(s?.totalRules ?? 0)" : nil, tint: .accentColor)
            statTile(icon: "person.crop.circle", label: "Custom Agents", value: s?.totalAgents, badge: nil, tint: .secondary)
            statTile(icon: "server.rack", label: "MCP Servers", value: s?.totalMcps, badge: nil, tint: .orange)
        }
    }

    private func statTile(icon: String, label: String, value: Int?, badge: String?, tint: Color) -> some View {
        VStack(alignment: .leading, spacing: 5) {
            HStack(spacing: 5) {
                Image(systemName: icon)
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(tint)
                Text(label)
                    .font(.system(size: 11, weight: .medium))
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
                Spacer()
            }
            HStack(alignment: .firstTextBaseline, spacing: 5) {
                Text(value.map(String.init) ?? "—")
                    .font(.system(size: 19, weight: .semibold, design: .monospaced))
                    .monospacedDigit()
                if let badge {
                    Text(badge)
                        .font(.system(size: 10, weight: .medium))
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }
                Spacer()
            }
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 8)
        .background(Color.secondary.opacity(0.07), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 10, style: .continuous)
                .strokeBorder(Color.primary.opacity(0.06), lineWidth: 0.5)
        )
    }

    private var modeSwitchRow: some View {
        HStack(spacing: 8) {
            Label("推荐模式", systemImage: "wand.and.stars")
                .font(.system(size: 11.5, weight: .medium))
                .foregroundStyle(.secondary)
            Spacer()
            Picker("推荐模式", selection: Binding(
                get: { manager.settings.recommendMode },
                set: { manager.setRecommendModeQuick($0) }
            )) {
                Text("本地匹配").tag("local")
                Text("AI 推荐").tag("ai")
            }
            .labelsHidden()
            .pickerStyle(.segmented)
            .frame(width: 158)
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 6)
        .background(Color.secondary.opacity(0.06), in: RoundedRectangle(cornerRadius: 9, style: .continuous))
    }

    private var quickControlsRow: some View {
        HStack(spacing: 8) {
            Button {
                manager.togglePauseResume()
            } label: {
                Label(
                    manager.state == .paused ? "恢复挂载" : "暂停",
                    systemImage: manager.state == .paused ? "play.fill" : "pause.fill"
                )
                .frame(maxWidth: .infinity)
            }
            .buttonStyle(.bordered)
            .controlSize(.regular)

            Button {
                manager.reloadAndRestartDaemon()
            } label: {
                Label("刷新", systemImage: "arrow.clockwise")
                    .frame(maxWidth: .infinity)
            }
            .buttonStyle(.bordered)
            .controlSize(.regular)
            .disabled(manager.detectedNodePath.isEmpty)

            Button {
                Task { await manager.runDoctor(quiet: false) }
            } label: {
                Label("自检", systemImage: "stethoscope")
                    .frame(maxWidth: .infinity)
            }
            .buttonStyle(.bordered)
            .controlSize(.regular)
            .disabled(manager.isBusyAction || manager.detectedNodePath.isEmpty)
        }
    }

    private var footerRow: some View {
        HStack {
            Button {
                openWindow(id: "settings")
                NSApp.activate(ignoringOtherApps: true)
            } label: {
                Label("设置…", systemImage: "gearshape")
                    .font(.system(size: 12))
            }
            .buttonStyle(.plain)
            .foregroundStyle(.primary)

            Spacer()

            Button {
                if case .available(let info) = manager.updateState {
                    manager.openUpdateURL(info.dmgUrl ?? info.releaseUrl)
                } else {
                    Task { await manager.checkForUpdates(silent: false) }
                }
            } label: {
                Group {
                    switch manager.updateState {
                    case .checking:
                        Text("检查中…")
                    case .available(let info):
                        HStack(spacing: 4) {
                            Circle()
                                .fill(Color.accentColor)
                                .frame(width: 6, height: 6)
                            Text("新版 \(info.tagName)")
                        }
                    default:
                        Text("检查更新")
                    }
                }
                .font(.system(size: 12))
            }
            .buttonStyle(.plain)
            .foregroundStyle({
                if case .available = manager.updateState { return Color.accentColor }
                return Color.secondary
            }())
            .disabled({
                if case .checking = manager.updateState { return true }
                return false
            }())

            Spacer()

            Button {
                manager.cleanupForQuit()
                NSApp.terminate(nil)
            } label: {
                Text("退出 DoubleSlash")
                    .font(.system(size: 12))
            }
            .buttonStyle(.plain)
            .foregroundStyle(.secondary)
        }
    }
}
