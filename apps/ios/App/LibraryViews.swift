import SwiftUI

struct LibraryView: View {
    @Environment(Session.self) private var session
    @State private var filter: Library.Filter = .library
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
        NavigationStack(path: $model.libraryPath) {
            let videos = session.library.selection(filter, query: query.text, scope: scope, excerpts: matches)
            LibraryCards(videos: videos, filter: $filter, search: !query.text.isEmpty,
                         searching: searching, issue: active?.issue, excerpts: matches)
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
            .navigationTitle("Summaries")
            .navigationBarTitleDisplayMode(.inline)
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
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Menu {
                        Picker("Filter", selection: $filter) {
                            ForEach(Library.Filter.allCases) { Text($0.rawValue).tag($0) }
                        }
                        Divider()
                        NavigationLink("Review",destination:ReviewList())
                    } label: {
                        Image(systemName: filter == .library ? "line.3.horizontal.decrease.circle" : "line.3.horizontal.decrease.circle.fill")
                    }.accessibilityLabel("Filter library")
                }
                ToolbarItem(placement: .topBarTrailing) {
                    LayoutButton()
                }
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Add video", systemImage: "plus") { session.composer = .video("") }
                        .keyboardShortcut("n")
                }
            }
            .onChange(of: session.search) { _, value in
                if !value.isEmpty { session.libraryPath.removeAll() }
                else { scope = .all }
            }
        }
    }
}

enum QueueTab: String, CaseIterable {
    case upNext = "Up next"
    case inProgress = "In progress"

    func videos(in library: Library, includeHidden: Bool) -> [Video] {
        switch self {
        case .upNext: library.queue
        case .inProgress: library.selection(.watching, includeHidden: includeHidden)
        }
    }
}

struct QueueView: View {
    @Environment(Session.self) private var session
    @State private var showHidden = false

    var body: some View {
        let queue = QueueTab.upNext.videos(in: session.library, includeHidden: showHidden)
        let progress = QueueTab.inProgress.videos(in: session.library, includeHidden: showHidden)
        let upNext = session.queueTab == .upNext
        let videos = upNext ? queue : progress
        NavigationStack {
            VStack(spacing: 8) {
                ScrollView(.horizontal) {
                    HStack(spacing: 7) {
                        ForEach(QueueTab.allCases, id: \.self) { tab in
                            LibraryPill(title: tab.rawValue, selected: session.queueTab == tab,
                                        count: tab == .upNext ? queue.count : progress.count) {
                                session.queueTab = tab
                            }
                            .accessibilityIdentifier(tab == .upNext ? "queue.next" : "queue.progress")
                        }
                    }.padding(.horizontal, 16)
                }.scrollIndicators(.hidden)
                LibraryCards(videos: videos, numbered: upNext)
                    .id(session.queueTab)
                    .overlay {
                        if videos.isEmpty {
                            ContentUnavailableView(upNext ? "Your queue is clear" : "Nothing in progress",
                                systemImage: upNext ? "list.bullet.rectangle" : "play.circle",
                                description: Text(upNext ? "Add a video to your queue from Library." :
                                    "Videos you start watching in Watchlater will appear here."))
                        }
                    }
            }
            .background(session.preferences.palette.canvas)
            .navigationTitle("Queue")
            .navigationBarTitleDisplayMode(.inline)
            .navigationDestination(for: VideoReference.self) { VideoDetailView(reference: $0) }
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    if upNext, let first = queue.first {
                        NavigationLink { VideoDetailView(reference: first.reference, queued: true) } label: {
                            Label("Play queue", systemImage: "play.fill")
                        }
                    }
                }
                ToolbarItem(placement: .topBarTrailing) { LayoutButton() }
                ToolbarItem(placement: .topBarTrailing) {
                    Menu {
                        Toggle("Include hidden lists in progress", isOn: $showHidden)
                        NavigationLink("Playback settings", destination: DisplaySettings())
                    } label: { Image(systemName: "ellipsis.circle") }.accessibilityLabel("Queue options")
                }
            }
        }
    }
}

struct ListsView: View {
    @Environment(Session.self) private var session

    var body: some View {
        let palette = session.preferences.palette
        NavigationStack {
            ScrollView {
                LazyVGrid(columns: [GridItem(.adaptive(minimum: 290), spacing: 16)], spacing: 12) {
                    ForEach(session.library.lists) { list in
                        let videos = session.library.selection(list: list.id)
                        NavigationLink(value: list) {
                            HStack(spacing: 14) {
                                Group {
                                    if let video = videos.first, !list.hidden {
                                        Thumbnail(video: video, cover: true)
                                    } else {
                                        RoundedRectangle(cornerRadius: 9).fill(palette.canvas)
                                            .aspectRatio(16/9, contentMode: .fit)
                                            .overlay { Image(systemName: list.hidden ? "eye.slash" : "folder").font(.title2) }
                                    }
                                }.frame(width: 104)
                                VStack(alignment: .leading, spacing: 5) {
                                    Text(list.name).font(.headline).tracking(-0.25)
                                    Text("\(videos.count) \(videos.count == 1 ? "video" : "videos")\(list.hidden ? " · Hidden" : "")")
                                        .font(.caption.weight(.medium)).foregroundStyle(.secondary)
                                }
                                Spacer(minLength: 0)
                                Image(systemName: "chevron.right").font(.caption.bold()).foregroundStyle(.tertiary)
                            }.padding(12).libraryCard(palette)
                        }.buttonStyle(.plain)
                    }
                }
                HStack(spacing: 10) {
                    NavigationLink { ManageLists() } label: { Label("Manage lists", systemImage: "slider.horizontal.3") }
                    Spacer()
                    Button("YT Lists", systemImage: "play.rectangle.on.rectangle") { session.display(.feed) }
                }.font(.subheadline.weight(.medium)).padding(16).libraryCard(palette)
            }
            .contentMargins(.horizontal, 16, for: .scrollContent)
            .contentMargins(.top, 10, for: .scrollContent)
            .background(palette.canvas)
            .navigationTitle("Lists").navigationBarTitleDisplayMode(.inline)
            .refreshable { await session.pullToRefresh() }
            .navigationDestination(for: VideoList.self) { list in
                let rows = session.library.selection(list: list.id)
                LibraryCards(videos: rows)
                    .navigationTitle(list.name)
                    .toolbar { LayoutButton() }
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
            OpenVideo(video:video,start:excerpts[video.reference]?.seconds) {
                VStack(alignment: .leading, spacing: 0) {
                    HStack(alignment: .center, spacing: 12) {
                        Thumbnail(video: video, numbered: numbered).frame(width: 104)
                        VStack(alignment: .leading, spacing: 5) {
                            if !video.author.isEmpty {
                                Text(video.author).font(.caption.weight(.medium)).lineLimit(1).foregroundStyle(.secondary)
                            }
                            Text(video.title).lineLimit(3).font(.subheadline.weight(.semibold)).tracking(-0.2)
                            HStack(spacing: 6) {
                                if video.watched { Image(systemName: "checkmark.circle.fill").accessibilityLabel("Watched") }
                                if video.summary { Image(systemName: "text.alignleft").accessibilityLabel("Has a summary") }
                                if video.notes { Image(systemName: "note.text").accessibilityLabel("Has notes") }
                                if video.chat { Image(systemName: "bubble.left").accessibilityLabel("Has chat") }
                                if !numbered && video.queue > 0 { Image(systemName: "list.number").accessibilityLabel("Queued") }
                                Text(video.category.isEmpty ? video.saved.formatted(date: .abbreviated, time: .omitted) : video.category.capitalized)
                                    .lineLimit(1)
                            }.font(.caption2).foregroundStyle(.secondary)
                        }
                        Spacer(minLength: 0)
                    }
                    if let hit = excerpts[video.reference] {
                        VStack(alignment: .leading, spacing: 4) {
                            Text(hit.source.label).font(.caption.weight(.medium)).foregroundStyle(.tint)
                            if !hit.text.isEmpty || hit.seconds != nil {
                                Text(TimedText.inline(hit.text, seconds: hit.seconds, accent: session.preferences.palette.accent))
                                    .font(.callout).lineLimit(3).truncationMode(.middle)
                            }
                        }.padding(.top, 6)
                    }
                }
            }
            .multilineTextAlignment(.leading)
            .listRowInsets(EdgeInsets(top: 17, leading: 27, bottom: 17, trailing: 27))
            .listRowBackground(Color.clear.libraryCard(session.preferences.palette).padding(.horizontal, 16).padding(.vertical, 5))
            .listRowSeparator(.hidden)
            .contextMenu {
                if let seconds = excerpts[video.reference]?.seconds {
                    OpenVideo(video: video, start: seconds) {
                        Label("Play from \(Video.clock(Double(seconds)))", systemImage: "play.fill")
                    }
                }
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
    var flat = false
    var numbered = false
    var cover = false
    var body: some View {
        Color(.secondarySystemFill).aspectRatio(16/9, contentMode: .fit)
            .overlay {
                AsyncImage(url: video.link?.thumbnail) { phase in
                    if let image = phase.image { image.resizable().scaledToFill() }
                    else { Image(systemName: "play.rectangle").foregroundStyle(.secondary) }
                }
            }
            .overlay(alignment: .bottomTrailing) {
                if video.duration > 0 && !cover {
                    Text(Video.clock(video.duration)).font(.caption2.monospacedDigit().bold())
                        .padding(3).background(.black.opacity(0.75), in: RoundedRectangle(cornerRadius: 4))
                        .foregroundStyle(.white).padding(5)
                }
            }
            .overlay(alignment: .bottomLeading) {
                if !cover && video.inProgress && video.progress > 0 {
                    GeometryReader { proxy in
                        Rectangle().fill(.orange).frame(width: proxy.size.width * video.progress, height: 3)
                    }.frame(height: 3)
                }
            }
            .overlay(alignment: .topLeading) {
                if numbered {
                    Text(video.queue.formatted()).font(.caption.monospacedDigit().bold())
                        .padding(.horizontal, 7).padding(.vertical, 3)
                        .background(.black.opacity(0.75), in: Capsule()).foregroundStyle(.white).padding(6)
                }
            }
            .clipShape(RoundedRectangle(cornerRadius: flat ? 0 : 9)).accessibilityHidden(true)
    }
}

struct VideoActions: View {
    @Environment(Session.self) private var session
    let video: Video
    var showPlayer = true
    var body: some View {
        if showPlayer {
            NavigationLink { VideoDetailView(reference:video.reference) } label: { Label("Watch in Watchlater", systemImage:"play.rectangle") }
            if let link = video.link {
                Button("Watch on YouTube", systemImage:"arrow.up.right.square") {
                    session.youtube = .init(link:link,seconds:Int(video.resume))
                }
            }
        }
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
