import SwiftUI
import UniformTypeIdentifiers
import UIKit

final class ShareViewController: UIViewController {
    @MainActor @Observable
    final class Model {
        var title = ""
        var account: Account?
        var link: VideoLink?
        var error: String?
        var delivered = false
    }

    private let model = Model()

    override func viewDidLoad() {
        super.viewDidLoad()
        let view = ShareForm(model: model, save: { [weak self] in self?.save() }, close: { [weak self] in
            self?.extensionContext?.cancelRequest(withError: CocoaError(.userCancelled))
        })
        let host = UIHostingController(rootView: view)
        addChild(host)
        host.view.frame = self.view.bounds
        host.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        self.view.addSubview(host.view)
        host.didMove(toParent: self)
        preferredContentSize = CGSize(width: 410, height: 355)
        Task { await read() }
    }

    private func read() async {
        guard let account = try? await ShareInbox.shared().destination() else {
            model.error = ShareInbox.Issue.unavailable.localizedDescription
            return
        }
        model.account = account
        let items = extensionContext?.inputItems as? [NSExtensionItem] ?? []
        for provider in items.flatMap({ $0.attachments ?? [] }) {
            if provider.canLoadObject(ofClass: URL.self), let url = await sharedURL(provider),
               let link = VideoLink(url.absoluteString) {
                model.link = link
                return
            }
            if provider.canLoadObject(ofClass: NSString.self),
               let text = await sharedText(provider), let link = VideoLink.sharedText(text) {
                model.link = link
                return
            }
        }
        for item in items {
            if let text = item.attributedContentText?.string, let link = VideoLink.sharedText(text) {
                model.link = link
                return
            }
        }
        model.error = "Choose a YouTube video, Short or live stream to save."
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

    private func save() {
        guard let account = model.account, let link = model.link, !model.delivered else { return }
        model.delivered = true
        Task {
            do {
                try await ShareInbox.shared().append(link, title: model.title, to: account)
                extensionContext?.completeRequest(returningItems: nil)
            } catch {
                model.error = error.localizedDescription
            }
        }
    }
}

private struct ShareForm: View {
    @Bindable var model: ShareViewController.Model
    let save: () -> Void
    let close: () -> Void

    var body: some View {
        NavigationStack {
            Form {
                if let error = model.error {
                    Text(error).foregroundStyle(.secondary)
                } else if let link = model.link, let account = model.account {
                    Section {
                        Label("Save to @\(account.name)", systemImage: "person.crop.circle")
                        Text(link.url.absoluteString).font(.footnote).foregroundStyle(.secondary)
                        TextField("Title (optional)", text: $model.title)
                    } footer: {
                        Text("The video will be added when you next open Watchlater. No summary credits will be used.")
                    }
                } else {
                    ProgressView("Reading shared link…")
                }
            }
            .navigationTitle("Watchlater").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel", action: close) }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save", action: save)
                        .disabled(model.link == nil || model.error != nil || model.delivered)
                }
            }
        }.tint(.orange)
    }
}
