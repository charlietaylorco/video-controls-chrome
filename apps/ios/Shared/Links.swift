import Foundation

enum WatchlaterHost {
    static let name = "watchlater-library.charlie-36f.workers.dev"
    static let base = URL(string: "https://\(name)/")!

    static func permits(_ url: URL?) -> Bool {
        guard let url, url.scheme == "https", url.host == name, url.user == nil,
              url.password == nil, url.port == nil || url.port == 443 else { return false }
        return ["/", "/index.html", "/summaries.html", "/options.html", "/watch.html", "/feed.html"].contains(url.path)
    }

    static func permitsDownload(_ url: URL) -> Bool {
        url.absoluteString.hasPrefix("blob:" + base.absoluteString) ||
            ["watchlater.mjs", "watchlater-mcp.mjs", "openapi.json"].contains {
                url == base.appendingPathComponent($0)
            }
    }

    static func downloadName(_ name: String) -> String? {
        let allowed = ["mvsbackup", "md", "txt", "json", "jsonl", "csv", "srt", "vtt", "zip", "mjs"]
        let file = URL(fileURLWithPath: name).lastPathComponent
        guard file == name, !file.hasPrefix("."), file.utf8.count <= 180,
              !file.contains("\\"), file.rangeOfCharacter(from: .controlCharacters) == nil,
              allowed.contains((file as NSString).pathExtension.lowercased()) else { return nil }
        return file
    }
}

struct VideoLink: Hashable, Sendable {
    let id: String

    init?(id: String) {
        guard id.utf8.count == 11, id.utf8.allSatisfy({ (48...57).contains($0) ||
            (65...90).contains($0) || (97...122).contains($0) || $0 == 45 || $0 == 95 }) else { return nil }
        self.id = id
    }

    init?(_ input: String) {
        let cleaned = input.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let parts = URLComponents(string: cleaned), let host = parts.host?.lowercased(),
              let scheme = parts.scheme?.lowercased(), ["http", "https"].contains(scheme),
              parts.user == nil, parts.password == nil, parts.port == nil else { return nil }
        let path = parts.path.split(separator: "/")
        let id: String?
        switch host {
        case "youtu.be" where path.count == 1:
            id = String(path[0])
        case "www.youtube.com", "youtube.com", "m.youtube.com", "music.youtube.com",
             "youtube-nocookie.com", "www.youtube-nocookie.com":
            if parts.path == "/watch" {
                id = parts.queryItems?.first(where: { $0.name == "v" })?.value
            } else if path.count == 2 && ["shorts", "embed", "live"].contains(String(path[0])) {
                id = String(path[1])
            } else { return nil }
        default: return nil
        }
        guard let id else { return nil }
        self.init(id: id)
    }

    static func sharedText(_ text: String) -> VideoLink? {
        for component in text.prefix(32_768).split(whereSeparator: \.isWhitespace) {
            if let value = VideoLink(String(component)) { return value }
        }
        return nil
    }

    var url: URL { URL(string: "https://www.youtube.com/watch?v=\(id)")! }
    var thumbnail: URL { URL(string: "https://i.ytimg.com/vi/\(id)/mqdefault.jpg")! }
}
