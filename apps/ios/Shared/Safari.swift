import Foundation

// Only this allowlist may leave the app when a user chooses "Copy settings"
// in Safari. The website never gets the library or any account credentials.
struct SafariPreferences: Codable, Equatable, Sendable {
    var adjustmentStep: Double?
    var overlayIdleHideDelay: Double?
    var hoverPreviewEnabled: Bool?
    var hoverCenterWidthPercent: Double?
    var hoverMiddleWidthPercent: Double?
    var hoverOuterWidthPercent: Double?
    var hoverCenterSpeed: Double?
    var hoverMiddleSpeed: Double?
    var hoverOuterSpeed: Double?
    var ytListsHideFeedVideos: Bool?
    var ytListsFeedRevealDailyLimit: Int?
    var ytListsFeedRevealDayEndMinutes: Int?
    var watchTimerDefaultMinutes: Int?
}

extension ShareInbox {
    func safari(_ input: [String: String]) throws -> [String: String] {
        guard let user = try destination() else { throw Issue.unavailable }
        switch input["action"] {
        case "destination":
            return ["id": user.id, "name": user.name]
        case "preferences":
            guard input["account"] == user.id else { throw Issue.changed }
            let settings = try preferences(for: user)
            return ["preferences": String(decoding: try JSONEncoder().encode(settings), as: UTF8.self)]
        case "save":
            guard input["account"] == user.id else { throw Issue.changed }
            guard let id = input["video"], let link = VideoLink(id: id) else { return ["error": "invalid"] }
            // Save only the canonical link. Never forward the tab URL, page
            // title, tracking parameters or Safari history to the app.
            try append(link, title: "", to: user)
            return ["saved": id]
        default: return ["error": "invalid"]
        }
    }
}
