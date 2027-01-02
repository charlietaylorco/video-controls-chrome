import SwiftUI
import WebKit

struct WatchlaterIssue: LocalizedError, Identifiable {
    let id = UUID()
    let message: String
    var errorDescription: String? { message }
    init(_ message: String) { self.message = message }
}

struct ExportFile: Identifiable {
    let id = UUID()
    let url: URL
}

struct Confirmation: Identifiable {
    let id = UUID()
    let message: String
    let answer: (Bool) -> Void
}

struct VideoDetails: Decodable {
    let text: String
    let revision: String
    let summary: String
    let summaryTimes: [Int?]?
    let noteTimes: [Int]?
}

struct Receipt: Decodable {
    let ok: Bool
    let message: String?
    let revision: String?
    let exists: Bool?
    let id: String?
}

struct WebEvent: Decodable {
    let v: Int
    let event: String
    let id: String?
    let name: String?
    let screen: String?
    let phase: String?
    let inbox: Int?
    let message: String?
}

enum SectionTab: Hashable { case library, queue, lists, more }
enum Workspace: String, CaseIterable {
    case summaries = "Summaries"
    case watch = "Recent saves"
    case feed = "YT Lists"
    case options = "Settings"

    var path: String {
        switch self {
        case .summaries: "summaries"
        case .watch: "watch"
        case .feed: "feed"
        case .options: "options"
        }
    }
}

enum Composer: Identifiable {
    case video(String)
    var id: String { "video" }
}

@MainActor @Observable
final class Session: NSObject {
    enum State: Equatable { case opening, login, ready, failed(String) }
    private(set) var state = State.opening
    private(set) var account: Account?
    private(set) var library = Library.empty
    private(set) var phase = "syncing"
    private(set) var requestCount = 0
    private(set) var searchRevision = 0
    private(set) var workspace = Workspace.summaries
    private(set) var toolTitle: String?
    private(set) var showingWeb = false
    private(set) var loading = false
    private(set) var importing: Double?
    private(set) var toast: String?
    var preferences = DisplayPreferences()
    var queueTab = QueueTab.upNext
    var compactLibrary: Bool {
        didSet {
            if !isolated { UserDefaults.standard.set(compactLibrary, forKey: "watchlater.compactLibrary") }
        }
    }
    var selection = SectionTab.library
    var search = ""
    var searchPresented = false
    var libraryPath: [VideoReference] = []
    var activePlayer: VideoPlayer? {
        willSet {
            if activePlayer !== newValue { activePlayer?.stop() }
        }
    }

    // A second page can read its own notes and transcript without mounting
    // another WebKit surface or changing the current playback session.
    var previewPlayer: VideoPlayer? {
        didSet { if previewPlayer !== oldValue { previewHasDraft = false } }
    }
    var previewHasDraft = false

    func playPreview(at seconds: Int? = nil) {
        guard let previewPlayer else { return }
        previewPlayer.preparePlayback(at: seconds)
        activePlayer = previewPlayer
        self.previewPlayer = nil
    }

    func expandPlayer() {
        guard let player = activePlayer, player.minimized else { return }
        guard !previewHasDraft else {
            notify("Save or discard your Scratchpad changes first.")
            return
        }
        selection = .library
        libraryPath = [player.reference]
    }

    var composer: Composer?
    var problem: WatchlaterIssue?
    var export: ExportFile? {
        didSet {
            // Dismissal can happen before the share sheet's onAppear.
            if let oldValue, oldValue.id != export?.id { discard(oldValue.url) }
        }
    }
    var confirm: Confirmation?
    var files = false
    var youtube: YouTubeDestination?

    @ObservationIgnored private(set) lazy var web = makeWebView()
    let isolated: Bool
    private let inbox: ShareInbox?
    init(isolated: Bool = false) {
        self.isolated = isolated
        compactLibrary = !isolated && UserDefaults.standard.bool(forKey: "watchlater.compactLibrary")
        inbox = isolated ? nil : try? ShareInbox.shared()
        super.init()
    }
    @ObservationIgnored private(set) var generation = 0
    @ObservationIgnored private var requested: [String: Any]?
    @ObservationIgnored private var reloading = 0
    @ObservationIgnored private var deferredFile: URL?
    @ObservationIgnored private var processingShares = false
    @ObservationIgnored private var destinationTask: Task<Void, Never>?
    @ObservationIgnored private var publishedPlayback: SafariPreferences?
    @ObservationIgnored private var toastTask: Task<Void, Never>?
    @ObservationIgnored private var watchdog: Task<Void, Never>?
    @ObservationIgnored var downloads: [ObjectIdentifier: URL] = [:]

    var statusLabel: String {
        switch phase {
        case "synced": "Synced"
        case "pending": "Saved locally"
        case "offline": "Offline"
        case "conflict": "Review changes"
        case "full": "Storage full"
        case "uploading": "Restoring"
        case "syncing": "Syncing"
        default: "Sync paused"
        }
    }

    func boot() {
        guard web.url == nil, !web.isLoading else { return }
        retry()
    }

    func retry() {
        state = .opening
        requested = nil
        web.load(URLRequest(url: WatchlaterHost.base))
    }

    func navigationStarted() {
        loading = true
        generation += 1
        watchdog?.cancel()
        watchdog = Task { [weak self] in
            try? await Task.sleep(for: .seconds(85))
            guard !Task.isCancelled, let self, self.loading else { return }
            self.fail("Watchlater is taking too long to load. Check your connection and try again.")
        }
    }

    func fail(_ message: String) {
        loading = false
        activePlayer = nil
        previewPlayer = nil
        state = .failed(message)
        watchdog?.cancel()
    }

    func handle(_ event: WebEvent) {
        guard event.v == 1 else { return }
        if event.event == "toolClosed" {
            if showingWeb, toolTitle != nil, state == .ready, !loading { closeWeb() }
            return
        }
        if event.event == "failure" {
            fail(event.message ?? "Couldn’t load Watchlater.")
            return
        }
        if event.event == "login" {
            watchdog?.cancel()
            loading = false
            reset(discardPending: event.message == "signedOut")
            showingWeb = event.message == "locked"
            state = .login
            return
        }
        guard let id = event.id, let name = event.name, !id.isEmpty, !name.isEmpty,
              let screen = Workspace.allCases.first(where: { $0.path == event.screen }) else { return }
        let destination = Account(id: id, name: name)
        if event.event == "ready" {
            searchRevision += 1
            watchdog?.cancel()
            loading = false
            if account != nil && account != destination { reset() }
            if state == .login { showingWeb = false }
            workspace = screen
            account = destination
            selectDestination(destination)
            state = .ready
            phase = event.phase ?? "syncing"
            requestCount = event.inbox ?? 0
            let next = requested
            requested = nil
            if phase == "conflict" { showingWeb = true }
            Task { await self.enableSharing() }
            run {
                try await self.refresh()
                await self.reloadPreferences()
                if let next { try await self.perform("open", next) }
                await self.deliverInbox()
                if let url = self.deferredFile {
                    self.deferredFile = nil
                    self.receive(url)
                }
            }
        } else if account == destination && !loading {
            if event.event == "changed" {
                searchRevision += 1
                run { try await self.refresh() }
            } else if event.event == "status" {
                phase = event.phase ?? phase
                requestCount = event.inbox ?? requestCount
            }
        }
    }

    private func selectDestination(_ destination: Account?, discardPending: Bool = false) {
        guard let inbox else { return }
        // Account changes can arrive while the Keychain is busy. Apply them in order.
        let previous = destinationTask
        destinationTask = Task { [weak self] in
            await previous?.value
            do { try await inbox.select(destination, discardPending: discardPending) }
            catch { self?.notify("Shared links unavailable. Check again after unlocking.") }
        }
    }

    private func reset(discardPending: Bool = false) {
        selectDestination(nil, discardPending: discardPending)
        generation += 1
        requested = nil
        showingWeb = false
        toolTitle = nil
        activePlayer = nil
        previewPlayer = nil
        library = .empty
        publishedPlayback = nil
        preferences = DisplayPreferences()
        account = nil
        requestCount = 0
        selection = .library
        queueTab = .upNext
        search = ""
        searchPresented = false
        libraryPath = []
        composer = nil
        youtube = nil
        toast = nil
        problem = nil
        export = nil
        for item in downloads.values { discard(item) }
        downloads.removeAll()
    }

    func foreground() {
        guard state == .ready, !loading else { return }
        run {
            await self.deliverInbox()
            try await self.refresh()
        }
    }

    func notify(_ text: String) {
        toast = text
        toastTask?.cancel()
        toastTask = Task { [weak self] in
            try? await Task.sleep(for: .seconds(3))
            if !Task.isCancelled { self?.toast = nil }
        }
    }

    func run(_ work: @escaping @MainActor () async throws -> Void) {
        Task {
            do { try await work() }
            catch is CancellationError { }
            catch { problem = WatchlaterIssue(error.localizedDescription) }
        }
    }

    private static let nativeCommands = Bundle.main.url(forResource: "NativeLibrary", withExtension: "js")
        .flatMap { try? String(contentsOf: $0, encoding: .utf8) }

    func native<T: Decodable>(_ op: String, _ fields: [String: Any] = [:], as: T.Type) async throws -> T {
        guard let script = Self.nativeCommands else { throw WatchlaterIssue("Library commands are unavailable.") }
        return try await invoke(op, fields, as: T.self, script: script)
    }

    private func invoke<T: Decodable>(_ op: String, _ fields: [String: Any], as: T.Type,
        script: String = "return JSON.stringify(await window.watchlaterIOS.dispatch(JSON.parse(payload)))") async throws -> T {
        guard state == .ready, let account, !loading, WatchlaterHost.permits(web.url)
        else { throw WatchlaterIssue("Wait for your library to open and try again.") }
        let current = generation
        var input = fields
        input["op"] = op
        input["v"] = 1
        input["account"] = account.id
        let payload = String(decoding: try JSONSerialization.data(withJSONObject: input), as: UTF8.self)
        // Pass values as WebKit arguments. The script itself is constant and
        // executes only in the first-party main frame.
        let json: String = try await withCheckedThrowingContinuation { continuation in
            web.callAsyncJavaScript(
                script,
                arguments: ["payload": payload], in: nil, in: .page
            ) { result in
                guard self.generation == current, self.account == account else {
                    continuation.resume(throwing: CancellationError())
                    return
                }
                switch result {
                case .success(let value):
                    if let string = value as? String { continuation.resume(returning: string) }
                    else { continuation.resume(throwing: WatchlaterIssue("Unexpected reply from Watchlater.")) }
                case .failure(let error): continuation.resume(throwing: error)
                }
            }
        }
        guard current == generation, self.account == account else { throw CancellationError() }
        let data = Data(json.utf8)
        let decoder = JSONDecoder()
        let reply = try decoder.decode(Receipt.self, from: data)
        guard reply.ok else { throw WatchlaterIssue(reply.message ?? "Couldn’t complete the action.") }
        return try decoder.decode(T.self, from: data)
    }

    @discardableResult
    func perform(_ op: String, _ fields: [String: Any] = [:]) async throws -> Receipt {
        try await invoke(op, fields, as: Receipt.self)
    }

    func refresh(sync: Bool = false) async throws {
        reloading += 1
        let serial = reloading
        let snapshot = try await invoke(sync ? "sync" : "library", [:], as: Library.self)
        guard serial == reloading else { return }
        library = snapshot
        if let activePlayer, snapshot.find(activePlayer.reference) == nil { self.activePlayer = nil }
        if let inbox, let account, let playback = snapshot.playback, publishedPlayback != playback {
            await destinationTask?.value
            guard self.account == account && serial == reloading else { return }
            do {
                try await inbox.update(playback, for: account)
                if self.account == account { publishedPlayback = playback }
            } catch {
                // Leave the last confirmed settings unchanged so the next
                // foreground refresh retries after the Keychain is unlocked.
            }
        }
    }

    func details(_ video: Video) async throws -> VideoDetails {
        try await invoke("details", video.fields, as: VideoDetails.self)
    }

    func searchLibrary(_ query: String, in scope: SearchScope) async throws -> [VideoReference: LibraryMatch] {
        struct Response: Decodable { let matches: [LibraryMatch] }
        guard query.utf16.count <= 300, query.split(whereSeparator: \.isWhitespace).count <= 24 else {
            throw WatchlaterIssue("Search for up to 24 words and 300 characters.")
        }
        let result = try await invoke("search", ["query": query, "source": scope.rawValue], as: Response.self)
        return Dictionary(result.matches.map { ($0.reference, $0) }, uniquingKeysWith: { first, _ in first })
    }

    func captions(_ video: Video, matching query: String, start: Int) async throws -> TranscriptPage {
        var fields = video.fields
        fields["query"] = query
        fields["start"] = start
        return try await invoke("transcript", fields, as: TranscriptPage.self)
    }

    func reorderQueue(_ order: QueueOrder) async throws {
        guard order.changed else { return }
        do {
            _ = try await native("reorderQueue", [
                "expected": order.original.map(\.fields), "order": order.rows.map(\.id)
            ], as: Receipt.self)
        } catch {
            try? await refresh()
            throw error
        }
        try await refresh()
    }

    func modify(_ video: Video, _ op: String, _ fields: [String: Any]) {
        run {
            try await self.perform(op, video.fields.merging(fields) { old, _ in old })
            try await self.refresh()
        }
    }

    func display(_ screen: Workspace? = nil, _ action: String? = nil, video: Video? = nil, seconds: Int? = nil) {
        guard state == .ready, !loading else { return }
        toolTitle = action.flatMap { ["account":"Account", "agents":"Agents & API", "inbox":"Requests",
            "connections":"Connections", "export":"Export", "reader":"Reader", "backup":"Backup",
            "captions":"Transcript","resolve":"Sync","lists":"List rules"][$0] }
        showingWeb = true
        var fields = video?.fields ?? [:]
        fields["action"] = action
        if let seconds { fields["seconds"] = seconds }
        if let screen, workspace != screen {
            requested = action == nil ? nil : fields
            web.load(URLRequest(url: WatchlaterHost.base.appendingPathComponent(screen.path + ".html")))
        } else if action != nil {
            let command = fields
            run { try await self.perform("open", command) }
        }
    }

    func showLoginTools() {
        showingWeb = true
        web.evaluateJavaScript("document.getElementById('wl-recover')?.click()")
    }

    func dismissTool() {
        // Respect the web form's cancel guard while an operation is busy.
        guard !loading else { return }
        let current = generation
        web.evaluateJavaScript("""
        (() => {
          const dialog = Array.from(document.querySelectorAll('dialog[open]')).at(-1);
          if (dialog?.matches('.wl-dialog') && dialog.dispatchEvent(new Event('cancel', {cancelable:true}))) {
            dialog.close();
          }
          return !document.querySelector('dialog.wl-dialog[open]');
        })()
        """) { [weak self] result, error in
            guard let self, self.showingWeb, self.generation == current else { return }
            if error != nil || result as? Bool == true { self.closeWeb() }
        }
    }

    func closeWeb() {
        toolTitle = nil
        showingWeb = false
        if !loading {
            run {
                try await self.perform("hide")
                await self.reloadPreferences()
                try await self.refresh()
            }
        }
    }

    private func enableSharing() async {
        guard let inbox, let account else { return }
        await destinationTask?.value
        do {
            let grant = try await native("shareGrant", as: ShareGrant.self)
            try await inbox.authorize(grant, for: account)
        } catch {
            // An offline start must leave a working device grant in place.
            if self.account == account { notify("Couldn’t refresh background sharing. Open Watchlater online to retry.") }
        }
    }

    private func deliverInbox() async {
        guard let inbox, let account, !processingShares else { return }
        processingShares = true
        defer { processingShares = false }
        do {
            await destinationTask?.value
            let pending = try await inbox.entries(for: account)
            for entry in pending {
                guard self.account == account && !loading else { return }
                try await perform("save", ["url": entry.url.absoluteString, "title": entry.title,
                    "sharedAt": Int64(entry.created.timeIntervalSince1970 * 1000)])
                try await inbox.remove(entry)
            }
            if !pending.isEmpty {
                try await refresh()
                notify(pending.count == 1 ? "Shared video saved" : "\(pending.count) shared videos saved")
            }
        } catch is CancellationError { }
        catch { notify("Shared videos are waiting. Reopen Watchlater to retry.") }
    }

    func receive(_ url: URL) {
        guard url.isFileURL, url.pathExtension.lowercased() == "mvsbackup" else {
            problem = WatchlaterIssue("Choose an encrypted .mvsbackup file.")
            return
        }
        guard state == .ready && !loading else { deferredFile = url; return }
        guard importing == nil else { return }
        importing = 0
        run {
            let access = url.startAccessingSecurityScopedResource()
            defer {
                self.importing = nil
                if access { url.stopAccessingSecurityScopedResource() }
            }
            let source = try FileHandle(forReadingFrom: url)
            defer { try? source.close() }
            let size = try source.seekToEnd()
            try source.seek(toOffset: 0)
            guard size > 0, size <= 192 * 1_048_576 else {
                throw WatchlaterIssue("Choose a non-empty backup up to 192 MB.")
            }
            try await self.perform("import", ["action": "start", "size": size, "name": url.lastPathComponent])
            do {
                var total = 0, part = 0
                while let bytes = try source.read(upToCount: 192 * 1024), !bytes.isEmpty {
                    try await self.perform("import", ["action": "append", "part": part, "data": bytes.base64EncodedString()])
                    total += bytes.count
                    part += 1
                    self.importing = Double(total) / Double(size)
                }
                self.showingWeb = true
                try await self.perform("import", ["action": "finish"])
            } catch {
                _ = try? await self.perform("import", ["action": "cancel"])
                throw error
            }
        }
    }
}

extension Video {
    var fields: [String: Any] { ["id": id, "savedAt": savedAt] }
}
