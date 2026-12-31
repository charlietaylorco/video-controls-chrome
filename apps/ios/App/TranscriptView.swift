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

struct TranscriptView: View {
    @Environment(Session.self) private var session
    let video: Video
    let seek: (Int) -> Void
    @State private var query = ""
    @State private var lines = [TranscriptPage.Line]()
    @State private var page: TranscriptPage?
    @State private var issue: String?
    @State private var loading = false
    @State private var request = UUID()
    @State private var editing = false

    var body: some View {
        LibraryForm {
            if let page, !lines.isEmpty {
                Section {
                    ForEach(lines) { line in
                        TimedText(text: line.text, seconds: line.time, seek: seek)
                        .padding(.vertical, 5)
                        .contextMenu {
                            Button("Copy text", systemImage: "doc.on.doc") { UIPasteboard.general.string = line.text }
                            if let time = line.time, let url = video.link?.url {
                                ShareLink("Share timestamp", item: url.appending(queryItems: [URLQueryItem(name: "t", value: "\(time)s")]))
                            }
                        }
                    }
                } header: {
                    Text("\(lines.count) of \(page.count)")
                }
                if let issue {
                    Text(issue).foregroundStyle(.secondary)
                    Button("Reload transcript") { Task { await load() } }
                } else if loading {
                    ProgressView()
                } else if let start = page.next {
                    Button("Show more") { Task { await load(start: start) } }
                }
            }
        }
        .overlay { if lines.isEmpty { placeholder } }
        .safeAreaInset(edge:.top, spacing:0) {
            HStack {
                HStack {
                    Image(systemName: "magnifyingglass").foregroundStyle(.secondary)
                    TextField("Find in transcript", text: $query)
                }.padding(10).background(session.preferences.palette.surface, in: Capsule())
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
        if start == 0 { page = nil; lines = [] }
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
            page = result
            lines.append(contentsOf: result.lines)
        } catch is CancellationError {
        } catch {
            if !Task.isCancelled, request == identifier, term == query { issue = error.localizedDescription }
        }
    }
}
