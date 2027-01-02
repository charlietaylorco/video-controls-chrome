import CryptoKit
import Foundation

// This device can deposit encrypted links, never read or modify the library.
// The web client keeps the library key and wraps a separate random key per grant.
struct ShareGrant: Codable, Sendable {
    let token: String
    let key: Data
}

struct QuickSave: Encodable, Sendable {
    let name: String
    let account: String
    let token: String
    let box: Data

    init(link: VideoLink, created: Date, user: Account, grant: ShareGrant) throws {
        name = user.name
        account = user.id
        token = grant.token
        let value = "\(link.id):\(Int64(created.timeIntervalSince1970 * 1000))"
        let label = Data("watchlater/share/1/\(user.id)/video".utf8)
        let sealed = try AES.GCM.seal(Data(value.utf8), using: SymmetricKey(data: grant.key), authenticating: label)
        guard let combined = sealed.combined else { throw ShareInbox.Issue.storage }
        box = combined
    }

    func send() async throws {
        var request = URLRequest(url: WatchlaterHost.base.appendingPathComponent("api/quick-save"), timeoutInterval: 6)
        request.httpMethod = "POST"
        request.setValue("https://" + WatchlaterHost.name, forHTTPHeaderField: "Origin")
        request.setValue("1", forHTTPHeaderField: "X-Watchlater")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSONEncoder().encode(self)
        let session = URLSession(configuration: .ephemeral, delegate: NoRedirect(), delegateQueue: nil)
        defer { session.invalidateAndCancel() }
        let (_, response) = try await session.data(for: request)
        guard (response as? HTTPURLResponse)?.statusCode == 201 else { throw URLError(.badServerResponse) }
    }

    private final class NoRedirect: NSObject, URLSessionTaskDelegate {
        func urlSession(_ session: URLSession, task: URLSessionTask,
                        willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest) async -> URLRequest? {
            nil
        }
    }
}
