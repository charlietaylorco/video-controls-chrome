import Foundation

struct VideoList: Identifiable, Decodable, Hashable, Sendable {
    let id: String
    let name: String
    let hidden: Bool
}

struct Video: Identifiable, Decodable, Equatable, Sendable {
    let id: String
    let savedAt: Int64
    let title: String
    let author: String
    let category: String
    let duration: Double
    let resume: Double
    let played: Double
    let watched: Bool
    let watching: Bool
    let archived: Bool
    let notes: Bool
    let chat: Bool
    let reviewed: Bool
    let summary: Bool
    let rating: String
    let lists: [String]
    let status: String
    let queue: Int
    let playing: Bool

    var link: VideoLink? { VideoLink(id: id) }
    var progress: Double { duration > 0 ? min(max(resume / duration, 0), 1) : 0 }
    var saved: Date { Date(timeIntervalSince1970: Double(savedAt) / 1_000) }
    var reference: VideoReference { VideoReference(id: id, savedAt: savedAt) }
    var inProgress: Bool { watching && !watched && !archived }

    static func clock(_ seconds: Double) -> String {
        let time = Int(max(0, min(seconds, 31_536_000)))
        return time >= 3_600
            ? String(format: "%d:%02d:%02d", time / 3_600, time / 60 % 60, time % 60)
            : String(format: "%d:%02d", time / 60, time % 60)
    }
}

struct QueueFilter: Equatable, Sendable {
    var categories: Set<String> = []
    var lists: Set<String> = []
    var active: Bool { !categories.isEmpty || !lists.isEmpty }

    func matches(_ video: Video) -> Bool {
        (categories.isEmpty || categories.contains(video.category)) &&
        (lists.isEmpty || !lists.isDisjoint(with: video.lists))
    }
}

struct VideoReference: Hashable, Identifiable, Sendable {
    let id: String
    let savedAt: Int64
}

enum SearchScope: String, CaseIterable, Decodable, Sendable {
    case all, summaries, notes, transcripts

    var label: String {
        switch self {
        case .all: "All"
        case .summaries: "Summaries"
        case .notes: "Notes"
        case .transcripts: "Captions"
        }
    }
}

struct LibraryMatch: Decodable, Sendable {
    let id: String
    let savedAt: Int64
    let source: SearchScope
    let text: String
    let seconds: Int?

    var reference: VideoReference { VideoReference(id: id, savedAt: savedAt) }
}

struct Library: Decodable, Sendable {
    let lists: [VideoList]
    let items: [Video]
    var playback: SafariPreferences?

    static var empty: Self { Self(lists: [], items: []) }
    enum Filter: String, CaseIterable, Identifiable {
        case library = "All videos"
        case unwatched = "To watch"
        case watching = "In progress"
        case watched = "Watched"
        case saved = "Saved only"
        case summary = "Summarised"
        case notes = "With notes"
        case archive = "Archive"
        var id: String { rawValue }
    }

    var queue: [Video] {
        items.filter { $0.queue > 0 }.sorted { $0.queue < $1.queue }
    }

    func find(_ key: VideoReference) -> Video? { items.first { $0.reference == key } }

    func selection(_ filter: Filter = .library, list: String? = nil, query: String = "",
                   includeHidden: Bool = false, scope: SearchScope = .all,
                   excerpts: [VideoReference: LibraryMatch] = [:]) -> [Video] {
        let hidden = Set(lists.filter(\.hidden).map(\.id))
        let words = query.split(whereSeparator: \.isWhitespace)
        let matches = items.filter { video in
            if let list {
                guard video.lists.contains(list) else { return false }
            } else if !includeHidden && !hidden.isDisjoint(with: video.lists) { return false }
            if !words.isEmpty && excerpts[video.reference] == nil {
                guard scope == .all else { return false }
                let fields = [video.id, video.title, video.author, video.category]
                guard words.allSatisfy({ word in fields.contains { $0.localizedStandardContains(String(word)) } })
                else { return false }
            }
            if filter == .archive { return video.archived }
            if video.archived { return false }
            return switch filter {
            case .library: true
            case .unwatched: !video.watched && !video.watching
            case .watching: video.inProgress
            case .watched: video.watched
            case .saved: video.status == "saved"
            case .summary: video.summary
            case .notes: video.notes
            case .archive: false
            }
        }
        return filter == .watching ? matches.sorted { $0.played > $1.played } : matches
    }
}
