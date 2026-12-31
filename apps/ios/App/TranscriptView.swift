import NaturalLanguage
import SwiftUI

struct TranscriptPage: Decodable, Sendable {
    struct Line: Decodable, Sendable, Identifiable {
        let id: Int
        let text: String
        let time: Int?
    }
    let lines: [Line]
    let count: Int
    let next: Int?
    let revision: String
}

/// Use one text run so the cue follows the final word as the paragraph
/// wraps. Only the verified time supplied by the library can start playback.
struct TimedText: View {
    @Environment(Session.self) private var session
    let text: String
    let seconds: Int?
    var summary = false
    let seek: (Int) -> Void

    static func inline(_ text: String, seconds: Int?, accent: Color, summary: Bool = false) -> AttributedString {
        var result = AttributedString()
        var remainder = text[...]
        // Match the web renderer's **emphasis** without interpreting saved
        // text as arbitrary Markdown links.
        if summary {
            for match in text.matches(of: /\*\*([^*\n]+)\*\*/) {
                result += AttributedString(remainder[..<match.range.lowerBound])
                var strong = AttributedString(match.output.1)
                strong.inlinePresentationIntent = .stronglyEmphasized
                result += strong
                remainder = text[match.range.upperBound...]
            }
        }
        result += AttributedString(remainder)
        guard let seconds, seconds >= 0 else { return result }
        if !result.characters.isEmpty { result += AttributedString(" ") }
        var time = AttributedString("\u{2009}\(Video.clock(Double(seconds)))\u{2009}")
        time.font = .caption.weight(.semibold).monospacedDigit()
        time.foregroundColor = accent
        time.backgroundColor = accent.opacity(0.10)
        result += time
        return result
    }

    var body: some View {
        let line = Text(Self.inline(text, seconds: seconds, accent: session.preferences.palette.accent, summary: summary))
            .multilineTextAlignment(.leading).lineSpacing(4)
            .frame(maxWidth: .infinity, alignment: .leading)
        if let seconds, seconds >= 0 {
            Button { seek(seconds) } label: { line.contentShape(Rectangle()) }
                .buttonStyle(.plain)
                .accessibilityHint("Play from \(Video.clock(Double(seconds)))")
        } else {
            line.textSelection(.enabled)
        }
    }
}

struct TimestampButton: View {
    let seconds: Int
    let seek: (Int) -> Void

    var body: some View {
        Button { seek(seconds) } label: {
            Label(Video.clock(Double(seconds)), systemImage: "play.fill")
                .monospacedDigit().font(.callout.weight(.medium))
        }
        .buttonStyle(.borderless)
        .accessibilityLabel("Play from \(Video.clock(Double(seconds)))")
    }
}

struct CaptionPassage {
    // Both halves of a split cue keep the original text for word timing
    // and the original start for seeking.
    struct Cue {
        let text: Substring
        let time: Int?
        var end: Int?
    }

    private static let secondsPerWord = 0.38
    private(set) var cues: [Cue]
    private var length: Int
    var start: Int? { cues.first?.time }
    var text: String { cues.map(\.text).joined(separator: " ") }

    private init(_ cue: Cue) {
        cues = [cue]
        length = cue.text.utf16.count
    }

    private mutating func add(_ cue: Cue) {
        cues.append(cue)
        length += 1 + cue.text.utf16.count
    }

    // Look one cue ahead, even across pages. A sentence can finish in the
    // middle of the previous cue, so ask for boundaries with both in context.
    private func paragraphBreak(before cue: Cue, using tokenizer: NLTokenizer) -> String.Index? {
        guard let previous = cues.last, let start, let last = previous.time, let time = cue.time else { return nil }
        let due = time - start >= 20 || length >= 220
        let interval = time - last
        guard due || interval >= 5 else { return nil }

        // Timestamps give starts, not silence. A long cue can fill the gap.
        let words = previous.text.base.split(whereSeparator: \.isWhitespace).count
        let paused = Double(interval) - Double(words) * Self.secondsPerWord >= 4
        guard due || paused else { return nil }

        let text = "\(previous.text) \(cue.text)"
        tokenizer.string = text
        let boundaries = tokenizer.tokens(for: text.startIndex..<text.endIndex).dropFirst()
        let limit = previous.text.utf16.count
        for boundary in boundaries.reversed() {
            let offset = boundary.lowerBound.utf16Offset(in: text)
            if offset == limit + 1 { return previous.text.endIndex }
            if due && offset < limit {
                return String.Index(utf16Offset: offset, in: previous.text)
            }
        }
        // In unpunctuated speech prefer a pause or clause boundary, but
        // keep each scrolling target short enough for a phone.
        let endsClause = previous.text.last.map { ",;:—，".contains($0) } ?? false
        if length >= 380 || (due && (paused || endsClause)) {
            return previous.text.endIndex
        }
        return nil
    }

    static func append(_ lines: [TranscriptPage.Line], to passages: inout [Self], searching: Bool) {
        let tokenizer = NLTokenizer(unit: .sentence)
        for line in lines {
            let cue = Cue(text: line.text[...], time: line.time)
            guard !searching, let last = passages.indices.last, let time = line.time,
                  let previous = passages[last].cues.last, let prior = previous.time, time >= prior else {
                passages.append(Self(cue))
                continue
            }
            guard let split = passages[last].paragraphBreak(before: cue, using: tokenizer) else {
                passages[last].add(cue)
                continue
            }
            if split == previous.text.endIndex {
                passages.append(Self(cue))
            } else {
                var prefix = previous.text[..<split]
                while prefix.last?.isWhitespace == true { prefix.removeLast() }
                let head = Cue(text: prefix, time: prior, end: time)
                let tail = Cue(text: previous.text[split...], time: prior)
                let index = passages[last].cues.count - 1
                passages[last].cues[index] = head
                passages[last].length -= previous.text.utf16.count - head.text.utf16.count
                passages.append(Self(tail))
                passages[last + 1].add(cue)
            }
        }
    }

    /// Cue starts are exact. Estimate word starts within the cue, allowing
    /// for silence before the next line and a missing end on the last one.
    static func spokenEnd(in text: String, start: Int, next: Int?, position: Double) -> String.Index {
        let elapsed = position - Double(start)
        guard elapsed >= 0 else { return text.startIndex }
        if let next, position >= Double(next) { return text.endIndex }
        let words = text.matches(of: /\S+/)
        guard !words.isEmpty else { return text.endIndex }
        let interval = next.map { Double($0 - start) / Double(words.count) } ?? secondsPerWord
        let step = min(0.6, interval)
        guard step > 0, elapsed < step * Double(words.count - 1) else { return text.endIndex }
        return words[min(words.count - 1, Int(elapsed / step) + 1)].range.lowerBound
    }

    @MainActor
    func inline(link: VideoLink, position: Double? = nil, next: Int? = nil) -> AttributedString {
        var paragraph = AttributedString()
        for (index, cue) in cues.enumerated() {
            if !paragraph.characters.isEmpty { paragraph += AttributedString(" ") }
            guard let time = cue.time else {
                paragraph += AttributedString(cue.text)
                continue
            }
            let url = YouTubeDestination(link: link, seconds: time).url
            let end = cue.end ?? (index + 1 < cues.count ? cues[index + 1].time : next)
            let word = position.map { Self.spokenEnd(in: cue.text.base, start: time, next: end, position: $0) }
                ?? cue.text.endIndex
            let split = min(cue.text.endIndex, max(cue.text.startIndex, word))
            var spoken = AttributedString(cue.text[..<split])
            spoken.link = url
            spoken.foregroundColor = .primary
            var upcoming = AttributedString(cue.text[split...])
            upcoming.link = url
            upcoming.foregroundColor = .secondary
            paragraph += spoken + upcoming
        }
        return paragraph
    }

    func time(for url: URL, link: VideoLink) -> Int? {
        cues.lazy.compactMap(\.time).first { YouTubeDestination(link: link, seconds: $0).url == url }
    }
}

extension Array where Element == CaptionPassage {
    // O(log n) after a scrub or a backward jump. Untimed introductions
    // remain readable but never drive scrolling.
    func currentPassage(at seconds: Int) -> Int? {
        var lower = 0, upper = count
        while lower < upper {
            let middle = (lower + upper) / 2
            if (self[middle].start ?? -1) <= seconds { lower = middle + 1 }
            else { upper = middle }
        }
        guard lower > 0, self[lower - 1].start != nil else { return nil }
        return lower - 1
    }
}

private struct CaptionText: View {
    let passage: CaptionPassage
    let link: VideoLink?
    let next: Int?
    let player: VideoPlayer
    let synced: Bool
    let current: Bool
    let seek: (Int) -> Void

    private func line(_ link: VideoLink, position: Double?) -> some View {
        Text(passage.inline(link: link, position: position, next: next))
            .lineSpacing(5)
            .environment(\.openURL, OpenURLAction { url in
                guard let time = passage.time(for: url, link: link) else { return .discarded }
                seek(time)
                return .handled
            })
    }

    var body: some View {
        Group {
            if let link, let start = passage.start {
                // A split cue can still be speaking in the preceding paragraph.
                let finishing = passage.cues.last?.end.map { player.seconds >= start && player.seconds < $0 } ?? false
                if synced && (current || finishing) {
                    TimelineView(.animation(minimumInterval: 0.1, paused: !player.playing)) { _ in
                        line(link, position: player.captionPosition(at: Date()))
                    }
                } else {
                    line(link, position: synced && player.seconds < start ? -1 : nil)
                }
            } else {
                Text(passage.text).lineSpacing(5).textSelection(.enabled)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .contextMenu {
            Button("Copy text", systemImage: "doc.on.doc") { UIPasteboard.general.string = passage.text }
            if let link, let start = passage.start {
                ShareLink("Share timestamp", item: YouTubeDestination(link: link, seconds: start).url)
            }
        }
    }
}

struct TranscriptView: View {
    @Environment(Session.self) private var session
    let video: Video
    let player: VideoPlayer
    let seek: (Int) -> Void
    @State private var query = ""
    @State private var passages = [CaptionPassage]()
    @State private var page: TranscriptPage?
    @State private var issue: String?
    @State private var loading = false
    @State private var request = UUID()
    @State private var editing = false

    @State private var following = true
    @State private var requestedPage: Int?
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private var searching: Bool { !query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
    private var synced: Bool {
        !searching && !player.companion && player.ready && !player.failed && !player.ended
    }

    var body: some View {
        let palette = session.preferences.palette
        let active = synced ? passages.currentPassage(at: player.seconds) : nil
        let follow = following && synced
        // A seek can be many pages beyond the visible text. Fetch up to the
        // playhead without waiting for the user to scroll to the footer.
        let catchUp = follow && (passages.last?.cues.last?.time.map { player.seconds >= $0 } ?? false)
        // ScrollViewReader must use the same paragraph indices as ForEach.
        // Source cue IDs diverge as soon as a paragraph contains two cues.
        let target = follow && !(catchUp && page?.next != nil) ? (active ?? passages.indices.first) : nil
        ScrollViewReader { proxy in
            ScrollView {
                if let page, !passages.isEmpty {
                    LazyVStack(alignment: .leading, spacing: 14) {
                        if searching {
                            Text("\(page.count) \(page.count == 1 ? "match" : "matches")")
                                .font(.footnote.weight(.medium)).foregroundStyle(.secondary)
                        }
                        ForEach(passages.indices, id: \.self) { index in
                            let passage = passages[index]
                            CaptionText(passage: passage, link: video.link,
                                        next: index + 1 < passages.count ? passages[index + 1].start : nil,
                                        player: player, synced: synced, current: active == index) { time in
                                if !searching { following = true }
                                seek(time)
                            }
                        }
                        if let issue {
                            Text(issue).foregroundStyle(.secondary)
                            Button("Reload transcript") { Task { await load() } }
                        } else if let start = page.next {
                            ProgressView().frame(maxWidth: .infinity)
                                .id("page-\(start)").onAppear { requestedPage = start }
                        }
                    }.padding(16).libraryCard(palette)
                        .frame(maxWidth: 680).padding(.horizontal, 12).padding(.bottom, 16)
                }
            }
            .accessibilityIdentifier("watchlater.transcript")
            .onScrollPhaseChange { _, phase in
                if phase == .interacting && synced { following = false }
            }
            .onChange(of: target, initial: true) { old, id in
                guard let id else { return }
                withAnimation(reduceMotion || old == nil ? nil : .easeInOut(duration: 0.3)) {
                    proxy.scrollTo(id, anchor: .center)
                }
            }
        }
        .task(id: catchUp ? page?.next : requestedPage) {
            guard let start = page?.next, issue == nil, catchUp || requestedPage == start else { return }
            await load(start: start)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(palette.canvas)
        .overlay { if passages.isEmpty { placeholder } }
        .safeAreaInset(edge:.top, spacing:0) {
            HStack {
                HStack {
                    Image(systemName: "magnifyingglass").foregroundStyle(.secondary)
                    TextField("Find in transcript", text: $query)
                }.padding(10).background(session.preferences.palette.surface, in: Capsule())
                if !following && synced && passages.last?.start != nil {
                    Button("Follow") { following = true }
                        .font(.subheadline.weight(.semibold))
                        .accessibilityLabel("Follow playback")
                }
                Button("Edit transcript", systemImage: "square.and.pencil") { edit() }.labelStyle(.iconOnly)
            }.padding(.horizontal).padding(.vertical,6).background(session.preferences.palette.canvas)
        }
        .scrollDismissesKeyboard(.interactively)
        .refreshable { await load() }
        .task(id: query) { await load(debounce: !query.isEmpty) }
        .onChange(of: session.showingWeb) { _, shown in
            if editing && !shown {
                editing = false
                Task { await load() }
            }
        }
    }

    @ViewBuilder private var placeholder: some View {
        if let issue {
            ContentUnavailableView {
                Label("Couldn’t load transcript", systemImage: "exclamationmark.bubble")
            } description: {
                Text(issue)
            } actions: {
                Button("Try again") { Task { await load() } }
            }
        } else if loading || page == nil {
            ProgressView("Loading transcript…")
        } else if !query.isEmpty {
            ContentUnavailableView.search(text: query)
        } else {
            ContentUnavailableView {
                Label("No transcript yet", systemImage: "captions.bubble")
            } description: {
                Text("Paste captions or choose a text, SRT or WebVTT file.")
            } actions: {
                Button("Add transcript") { edit() }
            }
        }
    }

    private func edit() {
        editing = true
        session.display(.summaries, "captions", video: video)
    }

    private func load(start: Int = 0, debounce: Bool = false) async {
        guard !Task.isCancelled else { return }
        let identifier = UUID()
        let term = query
        request = identifier
        issue = nil
        loading = true
        defer { if request == identifier { loading = false } }
        if start == 0 { page = nil; passages = []; requestedPage = nil }
        guard term.utf16.count <= 500 else {
            issue = "Search for up to 500 characters."
            return
        }
        do {
            if debounce {
                try await Task.sleep(for: .milliseconds(220))
                guard request == identifier, term == query else { return }
            }
            let result = try await session.captions(video, matching: term, start: start)
            guard !Task.isCancelled, request == identifier, term == query else { return }
            if start > 0 && page?.revision != result.revision {
                issue = "The captions changed. Reload to see the current text."
                return
            }
            guard result.next == nil || result.next == start + result.lines.count && !result.lines.isEmpty else {
                throw WatchlaterIssue("The transcript did not finish loading. Please reload it.")
            }
            page = result
            CaptionPassage.append(result.lines, to: &passages,
                                  searching: !term.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
        } catch is CancellationError {
        } catch {
            if !Task.isCancelled, request == identifier, term == query { issue = error.localizedDescription }
        }
    }
}
