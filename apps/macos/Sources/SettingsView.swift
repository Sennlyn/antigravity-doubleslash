import AppKit
import SwiftUI
import UniformTypeIdentifiers

@MainActor
final class SettingsDraftModel: ObservableObject {
    @Published var draft: AppSettings = AppSettings.load()
    @Published var portText: String = String(AppSettings.load().port)
    @Published var portError: String = ""
    @Published var apiKeyInput: String = ""
    @Published var showApiKey: Bool = false
    @Published var useCustomModel: Bool = false
    @Published var selectedTab: SettingsView.SettingsTab = .general
}

struct SettingsView: View {
    @EnvironmentObject var manager: RuntimeManager
    @ObservedObject private var formState: SettingsDraftModel

    init(formState: SettingsDraftModel) {
        self.formState = formState
    }

    enum SettingsTab: String, CaseIterable, Identifiable {
        case general = "通用"
        case ai = "AI 推荐"
        case connection = "连接与插入"
        case diagnostics = "诊断"
        case about = "关于"
        var id: String { rawValue }
        var icon: String {
            switch self {
            case .general: return "slider.horizontal.3"
            case .ai: return "wand.and.stars"
            case .connection: return "cable.connector"
            case .diagnostics: return "stethoscope"
            case .about: return "info.circle"
            }
        }
    }

    var body: some View {
        TabView(selection: $formState.selectedTab) {
            generalTab
                .tabItem { Label(SettingsTab.general.rawValue, systemImage: SettingsTab.general.icon) }
                .tag(SettingsTab.general)

            aiTab
                .tabItem { Label(SettingsTab.ai.rawValue, systemImage: SettingsTab.ai.icon) }
                .tag(SettingsTab.ai)

            connectionTab
                .tabItem { Label(SettingsTab.connection.rawValue, systemImage: SettingsTab.connection.icon) }
                .tag(SettingsTab.connection)

            diagnosticsTab
                .tabItem { Label(SettingsTab.diagnostics.rawValue, systemImage: SettingsTab.diagnostics.icon) }
                .tag(SettingsTab.diagnostics)

            aboutTab
                .tabItem { Label(SettingsTab.about.rawValue, systemImage: SettingsTab.about.icon) }
                .tag(SettingsTab.about)
        }
        .frame(width: 660, height: 650)
        .onAppear {
            formState.draft = manager.settings
            if formState.draft.aiModel.isEmpty && !AppSettings.providerRequiresKey(formState.draft.aiProvider) {
                formState.draft.aiModel = AppSettings.defaultModel(for: formState.draft.aiProvider)
            }
            formState.portText = String(manager.settings.port)
            formState.apiKeyInput = KeychainStore.load(provider: manager.settings.aiProvider)
            syncCustomModelToggle(for: formState.draft.aiProvider, model: formState.draft.aiModel)
            manager.refreshLoginItemStatus()
        }
    }

    private func liveModelOptions(for provider: String) -> [ModelPreset] {
        let fetched = manager.fetchedModelsByProvider[provider] ?? (provider == "ollama" ? manager.ollamaModels : [])
        var options = fetched.map { ModelPreset(id: $0, label: $0) }
        let cur = formState.draft.aiModel.trimmingCharacters(in: .whitespacesAndNewlines)
        if !cur.isEmpty && !options.contains(where: { $0.id == cur }) {
            options.insert(ModelPreset(id: cur, label: "\(cur)（当前）"), at: 0)
        }
        return options
    }

    private func syncCustomModelToggle(for provider: String, model: String) {
        let cur = model.trimmingCharacters(in: .whitespacesAndNewlines)
        if cur.isEmpty {
            formState.useCustomModel = false
            return
        }
        let fetched = manager.fetchedModelsByProvider[provider] ?? (provider == "ollama" ? manager.ollamaModels : [])
        formState.useCustomModel = !fetched.isEmpty && !fetched.contains(cur)
    }

    private func triggerFetchModels() {
        Task {
            let fetched = await manager.fetchProviderModels(using: formState.draft, apiKey: formState.apiKeyInput)
            guard !fetched.isEmpty else { return }
            let cur = formState.draft.aiModel.trimmingCharacters(in: .whitespacesAndNewlines)
            if cur.isEmpty || !fetched.contains(cur) {
                let preferred = AppSettings.preferredAutoModels(for: formState.draft.aiProvider)
                let chosen = preferred.first(where: { fetched.contains($0) }) ?? fetched[0]
                formState.draft.aiModel = chosen
                formState.useCustomModel = false
            }
        }
    }

    private var generalTab: some View {
        Form {
            Section("启动与常驻") {
                Toggle("开机自动启动 DoubleSlash", isOn: Binding(
                    get: { manager.launchAtLoginEnabled },
                    set: { manager.setLaunchAtLogin($0) }
                ))
                Toggle("CDP 就绪时自动挂载推荐器", isOn: $formState.draft.autoStartDaemon)
            }

            Section("面板语言与翻译") {
                Picker("面板默认语言", selection: $formState.draft.defaultLang) {
                    Text("中文（中）").tag("zh")
                    Text("English（EN）").tag("en")
                }
                .pickerStyle(.segmented)

                Toggle("启用实时谷歌翻译并本地缓存", isOn: $formState.draft.translateEnabled)
                Text("仅发送已脱敏的能力描述文本，绝不发送凭据、config.json、私有规则或聊天草稿；关闭后严格保持离线。")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }

            Section {
                HStack {
                    if !manager.actionNotice.isEmpty {
                        Text(manager.actionNotice)
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }
                    Spacer()
                    Button("保存并应用") {
                        applyChanges()
                    }
                    .buttonStyle(.borderedProminent)
                }
            }
        }
        .formStyle(.grouped)
    }

    private func settingsRow<Content: View>(
        _ label: String,
        hint: String? = nil,
        @ViewBuilder content: () -> Content
    ) -> some View {
        HStack(alignment: hint == nil ? .center : .firstTextBaseline, spacing: 14) {
            Text(label)
                .foregroundStyle(.primary)
                .frame(width: 112, alignment: .leading)
            VStack(alignment: .leading, spacing: 4) {
                content()
                if let hint, !hint.isEmpty {
                    Text(hint)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(.vertical, 2)
    }

    private var aiTab: some View {
        Form {
            Section("推荐模式（两档切换）") {
                Picker("模式", selection: $formState.draft.recommendMode) {
                    Text("本地匹配（零联网 · 零 Token）").tag("local")
                    Text("接入 AI 智能推荐").tag("ai")
                }
                .labelsHidden()
                .pickerStyle(.segmented)
                .frame(maxWidth: .infinity)
                Text(formState.draft.recommendMode == "ai"
                    ? "输入 // 时先秒出本地增强结果，再将已脱敏草稿与精简候选摘要发给所选 AI 做语义排序；超时或失败自动回退本地，绝不发送凭据、config.json 或规则正文。"
                    : "仅在本地进行中英分词 + 意图同义词扩展 + BM25 相关性排序，零网络请求、零模型 Token。")
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
            }

            Section("模型与接口") {
                settingsRow("提供商") {
                    Picker("提供商", selection: $formState.draft.aiProvider) {
                        Text("Ollama（本机免费 · 无需 Key）").tag("ollama")
                        Text("OpenAI 兼容（OpenAI / DeepSeek / SiliconFlow / OpenRouter）").tag("openai-compatible")
                        Text("Google Gemini（AI Studio）").tag("gemini")
                        Text("Anthropic Claude").tag("anthropic")
                    }
                    .labelsHidden()
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .onChange(of: formState.draft.aiProvider) { newProvider in
                        formState.apiKeyInput = KeychainStore.load(provider: newProvider)
                        let fetched = manager.fetchedModelsByProvider[newProvider] ?? []
                        if let first = fetched.first {
                            formState.draft.aiModel = AppSettings.preferredAutoModels(for: newProvider).first(where: { fetched.contains($0) }) ?? first
                        } else {
                            formState.draft.aiModel = ""
                        }
                        formState.useCustomModel = false
                        manager.aiNotice = ""
                    }
                }

                settingsRow("Base URL", hint: "留空使用当前提供商官方默认地址（远程须为 https://）") {
                    TextField(
                        "",
                        text: $formState.draft.aiBaseUrl,
                        prompt: Text(AppSettings.defaultBaseUrl(for: formState.draft.aiProvider))
                    )
                    .labelsHidden()
                    .textFieldStyle(.roundedBorder)
                    .font(.system(.body, design: .monospaced))
                    .frame(maxWidth: .infinity)
                }

                if AppSettings.providerRequiresKey(formState.draft.aiProvider) {
                    settingsRow(
                        "API Key",
                        hint: manager.aiNotice.isEmpty
                            ? "保存于 macOS 钥匙串（Keychain）；填入后点右侧按钮自动拉取官方可用模型"
                            : manager.aiNotice
                    ) {
                        HStack(spacing: 6) {
                            Group {
                                if formState.showApiKey {
                                    TextField("", text: $formState.apiKeyInput, prompt: Text("粘贴 API Key"))
                                        .font(.system(.body, design: .monospaced))
                                } else {
                                    SecureField("", text: $formState.apiKeyInput, prompt: Text("粘贴 API Key"))
                                        .font(.system(.body, design: .monospaced))
                                }
                            }
                            .labelsHidden()
                            .textFieldStyle(.roundedBorder)
                            .frame(maxWidth: .infinity)

                            Button {
                                formState.showApiKey.toggle()
                            } label: {
                                Image(systemName: formState.showApiKey ? "eye.slash" : "eye")
                                    .frame(width: 22, height: 22)
                            }
                            .buttonStyle(.borderless)
                            .accessibilityLabel(formState.showApiKey ? "隐藏 API Key" : "显示 API Key")

                            Button("自动拉取官方模型") {
                                triggerFetchModels()
                            }
                            .disabled(manager.isBusyAction || formState.apiKeyInput.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                        }
                    }
                }

                settingsRow(
                    "模型名称",
                    hint: liveModelOptions(for: formState.draft.aiProvider).isEmpty
                        ? "暂未拉取模型列表：填入 API Key 后点击「自动拉取官方模型」，或选「自定义模型 ID…」手填"
                        : "已直接加载官方接口返回的可用模型"
                ) {
                    let options = liveModelOptions(for: formState.draft.aiProvider)
                    VStack(alignment: .leading, spacing: 6) {
                        HStack(spacing: 6) {
                            Picker("模型名称", selection: Binding(
                                get: {
                                    if formState.useCustomModel {
                                        return AppSettings.customModelSentinel
                                    }
                                    if !formState.draft.aiModel.isEmpty {
                                        return formState.draft.aiModel
                                    }
                                    return options.first?.id ?? "__empty__"
                                },
                                set: { picked in
                                    if picked == AppSettings.customModelSentinel {
                                        formState.useCustomModel = true
                                    } else if picked != "__empty__" {
                                        formState.useCustomModel = false
                                        formState.draft.aiModel = picked
                                    }
                                }
                            )) {
                                if options.isEmpty {
                                    Text("尚未拉取官方模型").tag("__empty__")
                                }
                                ForEach(options) { opt in
                                    Text(opt.label).tag(opt.id)
                                }
                                Divider()
                                Text("自定义模型 ID…").tag(AppSettings.customModelSentinel)
                            }
                            .labelsHidden()
                            .frame(maxWidth: .infinity, alignment: .leading)

                            if !AppSettings.providerRequiresKey(formState.draft.aiProvider) {
                                Button("拉取本机模型") {
                                    triggerFetchModels()
                                }
                                .disabled(manager.isBusyAction)
                            }
                        }

                        if formState.useCustomModel {
                            TextField(
                                "",
                                text: $formState.draft.aiModel,
                                prompt: Text("输入自定义模型 ID，如 \(AppSettings.defaultModel(for: formState.draft.aiProvider))")
                            )
                            .labelsHidden()
                            .textFieldStyle(.roundedBorder)
                            .font(.system(.body, design: .monospaced))
                            .frame(maxWidth: .infinity)
                        }
                    }
                }

                settingsRow(
                    "思考强度",
                    hint: (formState.draft.aiThinkingLevel == "high" || formState.draft.aiThinkingLevel == "xhigh")
                        ? "高思考强度耗时较长，建议将下方超时滑块调至 12–15s"
                        : "// 推荐使用「自动」或「极低」，兼顾准确度与秒回体验"
                ) {
                    Picker("思考强度", selection: $formState.draft.aiThinkingLevel) {
                        ForEach(AppSettings.thinkingLevels) { lvl in
                            Text(lvl.label).tag(lvl.id)
                        }
                    }
                    .labelsHidden()
                    .frame(maxWidth: .infinity, alignment: .leading)
                }

                settingsRow("超时时间") {
                    HStack(spacing: 10) {
                        Slider(value: Binding(
                            get: { Double(formState.draft.aiTimeoutMs) },
                            set: { formState.draft.aiTimeoutMs = Int($0) }
                        ), in: 2000...15000, step: 500)
                        Text("\(String(format: "%.1f", Double(formState.draft.aiTimeoutMs) / 1000.0))s")
                            .font(.system(.caption, design: .monospaced))
                            .monospacedDigit()
                            .foregroundStyle(.secondary)
                            .frame(width: 38, alignment: .trailing)
                    }
                }

                settingsRow("推荐条数") {
                    HStack(spacing: 8) {
                        Text("\(formState.draft.aiMaxItems) 项")
                            .font(.system(.body, design: .monospaced))
                            .monospacedDigit()
                        Stepper("推荐条数", value: $formState.draft.aiMaxItems, in: 3...12)
                            .labelsHidden()
                        Spacer()
                    }
                }

                settingsRow("偏好提示（可选）") {
                    TextField(
                        "",
                        text: $formState.draft.aiCustomHint,
                        prompt: Text("例如：优先推荐官方插件与轻量工具")
                    )
                    .labelsHidden()
                    .textFieldStyle(.roundedBorder)
                    .frame(maxWidth: .infinity)
                }
            }

            Section("测试与保存") {
                HStack(spacing: 8) {
                    if formState.draft.aiProvider == "ollama" {
                        Button("检测本机 Ollama") {
                            Task { await manager.probeLocalOllama(baseUrl: formState.draft.aiBaseUrl) }
                        }
                        .disabled(manager.isBusyAction)
                    }
                    Button("测试连通性") {
                        Task { await manager.testAiRecommendation(using: formState.draft, apiKey: formState.apiKeyInput) }
                    }
                    .disabled(manager.isBusyAction)
                    Spacer()
                    Button("保存并应用") {
                        applyChanges(saveApiKey: true)
                    }
                    .buttonStyle(.borderedProminent)
                }
                if !manager.aiNotice.isEmpty {
                    Text(manager.aiNotice)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
                if let res = manager.aiTestResult, res.ok, !res.picks.isEmpty {
                    VStack(alignment: .leading, spacing: 3) {
                        if !res.summary.isEmpty {
                            Text(res.summary)
                                .font(.caption.weight(.medium))
                        }
                        ForEach(res.picks) { p in
                            Text("• \(p.id) — \(p.reason)")
                                .font(.system(size: 11, design: .monospaced))
                                .foregroundStyle(.secondary)
                        }
                    }
                    .padding(.top, 2)
                }
            }
        }
        .formStyle(.grouped)
    }

    private var connectionTab: some View {
        Form {
            Section("本地 CDP 连接（仅回环 127.0.0.1）") {
                settingsRow("CDP 调试端口", hint: formState.portError.isEmpty ? nil : formState.portError) {
                    HStack {
                        TextField("", text: $formState.portText, prompt: Text("9223"))
                            .labelsHidden()
                            .textFieldStyle(.roundedBorder)
                            .font(.system(.body, design: .monospaced))
                            .frame(width: 110)
                            .onChange(of: formState.portText) { newVal in
                                if let p = Int(newVal.trimmingCharacters(in: .whitespaces)), (1...65535).contains(p) {
                                    formState.portError = ""
                                    formState.draft.port = p
                                } else {
                                    formState.portError = "端口需在 1–65535 之间"
                                }
                            }
                        Spacer()
                    }
                }

                settingsRow("Antigravity 路径") {
                    HStack(spacing: 6) {
                        TextField(
                            "",
                            text: $formState.draft.appPath,
                            prompt: Text("自动探测 /Applications/Antigravity.app")
                        )
                        .labelsHidden()
                        .textFieldStyle(.roundedBorder)
                        .frame(maxWidth: .infinity)
                        Button("选择…") {
                            if let url = pickPath(chooseDirectories: false, allowedApp: true) {
                                formState.draft.appPath = url.path
                            }
                        }
                    }
                }

                settingsRow(
                    "Node.js 路径",
                    hint: manager.detectedNodeVersion.isEmpty
                        ? nil
                        : "当前使用 Node.js \(manager.detectedNodeVersion) (\(manager.detectedNodePath))"
                ) {
                    HStack(spacing: 6) {
                        TextField(
                            "",
                            text: $formState.draft.nodePath,
                            prompt: Text(manager.detectedNodePath.isEmpty ? "未探测到 Node >= 18" : manager.detectedNodePath)
                        )
                        .labelsHidden()
                        .textFieldStyle(.roundedBorder)
                        .frame(maxWidth: .infinity)
                        Button("选择…") {
                            if let url = pickPath(chooseDirectories: false, allowedApp: false) {
                                formState.draft.nodePath = url.path
                            }
                        }
                    }
                }

                settingsRow("工作区路径（可选）") {
                    HStack(spacing: 6) {
                        TextField(
                            "",
                            text: $formState.draft.workspaceDir,
                            prompt: Text("附加扫描指定工作区 .agents/")
                        )
                        .labelsHidden()
                        .textFieldStyle(.roundedBorder)
                        .frame(maxWidth: .infinity)
                        Button("选择…") {
                            if let url = pickPath(chooseDirectories: true, allowedApp: false) {
                                formState.draft.workspaceDir = url.path
                            }
                        }
                    }
                }
            }

            Section("插入格式") {
                Toggle("纯文本插入模式（关闭官方胶囊）", isOn: $formState.draft.plainTextInsert)
                settingsRow(
                    "MCP 模板",
                    hint: "默认官方胶囊模式直接生成原生 Skill / Plugin / MCP 胶囊；修改模板或开启纯文本后退回括号提示格式。"
                ) {
                    TextField(
                        "",
                        text: $formState.draft.mcpTemplate,
                        prompt: Text(AppSettings.defaultMcpTemplate)
                    )
                    .labelsHidden()
                    .textFieldStyle(.roundedBorder)
                    .font(.system(.body, design: .monospaced))
                    .frame(maxWidth: .infinity)
                }
            }

            Section {
                HStack {
                    Button("恢复默认") {
                        formState.draft = AppSettings()
                        formState.portText = String(formState.draft.port)
                        formState.portError = ""
                    }
                    Spacer()
                    Button("保存并应用") {
                        applyChanges()
                    }
                    .buttonStyle(.borderedProminent)
                    .disabled(!formState.portError.isEmpty)
                }
            }
        }
        .formStyle(.grouped)
    }

    private var diagnosticsTab: some View {
        Form {
            Section("快捷维护") {
                HStack(spacing: 8) {
                    Button {
                        Task { await manager.runDoctor(quiet: false) }
                    } label: {
                        Label("运行自检", systemImage: "stethoscope")
                    }
                    .disabled(manager.isBusyAction)

                    Button {
                        Task { await manager.pruneCache() }
                    } label: {
                        Label("清理过期缓存", systemImage: "trash")
                    }
                    .disabled(manager.isBusyAction)

                    Button {
                        manager.openDataDirectory()
                    } label: {
                        Label("打开数据目录", systemImage: "folder")
                    }

                    Button {
                        manager.editDescriptionsJson()
                    } label: {
                        Label("编辑说明覆盖", systemImage: "doc.text")
                    }
                }
                if !manager.actionNotice.isEmpty {
                    Text(manager.actionNotice)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
            }

            Section("自检结果") {
                if let report = manager.doctorReport {
                    ForEach(report.checks) { check in
                        HStack(alignment: .top, spacing: 8) {
                            Image(systemName: check.ok ? "checkmark.circle.fill" : (check.warningOnly == true ? "exclamationmark.triangle.fill" : "xmark.circle.fill"))
                                .foregroundStyle(check.ok ? Color.green : (check.warningOnly == true ? Color.orange : Color.red))
                            VStack(alignment: .leading, spacing: 2) {
                                Text(check.label)
                                    .font(.system(size: 12, weight: .semibold))
                                Text(check.detail)
                                    .font(.system(size: 11))
                                    .foregroundStyle(.secondary)
                                    .fixedSize(horizontal: false, vertical: true)
                            }
                        }
                        .padding(.vertical, 2)
                    }
                } else {
                    Text("点击上方「运行自检」查看环境与 DOM 探测详情。")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
            }

            Section("最近日志") {
                ScrollView {
                    LazyVStack(alignment: .leading, spacing: 3) {
                        if manager.logs.isEmpty {
                            Text("暂无日志输出")
                                .font(.caption)
                                .foregroundStyle(.secondary)
                        } else {
                            ForEach(Array(manager.logs.suffix(40).enumerated()), id: \.offset) { _, line in
                                Text(line)
                                    .font(.system(size: 10.5, design: .monospaced))
                                    .foregroundStyle(.secondary)
                                    .textSelection(.enabled)
                                    .frame(maxWidth: .infinity, alignment: .leading)
                            }
                        }
                    }
                    .padding(6)
                }
                .frame(height: 110)
            }
        }
        .formStyle(.grouped)
    }

    private var aboutTab: some View {
        Form {
            Section {
                HStack(spacing: 12) {
                    ZStack {
                        RoundedRectangle(cornerRadius: 12, style: .continuous)
                            .fill(Color.accentColor.opacity(0.14))
                            .frame(width: 48, height: 48)
                        Text("//")
                            .font(.system(size: 20, weight: .bold, design: .monospaced))
                            .foregroundStyle(Color.accentColor)
                    }
                    VStack(alignment: .leading, spacing: 3) {
                        Text("DoubleSlash")
                            .font(.title3.weight(.semibold))
                        Text("版本 \(manager.appVersion) · Antigravity 桌面端零侵入 // 多选推荐器")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }
                }
                .padding(.vertical, 4)
            }

            Section("软件更新") {
                updateStatusView
                HStack(spacing: 8) {
                    Button {
                        Task { await manager.checkForUpdates(silent: false) }
                    } label: {
                        if case .checking = manager.updateState {
                            HStack(spacing: 6) {
                                ProgressView()
                                    .controlSize(.small)
                                Text("检查中…")
                            }
                        } else {
                            Label(
                                manager.updateState == .idle ? "检查更新" : "重新检查",
                                systemImage: "arrow.triangle.2.circlepath"
                            )
                        }
                    }
                    .disabled({
                        if case .checking = manager.updateState { return true }
                        return false
                    }())

                    if case .available(let info) = manager.updateState {
                        if let dmg = info.dmgUrl {
                            Button("下载 DMG 安装包") {
                                manager.openUpdateURL(dmg)
                            }
                            .buttonStyle(.borderedProminent)
                        }
                        Button("查看 Release") {
                            manager.openUpdateURL(info.releaseUrl)
                        }
                    }
                    Spacer()
                }
                Text("通过 GitHub Releases 接口检查最新版本。由于当前为 Ad-hoc 签名，点击下载后由浏览器获取 .dmg，拖入 /Applications 覆盖即可。")
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
            }

            Section("安全与边界") {
                Label("不修改 /Applications/Antigravity.app 或签名", systemImage: "lock.shield")
                Label("CDP 强制仅绑定 127.0.0.1 回环地址", systemImage: "network.badge.shield.half.filled")
                Label("禁止读取 ~/.gemini/config/config.json，自动剥离 MCP 凭据", systemImage: "key.slash")
                Label("退出 DoubleSlash 时自动卸载页面注入且不关闭 Antigravity", systemImage: "power")
            }

            Section("操作") {
                HStack {
                    Button("打开 GitHub 仓库") {
                        manager.openUpdateURL(RuntimeManager.githubRepoURL)
                    }
                    Spacer()
                    Button("立即卸载注入 (detach)", role: .destructive) {
                        Task { await manager.detachOnly() }
                    }
                    .disabled(manager.isBusyAction)
                }
            }
        }
        .formStyle(.grouped)
    }

    @ViewBuilder
    private var updateStatusView: some View {
        switch manager.updateState {
        case .idle:
            HStack(spacing: 6) {
                Image(systemName: "clock.arrow.circlepath")
                    .foregroundStyle(.secondary)
                Text("当前版本 v\(manager.appVersion) · 尚未检查更新")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
        case .checking:
            HStack(spacing: 6) {
                ProgressView()
                    .controlSize(.small)
                Text("正在查询 GitHub 最新 Release…")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
        case .upToDate(let current, _, _):
            HStack(spacing: 6) {
                Image(systemName: "checkmark.circle.fill")
                    .foregroundStyle(Color.green)
                Text("当前已是最新版本（v\(current)）")
                    .font(.caption)
            }
        case .aheadOfLatest(let current, let latest, let releaseUrl):
            HStack(spacing: 6) {
                Image(systemName: "info.circle.fill")
                    .foregroundStyle(Color.accentColor)
                Text("本地版本 v\(current) 高于远端最新发布 v\(latest)")
                    .font(.caption)
                Spacer()
                Button("查看远端") {
                    manager.openUpdateURL(releaseUrl)
                }
                .buttonStyle(.link)
                .font(.caption)
            }
        case .available(let info):
            VStack(alignment: .leading, spacing: 4) {
                HStack(spacing: 6) {
                    Image(systemName: "arrow.down.circle.fill")
                        .foregroundStyle(Color.accentColor)
                    Text("发现新版本 \(info.tagName)")
                        .font(.system(size: 12, weight: .semibold))
                    if !info.publishedDate.isEmpty {
                        Text(info.publishedDate)
                            .font(.caption2)
                            .foregroundStyle(.secondary)
                    }
                }
                if !info.notesPreview.isEmpty {
                    Text(info.notesPreview)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .lineLimit(3)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
        case .failed(let message):
            HStack(spacing: 6) {
                Image(systemName: "exclamationmark.triangle.fill")
                    .foregroundStyle(Color.orange)
                Text(message)
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    private func applyChanges(saveApiKey: Bool = false) {
        guard formState.portError.isEmpty else { return }
        if saveApiKey {
            manager.saveSettings(formState.draft, apiKeyOverride: formState.apiKeyInput)
        } else {
            manager.saveSettings(formState.draft)
        }
    }

    private func pickPath(chooseDirectories: Bool, allowedApp: Bool) -> URL? {
        let panel = NSOpenPanel()
        panel.canChooseFiles = !chooseDirectories
        panel.canChooseDirectories = chooseDirectories
        panel.allowsMultipleSelection = false
        if allowedApp {
            panel.allowedContentTypes = [.application]
            panel.directoryURL = URL(fileURLWithPath: "/Applications")
        }
        return panel.runModal() == .OK ? panel.url : nil
    }
}
