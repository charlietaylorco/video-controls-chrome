import AppIntents
import Observation

@MainActor @Observable
final class Launchpad {
    struct Request: Identifiable {
        enum Action { case add(String), search(String), queue }
        let action: Action
        let id = UUID()
    }

    static let shared = Launchpad()
    var request: Request?
}

struct AddVideoIntent: AppIntent {
    static let title: LocalizedStringResource = "Add a video"
    static let description = IntentDescription("Open a YouTube link in Watchlater to review and save it.")
    static var openAppWhenRun: Bool { true }
    @available(iOS 26.0, *)
    static var supportedModes: IntentModes { .foreground(.immediate) }

    @Parameter(title: "Video URL") var url: URL?

    @MainActor func perform() async throws -> some IntentResult {
        Launchpad.shared.request = .init(action: .add(url?.absoluteString ?? ""))
        return .result()
    }
}

struct QueueIntent: AppIntent {
    static let title: LocalizedStringResource = "Show my queue"
    static let description = IntentDescription("See what’s next and continue watching.")
    static var openAppWhenRun: Bool { true }
    @available(iOS 26.0, *)
    static var supportedModes: IntentModes { .foreground(.immediate) }

    @MainActor func perform() async throws -> some IntentResult {
        Launchpad.shared.request = .init(action: .queue)
        return .result()
    }
}

struct SearchLibraryIntent: AppIntent {
    static let title: LocalizedStringResource = "Search videos"
    static let description = IntentDescription("Find a video by title, category or channel.")
    static var openAppWhenRun: Bool { true }
    @available(iOS 26.0, *)
    static var supportedModes: IntentModes { .foreground(.immediate) }

    @Parameter(title: "Search") var query: String

    @MainActor func perform() async throws -> some IntentResult {
        Launchpad.shared.request = .init(action: .search(query))
        return .result()
    }
}

struct WatchlaterShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(intent: AddVideoIntent(), phrases: ["Add a video to \(.applicationName)"],
                    shortTitle: "Add video", systemImageName: "plus.rectangle.on.rectangle")
        AppShortcut(intent: QueueIntent(), phrases: ["Show my \(.applicationName) queue"],
                    shortTitle: "Show queue", systemImageName: "list.bullet.rectangle")
        AppShortcut(intent: SearchLibraryIntent(), phrases: ["Search my \(.applicationName) library"],
                    shortTitle: "Search library", systemImageName: "magnifyingglass")
    }
}
