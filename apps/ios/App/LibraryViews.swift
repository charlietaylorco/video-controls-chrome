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
            LibraryCards(videos: videos, search: !query.text.isEmpty,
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
            .safeAreaInset(edge: .bottom, spacing: 0) {
                LibraryControls(filter: $filter, scope: $scope)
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
                    NavigationLink(destination: ReviewList()) {
                        Label("Review", systemImage: "rectangle.stack")
                    }
                }
                ToolbarItem(placement: .topBarTrailing) {
                    LayoutButton()
                }
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Add video", systemImage: "plus") { session.composer = .video("") }
                        .keyboardShortcut("n")
                }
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
    @State private var filter = QueueFilter()
    @State private var filtering = false
    @State private var order: QueueOrder?

    var body: some View {
        let queued = QueueTab.upNext.videos(in: session.library, includeHidden: showHidden)
        let unfinished = QueueTab.inProgress.videos(in: session.library, includeHidden: showHidden)
        let queue = queued.filter(filter.matches)
        let progress = unfinished.filter(filter.matches)
        let upNext = session.queueTab == .upNext
        let videos = upNext ? queue : progress
        let movable = queue.filter { !$0.playing }
        NavigationStack {
            VStack(spacing: 8) {
                if filter.active {
                    QueueFilterPills(filter: $filter, lists: session.library.lists)
                }
                LibraryCards(videos: videos, numbered: upNext)
                    .id(session.queueTab)
                    .overlay {
                        if videos.isEmpty && filter.active {
                            ContentUnavailableView("No matching videos", systemImage: "line.3.horizontal.decrease.circle",
                                description: Text("Remove a filter or choose more categories or lists."))
                        } else if videos.isEmpty {
                            ContentUnavailableView(upNext ? "Your queue is clear" : "Nothing in progress",
                                systemImage: upNext ? "list.bullet.rectangle" : "play.circle",
                                description: Text(upNext ? "Add a video to your queue from Library." :
                                    "Videos you start watching in Watchlater will appear here."))
                        }
                    }
            }
            .background(session.preferences.palette.canvas)
            .safeAreaInset(edge: .bottom, spacing: 0) {
                BrowseBar {
                    ScrollView(.horizontal) {
                        queueTabs(queue.count, progress.count)
                    }.scrollIndicators(.hidden)
                    Rectangle().fill(.secondary.opacity(0.35)).frame(width: 1, height: 24).padding(.horizontal, 3)
                    Button { filtering = true } label: {
                        Image(systemName: filter.active ? "line.3.horizontal.decrease.circle.fill" : "line.3.horizontal.decrease.circle")
                            .frame(width: 44, height: 44)
                    }.accessibilityLabel("Filter queue")
                }
            }
            .sheet(isPresented: $filtering) {
                QueueFilterSheet(filter: $filter, candidates: queued + unfinished, lists: session.library.lists)
                    .presentationDetents([.medium, .large])
            }
            .sheet(item: $order) { draft in
                QueueOrderEditor(order: draft)
            }
            .navigationTitle("Queue")
            .navigationBarTitleDisplayMode(.inline)
            .navigationDestination(for: VideoReference.self) { VideoDetailView(reference: $0) }
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    if upNext, let first = queue.first {
                        NavigationLink { VideoDetailView(reference: first.reference, queueFilter: filter) } label: {
                            Label("Play queue", systemImage: "play.fill")
                        }
                    }
                }
                if upNext && movable.count > 1 {
                    ToolbarItem(placement: .topBarTrailing) {
                        Button("Reorder queue", systemImage: "arrow.up.arrow.down") {
                            order = QueueOrder(movable)
                        }.accessibilityIdentifier("queue.reorder")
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
    private func queueTabs(_ queued: Int, _ unfinished: Int) -> some View {
        HStack(spacing: 7) {
            ForEach(QueueTab.allCases, id: \.self) { tab in
                LibraryPill(title: tab.rawValue, selected: session.queueTab == tab,
                            count: tab == .upNext ? queued : unfinished) {
                    session.queueTab = tab
                }
                .accessibilityIdentifier(tab == .upNext ? "queue.next" : "queue.progress")
            }
        }.padding(.horizontal, 6)
    }
}

struct QueueOrder: Identifiable {
    let id = UUID()
    let original: [Video]
    var rows: [Video]

    init(_ videos: [Video]) {
        original = videos
        rows = videos
    }

    var changed: Bool { !rows.elementsEqual(original, by: { $0.id == $1.id }) }

    mutating func move(_ offsets: IndexSet, to destination: Int) {
        rows.move(fromOffsets: offsets, toOffset: destination)
    }
}

struct QueueOrderEditor: View {
    @Environment(Session.self) private var session
    @Environment(\.dismiss) private var dismiss
    @State var order: QueueOrder
    @State private var saving = false
    @State private var issue: WatchlaterIssue?

    var body: some View {
        NavigationStack {
            List {
                ForEach(Array(order.rows.enumerated()), id: \.element.id) { index, video in
                    HStack(spacing: 10) {
                        Text(order.original[index].queue.formatted())
                            .font(.caption.monospacedDigit().bold()).foregroundStyle(.secondary)
                        Thumbnail(video: video, cover: true).frame(width: 68)
                        VStack(alignment: .leading, spacing: 3) {
                            Text(video.title).font(.subheadline.weight(.semibold)).lineLimit(2)
                            if !video.author.isEmpty {
                                Text(video.author).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                            }
                        }
                        Spacer(minLength: 0)
                        Menu {
                            if index > 0 {
                                Button("Move to top", systemImage: "arrow.up.to.line") { move(video, to: 0) }
                                Button("Move up", systemImage: "arrow.up") { move(video, to: index - 1) }
                            }
                            if index + 1 < order.rows.count {
                                Button("Move down", systemImage: "arrow.down") { move(video, to: index + 2) }
                                Button("Move to bottom", systemImage: "arrow.down.to.line") { move(video, to: order.rows.count) }
                            }
                        } label: {
                            Image(systemName: "ellipsis.circle").frame(width: 44, height: 44)
                        }.accessibilityLabel("Move \(video.title)")
                    }.listRowBackground(session.preferences.palette.surface)
                }
                .onMove { order.move($0, to: $1) }
            }
            .listStyle(.plain)
            .scrollContentBackground(.hidden)
            .background(session.preferences.palette.canvas)
            .environment(\.editMode, .constant(.active))
            .disabled(saving)
            .navigationTitle("Reorder queue")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() }.disabled(saving) }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save") {
                        saving = true
                        Task {
                            defer { saving = false }
                            do {
                                try await session.reorderQueue(order)
                                dismiss()
                            } catch {
                                issue = WatchlaterIssue(error.localizedDescription)
                            }
                        }
                    }.disabled(saving || !order.changed)
                }
            }
            .alert(item: $issue) { Alert(title: Text("Couldn’t reorder queue"), message: Text($0.message)) }
        }
        .interactiveDismissDisabled(saving || order.changed)
    }

    private func move(_ video: Video, to offset: Int) {
        guard let source = order.rows.firstIndex(where: { $0.id == video.id }) else { return }
        withAnimation { order.move(IndexSet(integer: source), to: offset) }
    }
}

private func categoryTitle(_ key: String) -> String {
    key.isEmpty ? "Uncategorised" : key.prefix(1).uppercased() + key.dropFirst()
}

private struct QueueFilterPills: View {
    @Binding var filter: QueueFilter
    let lists: [VideoList]

    var body: some View {
        ScrollView(.horizontal) {
            HStack(spacing: 6) {
                ForEach(filter.categories.sorted(), id: \.self) { key in
                    pill(categoryTitle(key), kind: "category") { filter.categories.remove(key) }
                }
                ForEach(filter.lists.sorted(), id: \.self) { id in
                    pill(lists.first { $0.id == id }?.name ?? "Removed list", kind: "list") { filter.lists.remove(id) }
                }
            }.padding(.horizontal, 16)
        }.scrollIndicators(.hidden)
    }

    private func pill(_ title: String, kind: String, remove: @escaping () -> Void) -> some View {
        Button(action: remove) {
            HStack(spacing: 7) {
                Text(title).lineLimit(1)
                Image(systemName: "xmark").font(.caption2.bold())
            }
            .font(.subheadline.weight(.medium))
            .padding(.vertical, 7).padding(.horizontal, 12)
            .background(.tint.opacity(0.12), in: Capsule())
            .frame(minHeight: 44).contentShape(Rectangle())
        }.accessibilityLabel("Remove \(kind) filter · \(title)")
    }
}

private struct QueueFilterSheet: View {
    @Environment(\.dismiss) private var dismiss
    @Binding var filter: QueueFilter
    let candidates: [Video]
    let lists: [VideoList]

    var body: some View {
        let categories = filter.categories.union(candidates.map(\.category))
        let ids = filter.lists.union(candidates.flatMap(\.lists))
        NavigationStack {
            List {
                Section("Categories") {
                    ForEach(categories.sorted { categoryTitle($0) < categoryTitle($1) }, id: \.self) { key in
                        choice(categoryTitle(key), key: key, selected: $filter.categories)
                    }
                }
                if !ids.isEmpty {
                    Section("Lists") {
                        ForEach(lists.filter { ids.contains($0.id) }) { list in
                            choice(list.name, key: list.id, selected: $filter.lists)
                        }
                        ForEach(filter.lists.subtracting(lists.map(\.id)).sorted(), id: \.self) { id in
                            choice("Removed list", key: id, selected: $filter.lists)
                        }
                    }
                }
            }
            .navigationTitle("Queue filters")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Clear all") { filter = QueueFilter() }.disabled(!filter.active)
                }
                ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } }
            }
        }
    }

    private func choice(_ title: String, key: String, selected: Binding<Set<String>>) -> some View {
        let checked = selected.wrappedValue.contains(key)
        return Button {
            if checked { selected.wrappedValue.remove(key) }
            else { selected.wrappedValue.insert(key) }
        } label: {
            HStack {
                Text(title).foregroundStyle(.primary)
                Spacer()
                if checked { Image(systemName: "checkmark").foregroundStyle(.tint) }
            }.contentShape(Rectangle())
        }.accessibilityAddTraits(checked ? .isSelected : [])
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

private struct BrowseBar<Content: View>: View {
    @ViewBuilder let content: () -> Content

    var body: some View {
        HStack(spacing: 0, content: content)
            .font(.title3)
            .padding(5)
            .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 27))
            .overlay(RoundedRectangle(cornerRadius: 27).stroke(.quaternary, lineWidth: 0.5))
            .shadow(color: .black.opacity(0.1), radius: 8, y: 3)
            .padding(.horizontal, 12).padding(.vertical, 6)
    }
}

private struct LibraryControls: View {
    @Environment(Session.self) private var session
    @Binding var filter: Library.Filter
    @Binding var scope: SearchScope
    @FocusState private var focused: Bool

    var body: some View {
        @Bindable var model = session
        BrowseBar {
            if session.searchPresented {
                Menu {
                    Picker("Search in", selection: $scope) {
                        ForEach(SearchScope.allCases, id: \.self) { Text($0.label).tag($0) }
                    }
                } label: {
                    HStack(spacing: 4) {
                        Text(scope.label).lineLimit(1)
                        Image(systemName: "chevron.down").font(.caption2.bold())
                    }.font(.subheadline.weight(.semibold)).padding(.horizontal, 10).frame(minHeight: 44)
                }.accessibilityLabel("Search in").accessibilityValue(scope.label)
                TextField("Search", text: $model.search)
                    .font(.body).focused($focused).submitLabel(.search)
                    .textInputAutocapitalization(.never).autocorrectionDisabled()
                    .onSubmit { focused = false }
                    .accessibilityLabel("Search videos, notes and captions")
                    .accessibilityIdentifier("library.query")
            } else {
                filters
            }
            Rectangle().fill(.secondary.opacity(0.35)).frame(width: 1, height: 24).padding(.horizontal, 3)
            Menu {
                Picker("Filter library", selection: $filter) {
                    ForEach(Library.Filter.allCases) { Text($0.rawValue).tag($0) }
                }
            } label: {
                Image(systemName: filter == .library ? "line.3.horizontal.decrease" : "line.3.horizontal.decrease.circle.fill")
                    .frame(width: 44, height: 44)
            }.accessibilityLabel("Filter library").accessibilityValue(filter.rawValue)
            Button {
                if session.searchPresented {
                    focused = false
                    session.search = ""
                    scope = .all
                    session.searchPresented = false
                } else {
                    session.searchPresented = true
                }
            } label: {
                Image(systemName: session.searchPresented ? "xmark" : "magnifyingglass")
                    .font(.body.bold()).frame(width: 44, height: 44)
                    .foregroundStyle(session.preferences.palette.canvas)
                    .background(session.preferences.palette.accent, in: Circle())
            }
            .accessibilityLabel(session.searchPresented ? "Close search" : "Search library")
            .accessibilityIdentifier("library.search")
            .keyboardShortcut(session.searchPresented ? .escape : "f", modifiers: session.searchPresented ? [] : .command)
        }
        .onChange(of: session.searchPresented) { _, open in focused = open }
        .onChange(of: scope) { _, _ in focused = session.searchPresented }
    }

    private var filters: some View {
        ScrollViewReader { proxy in
            ScrollView(.horizontal) {
                HStack(spacing: 6) {
                    ForEach(Library.Filter.allCases) { item in
                        LibraryPill(title: item.rawValue, selected: filter == item) { filter = item }
                            .id(item)
                    }
                }.padding(.leading, 3).padding(.trailing, 14)
            }
            .scrollIndicators(.hidden)
            .mask {
                HStack(spacing: 0) {
                    Color.black
                    LinearGradient(colors: [.black, .clear], startPoint: .leading, endPoint: .trailing).frame(width: 14)
                }
            }
            .onChange(of: filter, initial: true) { _, value in
                proxy.scrollTo(value, anchor: .center)
            }
        }
    }
}
