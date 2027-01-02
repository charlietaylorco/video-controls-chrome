import SwiftUI
import UniformTypeIdentifiers

struct AddVideoView: View {
    @Environment(Session.self) private var session
    @Environment(\.dismiss) private var dismiss
    @State private var url: String
    @State private var title = ""
    @State private var transcript = ""
    @State private var generate = false
    @State private var importing = false
    @State private var saving = false
    @State private var issue: String?

    init(url: String) { _url = State(initialValue: url) }

    var body: some View {
        NavigationStack {
            LibraryForm {
                Section {
                    HStack {
                        TextField("YouTube link", text: $url).textContentType(.URL)
                            .textInputAutocapitalization(.never).autocorrectionDisabled().keyboardType(.URL)
                        PasteButton(payloadType: String.self) { strings in
                            if let text = strings.first { url = VideoLink.sharedText(text)?.url.absoluteString ?? text }
                        }.labelStyle(.iconOnly)
                    }
                    TextField("Title (optional)", text: $title)
                } footer: {
                    if !url.isEmpty && VideoLink(url) == nil { Text("Paste a link to a YouTube video, live stream or Short.") }
                }
                Section {
                    TextField("Paste captions or text", text: $transcript, axis: .vertical).lineLimit(3...9)
                    HStack {
                        Button("Choose a file", systemImage: "doc") { importing = true }
                            .buttonStyle(.borderless)
                        Spacer()
                        if transcript.isEmpty {
                            PasteButton(payloadType: String.self) { values in
                                if let value = values.first { transcript = value }
                            }
                        }
                    }
                } header: {
                    Text("Transcript")
                } footer: {
                    Text("Use a text, SRT or WebVTT file, or copy the transcript from Watchlater for Safari.")
                }
                Section {
                    Toggle("Generate a summary", isOn: $generate)
                } footer: {
                    Text("Summaries use your OpenAI credits and require captions. Connect your accounts in More. You can always summarise later.")
                }
                if let issue { Text(issue).foregroundStyle(.red) }
                if saving { ProgressView("Saving video…") }
            }
            .disabled(saving)
            .navigationTitle("Add video").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() }.disabled(saving) }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save") { save() }.disabled(VideoLink(url) == nil || saving)
                }
            }
            .fileImporter(isPresented: $importing, allowedContentTypes: [.plainText,
                UTType(filenameExtension: "vtt") ?? .text, UTType(filenameExtension: "srt") ?? .text]) { result in
                do {
                    let file = try result.get()
                    let granted = file.startAccessingSecurityScopedResource()
                    defer { if granted { file.stopAccessingSecurityScopedResource() } }
                    let handle = try FileHandle(forReadingFrom: file)
                    defer { try? handle.close() }
                    guard try handle.seekToEnd() <= 8_000_000 else { throw WatchlaterIssue("Choose a file up to 8 MB.") }
                    try handle.seek(toOffset: 0)
                    let data = try handle.readToEnd() ?? Data()
                    guard let content = String(data: data, encoding: .utf8) else { throw WatchlaterIssue("Choose a UTF-8 text file.") }
                    transcript = content
                    issue = nil
                } catch { issue = error.localizedDescription }
            }
            .interactiveDismissDisabled(saving || !transcript.isEmpty)
        }
    }

    private func save() {
        guard let link = VideoLink(url) else { return }
        saving = true
        issue = nil
        Task {
            defer { saving = false }
            do {
                let receipt = try await session.perform("save", ["url": link.url.absoluteString, "title": title,
                                                                  "text": transcript, "generate": generate])
                try await session.refresh()
                session.notify(receipt.exists == true ? "Already in your library" : "Video saved")
                dismiss()
            } catch { issue = error.localizedDescription }
        }
    }
}

struct MoreView: View {
    @Environment(Session.self) private var session

    var body: some View {
        NavigationStack {
            LibraryForm {
                Section {
                    Button { session.display(nil, "account") } label: {
                        HStack {
                            Image("Brand").resizable().frame(width: 46, height: 46)
                                .clipShape(.rect(cornerRadius: 12)).accessibilityHidden(true)
                            VStack(alignment: .leading) {
                                Text("@\(session.account?.name ?? "")").font(.headline).tracking(-0.25)
                                Text("Account and devices").foregroundStyle(.secondary).font(.footnote)
                            }
                            Spacer()
                            Image(systemName: "chevron.right").font(.caption.bold()).foregroundStyle(.tertiary)
                        }.padding(.vertical, 6)
                    }.buttonStyle(.plain)
                    Button {
                        if session.phase == "conflict" { session.display(nil, "resolve") }
                        else { session.run { try await session.refresh(sync: true) } }
                    } label: {
                        HStack {
                            Label("Sync now", systemImage: "arrow.triangle.2.circlepath")
                            Spacer()
                            Text(session.statusLabel).font(.caption.weight(.medium)).foregroundStyle(.secondary)
                        }
                    }
                }
                Section("Watchlater") {
                    Button("Summaries", systemImage: "text.rectangle") { session.selection = .library }
                    NavigationLink { ReviewList() } label: { Label("Review videos",systemImage:"rectangle.stack") }
                    NavigationLink { AskLibrary() } label: { Label("Ask your library",systemImage:"text.bubble") }
                    NavigationLink { Takeaways() } label: { Label("Takeaways",systemImage:"lightbulb") }
                    NavigationLink { LibraryInsights() } label: { Label("Insights",systemImage:"chart.bar") }
                    Button("Recent saves", systemImage: "bookmark") { session.display(.watch) }
                    Button("YT Lists", systemImage: "play.rectangle.on.rectangle") { session.display(.feed) }
                }
                Section("Your data") {
                    Button("Export content", systemImage: "square.and.arrow.up") { session.display(nil, "export") }
                    Button("Export encrypted backup", systemImage: "lock.doc") { session.display(nil, "backup") }
                    Button("Upload backup", systemImage: "square.and.arrow.down") { session.files = true }
                }
                Section("Connections") {
                    Button("Agents & API", systemImage: "terminal") { session.display(nil, "agents") }
                    Button("Agent requests", systemImage: "tray") { session.display(nil, "inbox") }
                        .badge(session.requestCount)
                    Button("Web connections", systemImage: "link") { session.display(nil, "connections") }
                    NavigationLink { YouTubeSettings() } label: { Label("YouTube & watch history",systemImage:"play.rectangle") }
                    NavigationLink { DisplaySettings() } label: { Label("Settings",systemImage:"gearshape") }
                    #if !targetEnvironment(macCatalyst)
                    NavigationLink {
                        SafariGuide()
                    } label: {
                        Label("Watchlater for Safari", systemImage: "safari")
                    }
                    #endif
                }
                Section {
                    Link(destination: WatchlaterHost.base.appendingPathComponent("privacy.html")) {
                        Label("Privacy & help", systemImage: "hand.raised")
                    }
                    Link(destination: WatchlaterHost.base.appendingPathComponent("agents.html")) {
                        Label("API & MCP guide", systemImage: "book")
                    }
                }
            }
            .labelStyle(ToolLabelStyle(palette: session.preferences.palette))
            .navigationTitle("More")
            .navigationDestination(for:VideoReference.self) { VideoDetailView(reference:$0) }
        }
    }
}

private struct SafariGuide: View {
    var body: some View {
        LibraryForm {
            Section("Set up") {
                Label("In Settings, open Apps → Safari → Extensions. Turn on Watchlater for Safari.", systemImage: "1.circle")
                Label("Allow access on the sites where you want playback controls.", systemImage: "2.circle")
                Label("In Safari’s page menu, choose Watchlater. You can copy playback and Focus settings from this app.", systemImage: "3.circle")
            }
            Section("Watch a video") {
                Label("Tap the speed on a video to see presets, smaller steps and Picture in Picture when available.", systemImage: "speedometer")
                Label("With a keyboard, use Shift and the comma or period key to change speed.", systemImage: "keyboard")
            }
            Section("Save from Safari") {
                Label("On a YouTube video, choose Watchlater in the page menu and check the account name before saving.", systemImage: "bookmark")
                Text("The link stays on this device until you open Watchlater. Saving won’t generate a summary.")
                    .foregroundStyle(.secondary)
            }
            Section("Bring a transcript") {
                Label("Open Show transcript on YouTube. In Watchlater’s Safari menu, choose Preview transcript and check the loaded lines.", systemImage: "captions.bubble")
                Text("Choose Copy transcript, then paste it into Add video or the transcript editor for a saved video. Only copy material you can use.")
                    .foregroundStyle(.secondary)
            }
            Link("Safari extension help", destination: URL(string: "https://support.apple.com/guide/iphone/get-extensions-iphab0432bf6/ios")!)
        }
        .navigationTitle("Safari")
    }
}
