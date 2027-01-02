import Foundation
import Testing
@testable import WatchlaterCore

private let username = Account(id: "one", name: "test")
private let another = Account(id: "two", name: "test")
private let sample = VideoLink(id: "aB09_dE-fGH")!

@Test func canonicalSharing() {
    for value in ["https://youtu.be/aB09_dE-fGH?si=secret",
                  "https://www.youtube.com/watch?v=aB09_dE-fGH&list=stuff&t=15",
                  "https://www.youtube-nocookie.com/embed/aB09_dE-fGH",
                  "https://m.youtube.com/shorts/aB09_dE-fGH", "https://youtube.com/live/aB09_dE-fGH"] {
        #expect(VideoLink(value) == sample)
        #expect(VideoLink.sharedText("Title\n\n\(value) more") == sample)
        #expect(VideoLink(value)?.url.absoluteString == "https://www.youtube.com/watch?v=aB09_dE-fGH")
    }
    for value in ["javascript:alert(1)", "file:///watch?v=aB09_dE-fGH",
                  "https://www.youtube.com.example.org/watch?v=aB09_dE-fGH",
                  "https://user@youtube.com/watch?v=aB09_dE-fGH", "https://youtu.be:444/aB09_dE-fGH",
                  "https://youtu.be/aB09_dE-fGH/other", "https://youtube.com/watch?v=<abc>",
                  "https://youtu.be/short", "https://example.com/?v=aB09_dE-fGH"] {
        #expect(VideoLink(value) == nil)
    }
}

@Test func originAndDownloadBoundaries() {
    let base = WatchlaterHost.base
    #expect(WatchlaterHost.permits(base))
    #expect(WatchlaterHost.permits(base.appendingPathComponent("summaries.html")))
    #expect(!WatchlaterHost.permits(base.appendingPathComponent("v1/export")))
    for file in ["watchlater.mjs", "watchlater-mcp.mjs", "openapi.json"] {
        #expect(WatchlaterHost.permitsDownload(base.appendingPathComponent(file)))
    }
    #expect(!WatchlaterHost.permitsDownload(base.appendingPathComponent("app.mjs")))
    #expect(!WatchlaterHost.permitsDownload(URL(string: "blob:https://untrusted.example/export")!))
    #expect(!WatchlaterHost.permits(URL(string: "http://\(WatchlaterHost.name)/")))
    #expect(!WatchlaterHost.permits(URL(string: "https://\(WatchlaterHost.name).other.example/")))
    #expect(!WatchlaterHost.permits(URL(string: "https://\(WatchlaterHost.name):8080/")))
    #expect(!WatchlaterHost.permits(URL(string: "https://user@\(WatchlaterHost.name)/")))
    for name in ["Watchlater-2026.mvsbackup", "My highlights.md", "Archive.zip", "abcdefghijk.vtt"] {
        #expect(WatchlaterHost.downloadName(name) == name)
    }
    for name in ["../credentials.md", ".md", "a/b.json", "a\\b.md", "file.txt.app", "file.html", "a\n.md"] {
        #expect(WatchlaterHost.downloadName(name) == nil)
    }
}

private struct TestStore: InboxStore {
    var entries: [String: Data] = [:]
    func read(_ key: String?) -> [String: Data] {
        entries.filter { key == nil || $0.key == key }
    }
    mutating func put(_ key: String, _ value: Data) { entries[key] = value }
    mutating func remove(_ key: String) { entries[key] = nil }
}

@Test func safariReceivesOnlyPlaybackPreferencesAndQueuesOnlyCanonicalLinks() async throws {
    let inbox = ShareInbox(store: TestStore())
    await #expect(throws: ShareInbox.Issue.self) { try await inbox.safari(["action": "destination"]) }
    try await inbox.select(username)
    let user = try await inbox.safari(["action": "destination"])
    #expect(user == ["id": username.id, "name": username.name])
    let untrusted = Data(#"{"readerToken":"secret","adjustmentStep":0.25,"hoverPreviewEnabled":true}"#.utf8)
    try await inbox.update(JSONDecoder().decode(SafariPreferences.self, from: untrusted), for: username)
    let preferences = try await inbox.safari(["action": "preferences", "account": username.id])
    let json = try #require(preferences["preferences"])
    #expect(!json.contains("secret"))
    #expect(json.contains("0.25"))
    let invalid = try await inbox.safari(["action": "save", "account": username.id, "video": "not a video"])
    #expect(invalid["error"] != nil)
    let save = ["action": "save", "account": username.id, "video": sample.id, "title": "Ignore me"]
    let receipt = try await inbox.safari(save)
    #expect(receipt["saved"] == sample.id)
    let links = try await inbox.entries(for: username)
    #expect(links.count == 1 && links.first?.url == sample.url && links.first?.title == "")
    try await inbox.select(another)
    await #expect(throws: ShareInbox.Issue.self) { try await inbox.safari(save) }
    await #expect(throws: ShareInbox.Issue.self) { try await inbox.preferences(for: another) }
    #expect(try await inbox.entries(for: another).isEmpty)
}

@Test func accountScopedShareQueue() async throws {
    let inbox = ShareInbox(store: TestStore())
    #expect(try await inbox.destination() == nil)
    await #expect(throws: ShareInbox.Issue.self) { try await inbox.append(sample, title: "other", to: another) }
    try await inbox.select(username)
    try await withThrowingTaskGroup(of: Void.self) { group in
        for i in 0..<12 { group.addTask { try await inbox.append(sample, title: "  Snow \(i)   ", to: username) } }
        try await group.waitForAll()
    }
    let items = try await inbox.entries(for: username)
    #expect(items.count == 12)
    #expect(Set(items.map(\.id)).count == 12)
    #expect(items.allSatisfy { $0.title.hasPrefix("Snow") && $0.url == sample.url })
    try await inbox.remove(items[0])
    #expect(try await inbox.entries(for: username).count == 11)
    try await inbox.select(another)
    #expect(try await inbox.entries(for: another).isEmpty)
    await #expect(throws: ShareInbox.Issue.self) { try await inbox.append(sample, title: "", to: username) }
    try await inbox.select(nil)
    #expect(try await inbox.destination() == nil)
    #expect(try await inbox.entries(for: username).count == 11)
    try await inbox.select(nil, discardPending: true)
    #expect(try await inbox.entries(for: username).isEmpty)
}

private func video(_ id: String, category: String = "Science", lists: [String] = [], queue: Int = 0,
                   archived: Bool = false, watching: Bool = false, played: Double = 0) -> Video {
    Video(id: id, savedAt: 12, title: "Météo & Mountains", author: "Harri", category: category,
          duration: 125, resume: 42, played: played, watched: false, watching: watching, archived: archived,
          notes: true, chat: false, reviewed: false, summary: false, rating: "", lists: lists, status: "saved",
          queue: queue, playing: false)
}

@Test func queueFiltersIntersectAfterVisibilityAndKeepPlaybackOrder() {
    let hidden = VideoList(id: "hidden", name: "Later", hidden: true)
    let a = video("abcdefghijk", category: "design", lists: ["read"], queue: 1, watching: true)
    let b = video("1234567890_", category: "travel", lists: ["shortlist",hidden.id], queue: 2, watching: true)
    let c = video("-----------", category: "", lists: ["shortlist"], queue: 3, watching: true, played: 5)
    let library = Library(lists: [hidden], items: [c,b,a])
    var filter = QueueFilter(categories: ["design","travel"], lists: ["shortlist"])
    #expect(library.queue.first(where: filter.matches) == b)
    #expect(library.selection(.watching).filter(filter.matches).isEmpty)
    #expect(library.selection(.watching, includeHidden: true).filter(filter.matches) == [b])
    filter.lists.insert("read")
    #expect(library.queue.filter(filter.matches) == [a,b])
    filter.categories.remove("travel")
    #expect(library.queue.filter(filter.matches) == [a])
    filter.categories = [""]
    #expect(library.queue.filter(filter.matches) == [c])
    filter = QueueFilter()
    #expect(library.queue.filter(filter.matches) == [a,b,c])
}

@Test func nativeLibraryPreservesExplicitQueueAndHiddenListSemantics() {
    let privateList = VideoList(id: "signed", name: "Courses", hidden: true)
    let hidden = video("abcdefghijk", lists: [privateList.id], queue: 2)
    let normal = video("1234567890_", queue: 1, watching: true, played: 120)
    let latest = video("-----------", watching: true, played: 456)
    let archived = video("ABCDEFGHIJK", archived: true)
    let library = Library(lists: [privateList], items: [normal, archived, hidden, latest])
    #expect(library.queue == [normal, hidden])
    #expect(library.selection(.watching) == [latest, normal])
    #expect(library.selection(.archive) == [archived])
    #expect(library.selection(.notes, list: privateList.id) == [hidden])
    #expect(library.selection(query: "météo sci Harri") == [normal, latest])
    #expect(library.selection(query: "missing").isEmpty)
    let hits = Dictionary(uniqueKeysWithValues: [normal, hidden, archived].map { video in
        (video.reference, LibraryMatch(id: video.id, savedAt: video.savedAt, source: .notes, text: "missing", seconds: 0))
    })
    #expect(library.selection(query: "missing", scope: .notes, excerpts: hits) == [normal])
    #expect(library.selection(.archive, query: "missing", scope: .notes, excerpts: hits) == [archived])
    #expect(library.selection(query: "météo", scope: .notes).isEmpty)
    let old = VideoReference(id: normal.id, savedAt: normal.savedAt - 1)
    #expect(library.selection(query: "missing", excerpts: [old: hits[normal.reference]!]).isEmpty)
    #expect(library.find(VideoReference(id: hidden.id, savedAt: 13)) == nil)
    #expect(Video.clock(7_258) == "2:00:58")
    #expect(Video.clock(-2) == "0:00")
}

@Test func quickSaveKeepsOriginalTimeAcrossFailuresAndNeverCrossesAccounts() async throws {
    let inbox = ShareInbox(store: TestStore())
    try await inbox.select(username)
    let date = Date(timeIntervalSince1970: 1_750_000_001)
    let grant = ShareGrant(token: String(repeating: "a", count: 64), key: Data(repeating: 5, count: 32))
    try await inbox.authorize(grant, for: username)
    let local = try await inbox.save(sample, to: username, created: date) { request in
        #expect(request.account == username.id && request.token == grant.token)
        #expect(request.box.count == 53)
        throw URLError(.notConnectedToInternet)
    }
    #expect(local == .local)
    let sent = try await inbox.save(sample, to: username) { _ in }
    #expect(sent == .sent)
    let entries = try await inbox.entries(for: username)
    #expect(entries.map(\.created) == [date])
    try await inbox.select(another)
    await #expect(throws: ShareInbox.Issue.self) { try await inbox.authorize(grant, for: username) }
    let missing = try await inbox.save(sample, to: another) { _ in Issue.record("Used the wrong account's grant") }
    #expect(missing == .local)
}
