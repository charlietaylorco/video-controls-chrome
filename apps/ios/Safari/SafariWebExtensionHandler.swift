import SafariServices

// The request comes from the signed extension popup. Safari supplies a single
// completion context. Transfer it to the task only after reading the message.
private final class Reply: @unchecked Sendable {
    let context: NSExtensionContext
    init(_ context: NSExtensionContext) { self.context = context }

    func finish(_ data: [String: String]) {
        let response = NSExtensionItem()
        response.userInfo = [SFExtensionMessageKey: data]
        context.completeRequest(returningItems: [response])
    }
}

final class SafariWebExtensionHandler: NSObject, NSExtensionRequestHandling {
    func beginRequest(with context: NSExtensionContext) {
        let item = context.inputItems.first as? NSExtensionItem
        let input = item?.userInfo?[SFExtensionMessageKey] as? [String: String] ?? [:]
        let reply = Reply(context)
        Task {
            do {
                let inbox = try ShareInbox.shared()
                reply.finish(try await inbox.safari(input))
            } catch let issue as ShareInbox.Issue {
                reply.finish(["error": issue.localizedDescription])
            } catch {
                reply.finish(["error": "Open Watchlater and try again."])
            }
        }
    }
}
