import SwiftUI

struct OpenVideo<Content: View>: View {
    @Environment(Session.self) private var session
    @AppStorage(YouTubeDestination.preference) private var useYouTube = false
    let video: Video
    var start: Int?
    @ViewBuilder var label: () -> Content
    var body: some View {
        if useYouTube, let link = video.link {
            Button { session.youtube = .init(link:link,seconds:start ?? Int(video.resume)) } label: { label() }
                .buttonStyle(.plain)
        } else {
            NavigationLink(value:video.reference) { label() }
        }
    }
}

struct LayoutButton: View {
    @Environment(Session.self) private var session

    var body: some View {
        Button(session.compactLibrary ? "Show cards" : "Show list",
               systemImage: session.compactLibrary ? "rectangle.grid.1x2" : "list.bullet") {
            session.compactLibrary.toggle()
        }
    }
}

struct LibraryPill: View {
    @Environment(Session.self) private var session
    let title: String
    let selected: Bool
    var count: Int?
    let action: () -> Void

    var body: some View {
        let palette = session.preferences.palette
        Button(action: action) {
            HStack(spacing: 6) {
                Text(title)
                if let count {
                    Text(count.formatted()).font(.caption.monospacedDigit()).opacity(0.75)
                }
            }
            .font(.subheadline.weight(.medium))
            .padding(.horizontal, 14).padding(.vertical, 8)
            .foregroundStyle(selected ? palette.canvas : .primary)
            .background(selected ? palette.accent : palette.surface, in: Capsule())
            .overlay(Capsule().stroke(.quaternary, lineWidth: 0.5))
            .frame(minHeight: 44).contentShape(Rectangle())
        }.buttonStyle(.plain).accessibilityAddTraits(selected ? .isSelected : [])
    }
}

struct LibraryCards: View {
    @Environment(Session.self) private var session
    @Environment(\.dynamicTypeSize) private var typeSize
    let videos: [Video]
    var filter: Binding<Library.Filter>?
    var numbered = false
    var search = false
    var searching = false
    var issue: String?
    var excerpts: [VideoReference: LibraryMatch] = [:]
    @State private var previews: [String:String] = [:]
    private var palette: Palette { session.preferences.palette }

    var body: some View {
        Group {
            if session.compactLibrary || search {
                List {
                    header
                        .listRowBackground(Color.clear).listRowSeparator(.hidden)
                        .listRowInsets(EdgeInsets(top: 0, leading: 0, bottom: 6, trailing: 0))
                    VideoRows(videos: videos, numbered: numbered, excerpts: excerpts)
                }
                .listStyle(.plain).scrollContentBackground(.hidden)
            } else {
                cards
            }
        }
        .background(palette.canvas)
        .refreshable { await session.pullToRefresh() }
    }

    private var header: some View {
        VStack(spacing: 10) {
            if let filter, !search {
                ScrollView(.horizontal) {
                    HStack(spacing: 7) {
                        ForEach(Library.Filter.allCases) { item in
                            LibraryPill(title: item.rawValue, selected: filter.wrappedValue == item) {
                                filter.wrappedValue = item
                            }
                        }
                    }.padding(.horizontal, 16)
                }.scrollIndicators(.hidden)
            }
            HStack {
                Text("\(videos.count) \(videos.count == 1 ? "video" : "videos")")
                if searching { ProgressView().controlSize(.small) }
                Spacer()
                Button {
                    switch session.phase {
                    case "conflict": session.display(nil, "resolve")
                    case "full": session.display(nil, "export")
                    default: Task { await session.pullToRefresh() }
                    }
                } label: {
                    Label(session.statusLabel, systemImage: session.phase == "synced" ? "checkmark.icloud" : "icloud")
                }.buttonStyle(.plain)
            }.font(.footnote.weight(.medium)).foregroundStyle(.secondary).padding(.horizontal, 20)
            if let issue { Text(issue).font(.callout).foregroundStyle(.secondary).padding(.horizontal) }
        }
    }

    private var cards: some View {
        ScrollView {
            LazyVStack(alignment:.leading,spacing:12) {
                header
                LazyVGrid(columns:[GridItem(.adaptive(minimum:typeSize.isAccessibilitySize ? 420 : 308),spacing:18,alignment:.top)],spacing:18) {
                    ForEach(videos) { video in
                        card(video)
                    }
                }.padding(.horizontal,16)
            }.padding(.bottom,20)
        }
        .task(id:session.searchRevision) {
            struct Response: Decodable { let previews:[String:String] }
            if let result = try? await session.native("previews",as:Response.self), !Task.isCancelled {
                previews = result.previews
            }
        }
    }

    private func card(_ video: Video) -> some View {
        VStack(alignment:.leading,spacing:0) {
            OpenVideo(video:video) {
                VStack(alignment:.leading,spacing:0) {
                    Thumbnail(video:video,flat:true,numbered:numbered)
                    VStack(alignment:.leading,spacing:6) {
                        HStack(spacing:5) {
                            Text(video.author.isEmpty ? "YouTube" : video.author).lineLimit(1)
                            Text("·")
                            Text(video.saved.formatted(.relative(presentation:.named, unitsStyle:.abbreviated))).lineLimit(1)
                            Spacer()
                            if video.watched { Image(systemName:"checkmark.circle.fill").accessibilityLabel("Watched") }
                            if video.notes { Image(systemName:"note.text").accessibilityLabel("Has notes") }
                            if !numbered && video.queue > 0 { Image(systemName:"list.number").accessibilityLabel("Queued") }
                        }.font(.caption.weight(.medium)).foregroundStyle(.secondary)
                        Text(video.title).font(.headline).tracking(-0.25).lineLimit(3).multilineTextAlignment(.leading)
                        if let preview = previews[video.id], !preview.isEmpty {
                            Text(preview).font(.subheadline).foregroundStyle(.secondary).lineSpacing(3)
                                .multilineTextAlignment(.leading).lineLimit(3).padding(.top,2)
                        }
                    }.padding(.horizontal,15).padding(.top,13)
                }.contentShape(Rectangle())
            }.buttonStyle(.plain)
            HStack(spacing:4) {
                if !video.category.isEmpty {
                    Text(video.category.capitalized).lineLimit(1).font(.caption.weight(.medium))
                        .padding(.horizontal,9).padding(.vertical,4).background(palette.canvas,in:Capsule())
                }
                Spacer()
                if !video.playing {
                    Button(video.queue > 0 ? "Remove from queue" : "Add to queue",systemImage:video.queue > 0 ? "checkmark.circle.fill" : "text.badge.plus") {
                        session.modify(video,"queue",["action":video.queue > 0 ? "remove" : "last"])
                    }.frame(minWidth:44,minHeight:44).contentShape(Rectangle())
                }
                Menu { VideoActions(video:video) } label: { Image(systemName:"ellipsis").frame(width:44,height:44).contentShape(Rectangle()) }
                    .accessibilityLabel("Video actions")
            }.padding(.leading,15).padding(.trailing,6).padding(.vertical,1).labelStyle(.iconOnly)
        }.libraryCard(palette)
            .contextMenu { VideoActions(video:video) }
    }
}
