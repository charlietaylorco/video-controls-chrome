import SwiftUI

struct VideoDetailView: View {
    let reference: VideoReference
    var match: LibraryMatch?
    var queueFilter: QueueFilter?
    @State private var next: VideoReference?
    @State private var continuedFilter: QueueFilter?
    @State private var speed = 1.0
    @Environment(Session.self) private var session

    var body: some View {
        if let video = session.library.find(next ?? reference) {
            let hit = next == nil ? match : nil
            let existing = session.activePlayer.flatMap { $0.reference == video.reference ? $0 : nil }
            WatchScreen(video: video, match: hit, player: existing ?? VideoPlayer(
                video: video, start: hit?.seconds, autoplay: session.preferences.autoplay,
                queueFilter: continuedFilter ?? queueFilter, speed: speed
            )) { item, rate in
                continuedFilter = session.activePlayer?.queueFilter
                speed = rate
                next = item
            }.id(video.reference)
        } else {
            ContentUnavailableView("Video unavailable", systemImage:"play.slash",
                                   description:Text("This save is no longer in your library."))
        }
    }
}

enum WatchPanel: String, CaseIterable {
    case summary = "Summary", captions = "Captions", notes = "Notes", chat = "Chat"
}

private struct WatchScreen: View {
    @Environment(Session.self) private var session
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.verticalSizeClass) private var vertical
    let video: Video
    let match: LibraryMatch?
    @State var player: VideoPlayer
    let advance: (VideoReference, Double) -> Void
    private var queued: Bool { player.queueFilter != nil }
    private var previewing: Bool { session.previewPlayer === player }
    @State private var details: VideoDetails?
    @State private var draft = ""
    @State private var issue: String?
    @State private var saving = false
    @State private var discard = false
    @State private var explainPiP = false
    @State private var next: Video?
    @State private var countdown: Int?
    @FocusState private var focused: Bool
    @State private var chat = Conversation()
    private var dirty: Bool { details.map { $0.text != draft } ?? false }
    private var palette: Palette { session.preferences.palette }

    var body: some View {
        @Bindable var playback = player
        GeometryReader { proxy in
            let wide = !player.companion && (vertical == .compact || proxy.size.width > 880)
            let layout = wide ? AnyLayout(HStackLayout(spacing:0)) : AnyLayout(VStackLayout(spacing:0))
            let width = wide ? proxy.size.width * 0.56 : proxy.size.width
            let height = min(width * 9 / 16, proxy.size.height * (wide ? 1 : 0.54))
            layout {
                if player.companion {
                    HStack {
                        Label("YouTube PiP", systemImage: "pip").font(.subheadline.weight(.medium))
                        Spacer()
                        Button("Show inline player") { player.endHandoff() }
                            .font(.subheadline.weight(.semibold)).frame(minHeight: 44)
                    }.padding(.horizontal)
                } else {
                    media.frame(width:width, height:max(1,height))
                        .frame(maxHeight:wide ? .infinity : nil).background(.black)
                }
                VStack(spacing:0) {
                    Picker("Video tools", selection:$playback.panel) {
                        ForEach(WatchPanel.allCases, id:\.self) { Text($0.rawValue).tag($0) }
                    }.pickerStyle(.segmented).padding(.horizontal,12).padding(.vertical,8)
                    if let next, !player.companion, !dirty, !saving, player.panel == .summary {
                        Button { advance(next.reference,player.rate) } label: {
                            Label("Next\(countdown.map { " · \($0)s" } ?? "")  \(next.title)",systemImage:"forward.end.fill")
                                .font(.subheadline.weight(.medium)).lineLimit(1).padding(8)
                        }
                    }
                    Divider()
                    switch player.panel {
                    case .summary: summary
                    case .captions: TranscriptView(video: video, player: player, seek: seek)
                    case .notes: notes
                    case .chat: ChatPanel(video:video, conversation:chat)
                    }
                }.frame(maxWidth:.infinity,maxHeight:.infinity).background(palette.surface)
            }
        }
        .background(palette.canvas)
        .navigationTitle(queued ? "Up next" : video.author)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar(.hidden, for:.tabBar)
        .navigationBarBackButtonHidden(dirty || saving)
        .toolbar {
            if dirty || saving {
                ToolbarItem(placement:.topBarLeading) {
                    Button("Discard", role:.destructive) { discard = true }.disabled(saving)
                }
            }
            ToolbarItemGroup(placement:.topBarTrailing) {
                if dirty || saving {
                    Button("Save") { save() }.bold().disabled(saving || draft.utf16.count > 50_000)
                } else if focused {
                    Button("Done") { focused = false }
                } else {
                    if !player.companion && player.rates.count > 1 {
                        Menu {
                            ForEach(player.rates, id:\.self) { speed in
                                Button("\(speed.formatted())×", systemImage:speed == player.rate ? "checkmark" : "speedometer") {
                                    player.changeRate(speed)
                                }
                            }
                        } label: { Text("\(player.rate.formatted())×").monospacedDigit() }.accessibilityLabel("Playback speed")
                    }
                    Menu { menu } label: { Image(systemName:"ellipsis.circle") }.accessibilityLabel("Video actions")
                }
            }
        }
        .confirmationDialog("Discard your changes?", isPresented:$discard, titleVisibility:.visible) {
            Button("Discard changes",role:.destructive) { draft = details?.text ?? ""; focused = false; issue = nil }
            if issue != nil { Button("Reload saved notes",role:.destructive) { Task { await read(force:true) } } }
        }
        .alert("Watch with YouTube PiP", isPresented: $explainPiP) {
            Button("Open YouTube") { handoff(at: player.seconds) }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("Play on signed-in YouTube, then switch back to Watchlater. In a browser, try Picture in Picture from full screen first. Availability depends on YouTube. Notes and Summary stay open, but Watchlater can’t track playback time.")
        }
        .task(id:session.showingWeb) {
            if session.showingWeb { pause() }
            else { await read() }
        }
        .onAppear {
            if let current = session.activePlayer, current.minimized, current !== player, !queued {
                session.previewPlayer = player
                return
            }
            player.minimized = false
            session.activePlayer = player
        }
        .onChange(of: dirty || saving) { _, editing in
            if previewing { session.previewHasDraft = editing }
        }
        .onChange(of: session.activePlayer?.reference) { _, reference in
            // The queue may have advanced to the video being browsed.
            if previewing, reference == video.reference, let current = session.activePlayer {
                current.panel = player.panel
                player = current
                current.minimized = false
                session.previewPlayer = nil
            }
        }
        .onDisappear {
            if previewing { session.previewPlayer = nil }
            guard session.activePlayer === player, session.youtube == nil else { return }
            player.flush()
            if player.playing && !player.companion && !player.ended && !player.failed {
                player.minimized = true
            } else {
                session.activePlayer = nil
            }
        }
        .onChange(of:scenePhase) { _, phase in if phase != .active { player.flush() } }
        .onChange(of:session.youtube?.id) { _, id in if id != nil { pause() } }
        .task(id:player.ended) { await finishQueueItem() }
    }

    private var media: some View {
        ZStack {
            Color.black
                .onGeometryChange(for: CGRect.self) { $0.frame(in: .global) } action: { player.inlineFrame = $0 }
            if previewing {
                Button { session.playPreview() } label: {
                    ZStack {
                        Thumbnail(video: video, flat: true, cover: true)
                        Label(player.seconds > 0 ? "Play from \(Video.clock(Double(player.seconds)))" : "Play",
                              systemImage: "play.fill")
                            .font(.headline).foregroundStyle(.white)
                            .padding(.horizontal, 18).frame(minHeight: 46)
                            .background(.black.opacity(0.8), in: Capsule())
                    }.frame(maxWidth: .infinity, maxHeight: .infinity).contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Play \(video.title)")
                .accessibilityIdentifier("player.playPreview")
            } else if player.failed {
                VStack(spacing:10) {
                    Text("Video unavailable").font(.headline)
                    HStack {
                        Button("Retry",systemImage:"arrow.clockwise") { player.retry() }
                        Button("YouTube",systemImage:"arrow.up.right.square") { openYouTube() }
                    }.buttonStyle(.bordered)
                }.frame(maxWidth:.infinity,maxHeight:.infinity).background(.black).foregroundStyle(.white).tint(.white)
            } else if !player.ready { ProgressView().tint(.white).allowsHitTesting(false) }
        }
    }

    private func pause() {
        player.send("pause")
        player.flush()
    }

    private func openYouTube() {
        if let link = video.link {
            pause()
            session.youtube = .init(link:link,seconds:player.seconds)
        }
    }

    private func seek(_ seconds: Int) {
        if previewing { session.playPreview(at: seconds) }
        else if player.companion { handoff(at: seconds) }
        else { player.seek(seconds) }
    }

    private func handoff(at seconds: Int) {
        guard let link = video.link else { return }
        let destination = YouTubeDestination(link: link, seconds: seconds)
        let alreadyExternal = player.companion
        if !alreadyExternal { player.beginHandoff() }
        if previewing {
            session.previewPlayer = nil
            session.activePlayer = player
        }
        UIApplication.shared.open(destination.url) { opened in
            if !opened {
                if !alreadyExternal { player.endHandoff() }
                session.notify("Couldn’t open YouTube. Try Watch on YouTube instead.")
            }
        }
    }

    @ViewBuilder private var menu: some View {
        if player.companion {
            Button("Show inline player", systemImage: "play.rectangle") { player.endHandoff() }
        } else {
            #if !targetEnvironment(macCatalyst)
            Button("Watch with YouTube PiP", systemImage: "pip") { explainPiP = true }
            #endif
            Button("Watch on YouTube", systemImage:"play.rectangle") { openYouTube() }
            Button("Restart", systemImage:"backward.end") { seek(0) }
            if !previewing { Button("Retry player",systemImage:"arrow.clockwise") { player.retry() } }
        }
        Divider()
        Menu("Lists",systemImage:"folder") {
            ForEach(session.library.lists) { list in
                let selected = video.lists.contains(list.id)
                Button(list.name,systemImage:selected ? "checkmark" : "folder") {
                    session.modify(video,"list",["list":list.id,"value":!selected])
                }
            }
        }
        Menu("Rate",systemImage:"hand.thumbsup") {
            ForEach(["useful","familiar",""],id:\.self) { rating in
                Button(rating.isEmpty ? "Clear rating" : rating.capitalized) { session.modify(video,"rating",["action":rating]) }
            }
        }
        Button(video.reviewed ? "Mark unreviewed" : "Mark reviewed",systemImage:"checkmark.seal") {
            session.modify(video,"mark",["action":"reviewed","value":!video.reviewed])
        }
        VideoActions(video:video, showPlayer:false)
        Button("Reader document",systemImage:"bookmark") { session.display(nil,"reader",video:video) }
    }

    private var summary: some View {
        ScrollView {
            VStack(alignment:.leading,spacing:13) {
                Text(video.title).font(.title3.bold()).tracking(-0.4).textSelection(.enabled)
                HStack {
                    Text(video.saved,style:.date)
                    if !video.category.isEmpty { Text("·"); Text(video.category.capitalized) }
                    Spacer()
                    if let details, !details.summary.isEmpty {
                        ShareLink(item:details.summary) { Image(systemName:"square.and.arrow.up") }.accessibilityLabel("Share summary")
                    }
                }.font(.footnote).foregroundStyle(.secondary)
                if let match, !match.text.isEmpty {
                    Text(match.text).font(.callout).padding(12).background(palette.canvas,in:.rect(cornerRadius:12))
                }
                Divider()
                if let details, !details.summary.isEmpty {
                    SummaryLines(video:video,details:details,seek:seek)
                } else if details != nil {
                    ContentUnavailableView("No summary yet",systemImage:"text.alignleft",description:Text("You can add captions or take notes while watching."))
                    Button("Generate summary…",systemImage:"sparkles") {
                        session.composer = .video(video.link?.url.absoluteString ?? "")
                    }.buttonStyle(.bordered)
                } else { placeholder }
            }.frame(maxWidth:680,alignment:.leading).padding().frame(maxWidth:.infinity)
        }.refreshable { await session.pullToRefresh(); await read() }
    }

    @ViewBuilder private var placeholder: some View {
        if let issue {
            Text(issue).foregroundStyle(.secondary)
            Button("Try again") { Task { await read() } }
        } else { ProgressView() }
    }

    @ViewBuilder private var notes: some View {
        if let details {
            VStack(spacing:4) {
                HStack {
                    Text("Scratchpad").font(.subheadline.bold())
                    Spacer()
                    if !player.companion {
                        Button { draft += (draft.isEmpty || draft.hasSuffix("\n") ? "" : "\n") + Video.clock(Double(player.seconds)) + " "; focused = true }
                            label: { Label(Video.clock(Double(player.seconds)),systemImage:"plus.circle").monospacedDigit() }
                            .disabled(saving)
                    }
                    if dirty && focused { Button("Hide",systemImage:"keyboard.chevron.compact.down") { focused = false }.labelStyle(.iconOnly) }
                }.padding(.horizontal).frame(minHeight:36)
                if let issue {
                    HStack { Text(issue); ShareLink("Share draft",item:draft) }.font(.caption).padding(.horizontal)
                }
                if draft.utf16.count > 50_000 { Text("Shorten this note to 50,000 characters.").font(.caption).foregroundStyle(.red) }
                TextEditor(text:$draft).focused($focused).disabled(saving).accessibilityLabel("Scratchpad")
                    .scrollContentBackground(.hidden).padding(.horizontal,12).scrollDismissesKeyboard(.interactively)
                if !focused, let times = details.noteTimes, !times.isEmpty {
                    ScrollView(.horizontal) {
                        HStack(spacing:18) {
                            ForEach(times, id: \.self) { TimestampButton(seconds: $0, seek: seek) }
                        }.padding(.horizontal).padding(.vertical,6)
                    }
                }
            }
        } else { placeholder }
    }

    private func read(force: Bool = false) async {
        do {
            let saved = try await session.details(video)
            guard !Task.isCancelled, force || !dirty && !saving else { return }
            details = saved
            draft = saved.text
            issue = nil
        } catch is CancellationError {} catch { issue = error.localizedDescription }
    }

    private func save() {
        guard let details else { return }
        saving = true
        Task {
            defer { saving = false }
            do {
                let fields = video.fields.merging(["text":draft,"revision":details.revision]) { old,_ in old }
                let receipt = try await session.perform("notes",fields)
                self.details = VideoDetails(text:draft,revision:receipt.revision ?? details.revision,summary:details.summary,
                                            summaryTimes:details.summaryTimes,noteTimes:nil)
                focused = false
                issue = nil
                saving = false
                await read()
            } catch { player.panel = .notes; issue = error.localizedDescription }
        }
    }

    private func finishQueueItem() async {
        guard let queueFilter = player.queueFilter, player.ended else { return }
        do {
            try await session.perform("queue",video.fields.merging(["action":"remove"]) { old,_ in old })
            try await session.refresh()
            guard let item = session.library.queue.first(where: queueFilter.matches), item.reference != video.reference else { return }
            next = item
            guard session.preferences.autoplay else { return }
            for remaining in (0..<session.preferences.delay).reversed() {
                countdown = remaining + 1
                try await Task.sleep(for:.seconds(1))
            }
            countdown = nil
            if !Task.isCancelled && !player.companion && !dirty && !saving && !focused && player.panel == .summary &&
                scenePhase == .active && !session.showingWeb && session.youtube == nil &&
                session.library.queue.first(where: queueFilter.matches)?.reference == item.reference {
                advance(item.reference,player.rate)
            }
        } catch is CancellationError {} catch { session.notify(error.localizedDescription) }
    }
}

struct SummaryLines: View {
    @Environment(Session.self) private var session
    let video: Video
    let details: VideoDetails
    let seek: (Int) -> Void

    var body: some View {
        let lines = details.summary.components(separatedBy:"\n")
        let times = details.summaryTimes ?? []
        LazyVStack(alignment:.leading,spacing:12) {
            ForEach(lines.indices,id:\.self) { index in
                let text = lines[index].trimmingCharacters(in:.whitespaces)
                let bullet = ["- ","* ","• ","– ","— "].contains { text.hasPrefix($0) }
                if !text.isEmpty {
                    HStack(alignment: .firstTextBaseline, spacing: 9) {
                        if bullet { Text("•").foregroundStyle(.secondary) }
                        TimedText(text: bullet ? String(text.dropFirst(2)) : text,
                                  seconds: times.indices.contains(index) ? times[index] : nil,
                                  summary: true, seek: seek)
                            .font(bullet ? .body : .headline)
                    }.contextMenu {
                        Button("Save takeaway",systemImage:"lightbulb") {
                            session.run {
                                let point = bullet ? lines.prefix(index).filter { line in
                                    ["- ","* ","• ","– ","— "].contains { line.trimmingCharacters(in:.whitespaces).hasPrefix($0) }
                                }.count : -1
                                _ = try await session.native("keep",video.fields.merging(["summary":details.summary, "point":point,
                                    "text":String((bullet ? String(text.dropFirst(2)) : text).prefix(600))]) { old,_ in old },as:Receipt.self)
                                session.notify("Takeaway saved")
                            }
                        }
                        Button("Copy",systemImage:"doc.on.doc") { UIPasteboard.general.string = text }
                    }
                }
            }
        }
    }
}

@MainActor @Observable
private final class Conversation {
    struct Thread: Decodable {
        struct Turn: Decodable, Identifiable { let id,question,answer: String }
        let revision: String
        let turns: [Turn]
    }
    var thread: Thread?
    var question = ""
    var summaryOnly = false
    var sending = false
    var issue: String?
}

private struct ChatPanel: View {
    @Environment(Session.self) private var session
    let video: Video
    @Bindable var conversation: Conversation

    var body: some View {
        VStack {
            ScrollView {
                LazyVStack(alignment:.leading,spacing:12) {
                    ForEach(conversation.thread?.turns ?? []) { turn in
                        Text(turn.question).bold()
                        Text(turn.answer).lineSpacing(3).textSelection(.enabled)
                        Divider()
                    }
                    if let issue = conversation.issue { Text(issue).foregroundStyle(.secondary) }
                    if conversation.thread?.turns.isEmpty == true { Text("Ask a question about this video. Answers use your OpenAI credits.").foregroundStyle(.secondary) }
                }.padding().frame(maxWidth:.infinity,alignment:.leading)
            }.scrollDismissesKeyboard(.interactively)
            Toggle("Use summary only",isOn:$conversation.summaryOnly).font(.footnote).padding(.horizontal)
            HStack {
                TextField("Ask about this video",text:$conversation.question,axis:.vertical).lineLimit(1...4)
                if conversation.sending { ProgressView() }
                else {
                    Button("Send",systemImage:"arrow.up.circle.fill") { Task { await update(send:true) } }
                        .labelStyle(.iconOnly).font(.title2)
                        .disabled(conversation.thread == nil || conversation.question.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty || conversation.question.utf16.count > 2000)
                }
            }.padding(12).background(.quaternary,in:.rect(cornerRadius:18)).padding(.horizontal)
        }.padding(.bottom,8)
        .task { if !conversation.sending { await update(send:false) } }
    }

    private func update(send: Bool) async {
        var fields = video.fields
        let question = conversation.question
        if send {
            fields["question"] = question
            fields["revision"] = conversation.thread?.revision
            fields["summaryOnly"] = conversation.summaryOnly
            conversation.sending = true
        }
        defer { if send { conversation.sending = false } }
        do {
            conversation.thread = try await session.native("chat",fields,as:Conversation.Thread.self)
            if send && conversation.question == question { conversation.question = "" }
            conversation.issue = nil
        } catch { conversation.issue = error.localizedDescription }
    }
}
