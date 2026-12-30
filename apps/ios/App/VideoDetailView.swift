import SwiftUI

struct VideoDetailView: View {
    @Environment(Session.self) private var session
    let reference: VideoReference
    var match: LibraryMatch?
    @State private var details: VideoDetails?
    @State private var editing = false
    @State private var problem: String?

    var body: some View {
        if let video = session.library.find(reference) {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    Button { session.display(.summaries, "play", video: video) } label: {
                        Thumbnail(video: video).overlay {
                            Image(systemName: "play.fill").font(.title2)
                                .padding(18).background(.black.opacity(0.65), in: Circle()).foregroundStyle(.white)
                        }
                    }.buttonStyle(.plain).accessibilityLabel("Open in player")
                    VStack(alignment: .leading, spacing: 6) {
                        Text(video.title).font(.title2.bold()).textSelection(.enabled)
                        if !video.author.isEmpty { Text(video.author).font(.headline).foregroundStyle(.secondary) }
                        Text("Saved \(video.saved.formatted(date: .abbreviated, time: .shortened))")
                            .font(.footnote).foregroundStyle(.secondary)
                    }
                    ViewThatFits(in: .horizontal) {
                        HStack { actions(video) }
                        VStack(alignment: .leading) { actions(video) }
                    }
                    if let match, !match.text.isEmpty {
                        VStack(alignment: .leading, spacing: 8) {
                            HStack {
                                Text(match.source.label).font(.headline)
                                if let time = match.seconds { TimestampButton(video: video, seconds: time) }
                            }
                            Text(match.text).textSelection(.enabled).lineSpacing(3)
                        }
                        .padding().frame(maxWidth: .infinity, alignment: .leading)
                        .background(.quaternary, in: .rect(cornerRadius: 14))
                    }
                    if let details {
                        if !details.summary.isEmpty {
                            Divider()
                            HStack {
                                Text("Summary").font(.headline)
                                Spacer()
                                ShareLink(item: details.summary) { Image(systemName: "square.and.arrow.up") }
                                    .accessibilityLabel("Share summary")
                            }
                            summary(details, for: video)
                        } else if video.status == "saved" {
                            Text("Saved without a summary. Add captions or generate a summary in the player.")
                                .font(.callout).foregroundStyle(.secondary)
                        }
                        Divider()
                        HStack {
                            Text("Scratchpad").font(.headline)
                            Spacer()
                            Button(details.text.isEmpty ? "Write" : "Edit") { editing = true }
                        }
                        if !details.text.isEmpty {
                            Text(details.text).textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading)
                            if let times = details.noteTimes, !times.isEmpty {
                                ScrollView(.horizontal) {
                                    LazyHStack(spacing: 18) {
                                        ForEach(times, id: \.self) { TimestampButton(video: video, seconds: $0) }
                                    }.padding(.vertical, 6)
                                }
                            }
                        } else {
                            Text("No notes yet.").foregroundStyle(.secondary)
                        }
                    } else if let problem {
                        Text(problem).foregroundStyle(.secondary)
                        Button("Try again") { Task { await read(video) } }
                    } else { ProgressView() }
                    Divider()
                    NavigationLink {
                        TranscriptView(video: video)
                    } label: {
                        Label("Search transcript", systemImage: "captions.bubble")
                    }
                    Button("Summary, captions & chat", systemImage: "text.bubble") {
                        session.display(.summaries, "expand", video: video)
                    }
                    Button("Reader document", systemImage: "bookmark") {
                        session.display(nil, "reader", video: video)
                    }
                    Button("Export this video", systemImage: "square.and.arrow.up") {
                        session.display(nil, "export", video: video)
                    }
                }
                .frame(maxWidth: 680).padding().frame(maxWidth: .infinity)
            }
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                if let url = video.link?.url { ShareLink(item: url) }
                Menu { VideoActions(video: video) } label: { Image(systemName: "ellipsis.circle") }
                    .accessibilityLabel("Video actions")
            }
            .task(id: session.showingWeb) { if !session.showingWeb { await read(video) } }
            .refreshable { await session.pullToRefresh(); await read(video) }
            .sheet(isPresented: $editing, onDismiss: { Task { await read(video) } }) {
                if let details { ScratchpadView(video: video, details: details) }
            }
        } else {
            ContentUnavailableView("Video unavailable", systemImage: "play.slash",
                description: Text("This save is no longer in your library."))
        }
    }

    @ViewBuilder
    private func actions(_ video: Video) -> some View {
        Button(video.inProgress && video.resume > 0 ? "Resume \(Video.clock(video.resume))" : "Watch",
               systemImage: "play.fill") { session.display(.summaries, "play", video: video) }
            .buttonStyle(.borderedProminent)
        Menu {
            ForEach(session.library.lists) { list in
                let selected = video.lists.contains(list.id)
                Button(list.name, systemImage: selected ? "checkmark" : "folder") {
                    session.modify(video, "list", ["list": list.id, "value": !selected])
                }
            }
            Divider()
            Button("Manage lists") { session.display(.summaries, "lists") }
        } label: { Label("Lists", systemImage: "folder") }.buttonStyle(.bordered)
        Menu {
            Button("Useful", systemImage: "hand.thumbsup") { session.modify(video, "rating", ["action": "useful"]) }
            Button("Familiar", systemImage: "equal.circle") { session.modify(video, "rating", ["action": "familiar"]) }
            if !video.rating.isEmpty { Button("Clear rating") { session.modify(video, "rating", ["action": ""]) } }
        } label: { Text(video.rating.isEmpty ? "Rate" : video.rating.capitalized) }.buttonStyle(.bordered)
    }

    @ViewBuilder private func summary(_ details: VideoDetails, for video: Video) -> some View {
        let lines = details.summary.components(separatedBy: "\n")
        let times = details.summaryTimes ?? []
        if lines.count == times.count && times.contains(where: { $0 != nil }) {
            VStack(alignment: .leading, spacing: 10) {
                ForEach(lines.indices, id: \.self) { index in
                    if let value = times[index] { TimestampButton(video: video, seconds: value) }
                    if !lines[index].isEmpty {
                        Text(lines[index]).lineSpacing(4).textSelection(.enabled)
                    }
                }
            }
        } else {
            Text(details.summary).textSelection(.enabled).lineSpacing(4)
        }
    }

    private func read(_ video: Video) async {
        do { details = try await session.details(video); problem = nil }
        catch is CancellationError { }
        catch { problem = error.localizedDescription }
    }
}

private struct ScratchpadView: View {
    @Environment(Session.self) private var session
    @Environment(\.dismiss) private var dismiss
    let video: Video
    @State private var original: VideoDetails
    @State private var draft: String
    @State private var issue: String?
    @State private var saving = false
    @State private var discard = false
    @FocusState private var focused: Bool

    init(video: Video, details: VideoDetails) {
        self.video = video
        _original = State(initialValue: details)
        _draft = State(initialValue: details.text)
    }

    var body: some View {
        NavigationStack {
            VStack(alignment: .leading) {
                Text(video.title).lineLimit(2).foregroundStyle(.secondary).font(.callout)
                if let issue {
                    Text(issue).foregroundStyle(.red).font(.callout)
                    HStack {
                        ShareLink("Share draft", item: draft)
                        Button("Reload notes", role: .destructive) { discard = true }
                    }
                    .confirmationDialog("Discard the draft and open the latest notes?", isPresented: $discard,
                                        titleVisibility: .visible) {
                        Button("Discard and reload", role: .destructive) { load() }
                    }
                }
                TextEditor(text: $draft).focused($focused).accessibilityLabel("Scratchpad")
                    .disabled(saving)
                if draft.utf16.count > 50_000 {
                    Text("Shorten this note to 50,000 characters.").font(.footnote).foregroundStyle(.red)
                }
            }
            .padding()
            .navigationTitle("Scratchpad").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() }.disabled(saving) }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save") { save() }
                        .disabled(draft == original.text || saving || draft.utf16.count > 50_000)
                        .keyboardShortcut(.return, modifiers: .command)
                }
            }
            .interactiveDismissDisabled(draft != original.text)
            .onAppear { focused = true }
        }
    }

    private func load() {
        Task {
            do {
                original = try await session.details(video)
                draft = original.text
                issue = nil
            } catch { issue = error.localizedDescription }
        }
    }

    private func save() {
        saving = true
        Task {
            defer { saving = false }
            do {
                var fields = video.fields
                fields["revision"] = original.revision
                fields["text"] = draft
                try await session.perform("notes", fields)
                dismiss()
            } catch { issue = error.localizedDescription }
        }
    }
}
