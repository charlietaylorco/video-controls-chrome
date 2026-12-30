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
                    .tint(.orange)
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
            Color(.systemBackground).ignoresSafeArea()
            if session.state == .ready {
                TabView(selection: $model.selection) {
                    Tab("Library", systemImage: "play.rectangle.on.rectangle", value: .library) { LibraryView() }
                    Tab("Queue", systemImage: "list.bullet.rectangle", value: .queue) { QueueView() }
                    Tab("Lists", systemImage: "folder", value: .lists) { ListsView() }
                    Tab("More", systemImage: "ellipsis.circle", value: .more) { MoreView() }
                        .badge(session.requestCount)
                }
                .accessibilityHidden(session.showingWeb)
                .allowsHitTesting(!session.showingWeb)
                .id(session.account?.id)
            }
            // Keep one WebKit process alive across native tabs. This avoids
            // duplicated sync sessions, orphaned players and lost editor drafts.
            VStack(spacing: 0) {
                if session.showingWeb && session.state == .ready {
                    HStack {
                        Button { session.closeWeb() } label: {
                            Label("Library", systemImage: "chevron.backward")
                        }
                        .disabled(session.importing != nil)
                        Spacer()
                        Text(session.workspace.rawValue).font(.headline)
                        Spacer()
                        Menu {
                            ForEach(Workspace.allCases, id: \.self) { target in
                                Button(target.rawValue) { session.display(target) }
                            }
                            Divider()
                            Button("Account") { session.display(nil, "account") }
                            Button("Export content") { session.display(nil, "export") }
                        } label: { Image(systemName: "ellipsis.circle").font(.title3).frame(width: 44, height: 44) }
                        .accessibilityLabel("Workspace actions")
                    }.padding(.horizontal).background(.bar)
                    Divider()
                }
                WorkspaceView(session: session)
                if session.loading && session.showingWeb { ProgressView().padding(6) }
            }
            .background(Color(.systemBackground))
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
                .background(Color(.systemBackground))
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
                Color(.systemBackground).ignoresSafeArea().overlay {
                    Label("Watchlater", systemImage: "play.rectangle.fill").font(.title2.bold())
                }
            }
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
        session.state == .login || (session.state == .ready && session.showingWeb)
    }

    private func handleLaunch() {
        guard session.state == .ready, let request = launch.request else { return }
        launch.request = nil
        if session.showingWeb { session.closeWeb() }
        switch request.action {
        case .queue: session.selection = .queue
        case .search(let query):
            session.selection = .library
            session.search = query
        case .add(let url): session.composer = .video(url)
        }
    }
}
