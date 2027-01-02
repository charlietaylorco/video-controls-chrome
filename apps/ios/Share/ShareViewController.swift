import UIKit

// Both the app icon and the action row use the same one-tap delivery.
final class ShareViewController: UIViewController {
    private let status = UILabel()
    private let symbol = UIImageView()
    private let close = UIButton(type: .system)

    override func viewDidLoad() {
        super.viewDidLoad()
        preferredContentSize = CGSize(width: 400, height: 235)
        view.backgroundColor = .systemBackground
        status.font = .preferredFont(forTextStyle: .headline)
        status.adjustsFontForContentSizeCategory = true
        status.textAlignment = .center
        status.numberOfLines = 0
        status.text = "Saving to Watch Later…"
        symbol.preferredSymbolConfiguration = .init(pointSize: 38, weight: .medium)
        symbol.tintColor = .systemOrange
        symbol.image = UIImage(systemName: "bookmark.fill")
        close.setTitle("Done", for: .normal)
        close.addAction(UIAction { [weak self] _ in self?.finish() }, for: .touchUpInside)
        close.isHidden = true
        let stack = UIStackView(arrangedSubviews: [symbol, status, close])
        stack.axis = .vertical
        stack.alignment = .center
        stack.spacing = 14
        stack.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(stack)
        NSLayoutConstraint.activate([
            stack.centerYAnchor.constraint(equalTo: view.centerYAnchor),
            stack.leadingAnchor.constraint(equalTo: view.layoutMarginsGuide.leadingAnchor),
            stack.trailingAnchor.constraint(equalTo: view.layoutMarginsGuide.trailingAnchor)
        ])
        Task { await save() }
    }

    private func finish() {
        extensionContext?.completeRequest(returningItems: nil)
    }

    private func save() async {
        let created = Date()
        do {
            let inbox = try ShareInbox.shared()
            guard let account = try await inbox.destination() else { throw ShareInbox.Issue.unavailable }
            let link = try await read()
            switch try await inbox.save(link, to: account, created: created) {
            case .sent:
                symbol.image = UIImage(systemName: "checkmark.circle.fill")
                status.text = "Saved to @\(account.name)"
                try? await Task.sleep(for: .milliseconds(450))
                finish()
            case .local:
                symbol.image = UIImage(systemName: "icloud.slash")
                status.text = "Saved on this device. Open Watchlater online to sync to @\(account.name)."
                close.isHidden = false
            }
        } catch {
            symbol.image = UIImage(systemName: "exclamationmark.circle")
            status.text = error.localizedDescription
            close.isHidden = false
        }
    }

    private func read() async throws -> VideoLink {
        let items = extensionContext?.inputItems as? [NSExtensionItem] ?? []
        for provider in items.flatMap({ $0.attachments ?? [] }) {
            if provider.canLoadObject(ofClass: URL.self), let url = await sharedURL(provider),
               let link = VideoLink(url.absoluteString) {
                return link
            }
            if provider.canLoadObject(ofClass: NSString.self),
               let text = await sharedText(provider), let link = VideoLink.sharedText(text) {
                return link
            }
        }
        for item in items {
            if let text = item.attributedContentText?.string, let link = VideoLink.sharedText(text) {
                return link
            }
        }
        throw ShareInbox.Issue.invalid
    }

    private func sharedURL(_ provider: NSItemProvider) async -> URL? {
        await withCheckedContinuation { result in
            _ = provider.loadObject(ofClass: URL.self) { url, _ in result.resume(returning: url) }
        }
    }

    private func sharedText(_ provider: NSItemProvider) async -> String? {
        await withCheckedContinuation { result in
            _ = provider.loadObject(ofClass: NSString.self) { text, _ in result.resume(returning: text as? String) }
        }
    }

}
