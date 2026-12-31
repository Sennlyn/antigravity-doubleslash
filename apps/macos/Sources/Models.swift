import Foundation

enum RuntimeState: Equatable {
    case starting
    case connected(windowCount: Int)
    case waitingForWindow
    case needsRestart
    case notRunning
    case paused
    case nodeMissing(message: String)
    case error(String)

    var title: String {
        switch self {
        case .starting: return "正在初始化…"
        case .connected(let count): return "已挂载 · \(count) 窗口"
        case .waitingForWindow: return "CDP 就绪 · 等待窗口"
        case .needsRestart: return "需重启 Antigravity"
        case .notRunning: return "Antigravity 未运行"
        case .paused: return "已暂停挂载"
        case .nodeMissing: return "未找到 Node.js"
        case .error: return "运行异常"
        }
    }

    var isHealthy: Bool {
        if case .connected = self { return true }
        return false
    }
}

struct CatalogStats: Codable, Equatable {
    var totalPlugins: Int?
    var officialPluginCount: Int?
    var totalSkills: Int?
    var standaloneSkillCount: Int?
    var totalRules: Int?
    var skillsAndRulesCount: Int?
    var slashSkills: Int?
    var autoOnlySkills: Int?
    var officialSkillCount: Int?
    var totalAgents: Int?
    var totalMcps: Int?
    var officialMcpCount: Int?
    var officialLogoCount: Int?
    var usedCliPluginList: Bool?
}

struct DoctorCheck: Codable, Identifiable, Equatable {
    var id: String
    var ok: Bool
    var warningOnly: Bool?
    var label: String
    var detail: String
}

struct DoctorReport: Codable, Equatable {
    var ok: Bool
    var cdpReady: Bool
    var checks: [DoctorCheck]
    var stats: CatalogStats?
}

struct PruneCacheResult: Codable, Equatable {
    var filePath: String
    var beforeCount: Int
    var afterCount: Int
    var removedCount: Int
    var savedBytes: Int
}

struct OllamaProbeResult: Codable, Equatable {
    var available: Bool
    var models: [String]
}

struct AiPickItem: Codable, Equatable, Identifiable {
    var id: String
    var score: Double
    var reason: String
}

struct AiTestResult: Codable, Equatable {
    var ok: Bool
    var configured: Bool
    var provider: String
    var model: String
    var latencyMs: Int
    var summary: String
    var picks: [AiPickItem]
    var error: String
}

struct ModelListResult: Codable, Equatable {
    var ok: Bool
    var provider: String
    var models: [String]
    var error: String
}

struct ReleaseUpdateInfo: Equatable {
    var tagName: String
    var version: String
    var releaseUrl: String
    var dmgUrl: String?
    var publishedDate: String
    var notesPreview: String
}

enum UpdateCheckState: Equatable {
    case idle
    case checking
    case upToDate(current: String, latest: String, releaseUrl: String)
    case aheadOfLatest(current: String, latest: String, releaseUrl: String)
    case available(info: ReleaseUpdateInfo)
    case failed(message: String)
}

struct GitHubReleaseAssetDTO: Decodable {
    var name: String
    var browserDownloadUrl: String

    enum CodingKeys: String, CodingKey {
        case name
        case browserDownloadUrl = "browser_download_url"
    }
}

struct GitHubReleaseDTO: Decodable {
    var tagName: String
    var htmlUrl: String
    var body: String?
    var publishedAt: String?
    var assets: [GitHubReleaseAssetDTO]?

    enum CodingKeys: String, CodingKey {
        case tagName = "tag_name"
        case htmlUrl = "html_url"
        case body
        case publishedAt = "published_at"
        case assets
    }
}

enum VersionComparator {
    static func normalize(_ raw: String) -> String {
        var s = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        if s.hasPrefix("v") || s.hasPrefix("V") {
            s.removeFirst()
        }
        if let plus = s.firstIndex(of: "+") {
            s = String(s[..<plus])
        }
        return s
    }

    static func compare(_ lhs: String, _ rhs: String) -> ComparisonResult {
        let aNorm = normalize(lhs)
        let bNorm = normalize(rhs)
        let aSplit = aNorm.split(separator: "-", maxSplits: 1, omittingEmptySubsequences: false)
        let bSplit = bNorm.split(separator: "-", maxSplits: 1, omittingEmptySubsequences: false)
        let aCore = aSplit[0].split(separator: ".").map { Int($0) ?? 0 }
        let bCore = bSplit[0].split(separator: ".").map { Int($0) ?? 0 }
        let count = max(aCore.count, bCore.count)
        for i in 0..<count {
            let av = i < aCore.count ? aCore[i] : 0
            let bv = i < bCore.count ? bCore[i] : 0
            if av < bv { return .orderedAscending }
            if av > bv { return .orderedDescending }
        }
        let aPre = aSplit.count > 1 ? String(aSplit[1]) : ""
        let bPre = bSplit.count > 1 ? String(bSplit[1]) : ""
        if aPre.isEmpty && bPre.isEmpty { return .orderedSame }
        if aPre.isEmpty { return .orderedDescending }
        if bPre.isEmpty { return .orderedAscending }
        return aPre.compare(bPre, options: [.numeric])
    }

    static func isAllowedUpdateURL(_ urlString: String) -> Bool {
        guard let url = URL(string: urlString),
              url.scheme?.lowercased() == "https",
              let host = url.host?.lowercased() else {
            return false
        }
        return host == "github.com" ||
            host == "objects.githubusercontent.com" ||
            host == "release-assets.githubusercontent.com"
    }
}

struct ModelPreset: Identifiable, Equatable {
    var id: String
    var label: String
}

struct ThinkingLevelOption: Identifiable, Equatable {
    var id: String
    var label: String
}

struct AppSettings: Equatable {
    var port: Int = 9223
    var defaultLang: String = "zh"
    var translateEnabled: Bool = true
    var plainTextInsert: Bool = false
    var mcpTemplate: String = "[优先使用 MCP: <list>]"
    var workspaceDir: String = ""
    var appPath: String = ""
    var nodePath: String = ""
    var autoStartDaemon: Bool = true
    var recommendMode: String = "local" // "local" | "ai"
    var aiProvider: String = "ollama"   // "ollama" | "openai-compatible" | "gemini" | "anthropic"
    var aiBaseUrl: String = ""
    var aiModel: String = ""
    var aiTimeoutMs: Int = 6000
    var aiMaxItems: Int = 6
    var aiThinkingLevel: String = "auto" // "auto" | "minimal" | "low" | "medium" | "high" | "xhigh"
    var aiCustomHint: String = ""

    static let defaultMcpTemplate = "[优先使用 MCP: <list>]"
    static let customModelSentinel = "__custom__"

    static let thinkingLevels: [ThinkingLevelOption] = [
        ThinkingLevelOption(id: "auto", label: "自动（推荐 · 低延迟）"),
        ThinkingLevelOption(id: "minimal", label: "极低 (minimal · 最快)"),
        ThinkingLevelOption(id: "low", label: "低 (low)"),
        ThinkingLevelOption(id: "medium", label: "中 (medium)"),
        ThinkingLevelOption(id: "high", label: "高 (high · 较慢)"),
        ThinkingLevelOption(id: "xhigh", label: "极高 (xhigh · 最慢)"),
    ]

    static func preferredAutoModels(for provider: String) -> [String] {
        switch provider {
        case "gemini": return ["gemini-helium", "gemini-3.5-flash-lite", "gemini-2.5-flash", "gemini-2.0-flash"]
        case "openai-compatible": return ["gpt-6-luna", "gpt-4o-mini", "gpt-4.1-mini"]
        case "anthropic": return ["claude-haiku-5-5", "claude-sonnet-5-6"]
        default: return ["qwen2.5:7b", "qwen2.5:3b"]
        }
    }

    private enum Keys {
        static let port = "ds.port"
        static let defaultLang = "ds.defaultLang"
        static let translateEnabled = "ds.translateEnabled"
        static let plainTextInsert = "ds.plainTextInsert"
        static let mcpTemplate = "ds.mcpTemplate"
        static let workspaceDir = "ds.workspaceDir"
        static let appPath = "ds.appPath"
        static let nodePath = "ds.nodePath"
        static let autoStartDaemon = "ds.autoStartDaemon"
        static let recommendMode = "ds.recommendMode"
        static let aiProvider = "ds.aiProvider"
        static let aiBaseUrl = "ds.aiBaseUrl"
        static let aiModel = "ds.aiModel"
        static let aiTimeoutMs = "ds.aiTimeoutMs"
        static let aiMaxItems = "ds.aiMaxItems"
        static let aiThinkingLevel = "ds.aiThinkingLevel"
        static let aiCustomHint = "ds.aiCustomHint"
    }

    static func defaultBaseUrl(for provider: String) -> String {
        switch provider {
        case "openai-compatible": return "https://api.openai.com/v1"
        case "gemini": return "https://generativelanguage.googleapis.com/v1beta"
        case "anthropic": return "https://api.anthropic.com/v1"
        default: return "http://127.0.0.1:11434/v1"
        }
    }

    static func defaultModel(for provider: String) -> String {
        switch provider {
        case "openai-compatible": return "gpt-6-luna"
        case "gemini": return "gemini-helium"
        case "anthropic": return "claude-haiku-5-5"
        default: return "qwen2.5:7b"
        }
    }

    static func providerRequiresKey(_ provider: String) -> Bool {
        provider != "ollama"
    }

    static func load(from defaults: UserDefaults = .standard) -> AppSettings {
        var s = AppSettings()
        if defaults.object(forKey: Keys.port) != nil {
            let p = defaults.integer(forKey: Keys.port)
            if (1...65535).contains(p) { s.port = p }
        }
        if let lang = defaults.string(forKey: Keys.defaultLang), lang == "en" || lang == "zh" {
            s.defaultLang = lang
        }
        if defaults.object(forKey: Keys.translateEnabled) != nil {
            s.translateEnabled = defaults.bool(forKey: Keys.translateEnabled)
        }
        if defaults.object(forKey: Keys.plainTextInsert) != nil {
            s.plainTextInsert = defaults.bool(forKey: Keys.plainTextInsert)
        }
        if let tpl = defaults.string(forKey: Keys.mcpTemplate), !tpl.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            s.mcpTemplate = tpl
        }
        s.workspaceDir = defaults.string(forKey: Keys.workspaceDir) ?? ""
        s.appPath = defaults.string(forKey: Keys.appPath) ?? ""
        s.nodePath = defaults.string(forKey: Keys.nodePath) ?? ""
        if defaults.object(forKey: Keys.autoStartDaemon) != nil {
            s.autoStartDaemon = defaults.bool(forKey: Keys.autoStartDaemon)
        }
        if let mode = defaults.string(forKey: Keys.recommendMode), mode == "ai" || mode == "local" {
            s.recommendMode = mode
        }
        if let prov = defaults.string(forKey: Keys.aiProvider),
           ["ollama", "openai-compatible", "gemini", "anthropic"].contains(prov) {
            s.aiProvider = prov
        }
        s.aiBaseUrl = defaults.string(forKey: Keys.aiBaseUrl) ?? ""
        s.aiModel = defaults.string(forKey: Keys.aiModel) ?? ""
        if defaults.object(forKey: Keys.aiTimeoutMs) != nil {
            s.aiTimeoutMs = min(20000, max(1500, defaults.integer(forKey: Keys.aiTimeoutMs)))
        }
        if defaults.object(forKey: Keys.aiMaxItems) != nil {
            s.aiMaxItems = min(12, max(3, defaults.integer(forKey: Keys.aiMaxItems)))
        }
        if let lvl = defaults.string(forKey: Keys.aiThinkingLevel),
           ["auto", "minimal", "low", "medium", "high", "xhigh"].contains(lvl) {
            s.aiThinkingLevel = lvl
        }
        s.aiCustomHint = defaults.string(forKey: Keys.aiCustomHint) ?? ""
        return s
    }

    func save(to defaults: UserDefaults = .standard) {
        defaults.set(port, forKey: Keys.port)
        defaults.set(defaultLang, forKey: Keys.defaultLang)
        defaults.set(translateEnabled, forKey: Keys.translateEnabled)
        defaults.set(plainTextInsert, forKey: Keys.plainTextInsert)
        defaults.set(mcpTemplate, forKey: Keys.mcpTemplate)
        defaults.set(workspaceDir, forKey: Keys.workspaceDir)
        defaults.set(appPath, forKey: Keys.appPath)
        defaults.set(nodePath, forKey: Keys.nodePath)
        defaults.set(autoStartDaemon, forKey: Keys.autoStartDaemon)
        defaults.set(recommendMode, forKey: Keys.recommendMode)
        defaults.set(aiProvider, forKey: Keys.aiProvider)
        defaults.set(aiBaseUrl, forKey: Keys.aiBaseUrl)
        defaults.set(aiModel, forKey: Keys.aiModel)
        defaults.set(aiTimeoutMs, forKey: Keys.aiTimeoutMs)
        defaults.set(aiMaxItems, forKey: Keys.aiMaxItems)
        defaults.set(aiThinkingLevel, forKey: Keys.aiThinkingLevel)
        defaults.set(aiCustomHint, forKey: Keys.aiCustomHint)
    }
}
