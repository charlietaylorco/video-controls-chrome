import SafariServices
import SwiftUI

struct YouTubeDestination: Identifiable {
    let id = UUID()
    let url: URL
    static let preference = "watchlater.useYouTubeSite"
    static var history: Self { Self(url: URL(string: "https://www.youtube.com/feed/history")!) }
    init(url: URL) { self.url = url }
    init(link: VideoLink, seconds: Int) {
        url = link.url.appending(queryItems: [URLQueryItem(name:"t",value:"\(max(0, seconds))s")])
    }
}

// The system browser owns Google sign-in and YouTube's first-party session.
// Watchlater cannot observe the account, cookies or the time watched there.
struct YouTubeBrowser: UIViewControllerRepresentable {
    let destination: YouTubeDestination
    @Environment(\.dismiss) private var dismiss

    @MainActor final class Coordinator: NSObject, @preconcurrency SFSafariViewControllerDelegate {
        let close: DismissAction
        init(close: DismissAction) { self.close = close }
        func safariViewControllerDidFinish(_ controller: SFSafariViewController) { close() }
    }
    func makeCoordinator() -> Coordinator { Coordinator(close:dismiss) }
    func makeUIViewController(context: Context) -> SFSafariViewController {
        let view = SFSafariViewController(url: destination.url)
        view.delegate = context.coordinator
        view.dismissButtonStyle = .done
        return view
    }
    func updateUIViewController(_ view: SFSafariViewController, context: Context) {}
}

struct YouTubeSettings: View {
    @Environment(Session.self) private var session
    @AppStorage(YouTubeDestination.preference) private var useYouTube = false
    var body: some View {
        LibraryForm {
            #if !targetEnvironment(macCatalyst)
            Section {
                Label("YouTube Picture in Picture", systemImage: "pip")
                Text("In the Watchlater player, choose … → Watch with YouTube PiP. Sign in and play in YouTube or your browser. Start Picture in Picture if available, then switch back to use Summary or Notes.")
                    .font(.subheadline).foregroundStyle(.secondary)
            } header: { Text("Watch with notes") } footer: {
                Text("Turn on YouTube watch history in the app or browser you use. Safari inside Watchlater and the inline player have separate sessions.")
            }
            #endif
            Section {
                Button("Sign in or view YouTube history", systemImage:"person.crop.circle") { session.youtube = .history }
            } footer: {
                Text("Sign in on YouTube and turn on watch history. Tap Done to return. Your Google account stays in the system browser, separate from Watchlater.")
            }
            Section {
                Toggle("Play on YouTube by default", isOn:$useYouTube)
            } footer: {
                Text("Opens videos in the same Safari window for YouTube history. Use Watch in Watchlater from a video’s menu for the inline player or the Picture in Picture option.")
            }
        }.navigationTitle("YouTube").navigationBarTitleDisplayMode(.inline)
    }
}
