import SwiftUI
import UniformTypeIdentifiers

extension UTType {
    static let watchlaterBackup = UTType(exportedAs: "co.charlietaylor.watchlater.backup", conformingTo: .data)
}

@main
struct WatchlaterApp: App {
    @State private var session = Session()

    var body: some Scene {
        WindowGroup {
            if ProcessInfo.processInfo.environment["WATCHLATER_TESTING"] != "1" {
                RootView()
                    .environment(session)
                    .tint(session.preferences.palette.accent)
                    .preferredColorScheme(session.preferences.scheme)
            } else {
                // The integration suite creates its own ephemeral window.
                Color.clear
            }
        }
    }
}

struct RootView: View {
    @Environment(Session.self) private var session
    @Environment(\.scenePhase) private var scenePhase
    @State private var launch = Launchpad.shared

    var body: some View {
        @Bindable var model = session
        ZStack {
            session.preferences.palette.canvas.ignoresSafeArea()
            if session.state == .login && !session.showingWeb { SignInView() }
            if session.state == .ready {
                TabView(selection: $model.selection) {
                    Tab("Library", systemImage: "play.rectangle.on.rectangle", value: .library) { LibraryView().playerInset(.library) }
                    Tab("Queue", systemImage: "list.bullet.rectangle", value: .queue) { QueueView().playerInset(.queue) }
                    Tab("Lists", systemImage: "folder", value: .lists) { ListsView().playerInset(.lists) }
                    Tab("More", systemImage: "ellipsis.circle", value: .more) { MoreView().playerInset(.more) }
                        .badge(session.requestCount)
                }
                .overlay { PlaybackLayer() }
                .accessibilityHidden(session.showingWeb)
                .allowsHitTesting(!session.showingWeb)
                .id(session.account?.id)
            }
            // Keep one WebKit process alive across native tabs. This avoids
            // duplicated sync sessions, orphaned players and lost editor drafts.
            VStack(spacing: 0) {
                if session.showingWeb && session.state == .ready {
                    HStack {
                        Button { session.dismissTool() } label: {
                            Label("Done", systemImage: "chevron.backward").frame(minHeight:44)
                        }.disabled(session.importing != nil || session.loading)
                        Spacer()
                        Text(session.toolTitle ?? session.workspace.rawValue).font(.headline)
                        Spacer()
                        Color.clear.frame(width:64,height:1)
                    }.padding(.horizontal).background(.bar)
                    Divider()
                }
                WorkspaceView(session: session)
                if session.loading && session.showingWeb { ProgressView().padding(6) }
            }
            .background(session.preferences.palette.canvas)
            .opacity(webVisible ? 1 : 0)
            .allowsHitTesting(webVisible)
            .accessibilityHidden(!webVisible)
            if session.state == .opening { ProgressView("Opening Watchlater…") }
            if case .failed(let message) = session.state {
                ContentUnavailableView {
                    Label("Library unavailable", systemImage: "wifi.exclamationmark")
                } description: { Text(message) } actions: {
                    Button("Try again") { session.retry() }.buttonStyle(.borderedProminent)
                }
                .background(session.preferences.palette.canvas)
            }
            if let value = session.importing {
                ProgressView(value: value) { Text("Opening backup…") }
                    .padding(28).frame(maxWidth: 300).background(.regularMaterial, in: .rect(cornerRadius: 18))
            }
        }
        .disabled(session.importing != nil)
        .overlay(alignment: .top) {
            if let toast = session.toast {
                Text(toast).font(.callout.weight(.medium)).multilineTextAlignment(.center)
                    .padding().background(.thickMaterial, in: Capsule()).padding(.top, 8)
                    .allowsHitTesting(false).accessibilityAddTraits(.isStaticText)
            }
        }
        .overlay {
            if scenePhase == .background {
                session.preferences.palette.canvas.ignoresSafeArea().overlay {
                    Label("Watchlater", systemImage: "play.rectangle.fill").font(.title2.bold())
                }
            }
        }
        .fullScreenCover(item: $model.youtube) { destination in
            YouTubeBrowser(destination:destination).ignoresSafeArea()
        }
        .sheet(item: $model.composer) { item in
            switch item { case .video(let url): AddVideoView(url: url).environment(session) }
        }
        .sheet(item: $model.export) { file in
            SystemShare(url: file.url) {
                if session.export?.id == file.id { session.export = nil }
            }
        }
        .alert(item: $model.problem) { problem in
            Alert(title: Text("Watchlater"), message: Text(problem.message), dismissButton: .default(Text("OK")))
        }
        .confirmationDialog("Confirm change", isPresented: Binding(get: { session.confirm != nil }, set: { shown in
            if !shown, let pending = session.confirm {
                Task { @MainActor in
                    if session.confirm?.id == pending.id { session.confirm = nil; pending.answer(false) }
                }
            }
        }), presenting: session.confirm) { request in
            Button("Confirm", role: .destructive) { session.confirm = nil; request.answer(true) }
            Button("Cancel", role: .cancel) { session.confirm = nil; request.answer(false) }
        } message: { request in Text(request.message) }
        .fileImporter(isPresented: $model.files, allowedContentTypes: [.watchlaterBackup]) { result in
            do { session.receive(try result.get()) }
            catch { session.problem = WatchlaterIssue(error.localizedDescription) }
        }
        .onOpenURL { session.receive($0) }
        .task {
            if !session.isolated { session.removeInterruptedExports() }
            session.boot()
        }
        .onChange(of: scenePhase) { _, phase in if phase == .active { session.foreground() } }
        .onChange(of: launch.request?.id, initial: true) { _, _ in handleLaunch() }
        .onChange(of: session.state) { _, _ in handleLaunch() }
    }

    private var webVisible: Bool {
        session.showingWeb && (session.state == .login || session.state == .ready)
    }

    private func handleLaunch() {
        guard session.state == .ready, let request = launch.request else { return }
        launch.request = nil
        if session.showingWeb { session.closeWeb() }
        switch request.action {
        case .queue:
            session.queueTab = .upNext
            session.selection = .queue
        case .search(let query):
            session.selection = .library
            session.libraryPath.removeAll()
            session.searchPresented = true
            session.search = query
        case .add(let url): session.composer = .video(url)
        }
    }
}
