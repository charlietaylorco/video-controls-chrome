import Foundation
import Security

struct Account: Codable, Equatable, Sendable {
    let id: String
    let name: String
}

struct IncomingSave: Codable, Equatable, Identifiable, Sendable {
    var id = UUID()
    let account: Account
    let url: URL
    let title: String
    var created = Date()
}

protocol InboxStore: Sendable {
    func read(_ key: String?) throws -> [String: Data]
    mutating func put(_ key: String, _ value: Data) throws
    mutating func remove(_ key: String) throws
}

// The first Keychain group is private to each target. The second group holds
// the share destination, playback preferences and pending device-local saves.
private struct KeychainInboxStore: InboxStore {
    let service: String
    let group: String

    private func query(_ key: String?) -> [String: Any] {
        var value: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecUseDataProtectionKeychain as String: true,
            kSecAttrAccessGroup as String: group,
            kSecAttrService as String: service,
            kSecAttrSynchronizable as String: false
        ]
        if let key { value[kSecAttrAccount as String] = key }
        return value
    }

    func read(_ key: String?) throws -> [String: Data] {
        var match = query(key)
        match[kSecReturnAttributes as String] = true
        match[kSecReturnData as String] = true
        match[kSecMatchLimit as String] = kSecMatchLimitAll
        var result: CFTypeRef?
        let status = SecItemCopyMatching(match as CFDictionary, &result)
        if status == errSecItemNotFound { return [:] }
        guard status == errSecSuccess, let items = result as? [[String: Any]] else {
            throw ShareInbox.Issue.storage
        }
        var output: [String: Data] = [:]
        for item in items {
            if let name = item[kSecAttrAccount as String] as? String,
               let data = item[kSecValueData as String] as? Data { output[name] = data }
        }
        return output
    }

    func put(_ key: String, _ value: Data) throws {
        let match = query(key)
        let attrs: [String: Any] = [
            kSecValueData as String: value,
            kSecAttrAccessible as String: kSecAttrAccessibleWhenUnlockedThisDeviceOnly
        ]
        let insert = match.merging(attrs) { _, new in new }
        var status = SecItemAdd(insert as CFDictionary, nil)
        if status == errSecDuplicateItem {
            status = SecItemUpdate(match as CFDictionary, attrs as CFDictionary)
        }
        guard status == errSecSuccess else { throw ShareInbox.Issue.storage }
    }

    func remove(_ key: String) throws {
        let status = SecItemDelete(query(key) as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound else { throw ShareInbox.Issue.storage }
    }
}

// Each save has a separate record to avoid racing other share sheets.
// The account ID prevents delivery to a recreated or switched account.
actor ShareInbox {
    enum Issue: LocalizedError {
        case unavailable, changed, storage, invalid
        var errorDescription: String? {
            switch self {
            case .invalid: "Choose a YouTube video, Short or live stream to save."
            case .unavailable: "Open Watchlater and sign in before sharing a video."
            case .changed: "The active account changed. Reopen Watchlater and try again."
            case .storage: "Couldn’t access shared links. Unlock your device and open Watchlater again."
            }
        }
    }

    private let target = "destination"
    private let grantKey = "quick-save"
    private let settings = "playback"
    private var store: any InboxStore

    init(store: any InboxStore) { self.store = store }

    static func shared(service: String = "co.charlietaylor.watchlater.inbox") throws -> ShareInbox {
        guard let group = Bundle.main.object(forInfoDictionaryKey: "WatchlaterKeychainGroup") as? String,
              group.hasSuffix(".co.charlietaylor.watchlater.shared") else { throw Issue.storage }
        return ShareInbox(store: KeychainInboxStore(service: service, group: group))
    }

    func destination() throws -> Account? {
        guard let data = try store.read(target)[target] else { return nil }
        return try JSONDecoder().decode(Account.self, from: data)
    }

    func select(_ account: Account?, discardPending: Bool = false) throws {
        if let account {
            if try account != destination() {
                try store.remove(grantKey)
                try store.remove(settings)
                try store.put(target, JSONEncoder().encode(account))
            }
        } else {
            try store.remove(target)
            try store.remove(grantKey)
            try store.remove(settings)
            if discardPending {
                for key in try store.read(nil).keys where UUID(uuidString: key) != nil {
                    try store.remove(key)
                }
            }
        }
    }

    func update(_ values: SafariPreferences, for user: Account) throws {
        guard try destination() == user else { throw Issue.changed }
        try store.put(settings, JSONEncoder().encode(values))
    }

    func preferences(for user: Account) throws -> SafariPreferences {
        guard try destination() == user else { throw Issue.changed }
        guard let data = try store.read(settings)[settings] else { throw Issue.storage }
        return try JSONDecoder().decode(SafariPreferences.self, from: data)
    }

    func authorize(_ grant: ShareGrant, for account: Account) throws {
        guard try destination() == account else { throw Issue.changed }
        try store.put(grantKey, JSONEncoder().encode(grant))
    }

    enum Delivery { case sent, local }

    func save(_ link: VideoLink, to account: Account, created: Date = Date(),
              send: @Sendable (QuickSave) async throws -> Void = { try await $0.send() }) async throws -> Delivery {
        let entry = try append(link, title: "", to: account, created: created)
        guard let data = try store.read(grantKey)[grantKey],
              let grant = try? JSONDecoder().decode(ShareGrant.self, from: data) else { return .local }
        guard try destination() == account else { throw Issue.changed }
        do {
            try await send(QuickSave(link: link, created: created, user: account, grant: grant))
        } catch {
            guard try destination() == account else { throw Issue.changed }
            return .local
        }
        try remove(entry)
        return .sent
    }

    @discardableResult
    func append(_ link: VideoLink, title: String, to account: Account, created: Date = Date()) throws -> IncomingSave {
        guard try destination() == account else { throw Issue.changed }
        let entry = IncomingSave(account: account, url: link.url,
            title: String(decoding: title.trimmingCharacters(in: .whitespacesAndNewlines).utf16.prefix(500), as: UTF16.self), created: created)
        try store.put(entry.id.uuidString, JSONEncoder().encode(entry))
        guard try destination() == account else {
            try remove(entry)
            throw Issue.changed
        }
        return entry
    }

    func entries(for account: Account) throws -> [IncomingSave] {
        try store.read(nil).compactMap { key, data -> IncomingSave? in
            guard let entry = try? JSONDecoder().decode(IncomingSave.self, from: data),
                  entry.account == account, key == entry.id.uuidString,
                  VideoLink(entry.url.absoluteString)?.url == entry.url else { return nil }
            return entry
        }.sorted { $0.created < $1.created }
    }

    func remove(_ entry: IncomingSave) throws {
        try store.remove(entry.id.uuidString)
    }
}
