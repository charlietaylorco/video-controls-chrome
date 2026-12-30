import SwiftUI

struct LibraryView: View {
    @Environment(Session.self) private var session
    @State private var filter: Library.Filter = .library
    @State private var path: [VideoReference] = []
    @State private var scope: SearchScope = .all
    @State private var result: SearchResult?

    private struct Query: Equatable {
        let text: String
        let scope: SearchScope
        let revision: Int
    }

    private struct SearchResult {
        let query: Query
        var matches: [VideoReference: LibraryMatch] = [:]
        var issue: String?
    }

    var body: some View {
        @Bindable var model = session
        let query = Query(text: session.search.trimmingCharacters(in: .whitespacesAndNewlines),
                          scope: scope, revision: session.searchRevision)
        let active = result?.query == query ? result : nil
        let searching = !query.text.isEmpty && active == nil
        let matches = active?.matches ?? [:]
        NavigationStack(path: $path) {
            let videos = session.library.selection(filter, query: query.text, scope: scope, excerpts: matches)
            List {
                Section {
                    if session.phase == "conflict" || session.phase == "full" {
                        Button {
                            session.display(nil, session.phase == "conflict" ? "resolve" : "export")
                        } label: {
                            Label(session.statusLabel, systemImage: "exclamationmark.icloud").foregroundStyle(.red)
                        }
                    }
                    if let issue = active?.issue {
                        Text(issue).font(.callout).foregroundStyle(.secondary)
                    }
                    VideoRows(videos: videos, excerpts: matches)
                } header: {
                    HStack {
                        Text("\(videos.count) \(videos.count == 1 ? "video" : "videos")")
                        if searching && !videos.isEmpty { ProgressView().controlSize(.small) }
                        Spacer()
                        Label(session.statusLabel, systemImage: session.phase == "synced" ? "checkmark.icloud" : "icloud")
                    }.textCase(nil).accessibilityElement(children: .combine)
                }
            }
            .listStyle(.plain)
            .overlay {
                if videos.isEmpty && !session.loading && active?.issue == nil {
                    if searching {
                        ProgressView("Searching library…")
                    } else if session.library.items.isEmpty {
                        ContentUnavailableView {
                            Label("Build your library", systemImage: "play.rectangle.on.rectangle")
                        } description: {
                            Text("Save a YouTube link or open a backup from the extension. You can also share a video from another app.")
                        } actions: {
                            Button("Add video") { session.composer = .video("") }.buttonStyle(.borderedProminent)
                            Button("Upload backup") { session.files = true }
                        }
                    } else {
                        ContentUnavailableView {
                            Label("No videos here", systemImage: "magnifyingglass")
                        } description: {
                            Text("Try another search or filter. Open a hidden list from Lists.")
                        } actions: {
                            Button("Show all videos") { filter = .library; session.search = "" }
                        }
                    }
                }
            }
            .navigationTitle(filter == .library ? "Library" : filter.rawValue)
            .navigationDestination(for: VideoReference.self) { VideoDetailView(reference: $0, match: matches[$0]) }
            .searchable(text: $model.search, prompt: "Videos, notes and captions")
            .searchScopes($scope) {
                ForEach(SearchScope.allCases, id: \.self) { Text($0.label).tag($0) }
            }
            .task(id: query) {
                guard !query.text.isEmpty else { result = nil; return }
                do {
                    try await Task.sleep(for: .milliseconds(250))
                    let hits = try await session.searchLibrary(query.text, in: query.scope)
                    if !Task.isCancelled { result = SearchResult(query: query, matches: hits) }
                } catch is CancellationError {
                } catch {
                    if !Task.isCancelled { result = SearchResult(query: query, issue: error.localizedDescription) }
                }
            }
            .refreshable { await session.pullToRefresh() }
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Menu {
                        Picker("Filter", selection: $filter) {
                            ForEach(Library.Filter.allCases) { Text($0.rawValue).tag($0) }
                        }
                        Divider()
                        Button("Review", systemImage: "rectangle.stack") { session.display(.summaries, "review") }
                    } label: {
                        Image(systemName: filter == .library ? "line.3.horizontal.decrease.circle" : "line.3.horizontal.decrease.circle.fill")
                    }.accessibilityLabel("Filter library")
                }
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Summaries", systemImage: "text.rectangle") { session.display(.summaries) }
                }
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Add video", systemImage: "plus") { session.composer = .video("") }
                        .keyboardShortcut("n")
                }
            }
            .onChange(of: session.search) { _, value in
                if !value.isEmpty { path.removeAll() }
                else { scope = .all }
            }
        }
    }
}

struct QueueView: View {
    @Environment(Session.self) private var session
    @State private var showHidden = false

    var body: some View {
        let queue = session.library.queue
        let inProgress = session.library.selection(.watching, includeHidden: showHidden)
        NavigationStack {
            List {
                if !queue.isEmpty {
                    Section("Up next") { VideoRows(videos: queue, numbered: true) }
                }
                if !inProgress.isEmpty {
                    Section("In progress") { VideoRows(videos: inProgress) }
                }
            }
            .listStyle(.plain)
            .overlay {
                if queue.isEmpty && inProgress.isEmpty {
                    ContentUnavailableView("Your queue is clear", systemImage: "list.bullet.rectangle",
                       description: Text("Long-press a video in Library to queue it. Unfinished videos also appear here."))
                }
            }
            .navigationTitle("Queue")
            .navigationDestination(for: VideoReference.self) { VideoDetailView(reference: $0) }
            .refreshable { await session.pullToRefresh() }
            .toolbar {
                if !queue.isEmpty {
                    Button("Play queue", systemImage: "play.fill") { session.display(.summaries, "queue") }
                }
                Menu {
                    Toggle("Include hidden lists in progress", isOn: $showHidden)
                    Button("Playback settings", systemImage: "gearshape") { session.display(.options) }
                } label: { Image(systemName: "ellipsis.circle") }.accessibilityLabel("Queue options")
            }
        }
    }
}

struct ListsView: View {
    @Environment(Session.self) private var session
    var body: some View {
        NavigationStack {
            List {
                ForEach(session.library.lists) { list in
                    NavigationLink(value: list) {
                        LabeledContent {
                            Text(session.library.selection(list: list.id).count, format: .number)
                        } label: {
                            Label(list.name, systemImage: list.hidden ? "eye.slash" : "folder")
                        }
                    }
                }
                Section {
                    Button("Manage lists", systemImage: "slider.horizontal.3") { session.display(.summaries, "lists") }
                    Button("YT Lists", systemImage: "play.rectangle.on.rectangle") { session.display(.feed) }
                }
            }
            .navigationTitle("Lists")
            .refreshable { await session.pullToRefresh() }
            .navigationDestination(for: VideoList.self) { list in
                let rows = session.library.selection(list: list.id)
                List { VideoRows(videos: rows) }.listStyle(.plain)
                    .navigationTitle(list.name)
                    .overlay {
                        if rows.isEmpty {
                            ContentUnavailableView("Empty list", systemImage: "folder",
                                description: Text("Open a video and choose Lists to add it here."))
                        }
                    }
            }
            .navigationDestination(for: VideoReference.self) { VideoDetailView(reference: $0) }
        }
    }
}

struct VideoRows: View {
    @Environment(Session.self) private var session
    let videos: [Video]
    var numbered = false
    var excerpts: [VideoReference: LibraryMatch] = [:]

    var body: some View {
        ForEach(videos) { video in
            NavigationLink(value: video.reference) {
                HStack(alignment: .center, spacing: 12) {
                    if numbered { Text(video.queue, format: .number).font(.caption.monospacedDigit()).foregroundStyle(.secondary) }
                    Thumbnail(video: video).frame(width: numbered ? 92 : 108)
                    VStack(alignment: .leading, spacing: 4) {
                        Text(video.title).lineLimit(3).font(.subheadline.weight(.semibold))
                        if !video.author.isEmpty { Text(video.author).font(.caption).lineLimit(1).foregroundStyle(.secondary) }
                        HStack(spacing: 6) {
                            if video.watched { Image(systemName: "checkmark.circle.fill").accessibilityLabel("Watched") }
                            if video.summary { Image(systemName: "text.alignleft").accessibilityLabel("Has a summary") }
                            if video.notes { Image(systemName: "note.text").accessibilityLabel("Has notes") }
                            if video.chat { Image(systemName: "bubble.left").accessibilityLabel("Has chat") }
                            if !numbered && video.queue > 0 { Image(systemName: "list.number").accessibilityLabel("Queued") }
                            Text(video.category.isEmpty ? video.saved.formatted(date: .abbreviated, time: .omitted) : video.category)
                                .lineLimit(1)
                        }.font(.caption2).foregroundStyle(.secondary)
                        if let hit = excerpts[video.reference] {
                            HStack(spacing: 5) {
                                Text(hit.source.label)
                                if let time = hit.seconds {
                                    Label(Video.clock(Double(time)), systemImage: "play.fill").monospacedDigit()
                                }
                            }.font(.caption.weight(.medium)).foregroundStyle(.tint)
                            if !hit.text.isEmpty { Text(hit.text).font(.callout).lineLimit(3) }
                        }
                    }
                }.padding(.vertical, 5)
            }
            .contextMenu {
                if let seconds = excerpts[video.reference]?.seconds { TimestampButton(video: video, seconds: seconds) }
                VideoActions(video: video)
            }
            .swipeActions(edge: .leading) {
                Button(video.watched ? "Unwatched" : "Watched", systemImage: video.watched ? "circle" : "checkmark") {
                    session.modify(video, "mark", ["action": "watched", "value": !video.watched])
                }.tint(.green)
            }
            .swipeActions(edge: .trailing) {
                Button(video.archived ? "Restore" : "Archive", systemImage: video.archived ? "tray.and.arrow.up" : "archivebox") {
                    session.modify(video, "mark", ["action": "archive", "value": !video.archived])
                }.tint(.indigo)
                if !video.playing {
                    Button(video.queue > 0 ? "Unqueue" : "Queue", systemImage: video.queue > 0 ? "minus.circle" : "text.badge.plus") {
                        session.modify(video, "queue", ["action": video.queue > 0 ? "remove" : "last"])
                    }.tint(.orange)
                }
            }
        }
    }
}

struct Thumbnail: View {
    let video: Video
    var body: some View {
        Color(.secondarySystemFill).aspectRatio(16/9, contentMode: .fit)
            .overlay {
                AsyncImage(url: video.link?.thumbnail) { phase in
                    if let image = phase.image { image.resizable().scaledToFill() }
                    else { Image(systemName: "play.rectangle").foregroundStyle(.secondary) }
                }
            }
            .overlay(alignment: .bottomTrailing) {
                if video.duration > 0 {
                    Text(Video.clock(video.duration)).font(.caption2.monospacedDigit().bold())
                        .padding(3).background(.black.opacity(0.75), in: RoundedRectangle(cornerRadius: 4))
                        .foregroundStyle(.white).padding(5)
                }
            }
            .overlay(alignment: .bottomLeading) {
                if video.inProgress && video.progress > 0 {
                    GeometryReader { proxy in
                        Rectangle().fill(.orange).frame(width: proxy.size.width * video.progress, height: 3)
                    }.frame(height: 3)
                }
            }
            .clipShape(RoundedRectangle(cornerRadius: 9)).accessibilityHidden(true)
    }
}

struct VideoActions: View {
    @Environment(Session.self) private var session
    let video: Video
    var body: some View {
        Button("Watch in Summaries", systemImage: "play.rectangle") { session.display(.summaries, "play", video: video) }
        if !video.playing {
            if video.queue != 1 {
                Button("Play next", systemImage: "text.insert") { session.modify(video, "queue", ["action": "first"]) }
            }
            Button(video.queue > 0 ? "Remove from queue" : "Add to queue", systemImage: video.queue > 0 ? "minus.circle" : "text.append") {
                session.modify(video, "queue", ["action": video.queue > 0 ? "remove" : "last"])
            }
        }
        Button(video.watched ? "Mark unwatched" : "Mark watched", systemImage: video.watched ? "circle" : "checkmark.circle") {
            session.modify(video, "mark", ["action": "watched", "value": !video.watched])
        }
        Button(video.archived ? "Restore from Archive" : "Archive", systemImage: "archivebox") {
            session.modify(video, "mark", ["action": "archive", "value": !video.archived])
        }
        Button("Export content", systemImage: "square.and.arrow.up") { session.display(nil, "export", video: video) }
        if let url = video.link?.url { ShareLink("Share link", item: url) }
    }
}

extension Session {
    func pullToRefresh() async {
        do { try await refresh(sync: true) }
        catch is CancellationError { }
        catch { problem = WatchlaterIssue(error.localizedDescription) }
    }
}
