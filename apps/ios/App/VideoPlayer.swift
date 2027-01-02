import SwiftUI
import WebKit

/// Owns just the isolated YouTube surface. The account page never hosts this
/// player and its script handlers and cookies are not installed here.
@MainActor @Observable
final class VideoPlayer: NSObject, WKScriptMessageHandler, WKNavigationDelegate {
    var panel = WatchPanel.summary
    private(set) var companion = false
    private(set) var handoffSeconds: Int?

    // Unmount the inline surface while YouTube owns playback. Returning
    // restores a paused player, since we cannot observe YouTube's position.
    func beginHandoff() {
        send("pause")
        surface?.pauseAllMediaPlayback(completionHandler: nil)
        flush()
        handoffSeconds = seconds
        companion = true
    }

    func endHandoff() { companion = false }

    // The normal progress events carry integer seconds. The same frame also
    // reports fractional playhead samples while watching, about every 400 ms.
    // Interpolate only to the next expected sample so a stall freezes the text.
    private var sampleTime: Double = 0
    private var sampledAt = Date.distantPast

    func captionPosition(at date: Date) -> Double {
        guard Int(sampleTime) == seconds else { return Double(seconds) }
        let elapsed = playing ? min(0.5, max(0, date.timeIntervalSince(sampledAt))) : 0
        return sampleTime + elapsed * rate
    }

    private func sample(_ time: Double) {
        sampleTime = time
        sampledAt = Date()
    }

    private(set) var seconds = 0
    private(set) var playing = false
    private(set) var ready = false
    private(set) var failed = false
    private(set) var rates: [Double] = []
    private(set) var rate = 1.0
    private(set) var ended = false
    let reference: VideoReference
    let queueFilter: QueueFilter?
    private(set) var autoplay: Bool
    var minimized = false
    var inlineFrame = CGRect.zero
    var miniFrame = CGRect.zero

    init(video: Video, start: Int?, autoplay: Bool, queueFilter: QueueFilter?, speed: Double) {
        reference = video.reference
        self.queueFilter = queueFilter
        self.autoplay = autoplay || start != nil
        seconds = start ?? Int(video.resume)
        preferredRate = speed
        super.init()
    }

    @ObservationIgnored weak var surface: WKWebView?
    @ObservationIgnored private weak var session: Session?
    @ObservationIgnored private var account: Account?
    @ObservationIgnored private var token = ""
    @ObservationIgnored private var timeout: Task<Void, Never>?
    @ObservationIgnored private var writing: Task<Void, Never>?
    @ObservationIgnored private var position: [String: Any]?
    @ObservationIgnored private var viewing: [String: Any]?
    @ObservationIgnored private var lastWrite = Date.distantPast
    @ObservationIgnored private var pendingSeek: Int?
    @ObservationIgnored private var preferredRate = 1.0
    static let origin = "https://watchlater-player.charlie-36f.workers.dev"

    func attach(_ view: WKWebView, session: Session) {
        self.session = session
        account = session.account
        surface = view
        load(autoplay: handoffSeconds == nil && autoplay)
    }

    private func load(autoplay: Bool) {
        guard let surface, let link = VideoLink(id: reference.id) else { return }
        token = UUID().uuidString
        failed = false
        ready = false
        ended = false
        playing = false
        sample(Double(seconds))
        rates = []
        lastWrite = .distantPast
        let url = Self.origin + "/?video=\(link.id)&start=\(seconds)&autoplay=\(autoplay ? 1 : 0)"
        // The child checks the parent origin and referrer. Only relay messages
        // from that exact frame. No fixed positioning, scroll or CSS transforms.
        surface.loadHTMLString("""
        <!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1">
        <style>html,body,iframe{margin:0;width:100%;height:100%;border:0;display:block;overflow:hidden;background:black}</style>
        </head><body><iframe title="YouTube" allow="autoplay; fullscreen; picture-in-picture; encrypted-media" allowfullscreen></iframe>
        <script>
        const frame=document.querySelector('iframe'), origin='\(Self.origin)';
        addEventListener('message',event=>{
          if(event.source!==frame.contentWindow || event.origin!==origin ||
             !['summary-playback','summary-viewed','summary-position'].includes(event.data?.type)) return;
          window.webkit.messageHandlers.video.postMessage(JSON.stringify({token:'\(token)',data:event.data}));
        });
        frame.src='\(url)';
        </script></body></html>
        """, baseURL: WatchlaterHost.base)
        timeout?.cancel()
        timeout = Task { [weak self] in
            try? await Task.sleep(for: .seconds(22))
            if !Task.isCancelled, self?.ready == false { self?.unavailable() }
        }
    }

    func retry() { load(autoplay: true) }

    func preparePlayback(at time: Int?) {
        if let time { seconds = time }
        autoplay = true
    }

    private func unavailable() {
        flush()
        timeout?.cancel()
        token = ""
        failed = true
        playing = false
        ready = false
        surface?.pauseAllMediaPlayback(completionHandler: nil)
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { unavailable() }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
        guard let url = action.request.url else { return .cancel }
        if action.targetFrame?.isMainFrame == false {
            return ["https", "about", "blob"].contains(url.scheme) ? .allow : .cancel
        }
        if action.targetFrame != nil && (url == WatchlaterHost.base || url.absoluteString == "about:blank") { return .allow }
        if action.navigationType == .linkActivated, url.scheme == "https",
           ["youtube.com","www.youtube.com","youtu.be"].contains(url.host) { await UIApplication.shared.open(url) }
        return .cancel
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.webView === surface, message.frameInfo.isMainFrame, !token.isEmpty,
              let value = message.body as? String, value.utf8.count <= 8192,
              let envelope = try? JSONSerialization.jsonObject(with: Data(value.utf8)) as? [String:Any],
              envelope["token"] as? String == token, let data = envelope["data"] as? [String:Any] else { return }
        switch data["type"] as? String {
        case "summary-playback":
            if data["unavailable"] as? Bool == true { unavailable(); return }
            let first = !ready
            ready = true
            timeout?.cancel()
            let active = data["playing"] as? Bool == true
            if active != playing || data["rate"] as? Double != rate {
                sample(captionPosition(at: Date()))
            }
            playing = active
            if let values = data["rates"] as? [Double] {
                rates = Array(Set(values.prefix(64).filter { (0.01...16).contains($0) })).sorted()
            }
            if let value = data["rate"] as? Double, (0.01...16).contains(value) { rate = value }
            if let watching = data["watching"] as? Bool {
                ended = !watching
                if ended { position = nil; flush() }
                record("playback", ["watching": watching])
            }
            if first, preferredRate != 1 { changeRate(preferredRate) }
            if let pendingSeek { seek(pendingSeek) }
        case "summary-position":
            guard let time = data["resumeSeconds"] as? Int, let duration = data["resumeDuration"] as? Int,
                  time >= 0, duration > time else { return }
            if Int(sampleTime) != time { sample(Double(time)) }
            seconds = time
            position = ["resumeSeconds":time, "resumeDuration":duration,
                        "inProgress":data["inProgress"] as? Bool == true, "nearEnd":data["nearEnd"] as? Bool == true]
            if data["flush"] as? Bool == true || Date().timeIntervalSince(lastWrite) >= 10 { flush() }
        case "summary-viewed":
            if let part = data["part"] as? [String:Any] {
                if let to = part["to"] as? Double, to.isFinite, (0...31_536_000).contains(to) {
                    sample(to)
                }
                viewing = part.filter { ["session","start","end","from","to","rate","finished"].contains($0.key) }
                if data["flush"] as? Bool == true { flush() }
            }
        default: break
        }
    }

    private func record(_ action: String, _ fields: [String:Any]) {
        guard let session, let account else { return }
        var event = fields
        event["id"] = reference.id
        event["savedAt"] = reference.savedAt
        event["source"] = queueFilter != nil ? "Queue" : "Library"
        let previous = writing
        writing = Task {
            await previous?.value
            guard session.account == account, session.library.find(reference) != nil else { return }
            do { _ = try await session.native(action, event, as: Receipt.self) }
            catch is CancellationError {}
            catch { session.notify("Playback progress couldn’t be saved.") }
        }
    }

    func flush() {
        if let position { record("playback", position); self.position = nil; lastWrite = Date() }
        if let viewing { record("viewed", viewing); self.viewing = nil }
    }

    func stop() {
        flush()
        timeout?.cancel()
        token = ""
        surface?.pauseAllMediaPlayback(completionHandler: nil)
        surface?.stopLoading()
        surface = nil
    }

    func send(_ action: String, seconds: Int? = nil) {
        var fields: [String: Any] = ["type":"summary-pip","action":action]
        if let seconds { fields["seconds"] = seconds }
        post(fields)
    }

    private func post(_ fields: [String:Any]) {
        surface?.callAsyncJavaScript("document.querySelector('iframe').contentWindow.postMessage(command, originURL)",
            arguments: ["command":fields, "originURL":Self.origin], in:nil, in:.page, completionHandler:nil)
    }

    func seek(_ time: Int) {
        guard time >= 0 else { return }
        if failed { seconds = time; retry(); return }
        pendingSeek = ready ? nil : time
        if ready { send("play-at", seconds:time) }
    }

    func changeRate(_ value: Double) {
        preferredRate = value
        if ready { post(["type":"summary-queue-rate","rate":value]) }
    }
}

struct YouTubeSurface: UIViewRepresentable {
    let player: VideoPlayer
    let session: Session

    func makeCoordinator() -> VideoPlayer { player }
    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.limitsNavigationsToAppBoundDomains = true
        config.allowsInlineMediaPlayback = true
        config.allowsPictureInPictureMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []
        config.userContentController.add(player, name: "video")
        let view = WKWebView(frame: .zero, configuration: config)
        view.isOpaque = true
        view.backgroundColor = .black
        view.scrollView.isScrollEnabled = false
        view.scrollView.contentInsetAdjustmentBehavior = .never
        view.navigationDelegate = player
        view.accessibilityIdentifier = "watchlater.youtube"
        player.attach(view, session: session)
        return view
    }
    func updateUIView(_ view: WKWebView, context: Context) {}
    static func dismantleUIView(_ view: WKWebView, coordinator: VideoPlayer) {
        if coordinator.surface === view { coordinator.stop() }
        view.configuration.userContentController.removeScriptMessageHandler(forName: "video")
    }
}

// A single WebKit surface stays mounted while the navigation stack changes.
// The watch page and bottom bar only supply its current position.
struct PlaybackLayer: View {
    @Environment(Session.self) private var session
    @Environment(\.scenePhase) private var phase

    var body: some View {
        GeometryReader { geometry in
            if let player = session.activePlayer, !player.companion {
                let origin = geometry.frame(in: .global).origin
                let frame = player.minimized ? player.miniFrame : player.inlineFrame
                YouTubeSurface(player: player, session: session)
                    .id(ObjectIdentifier(player))
                    .frame(width: max(1, frame.width), height: max(1, frame.height))
                    .clipShape(.rect(cornerRadius: player.minimized ? 10 : 0))
                    .position(x: frame.midX - origin.x, y: frame.midY - origin.y)
                    .opacity(frame.isEmpty || player.failed ? 0 : 1)
                    .allowsHitTesting(!player.minimized && !player.failed && player.ready)
                    .accessibilityHidden(player.minimized || player.failed)
                    .onChange(of: phase) { _, value in if value != .active { player.flush() } }
                    .onChange(of: session.showingWeb || session.youtube != nil) { _, hidden in
                        if hidden { player.send("pause"); player.flush() }
                    }
                    .task(id: player.ended) {
                        if player.minimized && player.ended { await finish(player) }
                    }
            }
        }
    }

    private func finish(_ player: VideoPlayer) async {
        guard session.activePlayer === player else { return }
        defer { if session.activePlayer === player && player.minimized { session.activePlayer = nil } }
        guard let filter = player.queueFilter, let video = session.library.find(player.reference) else { return }
        do {
            try await session.perform("queue", video.fields.merging(["action":"remove"]) { old, _ in old })
            try await session.refresh()
            guard session.preferences.autoplay, let next = session.library.queue.first(where: filter.matches) else { return }
            try await Task.sleep(for: .seconds(session.preferences.delay))
            guard !Task.isCancelled, session.activePlayer === player, player.minimized, player.ended,
                  phase == .active, !session.showingWeb, session.youtube == nil,
                  session.library.queue.first(where: filter.matches)?.reference == next.reference else { return }
            let successor = VideoPlayer(video: next, start: nil, autoplay: true, queueFilter: filter, speed: player.rate)
            successor.minimized = true
            successor.miniFrame = player.miniFrame
            session.activePlayer = successor
        } catch is CancellationError {
        } catch { session.notify(error.localizedDescription) }
    }
}

extension View {
    func playerInset(_ tab: SectionTab) -> some View {
        // Reserve space outside the navigation stack. Nested safe-area
        // insets can otherwise place the player over the filter controls.
        VStack(spacing: 0) {
            self
            MiniPlayerSlot(tab: tab)
        }
    }
}

private struct MiniPlayerSlot: View {
    @Environment(Session.self) private var session
    let tab: SectionTab

    var body: some View {
        if session.selection == tab, let player = session.activePlayer, player.minimized,
           let video = session.library.find(player.reference) {
            MiniPlayerBar(player: player, video: video)
        }
    }
}

private struct MiniPlayerBar: View {
    @Environment(Session.self) private var session
    let player: VideoPlayer
    let video: Video

    var body: some View {
        HStack(spacing: 0) {
            Button { session.expandPlayer() } label: {
                HStack(spacing: 10) {
                    Color.black.aspectRatio(16/9, contentMode: .fit)
                        .frame(width: 120)
                        .clipShape(.rect(cornerRadius: 10))
                        .onGeometryChange(for: CGRect.self) { $0.frame(in: .global) } action: { player.miniFrame = $0 }
                    VStack(alignment: .leading, spacing: 4) {
                        Text(video.title).font(.subheadline.weight(.semibold)).lineLimit(2)
                        Text(player.failed ? "Playback unavailable" : video.author)
                            .font(.caption).foregroundStyle(.secondary).lineLimit(1)
                    }
                    Spacer(minLength: 0)
                }.contentShape(Rectangle())
            }
            .accessibilityLabel("Expand \(video.title)").accessibilityIdentifier("player.expand")
            Button {
                if player.failed { player.retry() }
                else { player.send(player.playing ? "pause" : "play") }
            } label: {
                Image(systemName: player.failed ? "arrow.clockwise" : player.playing ? "pause.fill" : "play.fill")
                    .frame(width: 44, height: 44)
            }
            .accessibilityLabel(player.failed ? "Retry" : player.playing ? "Pause" : "Play")
            .disabled(!player.ready && !player.failed)
            Button { session.activePlayer = nil } label: {
                Image(systemName: "xmark").frame(width: 44, height: 44)
            }.accessibilityLabel("Close player").accessibilityIdentifier("player.close")
        }
        .buttonStyle(.plain)
        .padding(7)
        .background(session.preferences.palette.surface, in: .rect(cornerRadius: 17))
        .overlay(RoundedRectangle(cornerRadius: 17).stroke(.quaternary))
        .shadow(color: .black.opacity(0.12), radius: 7, y: 2)
        .padding(.horizontal, 12).padding(.vertical, 4)
    }
}
