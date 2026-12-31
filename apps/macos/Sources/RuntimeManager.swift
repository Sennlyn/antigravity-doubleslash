import AppKit
import Foundation
import ServiceManagement

@MainActor
final class RuntimeManager: ObservableObject {
    static let shared = RuntimeManager()

    static let githubRepoURL = "https://github.com/Sennlyn/antigravity-doubleslash"
    static let latestReleaseApiURL = "https://api.github.com/repos/Sennlyn/antigravity-doubleslash/releases/latest"

    @Published var settings: AppSettings
    @Published var state: RuntimeState = .starting
    @Published var stats: CatalogStats?
    @Published var doctorReport: DoctorReport?
    @Published var logs: [String] = []
    @Published var detectedNodePath: String = ""
    @Published var detectedNodeVersion: String = ""
    @Published var isBusyAction: Bool = false
    @Published var actionNotice: String = ""
    @Published var launchAtLoginEnabled: Bool = false
    @Published var ollamaModels: [String] = []
    @Published var fetchedModelsByProvider: [String: [String]] = [:]
    @Published var aiTestResult: AiTestResult?
    @Published var aiNotice: String = ""
    @Published var updateState: UpdateCheckState = .idle

    private var daemonProcess: Process?
    private var stdinPipe: Pipe?
    private var stdoutPipe: Pipe?
    private var stderrPipe: Pipe?
    private var pollTimer: Timer?
    private var userPaused: Bool = false
    private var isQuitting: Bool = false
    private var hasStarted: Bool = false
    private var isRefreshingStatus: Bool = false

    var appVersion: String {
        Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "0.9.7"
    }

    var userDataDir: URL {
        let env = ProcessInfo.processInfo.environment
        if let custom = env["AGY_PICKER_DATA_DIR"], !custom.trimmingCharacters(in: .whitespaces).isEmpty {
            return URL(fileURLWithPath: custom)
        }
        if let xdg = env["XDG_DATA_HOME"], !xdg.trimmingCharacters(in: .whitespaces).isEmpty {
            return URL(fileURLWithPath: xdg).appendingPathComponent("agy-slash-multi-picker")
        }
        return FileManager.default.homeDirectoryForCurrentUser
            .appendingPathComponent(".local/share/agy-slash-multi-picker")
    }

    var engineDir: URL? {
        if let res = Bundle.main.resourceURL {
            let bundled = res.appendingPathComponent("engine")
            if FileManager.default.fileExists(atPath: bundled.appendingPathComponent("src/cli.mjs").path) {
                return bundled
            }
        }
        // Fallback when running binary from repo build dir during development
        let exeDir = Bundle.main.bundleURL.deletingLastPathComponent()
        let candidates = [
            exeDir,
            exeDir.deletingLastPathComponent(),
            exeDir.deletingLastPathComponent().deletingLastPathComponent(),
        ]
        for dir in candidates {
            if FileManager.default.fileExists(atPath: dir.appendingPathComponent("src/cli.mjs").path) {
                return dir
            }
        }
        return nil
    }

    var resolvedAntigravityAppURL: URL? {
        let custom = settings.appPath.trimmingCharacters(in: .whitespacesAndNewlines)
        if !custom.isEmpty, FileManager.default.fileExists(atPath: custom) {
            return URL(fileURLWithPath: custom)
        }
        let home = FileManager.default.homeDirectoryForCurrentUser
        let defaults = [
            URL(fileURLWithPath: "/Applications/Antigravity.app"),
            home.appendingPathComponent("Applications/Antigravity.app"),
        ]
        return defaults.first { FileManager.default.fileExists(atPath: $0.path) }
    }

    init() {
        self.settings = AppSettings.load()
        refreshLoginItemStatus()
        // Wait for startIfNeeded() after single-instance lock is confirmed
    }

    func startIfNeeded() {
        guard !hasStarted, !SingleInstanceGuard.isDuplicate else { return }
        hasStarted = true
        start()
    }

    func start() {
        refreshNodeDetection()
        if detectedNodePath.isEmpty {
            state = .nodeMissing(message: "未检测到 Node.js >= 18，请先安装 Node.js 或在设置中指定路径。")
            return
        }
        Task {
            await refreshStatus(autoStartIfReady: settings.autoStartDaemon)
        }
        pollTimer?.invalidate()
        pollTimer = Timer.scheduledTimer(withTimeInterval: 3.5, repeats: true) { [weak self] _ in
            Task { @MainActor [weak self] in
                guard let self, !self.isQuitting, !self.isBusyAction else { return }
                await self.refreshStatus(autoStartIfReady: self.settings.autoStartDaemon && !self.userPaused)
            }
        }
    }

    func appendLog(_ line: String) {
        let trimmed = line.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        let formatter = DateFormatter()
        formatter.dateFormat = "HH:mm:ss"
        let stamped = "[\(formatter.string(from: Date()))] \(trimmed)"
        logs.append(stamped)
        if logs.count > 100 {
            logs.removeFirst(logs.count - 100)
        }
    }

    private func enrichedEnvironment(includeApiKey: Bool = true) -> [String: String] {
        var env = ProcessInfo.processInfo.environment
        let home = FileManager.default.homeDirectoryForCurrentUser.path
        let extraPaths = [
            "/opt/homebrew/bin",
            "/usr/local/bin",
            "\(home)/.local/bin",
            "\(home)/.volta/bin",
            "\(home)/.asdf/shims",
            "/usr/bin",
            "/bin",
            "/usr/sbin",
            "/sbin",
        ]
        let existing = env["PATH"] ?? ""
        var combined = extraPaths
        for p in existing.split(separator: ":").map(String.init) where !combined.contains(p) {
            combined.append(p)
        }
        env["PATH"] = combined.joined(separator: ":")
        env["AGY_CDP_HOST"] = "127.0.0.1"
        env["AGY_CDP_PORT"] = String(settings.port)
        env["AGY_DEFAULT_LANG"] = settings.defaultLang
        env["AGY_NO_TRANSLATE"] = settings.translateEnabled ? "0" : "1"
        env["AGY_PLAIN_TEXT"] = settings.plainTextInsert ? "1" : "0"
        env["AGY_MCP_TEMPLATE"] = settings.mcpTemplate.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            ? AppSettings.defaultMcpTemplate
            : settings.mcpTemplate
        if !settings.workspaceDir.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            env["AGY_PICKER_WORKSPACE"] = settings.workspaceDir.trimmingCharacters(in: .whitespacesAndNewlines)
        }
        env["AGY_RECOMMEND_MODE"] = settings.recommendMode == "ai" ? "ai" : "local"
        env["AGY_AI_PROVIDER"] = settings.aiProvider
        if !settings.aiBaseUrl.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            env["AGY_AI_BASE_URL"] = settings.aiBaseUrl.trimmingCharacters(in: .whitespacesAndNewlines)
        }
        if !settings.aiModel.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            env["AGY_AI_MODEL"] = settings.aiModel.trimmingCharacters(in: .whitespacesAndNewlines)
        }
        env["AGY_AI_TIMEOUT_MS"] = String(settings.aiTimeoutMs)
        env["AGY_AI_MAX_ITEMS"] = String(settings.aiMaxItems)
        env["AGY_AI_THINKING_LEVEL"] = settings.aiThinkingLevel
        if !settings.aiCustomHint.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            env["AGY_AI_CUSTOM_HINT"] = settings.aiCustomHint.trimmingCharacters(in: .whitespacesAndNewlines)
        }
        if includeApiKey && settings.recommendMode == "ai" {
            let apiKey = KeychainStore.load(provider: settings.aiProvider)
            if !apiKey.isEmpty {
                env["AGY_AI_API_KEY"] = apiKey
            }
        }
        return env
    }

    func refreshNodeDetection() {
        let home = FileManager.default.homeDirectoryForCurrentUser.path
        var candidates: [String] = []
        let custom = settings.nodePath.trimmingCharacters(in: .whitespacesAndNewlines)
        if !custom.isEmpty {
            candidates.append(custom)
        }
        candidates.append(contentsOf: [
            "/opt/homebrew/bin/node",
            "/usr/local/bin/node",
            "/usr/bin/node",
            "\(home)/.volta/bin/node",
            "\(home)/.asdf/shims/node",
            "\(home)/.fnm/aliases/default/bin/node",
        ])

        // Check ~/.nvm/versions/node/v*/bin/node sorted newest first
        let nvmDir = URL(fileURLWithPath: "\(home)/.nvm/versions/node")
        if let versions = try? FileManager.default.contentsOfDirectory(at: nvmDir, includingPropertiesForKeys: nil) {
            let sorted = versions.map(\.lastPathComponent).sorted { lhs, rhs in
                lhs.compare(rhs, options: .numeric) == .orderedDescending
            }
            for v in sorted {
                candidates.append(nvmDir.appendingPathComponent("\(v)/bin/node").path)
            }
        }

        // Fallback via login shell
        if let shellNode = runQuickSync(executable: "/bin/zsh", arguments: ["-lc", "command -v node"], timeout: 1.8) {
            let trimmed = shellNode.trimmingCharacters(in: .whitespacesAndNewlines)
            if !trimmed.isEmpty { candidates.append(trimmed) }
        }

        var seen = Set<String>()
        for path in candidates where seen.insert(path).inserted {
            guard FileManager.default.isExecutableFile(atPath: path) else { continue }
            guard let ver = runQuickSync(executable: path, arguments: ["-v"], timeout: 1.5)?
                .trimmingCharacters(in: .whitespacesAndNewlines),
                  ver.hasPrefix("v")
            else { continue }
            let majorStr = ver.dropFirst().split(separator: ".").first ?? "0"
            if let major = Int(majorStr), major >= 18 {
                detectedNodePath = path
                detectedNodeVersion = ver
                return
            }
        }

        detectedNodePath = ""
        detectedNodeVersion = ""
    }

    private func runQuickSync(executable: String, arguments: [String], timeout: TimeInterval) -> String? {
        let proc = Process()
        proc.executableURL = URL(fileURLWithPath: executable)
        proc.arguments = arguments
        proc.environment = enrichedEnvironment(includeApiKey: false)
        let out = Pipe()
        proc.standardOutput = out
        proc.standardError = Pipe()
        do {
            try proc.run()
        } catch {
            return nil
        }
        let deadline = Date().addingTimeInterval(timeout)
        while proc.isRunning && Date() < deadline {
            Thread.sleep(forTimeInterval: 0.05)
        }
        if proc.isRunning {
            proc.terminate()
            return nil
        }
        guard proc.terminationStatus == 0 else { return nil }
        let data = out.fileHandleForReading.readDataToEndOfFile()
        return String(data: data, encoding: .utf8)
    }

    private func runCliAsync(arguments: [String], timeout: TimeInterval = 12) async -> (Int32, String, String) {
        guard !detectedNodePath.isEmpty, let engine = engineDir else {
            return (-1, "", "Node.js 或内置引擎目录不可用")
        }
        let nodeExec = detectedNodePath
        let cliPath = engine.appendingPathComponent("src/cli.mjs").path
        let env = enrichedEnvironment()

        return await Task.detached(priority: .userInitiated) {
            let proc = Process()
            proc.executableURL = URL(fileURLWithPath: nodeExec)
            proc.arguments = [cliPath] + arguments
            proc.currentDirectoryURL = engine
            proc.environment = env

            let outPipe = Pipe()
            let errPipe = Pipe()
            proc.standardOutput = outPipe
            proc.standardError = errPipe

            do {
                try proc.run()
            } catch {
                return (-1, "", error.localizedDescription)
            }

            let deadline = Date().addingTimeInterval(timeout)
            while proc.isRunning && Date() < deadline {
                try? await Task.sleep(nanoseconds: 50_000_000)
            }
            if proc.isRunning {
                proc.terminate()
                return (-2, "", "命令执行超时")
            }

            let outStr = String(data: outPipe.fileHandleForReading.readDataToEndOfFile(), encoding: .utf8) ?? ""
            let errStr = String(data: errPipe.fileHandleForReading.readDataToEndOfFile(), encoding: .utf8) ?? ""
            return (proc.terminationStatus, outStr, errStr)
        }.value
    }

    private func isAntigravityRunning() -> Bool {
        for app in NSWorkspace.shared.runningApplications {
            let name = app.localizedName?.lowercased() ?? ""
            let bundleId = app.bundleIdentifier?.lowercased() ?? ""
            let last = app.bundleURL?.lastPathComponent.lowercased() ?? ""
            if last == "antigravity.app" || bundleId.contains("antigravity") || name == "antigravity" {
                // Exclude ourselves
                if bundleId == Bundle.main.bundleIdentifier?.lowercased() { continue }
                return true
            }
        }
        return false
    }

    private func probeCdpEndpoint() async -> (ready: Bool, isElectron: Bool, browser: String) {
        guard let url = URL(string: "http://127.0.0.1:\(settings.port)/json/version") else {
            return (false, false, "")
        }
        var req = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 1.2)
        req.httpMethod = "GET"
        do {
            let (data, resp) = try await URLSession.shared.data(for: req)
            guard let http = resp as? HTTPURLResponse, http.statusCode == 200 else {
                return (false, false, "")
            }
            if let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
                let browser = (json["Browser"] as? String) ?? ""
                let ua = (json["User-Agent"] as? String) ?? ""
                let isElectron = ua.lowercased().contains("electron") || browser.lowercased().contains("electron")
                // Note: Antigravity Electron 44+ may omit "Electron" in Browser field while keeping it in User-Agent
                let eligible = isElectron || ua.lowercased().contains("antigravity")
                return (true, eligible, browser)
            }
            return (true, true, "")
        } catch {
            return (false, false, "")
        }
    }

    func refreshStatus(autoStartIfReady: Bool = false) async {
        guard !isRefreshingStatus else { return }
        isRefreshingStatus = true
        defer { isRefreshingStatus = false }

        if detectedNodePath.isEmpty {
            refreshNodeDetection()
            if detectedNodePath.isEmpty {
                state = .nodeMissing(message: "未检测到 Node.js >= 18")
                return
            }
        }

        if userPaused {
            state = .paused
            return
        }

        let running = isAntigravityRunning()
        let cdp = await probeCdpEndpoint()

        if !cdp.ready {
            stopDaemon(detach: false)
            state = running ? .needsRestart : .notRunning
            if stats == nil {
                await refreshIndexStatsOnly()
            }
            return
        }

        if !cdp.isElectron {
            stopDaemon(detach: false)
            state = .error("端口 \(settings.port) 被外部浏览器占用 (\(cdp.browser))，请更换端口。")
            return
        }

        if autoStartIfReady && daemonProcess == nil {
            startDaemon()
        }

        await runDoctor(quiet: true)
    }

    private func refreshIndexStatsOnly() async {
        let (code, out, _) = await runCliAsync(arguments: ["doctor", "--json", "--port", String(settings.port)], timeout: 8)
        if let data = out.data(using: .utf8),
           let report = try? JSONDecoder().decode(DoctorReport.self, from: data),
           (code == 0 || report.stats != nil) {
            if let s = report.stats { self.stats = s }
            self.doctorReport = report
        }
    }

    func runDoctor(quiet: Bool = false) async {
        if !quiet {
            isBusyAction = true
            actionNotice = ""
        }
        defer {
            if !quiet { isBusyAction = false }
        }
        let (_, out, err) = await runCliAsync(arguments: ["doctor", "--json", "--port", String(settings.port)], timeout: 10)
        guard let data = out.data(using: .utf8),
              let report = try? JSONDecoder().decode(DoctorReport.self, from: data)
        else {
            if !quiet {
                state = .error(err.isEmpty ? "自检返回无法解析" : err)
            }
            return
        }
        self.doctorReport = report
        if let s = report.stats {
            self.stats = s
        }

        if userPaused {
            state = .paused
            return
        }

        if report.cdpReady {
            if let composerCheck = report.checks.first(where: { $0.id == "composer-probe" }) {
                // Parse mounted count accurately from doctor output detail
                let mountedRange = composerCheck.detail.range(of: "当前已挂载推荐器窗口: ")
                if let range = mountedRange,
                   let count = Int(composerCheck.detail[range.upperBound...].trimmingCharacters(in: .whitespacesAndNewlines)),
                   count > 0 {
                    state = .connected(windowCount: count)
                } else if daemonProcess != nil {
                    state = .waitingForWindow
                } else {
                    state = .waitingForWindow
                }
            } else {
                state = .waitingForWindow
            }
        } else if isAntigravityRunning() {
            state = .needsRestart
        } else {
            state = .notRunning
        }

        if !quiet {
            actionNotice = report.ok ? "自检通过" : "自检发现待处理项"
        }
    }

    func startDaemon() {
        guard daemonProcess == nil else { return }
        guard !detectedNodePath.isEmpty, let engine = engineDir else {
            state = .nodeMissing(message: "未找到 Node.js >= 18 或内置引擎目录")
            return
        }
        userPaused = false
        let proc = Process()
        proc.executableURL = URL(fileURLWithPath: detectedNodePath)
        proc.arguments = [
            engine.appendingPathComponent("src/cli.mjs").path,
            "start",
            "--port",
            String(settings.port),
            "--default-lang",
            settings.defaultLang,
            "--exit-on-stdin-eof",
        ]
        if settings.plainTextInsert {
            proc.arguments?.append("--plain-text")
        }
        if !settings.translateEnabled {
            proc.arguments?.append("--no-translate")
        }
        if !settings.mcpTemplate.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            proc.arguments?.append(contentsOf: ["--mcp-template", settings.mcpTemplate])
        }
        if !settings.workspaceDir.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            proc.arguments?.append(contentsOf: ["--workspace", settings.workspaceDir])
        }

        proc.currentDirectoryURL = engine
        proc.environment = enrichedEnvironment()

        let input = Pipe()
        let out = Pipe()
        let err = Pipe()
        proc.standardInput = input
        proc.standardOutput = out
        proc.standardError = err
        stdinPipe = input
        stdoutPipe = out
        stderrPipe = err

        out.fileHandleForReading.readabilityHandler = { [weak self] handle in
            let data = handle.availableData
            guard !data.isEmpty, let text = String(data: data, encoding: .utf8) else { return }
            Task { @MainActor [weak self] in
                for line in text.split(whereSeparator: \.isNewline) {
                    self?.appendLog(String(line))
                }
            }
        }
        err.fileHandleForReading.readabilityHandler = { [weak self] handle in
            let data = handle.availableData
            guard !data.isEmpty, let text = String(data: data, encoding: .utf8) else { return }
            Task { @MainActor [weak self] in
                for line in text.split(whereSeparator: \.isNewline) {
                    self?.appendLog("[err] \(line)")
                }
            }
        }

        proc.terminationHandler = { [weak self] p in
            Task { @MainActor [weak self] in
                guard let self else { return }
                if self.daemonProcess === p {
                    self.stdinPipe = nil
                    self.stdoutPipe?.fileHandleForReading.readabilityHandler = nil
                    self.stderrPipe?.fileHandleForReading.readabilityHandler = nil
                    self.daemonProcess = nil
                }
                self.appendLog("守护进程已退出 (code \(p.terminationStatus))")
            }
        }

        do {
            try proc.run()
            daemonProcess = proc
            appendLog("已启动 DoubleSlash 守护进程 (127.0.0.1:\(settings.port))")
        } catch {
            state = .error("启动守护进程失败: \(error.localizedDescription)")
            appendLog("启动失败: \(error.localizedDescription)")
        }
    }

    func stopDaemon(detach: Bool) {
        if let proc = daemonProcess, proc.isRunning {
            proc.terminate()
            let deadline = Date().addingTimeInterval(2.0)
            while proc.isRunning && Date() < deadline {
                Thread.sleep(forTimeInterval: 0.05)
            }
            if proc.isRunning {
                kill(proc.processIdentifier, SIGKILL)
            }
        }
        try? stdinPipe?.fileHandleForWriting.close()
        stdinPipe = nil
        stdoutPipe?.fileHandleForReading.readabilityHandler = nil
        stderrPipe?.fileHandleForReading.readabilityHandler = nil
        daemonProcess = nil

        if detach, !detectedNodePath.isEmpty, let engine = engineDir {
            _ = runQuickSync(
                executable: detectedNodePath,
                arguments: [engine.appendingPathComponent("src/cli.mjs").path, "detach", "--port", String(settings.port)],
                timeout: 3.0
            )
            appendLog("已卸载页面注入")
        }
    }

    func togglePauseResume() {
        if userPaused {
            userPaused = false
            startDaemon()
            Task { await refreshStatus(autoStartIfReady: true) }
        } else {
            userPaused = true
            stopDaemon(detach: true)
            state = .paused
            actionNotice = "已暂停并清理注入"
        }
    }

    func reloadAndRestartDaemon() {
        stopDaemon(detach: false)
        userPaused = false
        startDaemon()
        actionNotice = "已重启守护进程并刷新索引"
        Task {
            try? await Task.sleep(nanoseconds: 800_000_000)
            await runDoctor(quiet: true)
        }
    }

    func launchAntigravityWithCdp(restartIfRunning: Bool) async {
        guard let appURL = resolvedAntigravityAppURL else {
            state = .error("未找到 Antigravity.app，请在设置中手动指定路径。")
            return
        }
        isBusyAction = true
        actionNotice = restartIfRunning ? "正在优雅退出旧实例…" : "正在启动 Antigravity…"
        defer { isBusyAction = false }

        if restartIfRunning && isAntigravityRunning() {
            appendLog("请求优雅退出正在运行的 Antigravity…")
            _ = await Task.detached {
                let proc = Process()
                proc.executableURL = URL(fileURLWithPath: "/usr/bin/osascript")
                proc.arguments = ["-e", "tell application \"Antigravity\" to quit"]
                try? proc.run()
                proc.waitUntilExit()
            }.value

            let quitDeadline = Date().addingTimeInterval(10.0)
            while isAntigravityRunning() && Date() < quitDeadline {
                try? await Task.sleep(nanoseconds: 300_000_000)
            }
            if isAntigravityRunning() {
                state = .error("旧实例未能自动退出，请先在 Antigravity 中按 Cmd+Q 后重试。")
                actionNotice = ""
                return
            }
        }

        // Launch via `open -a` so Antigravity.app itself stays 100% untouched
        let launchPort = settings.port
        appendLog("以 CDP 模式启动 \(appURL.lastPathComponent) (127.0.0.1:\(launchPort))")
        _ = await Task.detached {
            let proc = Process()
            proc.executableURL = URL(fileURLWithPath: "/usr/bin/open")
            proc.arguments = [
                "-a", appURL.path,
                "--args",
                "--remote-debugging-port=\(launchPort)",
                "--remote-debugging-address=127.0.0.1",
            ]
            try? proc.run()
            proc.waitUntilExit()
        }.value

        actionNotice = "等待本地 CDP 端口就绪…"
        let readyDeadline = Date().addingTimeInterval(15.0)
        var ready = false
        while Date() < readyDeadline {
            let probe = await probeCdpEndpoint()
            if probe.ready && probe.isElectron {
                ready = true
                break
            }
            try? await Task.sleep(nanoseconds: 400_000_000)
        }

        if ready {
            userPaused = false
            stopDaemon(detach: false)
            startDaemon()
            try? await Task.sleep(nanoseconds: 900_000_000)
            await runDoctor(quiet: true)
            actionNotice = "已就绪"
        } else {
            state = .error("超时未检测到 127.0.0.1:\(launchPort)，请检查端口是否被占用。")
            actionNotice = ""
        }
    }

    func saveSettings(_ next: AppSettings, apiKeyOverride: String? = nil) {
        let needsDaemonRestart =
            next.port != settings.port ||
            next.defaultLang != settings.defaultLang ||
            next.translateEnabled != settings.translateEnabled ||
            next.plainTextInsert != settings.plainTextInsert ||
            next.mcpTemplate != settings.mcpTemplate ||
            next.workspaceDir != settings.workspaceDir ||
            next.nodePath != settings.nodePath ||
            next.recommendMode != settings.recommendMode ||
            next.aiProvider != settings.aiProvider ||
            next.aiBaseUrl != settings.aiBaseUrl ||
            next.aiModel != settings.aiModel ||
            next.aiTimeoutMs != settings.aiTimeoutMs ||
            next.aiMaxItems != settings.aiMaxItems ||
            next.aiThinkingLevel != settings.aiThinkingLevel ||
            next.aiCustomHint != settings.aiCustomHint ||
            apiKeyOverride != nil

        settings = next
        settings.save()
        if let key = apiKeyOverride {
            _ = KeychainStore.save(key, provider: next.aiProvider)
        }
        refreshNodeDetection()

        if detectedNodePath.isEmpty {
            stopDaemon(detach: false)
            state = .nodeMissing(message: "指定或探测到的 Node.js 不可用 (>= 18)")
            return
        }

        if needsDaemonRestart && !userPaused {
            reloadAndRestartDaemon()
        } else {
            actionNotice = "设置已保存"
        }
    }

    func setRecommendModeQuick(_ mode: String) {
        let clean = mode == "ai" ? "ai" : "local"
        guard settings.recommendMode != clean else { return }
        var next = settings
        next.recommendMode = clean
        saveSettings(next)
        actionNotice = clean == "ai" ? "已切换为 AI 推荐模式" : "已切换为纯本地匹配模式"
    }

    func probeLocalOllama(baseUrl: String) async {
        isBusyAction = true
        aiNotice = "正在探测本机 Ollama…"
        defer { isBusyAction = false }
        var args = ["ollama-probe", "--json"]
        if !baseUrl.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            args.append(contentsOf: ["--ai-base-url", baseUrl.trimmingCharacters(in: .whitespacesAndNewlines)])
        }
        let (code, out, _) = await runCliAsync(arguments: args, timeout: 6)
        if code == 0,
           let data = out.data(using: .utf8),
           let res = try? JSONDecoder().decode(OllamaProbeResult.self, from: data) {
            ollamaModels = res.models
            aiNotice = res.available
                ? "已发现 Ollama，共 \(res.models.count) 个本地模型"
                : "未检测到运行中的 Ollama (127.0.0.1:11434)"
        } else {
            aiNotice = "探测本机 Ollama 失败"
        }
    }

    @discardableResult
    func fetchProviderModels(using draft: AppSettings, apiKey: String) async -> [String] {
        isBusyAction = true
        aiNotice = "正在从 \(draft.aiProvider) 官方接口拉取可用模型…"
        defer { isBusyAction = false }

        let keyToUse = apiKey.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            ? KeychainStore.load(provider: draft.aiProvider)
            : apiKey.trimmingCharacters(in: .whitespacesAndNewlines)

        guard !detectedNodePath.isEmpty, let engine = engineDir else {
            aiNotice = "Node.js 或引擎不可用"
            return []
        }
        var env = enrichedEnvironment()
        env["AGY_AI_PROVIDER"] = draft.aiProvider
        env["AGY_AI_BASE_URL"] = draft.aiBaseUrl
        if !keyToUse.isEmpty { env["AGY_AI_API_KEY"] = keyToUse }

        let nodeExec = detectedNodePath
        let cliPath = engine.appendingPathComponent("src/cli.mjs").path
        let result = await Task.detached(priority: .userInitiated) { () -> (Int32, String, String) in
            let proc = Process()
            proc.executableURL = URL(fileURLWithPath: nodeExec)
            proc.arguments = [cliPath, "list-models", "--json"]
            proc.currentDirectoryURL = engine
            proc.environment = env
            let out = Pipe()
            let err = Pipe()
            proc.standardOutput = out
            proc.standardError = err
            do { try proc.run() } catch { return (-1, "", error.localizedDescription) }
            let deadline = Date().addingTimeInterval(10.0)
            while proc.isRunning && Date() < deadline {
                try? await Task.sleep(nanoseconds: 50_000_000)
            }
            if proc.isRunning { proc.terminate(); return (-2, "", "拉取模型超时") }
            return (
                proc.terminationStatus,
                String(data: out.fileHandleForReading.readDataToEndOfFile(), encoding: .utf8) ?? "",
                String(data: err.fileHandleForReading.readDataToEndOfFile(), encoding: .utf8) ?? ""
            )
        }.value

        if let data = result.1.data(using: .utf8),
           let parsed = try? JSONDecoder().decode(ModelListResult.self, from: data),
           parsed.ok {
            fetchedModelsByProvider[draft.aiProvider] = parsed.models
            if draft.aiProvider == "ollama" { ollamaModels = parsed.models }
            aiNotice = parsed.models.isEmpty
                ? "官方接口返回空列表，可选择自定义模型 ID"
                : "已从官方拉取 \(parsed.models.count) 个可用模型"
            return parsed.models
        } else if let data = result.1.data(using: .utf8),
                  let parsed = try? JSONDecoder().decode(ModelListResult.self, from: data) {
            aiNotice = "拉取失败：\(parsed.error)"
        } else {
            aiNotice = "拉取失败：\(result.2.isEmpty ? "无法解析响应" : result.2)"
        }
        return []
    }

    func testAiRecommendation(using draft: AppSettings, apiKey: String) async {
        isBusyAction = true
        aiNotice = "正在测试 AI 推荐接口…"
        aiTestResult = nil
        defer { isBusyAction = false }

        // Save key momentarily or pass via env on temporary process
        let keyToUse = apiKey.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            ? KeychainStore.load(provider: draft.aiProvider)
            : apiKey.trimmingCharacters(in: .whitespacesAndNewlines)

        guard !detectedNodePath.isEmpty, let engine = engineDir else {
            aiNotice = "Node.js 或引擎不可用"
            return
        }
        var env = enrichedEnvironment()
        env["AGY_RECOMMEND_MODE"] = "ai"
        env["AGY_AI_PROVIDER"] = draft.aiProvider
        env["AGY_AI_BASE_URL"] = draft.aiBaseUrl
        env["AGY_AI_MODEL"] = draft.aiModel
        env["AGY_AI_TIMEOUT_MS"] = String(draft.aiTimeoutMs)
        env["AGY_AI_MAX_ITEMS"] = String(draft.aiMaxItems)
        env["AGY_AI_THINKING_LEVEL"] = draft.aiThinkingLevel
        env["AGY_AI_CUSTOM_HINT"] = draft.aiCustomHint
        if !keyToUse.isEmpty { env["AGY_AI_API_KEY"] = keyToUse }

        let nodeExec = detectedNodePath
        let cliPath = engine.appendingPathComponent("src/cli.mjs").path
        let result = await Task.detached(priority: .userInitiated) { () -> (Int32, String, String) in
            let proc = Process()
            proc.executableURL = URL(fileURLWithPath: nodeExec)
            proc.arguments = [cliPath, "ai-test", "--json"]
            proc.currentDirectoryURL = engine
            proc.environment = env
            let out = Pipe()
            let err = Pipe()
            proc.standardOutput = out
            proc.standardError = err
            do { try proc.run() } catch { return (-1, "", error.localizedDescription) }
            let deadline = Date().addingTimeInterval(Double(draft.aiTimeoutMs) / 1000.0 + 4.0)
            while proc.isRunning && Date() < deadline {
                try? await Task.sleep(nanoseconds: 50_000_000)
            }
            if proc.isRunning { proc.terminate(); return (-2, "", "测试超时") }
            return (
                proc.terminationStatus,
                String(data: out.fileHandleForReading.readDataToEndOfFile(), encoding: .utf8) ?? "",
                String(data: err.fileHandleForReading.readDataToEndOfFile(), encoding: .utf8) ?? ""
            )
        }.value

        if let data = result.1.data(using: .utf8),
           let parsed = try? JSONDecoder().decode(AiTestResult.self, from: data) {
            aiTestResult = parsed
            aiNotice = parsed.ok
                ? "连通成功 (\(parsed.latencyMs)ms · 推荐 \(parsed.picks.count) 项)"
                : "测试失败：\(parsed.error)"
        } else {
            aiNotice = "测试失败：\(result.2.isEmpty ? "无法解析响应" : result.2)"
        }
    }

    func pruneCache() async {
        isBusyAction = true
        defer { isBusyAction = false }
        let (code, out, err) = await runCliAsync(arguments: ["prune-cache", "--json"], timeout: 10)
        if code == 0,
           let data = out.data(using: .utf8),
           let res = try? JSONDecoder().decode(PruneCacheResult.self, from: data) {
            actionNotice = "已清理 \(res.removedCount) 条失效缓存（节省 \(res.savedBytes) B）"
            appendLog(actionNotice)
        } else {
            actionNotice = "清理失败: \(err.isEmpty ? "未知错误" : err)"
        }
    }

    func detachOnly() async {
        isBusyAction = true
        defer { isBusyAction = false }
        userPaused = true
        stopDaemon(detach: true)
        state = .paused
        actionNotice = "已卸载当前窗口注入"
    }

    func openDataDirectory() {
        let dir = userDataDir
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        NSWorkspace.shared.open(dir)
    }

    func editDescriptionsJson() {
        let dir = userDataDir
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        let file = dir.appendingPathComponent("descriptions.json")
        if !FileManager.default.fileExists(atPath: file.path) {
            let tpl = "{\n  \n}\n"
            FileManager.default.createFile(
                atPath: file.path,
                contents: tpl.data(using: .utf8),
                attributes: [.posixPermissions: 0o600]
            )
        }
        NSWorkspace.shared.open(file)
    }

    func refreshLoginItemStatus() {
        if #available(macOS 13.0, *) {
            launchAtLoginEnabled = (SMAppService.mainApp.status == .enabled)
        }
    }

    func setLaunchAtLogin(_ enabled: Bool) {
        if #available(macOS 13.0, *) {
            do {
                if enabled {
                    try SMAppService.mainApp.register()
                } else {
                    try SMAppService.mainApp.unregister()
                }
                launchAtLoginEnabled = (SMAppService.mainApp.status == .enabled)
                actionNotice = enabled ? "已开启开机自启" : "已关闭开机自启"
            } catch {
                refreshLoginItemStatus()
                actionNotice = "登录项设置失败: \(error.localizedDescription)"
            }
        }
    }

    func openUpdateURL(_ urlString: String) {
        guard VersionComparator.isAllowedUpdateURL(urlString),
              let url = URL(string: urlString) else {
            return
        }
        NSWorkspace.shared.open(url)
    }

    private static func formatReleaseNotesPreview(_ raw: String?) -> String {
        guard let raw, !raw.isEmpty else { return "" }
        let lines = raw
            .split(whereSeparator: \.isNewline)
            .map { $0.trimmingCharacters(in: .whitespaces) }
            .filter { !$0.isEmpty && !$0.hasPrefix("<!--") && !$0.hasPrefix("---") }
            .map { line -> String in
                var s = line
                while s.hasPrefix("#") { s.removeFirst() }
                s = s.trimmingCharacters(in: .whitespaces)
                s = s.replacingOccurrences(of: "**", with: "")
                s = s.replacingOccurrences(of: "`", with: "")
                return s
            }
            .filter { !$0.isEmpty }
        let joined = lines.prefix(3).joined(separator: "\n")
        if joined.count > 220 {
            return String(joined.prefix(220)) + "…"
        }
        return joined
    }

    func checkForUpdates(silent: Bool = false) async {
        if case .checking = updateState { return }
        guard let url = URL(string: Self.latestReleaseApiURL) else { return }

        updateState = .checking
        if !silent { actionNotice = "正在检查更新…" }

        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 10.0)
        request.setValue("application/vnd.github+json", forHTTPHeaderField: "Accept")
        request.setValue("2022-11-28", forHTTPHeaderField: "X-GitHub-Api-Version")
        request.setValue("DoubleSlash/\(appVersion)", forHTTPHeaderField: "User-Agent")

        do {
            let (data, response) = try await URLSession.shared.data(for: request)
            guard let http = response as? HTTPURLResponse else {
                updateState = .failed(message: "无法识别服务端响应")
                if !silent { actionNotice = "检查更新失败" }
                return
            }
            if http.statusCode == 404 {
                updateState = .failed(message: "远端尚未发布 Release")
                if !silent { actionNotice = "远端尚未发布 Release" }
                return
            }
            if http.statusCode == 403 || http.statusCode == 429 {
                // Fallback to GitHub web redirect (no REST API rate limit)
                if let fallback = await Self.fetchLatestReleaseViaWebRedirect(currentVersion: appVersion) {
                    applyUpdateCheckOutcome(
                        tagName: fallback.tagName,
                        releaseUrl: fallback.releaseUrl,
                        dmgUrl: nil,
                        publishedDate: "",
                        notesPreview: "通过 GitHub Release 页面检测到新版本（API 暂受限）。",
                        silent: silent
                    )
                    return
                }
                updateState = .failed(message: "GitHub API 请求频率受限，请稍后重试")
                if !silent { actionNotice = "GitHub 请求受限，请稍后重试" }
                return
            }
            guard (200...299).contains(http.statusCode) else {
                updateState = .failed(message: "请求失败（HTTP \(http.statusCode)）")
                if !silent { actionNotice = "检查更新失败（HTTP \(http.statusCode)）" }
                return
            }

            let dto = try JSONDecoder().decode(GitHubReleaseDTO.self, from: data)
            let safeReleaseUrl = VersionComparator.isAllowedUpdateURL(dto.htmlUrl)
                ? dto.htmlUrl
                : "\(Self.githubRepoURL)/releases/latest"
            let assets = dto.assets ?? []
            let dmgAsset =
                assets.first(where: { $0.name.lowercased().hasSuffix(".dmg") && $0.name.lowercased().contains("arm64") }) ??
                assets.first(where: { $0.name.lowercased().hasSuffix(".dmg") })
            let safeDmgUrl = dmgAsset.flatMap { VersionComparator.isAllowedUpdateURL($0.browserDownloadUrl) ? $0.browserDownloadUrl : nil }
            let pubDate = dto.publishedAt.map { String($0.prefix(10)) } ?? ""
            applyUpdateCheckOutcome(
                tagName: dto.tagName,
                releaseUrl: safeReleaseUrl,
                dmgUrl: safeDmgUrl,
                publishedDate: pubDate,
                notesPreview: Self.formatReleaseNotesPreview(dto.body),
                silent: silent
            )
        } catch {
            let msg = (error as? URLError)?.code == .timedOut
                ? "连接 GitHub 超时，请检查网络"
                : "检查失败：\(error.localizedDescription)"
            updateState = .failed(message: msg)
            appendLog("检查更新失败: \(error.localizedDescription)")
            if !silent { actionNotice = msg }
        }
    }

    private func applyUpdateCheckOutcome(
        tagName: String,
        releaseUrl: String,
        dmgUrl: String?,
        publishedDate: String,
        notesPreview: String,
        silent: Bool
    ) {
        let latestVersion = VersionComparator.normalize(tagName)
        let currentVersion = VersionComparator.normalize(appVersion)
        let cmp = VersionComparator.compare(currentVersion, latestVersion)

        switch cmp {
        case .orderedAscending:
            let info = ReleaseUpdateInfo(
                tagName: tagName,
                version: latestVersion,
                releaseUrl: releaseUrl,
                dmgUrl: dmgUrl,
                publishedDate: publishedDate,
                notesPreview: notesPreview
            )
            updateState = .available(info: info)
            appendLog("发现新版本 \(tagName)（当前 v\(currentVersion)）")
            if !silent { actionNotice = "发现新版本 \(tagName)" }
        case .orderedSame:
            updateState = .upToDate(current: currentVersion, latest: latestVersion, releaseUrl: releaseUrl)
            appendLog("检查更新：当前已是最新版本 v\(currentVersion)")
            if !silent { actionNotice = "当前已是最新版本 v\(currentVersion)" }
        case .orderedDescending:
            updateState = .aheadOfLatest(current: currentVersion, latest: latestVersion, releaseUrl: releaseUrl)
            appendLog("检查更新：本地 v\(currentVersion) 高于远端最新发布 v\(latestVersion)")
            if !silent { actionNotice = "本地 v\(currentVersion) 高于远端 v\(latestVersion)" }
        }
    }

    private static func fetchLatestReleaseViaWebRedirect(currentVersion: String) async -> (tagName: String, releaseUrl: String)? {
        guard let url = URL(string: "\(githubRepoURL)/releases/latest") else { return nil }
        var req = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 10.0)
        req.httpMethod = "HEAD"
        req.setValue("DoubleSlash/\(currentVersion)", forHTTPHeaderField: "User-Agent")
        guard let (_, response) = try? await URLSession.shared.data(for: req),
              let http = response as? HTTPURLResponse,
              (200...299).contains(http.statusCode),
              let finalURL = http.url?.absoluteString,
              VersionComparator.isAllowedUpdateURL(finalURL),
              let range = finalURL.range(of: "/releases/tag/") else {
            return nil
        }
        let rawTag = String(finalURL[range.upperBound...])
            .split(whereSeparator: { $0 == "?" || $0 == "#" || $0 == "/" })
            .first.map(String.init) ?? ""
        let decodedTag = rawTag.removingPercentEncoding ?? rawTag
        guard !decodedTag.isEmpty else { return nil }
        return (tagName: decodedTag, releaseUrl: finalURL)
    }

    func cleanupForQuit() {
        guard !SingleInstanceGuard.isDuplicate else { return }
        isQuitting = true
        pollTimer?.invalidate()
        pollTimer = nil
        stopDaemon(detach: true)
        SingleInstanceGuard.release()
    }
}
