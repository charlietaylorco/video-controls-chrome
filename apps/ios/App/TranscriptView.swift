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

struct TimestampButton: View {
    @Environment(Session.self) private var session
    let video: Video
    let seconds: Int

    var body: some View {
        Button {
            session.display(.summaries, "play", video: video, seconds: seconds)
        } label: {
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
    @State private var query = ""
    @State private var lines = [TranscriptPage.Line]()
    @State private var page: TranscriptPage?
    @State private var issue: String?
    @State private var loading = false
    @State private var request = UUID()
    @State private var editing = false

    var body: some View {
        List {
            if let page, !lines.isEmpty {
                Section {
                    ForEach(lines) { line in
                        VStack(alignment: .leading, spacing: 8) {
                            if let time = line.time { TimestampButton(video: video, seconds: time) }
                            Text(line.text).lineSpacing(3).textSelection(.enabled)
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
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
        .listStyle(.plain)
        .overlay { if lines.isEmpty { placeholder } }
        .navigationTitle("Transcript")
        .navigationBarTitleDisplayMode(.inline)
        .searchable(text: $query, prompt: "Find in transcript")
        .toolbar {
            Button("Edit transcript", systemImage: "square.and.pencil") { edit() }
        }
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
