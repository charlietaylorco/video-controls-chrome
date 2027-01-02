import XCTest
import SwiftUI
import WebKit
@testable import Watchlater

/// This integration test exercises the deployment with one synthetic account.
/// The temporary WebKit store cannot access a personal profile or share queue.
final class WatchlaterTests: XCTestCase {
    @MainActor
    func testExportCleanupBeforeSheetPresentation() throws {
        let session = Session(isolated: true)
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent("WatchlaterExports")
            .appendingPathComponent(UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: folder) }
        let file = folder.appendingPathComponent("example.md")
        try Data("Temporary test file".utf8).write(to: file)
        session.export = ExportFile(url: file)
        session.export = nil
        XCTAssertFalse(FileManager.default.fileExists(atPath: file.path))
    }

    @MainActor
    func testYouTubeHistoryAndResume() throws {
        let video = try XCTUnwrap(VideoLink(id: "M7lc1UVf-VE"))
        let history = YouTubeDestination.history.url
        XCTAssertEqual(history.absoluteString, "https://www.youtube.com/feed/history")
        let watch = YouTubeDestination(link: video, seconds: 35).url
        XCTAssertEqual(watch.host, history.host)
        XCTAssertEqual(watch.absoluteString, "https://www.youtube.com/watch?v=M7lc1UVf-VE&t=35s")
    }

    @MainActor
    func testTrailingTimestamps() {
        func line(_ value: String, _ time: Int?) -> String {
            String(TimedText.inline(value, seconds: time, accent: .blue, summary: true).characters)
                .replacingOccurrences(of: "\u{2009}", with: "")
        }
        XCTAssertEqual(line("Start **here**.", 0), "Start here. 0:00")
        XCTAssertEqual(line("An hour later", 3723), "An hour later 1:02:03")
        XCTAssertEqual(line("Heading", nil), "Heading")
        XCTAssertEqual(line("No cue", -1), "No cue")
        XCTAssertEqual(line("See [example](https://example.org)", 12), "See [example](https://example.org) 0:12")
    }

    @MainActor
    func testCaptionFlowPreservesCueTimesAcrossPages() throws {
        let lines: [TranscriptPage.Line] = [
            .init(id: 0, text: "Introduction", time: nil),
            .init(id: 1, text: "Two fragments", time: 0),
            .init(id: 2, text: "become one passage.", time: 7),
            .init(id: 3, text: "Next passage.", time: 20)
        ]
        var passages = [CaptionPassage]()
        CaptionPassage.append(Array(lines.prefix(2)), to: &passages, searching: false)
        CaptionPassage.append(Array(lines.suffix(2)), to: &passages, searching: false)
        XCTAssertEqual(passages.map(\.text), ["Introduction", "Two fragments become one passage.", "Next passage."])
        XCTAssertEqual(passages.map(\.start), [nil, 0, 20])
        let link = try XCTUnwrap(VideoLink(id: "M7lc1UVf-VE"))
        let paragraph = passages[1].inline(link: link)
        XCTAssertEqual(String(paragraph.characters), "Two fragments become one passage.")
        let times = paragraph.runs.compactMap(\.link).compactMap { passages[1].time(for: $0, link: link) }
        XCTAssertEqual(times, [0, 7])
        let live = passages[1].inline(link: link, position: 7.1, next: 20)
        XCTAssertEqual(String(live.characters), passages[1].text)
        let liveTimes = live.runs.compactMap(\.link).compactMap { passages[1].time(for: $0, link: link) }
        XCTAssertEqual(liveTimes, [0, 7, 7])
        XCTAssertNil(passages[1].time(for: link.url, link: link))
        var matches = [CaptionPassage]()
        CaptionPassage.append(lines, to: &matches, searching: true)
        XCTAssertEqual(matches.map(\.text), lines.map(\.text))
        var long = [CaptionPassage]()
        CaptionPassage.append([.init(id: 0, text: String(repeating: "a", count: 380), time: 0),
                               .init(id: 1, text: "More", time: 1)], to: &long, searching: false)
        XCTAssertEqual(long.count, 2)
    }

    @MainActor
    func testSentenceBreaksPreserveWordsAndSeekTargets() throws {
        let lines: [TranscriptPage.Line] = [
            .init(id: 0, text: "We walked the whole way with", time: 0),
            .init(id: 1, text: "Dr.", time: 18),
            .init(id: 2, text: "Smith and decided", time: 20),
            .init(id: 3, text: "to wait. Then we", time: 22),
            .init(id: 4, text: "went home.", time: 25)
        ]
        var passages = [CaptionPassage]()
        CaptionPassage.append(Array(lines.prefix(4)), to: &passages, searching: false)
        CaptionPassage.append(Array(lines.suffix(1)), to: &passages, searching: false)
        XCTAssertEqual(passages.map(\.text), ["We walked the whole way with Dr. Smith and decided to wait.",
                                             "Then we went home."])
        guard passages.count == 2 else { return }
        XCTAssertEqual(passages.map(\.start), [0, 22])
        let link = try XCTUnwrap(VideoLink(id: "M7lc1UVf-VE"))
        let before = passages[0].inline(link: link, position: 22.1, next: passages[1].start)
        let after = passages[1].inline(link: link, position: 22.1)
        XCTAssertEqual(String(before.characters) + " " + String(after.characters), lines.map(\.text).joined(separator: " "))
        XCTAssertEqual(before.runs.compactMap(\.link).last, after.runs.compactMap(\.link).first)
        XCTAssertEqual(before.runs.last?.foregroundColor, Color.secondary)
        XCTAssertEqual(after.runs.first?.foregroundColor, Color.secondary)
        XCTAssertEqual(passages[1].inline(link: link, position: 23.3).runs.first?.foregroundColor, Color.primary)
    }

    func testParagraphsWaitForSentenceOrPause() {
        let long = String(repeating: "word ", count: 57) + "until"
        var passages = [CaptionPassage]()
        CaptionPassage.append([
            .init(id: 0, text: long, time: 0),
            .init(id: 1, text: "we finish.”", time: 21),
            .init(id: 2, text: "A new sentence", time: 23),
            .init(id: 3, text: "without punctuation", time: 41),
            .init(id: 4, text: "after a pause", time: 47)
        ], to: &passages, searching: false)
        XCTAssertEqual(passages.map(\.text), [long + " we finish.”", "A new sentence without punctuation", "after a pause"])
    }

    func testFollowingCaptionsAndEstimatedWords() {
        let text = "One two three four"
        func spoken(_ position: Double) -> String {
            let end = CaptionPassage.spokenEnd(in: text, start: 9, next: 11, position: position)
            return String(text[..<end]).trimmingCharacters(in: .whitespaces)
        }
        XCTAssertEqual(spoken(8.9), "")
        XCTAssertEqual(spoken(9), "One")
        XCTAssertEqual(spoken(10.1), "One two three")
        XCTAssertEqual(spoken(11), text)
        XCTAssertEqual(spoken(9.6), "One two")
        let lines = (0..<193).map { TranscriptPage.Line(id: $0, text: "Cue \($0).", time: 2 * $0 + 1) }
        var passages = [CaptionPassage]()
        for first in stride(from: 0, to: lines.count, by: 80) {
            CaptionPassage.append(Array(lines.dropFirst(first).prefix(80)), to: &passages, searching: false)
        }
        XCTAssertEqual(passages.flatMap(\.cues).map { String($0.text) }, lines.map(\.text))
        XCTAssertNil(passages.currentPassage(at: 0))
        XCTAssertEqual(passages.currentPassage(at: 321), 16)
        XCTAssertEqual(passages.currentPassage(at: 21), 1)
        XCTAssertEqual(passages.currentPassage(at: 400), 19)
    }

    func testSharedKeychainDelivery() async throws {
        let service = "co.charlietaylor.watchlater.test." + UUID().uuidString
        let app = try ShareInbox.shared(service: service)
        let share = try ShareInbox.shared(service: service)
        addTeardownBlock { try await app.select(nil, discardPending: true) }
        let person = Account(id: UUID().uuidString, name: "example")
        try await app.select(person)
        let destination = try await share.destination()
        XCTAssertEqual(destination, person)
        let link = try XCTUnwrap(VideoLink(id: "M7lc1UVf-VE"))
        try await share.append(link, title: "Player basics 🎬", to: person)
        let records = try await app.entries(for: person)
        XCTAssertEqual(records.map(\.title), ["Player basics 🎬"])
        XCTAssertEqual(records.first?.url, link.url)
        let safari = try ShareInbox.shared(service: service)
        try await app.update(SafariPreferences(adjustmentStep: 0.25), for: person)
        let preferences = try await safari.safari(["action": "preferences", "account": person.id])
        XCTAssertEqual(preferences["preferences"], #"{"adjustmentStep":0.25}"#)
        _ = try await safari.safari(["action": "save", "account": person.id, "video": link.id])
        let queued = try await app.entries(for: person)
        XCTAssertEqual(queued.count, 2)
        try await app.select(nil, discardPending: true)
        let remaining = try await share.entries(for: person)
        XCTAssertTrue(remaining.isEmpty)
    }

    @MainActor
    private func wait(_ description: String, _ predicate: () async throws -> Bool) async throws {
        let deadline = Date().addingTimeInterval(45)
        while Date() < deadline {
            do {
                if try await predicate() { return }
            } catch {
                print("Watchlater test failed while waiting for \(description) (\(type(of: error))).")
                throw error
            }
            try await Task.sleep(for: .milliseconds(120))
        }
        print("Watchlater test timed out waiting for \(description).")
        throw WatchlaterIssue("Timed out waiting for \(description).")
    }

    @MainActor
    private func script(_ page: WKWebView, _ body: String, fields: [String: Any] = [:]) async throws -> String {
        try await withCheckedThrowingContinuation { continuation in
            page.callAsyncJavaScript(body, arguments: fields, in: nil, in: .page) { result in
                switch result {
                case .success(let output): continuation.resume(returning: output as? String ?? "")
                case .failure(let error): continuation.resume(throwing: error)
                }
            }
        }
    }

    @MainActor
    private func capture(_ window: UIWindow, name: String) throws {
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        let renderer = UIGraphicsImageRenderer(bounds: window.bounds, format: format)
        let image = renderer.image { _ in window.drawHierarchy(in: window.bounds, afterScreenUpdates: true) }
        XCTAssertGreaterThan(image.size.width, 300)
        let attachment = XCTAttachment(image: image)
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    // A local firewall or offline provider can block the public YouTube
    // player. Only accept the recovery UI when an independent, cookie-free
    // request confirms the network failure. A broken embed still fails.
    private static func playerAPIUnreachable() async throws -> Bool {
        let url = try XCTUnwrap(URL(string: "https://www.youtube.com/iframe_api"))
        let client = URLSession(configuration: .ephemeral)
        defer { client.invalidateAndCancel() }
        do {
            let (_, response) = try await client.data(for: URLRequest(url: url, timeoutInterval: 10))
            return (response as? HTTPURLResponse)?.statusCode != 200
        } catch let error as URLError {
            return [.cannotConnectToHost, .cannotFindHost, .notConnectedToInternet,
                    .timedOut, .networkConnectionLost, .dnsLookupFailed].contains(error.code)
        }
    }

    @MainActor
    func testEncryptedQuickSave() async throws {
        let session = Session(isolated: true)
        let window = try display(session, compact: false)
        defer { window.isHidden = true }
        try await waitForLogin(session)
        let name = "ios_" + UUID().uuidString.prefix(18).lowercased()
        let password = "Test account " + UUID().uuidString
        let registration = try await script(session.web, """
          const {registration} = await import('/crypto.mjs')
          const {key, ...params} = await registration(name, password)
          return JSON.stringify(params)
        """, fields: ["name": name, "password": password])
        let fixture = try await TemporaryLibrary.create(Data(registration.utf8))
        addTeardownBlock { try await fixture.remove() }
        try await signIn(session, account: name, password: password)
        let account = try XCTUnwrap(session.account)
        let grant = try await session.native("shareGrant", as: ShareGrant.self)
        let inbox = try ShareInbox.shared(service: "co.charlietaylor.watchlater.test." + UUID().uuidString)
        addTeardownBlock { try await inbox.select(nil, discardPending: true) }
        try await inbox.select(account)
        try await inbox.authorize(grant, for: account)
        let link = try XCTUnwrap(VideoLink(id: "M7lc1UVf-VE"))
        let date = Date(timeIntervalSince1970: 1_750_000_001)
        let delivery = try await inbox.save(link, to: account, created: date)
        XCTAssertEqual(delivery, .sent)
        let pending = try await inbox.entries(for: account)
        XCTAssertTrue(pending.isEmpty)
        try await session.refresh(sync: true)
        try await wait("the encrypted share") { session.library.items.first?.id == link.id }
        XCTAssertEqual(session.library.items.first?.saved, date)
    }

    @MainActor
    func testAccountLibraryAndEdits() async throws {
        try await exerciseLibrary(compact: false)
    }

    #if targetEnvironment(macCatalyst)
    @MainActor
    func testCompactLibraryAndEdits() async throws {
        try await exerciseLibrary(compact: true)
    }
    #endif

    @MainActor
    private func exerciseLibrary(compact: Bool) async throws {
        XCTAssertEqual(ProcessInfo.processInfo.environment["WATCHLATER_TESTING"], "1")
        let session = Session(isolated: true)
        let window = try display(session, compact: compact)
        defer {
            window.isHidden = true
            if let file = session.export { session.discard(file.url) }
        }
        let page = session.web
        try await waitForLogin(session)
        try capture(window,name:"Sign in")
        let account = "ios_" + UUID().uuidString.prefix(18).lowercased()
        let password = "Test account " + UUID().uuidString
        let fields = ["account": account, "password": password]
        // Register outside the UI session so the test always has a separate
        // deletion path, even if the app fails while signing in.
        print("Watchlater test reached the account page.")
        let registration = try await script(page, """
          const {registration} = await import('/crypto.mjs')
          const {key, ...params} = await registration(account, password)
          return JSON.stringify(params)
        """, fields: fields)
        let fixture = try await TemporaryLibrary.create(Data(registration.utf8))
        addTeardownBlock { try await fixture.remove() }
        print("Watchlater test created an isolated account.")
        try await signIn(session, account: account, password: password)
        // Disable autoplay so we can mute the test video before starting it.
        _ = try await script(page, """
          await window.Watchlater.browser.storage.local.set({ summariesQueueAutoplay: false, adjustmentStep: 0.5 })
        """)
        let extra = (1...170).map { index in
            "\(Video.clock(Double(60 + index * 2))) Example number \(index) in a long transcript."
        }.joined(separator: "\n")
        let save = try await session.perform("save", ["url": "https://youtu.be/M7lc1UVf-VE",
            "title": "Exploring the YouTube player", "text": """
            0:12 Introduction to the player.
            0:15 Start by choosing a video
            0:18 and pressing play.
            0:22 Tap the screen to reveal the controls.
            0:35 Captions
            0:38 make it easier to follow along
            0:41 while you take notes.
            0:56 You can return to any part
            0:59 of this video later.
            \(extra)
            """])
        try await session.refresh(sync: true)
        let video = try XCTUnwrap(session.library.items.first)
        XCTAssertEqual(video.title, "Exploring the YouTube player")
        XCTAssertEqual(video.id, save.id)
        let details = try await session.details(video)
        var change = video.fields
        change["text"] = "☀ 0:35 Check the captions"
        change["revision"] = details.revision
        try await session.perform("notes", change)
        try await session.perform("queue", video.fields.merging(["action": "last"]) { old, _ in old })
        try await session.refresh(sync: true)
        let revised = try await session.details(video)
        XCTAssertEqual(revised.text, "☀ 0:35 Check the captions")
        XCTAssertEqual(revised.noteTimes, [35])
        let full = try await session.captions(video, matching: "", start: 0)
        var passages = [CaptionPassage]()
        CaptionPassage.append(full.lines, to: &passages, searching: false)
        XCTAssertEqual(Array(passages.prefix(3)).map(\.start), [12, 35, 56])
        XCTAssertEqual(full.count, 179)
        XCTAssertEqual(full.next, 80)
        XCTAssertEqual(passages[1].text, "Captions make it easier to follow along while you take notes.")
        let transcript = try await session.captions(video, matching: "caption", start: 0)
        XCTAssertEqual(transcript.lines.map(\.text), ["Captions"])
        XCTAssertEqual(transcript.lines.first?.time, 35)
        XCTAssertEqual(transcript.count, 1)
        XCTAssertNil(transcript.next)
        let captions = try await session.searchLibrary("introduction", in: .transcripts)
        XCTAssertEqual(captions[video.reference]?.seconds, 12)
        let notes = try await session.searchLibrary("check", in: .notes)
        XCTAssertEqual(notes[video.reference]?.seconds, 35)
        let across = try await session.searchLibrary("exploring introduction", in: .all)
        XCTAssertEqual(across[video.reference]?.text, captions[video.reference]?.text)
        XCTAssertEqual(session.library.queue.first?.id, video.id)
        XCTAssertEqual(session.library.playback?.adjustmentStep, 0.5)
        XCTAssertEqual(session.phase, "synced")
        _ = try await session.native("history",as:LibraryInsights.Result.self)
        _ = try await session.native("takeaways",as:Takeaways.Result.self)
        _ = try await session.native("manageList",["name":"Ice","hidden":false],as:Receipt.self)
        try await session.refresh()
        XCTAssertTrue(session.library.lists.contains { $0.name == "Ice" })
        try await Task.sleep(for: .milliseconds(500))
        try capture(window, name: "Library")
        try await captureSummary(session, video: video, window: window)
        session.compactLibrary = true
        try await Task.sleep(for: .milliseconds(400))
        try capture(window, name: "Compact library")
        session.compactLibrary = false
        func queryField(_ view: UIView) -> UITextField? {
            if view is WKWebView { return nil }
            if let field = view as? UITextField { return field }
            for child in view.subviews {
                if let field = queryField(child) { return field }
            }
            return nil
        }
        XCTAssertNil(queryField(window))
        session.searchPresented = true
        try await wait("focused library search") { queryField(window)?.isFirstResponder == true }
        session.search = "introduction"
        try await Task.sleep(for: .milliseconds(850))
        try capture(window, name: "Search captions")
        session.search = ""
        session.searchPresented = false
        try await wait("collapsed library search") { queryField(window) == nil }
        session.selection = .queue
        try await Task.sleep(for: .milliseconds(400))
        try capture(window, name: "Up next")
        XCTAssertEqual(session.queueTab, .upNext)
        XCTAssertEqual(session.queueTab.videos(in: session.library, includeHidden: false).map(\.id), [video.id])
        session.queueTab = .inProgress
        XCTAssertTrue(session.queueTab.videos(in: session.library, includeHidden: false).isEmpty)
        try await Task.sleep(for: .milliseconds(450))
        try capture(window, name: "In progress")
        session.selection = .lists
        try await Task.sleep(for: .milliseconds(450))
        try capture(window, name: "Lists")
        session.selection = .more
        try await Task.sleep(for: .milliseconds(450))
        try capture(window, name: "More")
        session.selection = .library
        await session.reloadPreferences()
        XCTAssertFalse(session.preferences.autoplay)
        session.libraryPath = [video.reference]
        try await wait("a native player and a loaded iframe") {
            if let issue = session.problem { throw issue }
            guard let player = session.activePlayer else { return false }
            return player.ready || player.failed
        }
        let player = try XCTUnwrap(session.activePlayer)
        let surface = try XCTUnwrap(player.surface)
        XCTAssertFalse(session.showingWeb)
        XCTAssertFalse(surface === page)
        XCTAssertEqual(player.reference,video.reference)
        XCTAssertFalse(player.playing)
        if player.failed {
            let blocked = try await Self.playerAPIUnreachable()
            XCTAssertTrue(blocked,"YouTube is reachable but the embedded player failed")
        } else {
            XCTAssertEqual(player.rate,1)
            XCTAssertFalse(player.rates.isEmpty)
            print("Watchlater test verified YouTube controls on the native player.")
            player.send("toggle-mute")
            player.seek(35)
            try await wait("the public YouTube video to play") { player.playing && player.seconds >= 36 }
            print("Watchlater test confirmed actual playback before opening Notes.")
            try await Task.sleep(for: .seconds(3))
            XCTAssertTrue(player.playing && player.seconds > 36)
            let before = player.seconds
            session.libraryPath.removeAll()
            try await wait("mini-player after Back") {
                player.minimized && player.miniFrame.width > 100 && surface.bounds.width < 200
            }
            try await wait("continued playback while browsing") { player.playing && player.seconds > before }
            XCTAssertTrue(session.activePlayer === player && player.surface === surface)
            session.searchPresented = true
            try await wait("search while watching") { queryField(window)?.isFirstResponder == true }
            if let field = queryField(window) {
                let searchFrame = field.convert(field.bounds, to: window)
                XCTAssertFalse(searchFrame.intersects(surface.convert(surface.bounds, to: window)))
            }
            session.searchPresented = false
            try await Task.sleep(for: .milliseconds(550))
            try capture(window, name: "Library mini-player")
            session.selection = .queue
            try await wait("playing on another tab") { player.seconds > before + 2 }
            XCTAssertTrue(player.minimized && player.surface === surface && surface.window === window)
            let frame = surface.convert(surface.bounds, to: window)
            XCTAssertTrue(window.bounds.contains(frame))
            try capture(window, name: "Queue mini-player")
            player.send("pause")
            try await wait("pause while browsing") { !player.playing && player.minimized }
            player.send("play")
            try await wait("resume while browsing") { player.playing && player.minimized }
            session.expandPlayer()
            try await wait("restore the same playing surface") {
                !player.minimized && player.playing && surface.bounds.width > 280
            }
            XCTAssertEqual(session.selection, .library)
            XCTAssertEqual(session.libraryPath, [video.reference])
            XCTAssertTrue(session.activePlayer === player && player.surface === surface)
        }
        func checkPlayer(_ name: String) async throws {
            try await Task.sleep(for: .milliseconds(550))
            XCTAssertTrue(session.activePlayer?.surface === surface)
            let bounds = surface.convert(surface.bounds,to:window)
            XCTAssertGreaterThan(bounds.height,120)
            XCTAssertGreaterThan(bounds.width,280)
            XCTAssertTrue(window.bounds.contains(bounds.insetBy(dx:2,dy:2)))
            let center = CGPoint(x:bounds.midX,y:bounds.midY)
            let hit = window.hitTest(center,with:nil)
            XCTAssertTrue(hit === surface || hit?.isDescendant(of:surface) == true || player.failed)
            try capture(window, name: name)
        }
        func scratchpad(in view: UIView) -> UITextView? {
            if view is WKWebView { return nil }
            if let editor = view as? UITextView, editor.isEditable { return editor }
            for child in view.subviews {
                if let editor = scratchpad(in: child) { return editor }
            }
            return nil
        }
        func transcriptScroll(in view: UIView) -> UIScrollView? {
            if view is WKWebView || view.isHidden || view.alpha == 0 { return nil }
            if let scroll = view as? UIScrollView,
               scroll.contentSize.height > scroll.bounds.height,
               scroll.convert(scroll.bounds, to: window).intersects(window.bounds) {
                return scroll
            }
            for child in view.subviews {
                if let scroll = transcriptScroll(in: child) { return scroll }
            }
            return nil
        }
        for panel in [WatchPanel.summary, .notes, .captions, .summary] {
            player.panel = panel
            try await checkPlayer("Native " + panel.rawValue)
            if panel == .captions && !player.failed {
                let scroll = try XCTUnwrap(transcriptScroll(in: window))
                let original = scroll.contentOffset.y
                if player.rates.contains(1.5) {
                    player.changeRate(1.5)
                    try await wait("caption playback at 1.5×") { player.rate == 1.5 }
                    print("Watchlater test changed caption playback to 1.5×.")
                }
                player.seek(382)
                try await wait("seek into the third transcript page") { player.seconds >= 381 }
                try await Task.sleep(for: .milliseconds(1100))
                try await checkPlayer("Late captions")
                XCTAssertGreaterThan(scroll.contentOffset.y, original + scroll.bounds.height)
                player.send("pause")
                try await wait("caption pause") { !player.playing }
                try await Task.sleep(for: .milliseconds(300))
                let paused = player.captionPosition(at: Date())
                XCTAssertEqual(player.captionPosition(at: Date().addingTimeInterval(1)), paused)
                player.changeRate(1)
                player.seek(38)
                try await wait("backward transcript seek") { (37...45).contains(player.seconds) }
                try await checkPlayer("Earlier captions")
                XCTAssertEqual(scroll.contentOffset.y, original, accuracy: scroll.bounds.height * 0.5)
            }
            if panel == .notes {
                let editor = try XCTUnwrap(scratchpad(in: window))
                XCTAssertTrue(editor.becomeFirstResponder())
                try await checkPlayer("Editing Scratchpad")
                XCTAssertTrue(editor.resignFirstResponder())
                try await checkPlayer("Closed keyboard")
                print("Watchlater test verified the player before, during and after Scratchpad focus.")
                try await Task.sleep(for: .seconds(2))
            }
        }
        if !player.failed {
            player.send("pause")
            try await wait("pause") { !player.playing }
            player.flush()
            try await Task.sleep(for:.milliseconds(500))
        }
        if !player.failed {
            // Exercise the handoff without opening a personal YouTube account.
            player.panel = .notes
            player.beginHandoff()
            try await wait("inline player release") { player.surface == nil }
            try await Task.sleep(for: .milliseconds(400))
            XCTAssertEqual(player.panel, .notes)
            XCTAssertGreaterThan(player.handoffSeconds ?? 0, 35)
            try capture(window, name: "YouTube companion")
            player.endHandoff()
            try await wait("paused inline player") { player.surface != nil && player.ready }
            XCTAssertFalse(player.playing)
            XCTAssertEqual(player.panel, .notes)
            XCTAssertEqual(player.seconds, player.handoffSeconds)
        }
        let event = video.fields.merging(["watching":true]) { old,_ in old }
        _ = try await session.native("playback",event,as:Receipt.self)
        _ = try await session.native("playback",video.fields.merging(["resumeSeconds":35,"resumeDuration":90,"inProgress":true]) { old,_ in old },as:Receipt.self)
        try await session.refresh()
        XCTAssertEqual(session.library.find(video.reference)?.resume,35)
        XCTAssertEqual(QueueTab.inProgress.videos(in: session.library, includeHidden: false).first?.id, video.id)
        session.libraryPath.removeAll()
        try await wait("native player teardown") { session.activePlayer == nil }
        session.display(nil, "export", video: video)
        try await wait("opening the export tool") {
            try await self.script(page, "return document.querySelector('dialog[open] [name=scope]')?.value") == "one"
        }
        session.dismissTool()
        try await wait("return to native library") { !session.showingWeb }
        session.display()
        try await session.perform("open", ["action": "export", "id": video.id])
        let scope = try await script(page, "return document.querySelector('dialog[open] [name=scope]')?.value")
        XCTAssertEqual(scope, "one")
        _ = try await script(page, "document.querySelector('dialog[open] form').requestSubmit()")
        try await wait("the Markdown share sheet") {
            if let problem = session.problem { throw problem }
            return session.export != nil && window.rootViewController?.presentedViewController?.viewIfLoaded?.window != nil
        }
        let file = try XCTUnwrap(session.export?.url)
        XCTAssertEqual(file.pathExtension, "md")
        let contents = try String(contentsOf: file, encoding: .utf8)
        XCTAssertTrue(contents.contains("☀ 0:35 Check the captions"))
        XCTAssertTrue(contents.contains(video.id))
        session.export = nil
        try await wait("export cleanup") {
            window.rootViewController?.presentedViewController == nil && !FileManager.default.fileExists(atPath: file.path)
        }
        print("Watchlater test verified the exported Markdown file and its cleanup.")
        let source = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".mvsbackup")
        defer { try? FileManager.default.removeItem(at: source) }
        let passphrase = UUID().uuidString
        try await export(session, window: window, passphrase: passphrase, to: source)
        try await preview(session, source: source, passphrase: passphrase)
        try await Task.sleep(for: .milliseconds(350))
        try capture(window, name: "Restore preview")
        var replace = change
        replace["text"] = "Transient edit"
        replace["revision"] = revised.revision
        try await session.perform("notes", replace)
        // A stale preview may not silently overwrite a new edit.
        try await session.refresh(sync: true)
        _ = try await script(page, "document.querySelector('dialog[open] form').requestSubmit()")
        try await wait("the stale preview warning") {
            let message = try await self.script(page, "return document.querySelector('dialog[open] [role=alert]')?.textContent")
            return message.contains("changed during the preview")
        }
        let unchanged = try await session.details(video)
        XCTAssertEqual(unchanged.text, "Transient edit")
        print("Watchlater test rejected the stale backup preview.")
        _ = try await script(page, "document.querySelector('dialog[open]').close()")
        try await preview(session, source: source, passphrase: passphrase)
        try await restore(session)
        let restored = try await session.details(video)
        XCTAssertEqual(restored.text, revised.text)
        XCTAssertEqual(session.library.queue.first?.id, video.id)
        print("Watchlater test restored the native backup, including notes and queue.")
        if ProcessInfo.processInfo.environment["WATCHLATER_CHROME_TRANSFER"] == nil {
            try await checkReordering(session, window: window)
        }
        #if targetEnvironment(macCatalyst)
        // Only the explicit end-to-end driver passes a synthetic Chrome file.
        if !compact, let path = ProcessInfo.processInfo.environment["WATCHLATER_CHROME_TRANSFER"] {
            try await roundTrip(session, account: account, password: password, path: path)
        }
        #endif
    }

    @MainActor
    private func checkReordering(_ session: Session, window: UIWindow) async throws {
        for (id, title) in [("aqz-KE-bpKQ", "Big Buck Bunny"), ("YE7VzlLtp-4", "Big Buck Bunny trailer")] {
            try await session.perform("save", ["url": "https://youtu.be/" + id, "title": title])
            try await session.refresh()
            let item = try XCTUnwrap(session.library.items.first { $0.id == id })
            try await session.perform("queue", item.fields.merging(["action": "last"]) { old, _ in old })
        }
        try await session.refresh()
        let queue = session.library.queue
        guard queue.count == 3 else { return XCTFail("Expected three queued videos") }
        session.closeWeb()
        session.selection = .queue
        session.queueTab = .upNext
        let editor = UIHostingController(rootView: QueueOrderEditor(order: QueueOrder(queue)).environment(session))
        window.rootViewController?.present(editor, animated: false)
        try await Task.sleep(for: .milliseconds(600))
        try capture(try XCTUnwrap(editor.view.window), name: "Reorder queue")
        editor.dismiss(animated: false)
        var draft = QueueOrder([queue[0], queue[2]])
        XCTAssertFalse(draft.changed)
        draft.move(IndexSet(integer: 0), to: 2)
        XCTAssertTrue(draft.changed)
        try await session.reorderQueue(draft)
        try await session.refresh(sync: true)
        let expected = [queue[2], queue[1], queue[0]].map(\.reference)
        XCTAssertEqual(session.library.queue.map(\.reference), expected)
        do {
            try await session.reorderQueue(draft)
            XCTFail("Accepted a stale queue order")
        } catch let issue as WatchlaterIssue {
            XCTAssertTrue(issue.message.contains("queue changed"), issue.message)
        }
        XCTAssertEqual(session.library.queue.map(\.reference), expected)
        try await checkBrowsing(session, queue: queue, window: window)
    }

    @MainActor
    private func checkBrowsing(_ session: Session, queue: [Video], window: UIWindow) async throws {
        session.selection = .library
        session.libraryPath = [queue[0].reference]
        try await wait("player for preview test") {
            session.activePlayer?.ready == true || session.activePlayer?.failed == true
        }
        let current = try XCTUnwrap(session.activePlayer)
        if current.failed {
            let blocked = try await Self.playerAPIUnreachable()
            XCTAssertTrue(blocked)
            return
        }
        let surface = try XCTUnwrap(current.surface)
        current.send("toggle-mute")
        current.seek(5)
        try await wait("play before opening another page") { current.playing && current.seconds >= 6 }
        session.libraryPath = []
        try await wait("return to Library") { current.minimized && surface.bounds.width < 200 }
        session.preferences.summariesQueueAutoplay = true
        session.libraryPath = [queue[1].reference]
        try await Task.sleep(for: .seconds(1))
        guard session.activePlayer === current && current.surface === surface && current.minimized else {
            return XCTFail("Opening a second video replaced the playing mini-player")
        }
        let before = current.seconds
        try await wait("playback on another video page") { current.playing && current.seconds > before }
        let preview = try XCTUnwrap(session.previewPlayer)
        XCTAssertEqual(preview.reference, queue[1].reference)
        XCTAssertNil(preview.surface)
        try capture(window, name: "Browsing another video")
        preview.panel = .notes
        try await Task.sleep(for: .milliseconds(450))
        XCTAssertTrue(current.playing && session.activePlayer === current)
        session.previewHasDraft = true
        session.expandPlayer()
        XCTAssertEqual(session.libraryPath, [queue[1].reference])
        session.previewHasDraft = false
        session.libraryPath = []
        try await wait("dismiss preview without stopping playback") {
            session.previewPlayer == nil && current.playing && current.surface === surface
        }
        session.preferences.summariesQueueAutoplay = false
        session.libraryPath = [queue[2].reference]
        try await wait("second preview") { session.previewPlayer?.reference == queue[2].reference }
        let replacement = try XCTUnwrap(session.previewPlayer)
        XCTAssertFalse(replacement.autoplay)
        session.playPreview(at: 12)
        XCTAssertTrue(session.activePlayer === replacement && replacement.autoplay)
        XCTAssertEqual(replacement.seconds, 12)
        XCTAssertNil(current.surface)
        XCTAssertNil(session.previewPlayer)
        session.libraryPath = []
    }

    @MainActor
    private func display(_ session: Session, compact: Bool) throws -> UIWindow {
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = UIWindow(windowScene: scene)
        let view = RootView().environment(session).environment(\.scenePhase, .active).tint(session.preferences.palette.accent)
        if compact {
            window.rootViewController = UIHostingController(rootView: view
                .environment(\.horizontalSizeClass, .compact)
                .frame(width: 393, height: min(810, window.bounds.height - 12))
                .clipped())
        } else {
            window.rootViewController = UIHostingController(rootView: view)
        }
        window.makeKeyAndVisible()
        return window
    }

    // Exercise the real renderer with a deterministic summary without
    // requesting an AI generation or writing to the user's library.
    @MainActor
    private func captureSummary(_ session: Session, video: Video, window: UIWindow) async throws {
        let details = VideoDetails(text: "", revision: "", summary: """
            Player basics
            - Start with the **play button**.
            - A longer point should wrap across several lines, keeping its timestamp just after the last word.
            - This point has no saved time.
            - Jump to the final example.
            """, summaryTimes: [nil, 0, 35, nil, 3723], noteTimes: [])
        let sheet = UIWindow(windowScene: try XCTUnwrap(window.windowScene))
        let view = SummaryLines(video: video, details: details, seek: { _ in })
            .padding().frame(maxWidth: 375).background(session.preferences.palette.surface)
            .environment(session)
        sheet.rootViewController = UIHostingController(rootView: view)
        sheet.isHidden = false
        defer { sheet.isHidden = true }
        try await Task.sleep(for: .milliseconds(300))
        try capture(sheet, name: "Trailing timestamps")
    }

    @MainActor
    private func waitForLogin(_ session: Session) async throws {
        try await wait("the account page") {
            if case .failed(let message) = session.state { throw WatchlaterIssue(message) }
            return session.state == .login
        }
    }

    @MainActor
    private func signIn(_ session: Session, account: String, password: String) async throws {
        let page = session.web
        try await session.signIn(username:account,password:password,create:false)
        try await wait("a signed-in native library") {
            if case .failed(let message) = session.state { throw WatchlaterIssue(message) }
            if session.state == .login && !session.loading {
                let error = try? await self.script(page, "return document.querySelector('#wl-login-message')?.textContent")
                if let error, !error.isEmpty { throw WatchlaterIssue(error) }
            }
            return session.state == .ready
        }
        XCTAssertEqual(session.account?.name, account)
        print("Watchlater test reached the native library.")
    }

    @MainActor
    private func export(_ session: Session, window: UIWindow, passphrase: String, to source: URL) async throws {
        let page = session.web
        try await session.perform("open", ["action": "backup"])
        _ = try await script(page, """
          const form = document.querySelector('dialog[open] form')
          for (const input of form.querySelectorAll('[type=password]')) input.value = phrase
          form.requestSubmit()
        """, fields: ["phrase": passphrase])
        try await wait("the encrypted backup share sheet") {
            if let problem = session.problem { throw problem }
            return session.export != nil && window.rootViewController?.presentedViewController?.viewIfLoaded?.window != nil
        }
        let backup = try XCTUnwrap(session.export?.url)
        XCTAssertEqual(backup.pathExtension, "mvsbackup")
        try FileManager.default.copyItem(at: backup, to: source)
        session.export = nil
        try await wait("backup cleanup") {
            window.rootViewController?.presentedViewController == nil && !FileManager.default.fileExists(atPath: backup.path)
        }
        print("Watchlater test exported the encrypted backup.")
        _ = try await script(page, "document.querySelector('dialog[open]').close()")
    }

    @MainActor
    private func preview(_ session: Session, source: URL, passphrase: String) async throws {
        let page = session.web
        session.receive(source)
        try await wait("opening a backup from Files") {
            if let problem = session.problem { throw problem }
            return session.importing == nil
        }
        _ = try await script(page, """
          const form = document.querySelector('dialog[open] form')
          form.querySelector('[type=password]').value = phrase
          form.requestSubmit()
        """, fields: ["phrase": passphrase])
        try await wait("the verified preview") {
            try await self.script(page, "return document.querySelector('dialog[open] .wl-counts dd')?.textContent") == "1"
        }
    }

    @MainActor
    private func restore(_ session: Session) async throws {
        let page = session.web
        // Replacing the local store makes the restored text visible in the
        // old document just before it navigates. Wait for the new page.
        let generation = session.generation
        _ = try await script(page, "document.querySelector('dialog[open] form').requestSubmit()")
        try await wait("the restored native library") {
            if case .failed(let message) = session.state { throw WatchlaterIssue(message) }
            return session.generation > generation && !session.loading && session.state == .ready
        }
        try await session.refresh(sync: true)
    }

    #if targetEnvironment(macCatalyst)
    @MainActor
    private func roundTrip(_ session: Session, account: String, password: String, path: String) async throws {
        let folder = URL(fileURLWithPath: path, isDirectory: true)
        guard folder.lastPathComponent.hasPrefix("watchlater-cross-platform-") else {
            throw WatchlaterIssue("Expected the temporary extension fixture directory.")
        }
        let phrase = "Synthetic Chrome transfer 🧊"
        let input = folder.appendingPathComponent("original.mvsbackup")
        try await preview(session, source: input, passphrase: phrase)
        let counts = try await script(session.web, """
          return Array.from(document.querySelectorAll('dialog[open] .wl-counts dd'), n => n.textContent).join(',')
        """)
        XCTAssertEqual(counts, "1,1,1,1,1,1")
        try await restore(session)
        XCTAssertEqual(session.library.items.first?.title, "A portable library")

        // A new non-persistent WebKit data store cannot reuse the restored
        // IndexedDB copy. It must sign in and fetch the committed library.
        let fresh = Session(isolated: true)
        let window = try display(fresh, compact: true)
        defer { window.isHidden = true }
        try await waitForLogin(fresh)
        try await signIn(fresh, account: account, password: password)
        try await fresh.refresh(sync: true)
        let video = try XCTUnwrap(fresh.library.items.first)
        XCTAssertEqual(fresh.library.items.count, 1)
        XCTAssertEqual(video.id, "abcdefghijk")
        XCTAssertEqual(video.resume, 45)
        XCTAssertEqual(video.lists, ["ice"])
        XCTAssertEqual(fresh.library.queue.first?.id, video.id)
        let detail = try await fresh.details(video)
        XCTAssertEqual(detail.text, "0:45 – Moraine 🧊")
        let hit = try await fresh.searchLibrary("glacier", in: .summaries)
        XCTAssertNotNil(hit[video.reference])
        fresh.display()
        try await export(fresh, window: window, passphrase: phrase, to: folder.appendingPathComponent("returned.mvsbackup"))
        print("Watchlater test returned the Chrome backup from a fresh Apple session.")
    }
    #endif
}

private struct TemporaryLibrary: Sendable {
    let cookie: String
    let proof: String
    let id: String

    private static func request(_ path: String, body: Data, headers: [String: String] = [:]) async throws -> (Data, HTTPURLResponse) {
        var request = URLRequest(url: WatchlaterHost.base.appendingPathComponent("api/" + path))
        request.httpMethod = "POST"
        request.httpBody = body
        request.httpShouldHandleCookies = false
        request.allHTTPHeaderFields = headers
        request.setValue("https://" + WatchlaterHost.name, forHTTPHeaderField: "Origin")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("1", forHTTPHeaderField: "X-Watchlater")
        let config = URLSessionConfiguration.ephemeral
        config.httpShouldSetCookies = false
        let client = URLSession(configuration: config)
        defer { client.invalidateAndCancel() }
        let (data, response) = try await client.data(for: request)
        guard let response = response as? HTTPURLResponse, response.statusCode == 200 else {
            throw WatchlaterIssue("Could not " + path + " synthetic test data.")
        }
        return (data, response)
    }

    static func create(_ body: Data) async throws -> TemporaryLibrary {
        let input = try JSONSerialization.jsonObject(with: body) as? [String: String]
        guard let proof = input?["proof"], input?["name"]?.hasPrefix("ios_") == true else {
            throw WatchlaterIssue("Expected a generated test account.")
        }
        let (data, response) = try await request("create", body: body)
        let record = try JSONSerialization.jsonObject(with: data) as? [String: Any]
        guard let cookie = response.value(forHTTPHeaderField: "Set-Cookie")?.split(separator: ";").first,
              let id = record?["id"] as? String else { throw WatchlaterIssue("Missing cleanup session.") }
        return TemporaryLibrary(cookie: String(cookie), proof: proof, id: id)
    }

    func remove() async throws {
        let body = try JSONEncoder().encode(["current": proof])
        _ = try await Self.request("delete", body: body, headers: ["Cookie": cookie, "X-Vault": id])
        print("Watchlater test removed the isolated account.")
    }
}
