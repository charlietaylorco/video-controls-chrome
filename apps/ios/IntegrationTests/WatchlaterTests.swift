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
        // Verify the real YouTube frame and controls without starting playback.
        _ = try await script(page, """
          await window.Watchlater.browser.storage.local.set({ summariesQueueAutoplay: false, adjustmentStep: 0.5 })
        """)
        let save = try await session.perform("save", ["url": "https://youtu.be/M7lc1UVf-VE",
            "title": "Exploring the YouTube player", "text": "0:12 Introduction\n0:35 Captions"])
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
        try await Task.sleep(for: .milliseconds(500))
        try capture(window, name: "Library")
        session.search = "introduction"
        try await Task.sleep(for: .milliseconds(850))
        try capture(window, name: "Search captions")
        session.search = ""
        session.selection = .queue
        try await Task.sleep(for: .milliseconds(400))
        try capture(window, name: "Up next")
        session.display(.summaries, "play", video: video)
        try await wait("the expanded player") {
            try await self.script(page, """
              const player = document.querySelector('.focus-video iframe')
              if (!player) return ''
              const url = new URL(player.src)
              return url.searchParams.has('autoplay') ? '' : url.searchParams.get('video')
            """) == video.id
        }
        try await wait("the YouTube rate controls or playback fallback") {
            try await self.script(page, """
              return document.querySelector('.focus-video .wl-speeds:not([hidden]),.focus-video .player-fallback') ? 'ready' : ''
            """) == "ready"
        }
        let controls = try await script(page, "return document.querySelector('.focus-video .wl-speeds select')?.value")
        if controls.isEmpty {
            let blocked = try await Self.playerAPIUnreachable()
            XCTAssertTrue(blocked, "YouTube is reachable but the speed control did not load")
            let retry = try await script(page, """
              const card = document.querySelector('.focus-video')
              if (!card.querySelector('.wl-speeds[hidden]') || !card.querySelector('.wl-retry-player')?.offsetWidth) return ''
              const message = card.querySelector('.player-fallback').textContent
              const oldFrame = card.querySelector('iframe')
              card.querySelector('.wl-retry-player').click()
              return oldFrame.isConnected ? '' : message
            """)
            XCTAssertEqual(retry, "Open at 0:00 on YouTube ↗")
            try await wait("the replacement player or another retry") {
                try await self.script(page, """
                  const card = document.querySelector('.focus-video')
                  if (!card.querySelector('.wl-speeds:not([hidden]), .wl-retry-player')) return ''
                  return new URL(card.querySelector('iframe').src).searchParams.get('video')
                """) == video.id
            }
            print("Watchlater test checked the blocked YouTube API and replaced the failed player.")
        } else {
            XCTAssertEqual(controls, "1")
            print("Watchlater test confirmed the YouTube playback speed.")
        }
        try await Task.sleep(for: .milliseconds(550))
        try capture(window, name: "Summaries")
        session.closeWeb()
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
        #if targetEnvironment(macCatalyst)
        // Only the explicit end-to-end driver passes a synthetic Chrome file.
        if !compact, let path = ProcessInfo.processInfo.environment["WATCHLATER_CHROME_TRANSFER"] {
            try await roundTrip(session, account: account, password: password, path: path)
        }
        #endif
    }

    @MainActor
    private func display(_ session: Session, compact: Bool) throws -> UIWindow {
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = UIWindow(windowScene: scene)
        let view = RootView().environment(session).environment(\.scenePhase, .active).tint(.orange)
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

    @MainActor
    private func waitForLogin(_ session: Session) async throws {
        try await wait("the account page") {
            if case .failed(let message) = session.state { throw WatchlaterIssue(message) }
            return session.state == .login
        }
    }

    @MainActor
    private func signIn(_ session: Session, account: String, password: String) async throws {
        let fields = ["account": account, "password": password]
        let page = session.web
        let form = try await script(page, """
          const form = document.getElementById('wl-login')
          form.elements.username.value = account
          form.elements.password.value = password
          form.requestSubmit()
          return 'submitted'
        """, fields: fields)
        XCTAssertEqual(form, "submitted")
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
