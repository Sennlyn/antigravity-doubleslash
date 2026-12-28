import Foundation
import Security

/// Stores optional AI provider API keys inside the user's macOS Keychain
/// instead of plaintext UserDefaults, config files, or CLI arguments.
enum KeychainStore {
    private static let service = "com.doubleslash.app.ai-api-key"

    static func account(for provider: String) -> String {
        let clean = provider.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        return clean.isEmpty ? "default" : clean
    }

    static func load(provider: String) -> String {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account(for: provider),
            kSecReturnData as String: true,
            kSecMatchLimit as String: kSecMatchLimitOne,
        ]
        var item: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &item)
        guard status == errSecSuccess, let data = item as? Data,
              let value = String(data: data, encoding: .utf8)
        else {
            return ""
        }
        return value
    }

    @discardableResult
    static func save(_ value: String, provider: String) -> Bool {
        let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
        let acct = account(for: provider)
        let baseQuery: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: acct,
        ]
        SecItemDelete(baseQuery as CFDictionary)
        if trimmed.isEmpty {
            return true
        }
        guard let data = trimmed.data(using: .utf8) else { return false }
        var addQuery = baseQuery
        addQuery[kSecValueData as String] = data
        addQuery[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlocked
        return SecItemAdd(addQuery as CFDictionary, nil) == errSecSuccess
    }
}
