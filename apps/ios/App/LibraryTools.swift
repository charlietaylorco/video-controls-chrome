import SwiftUI

struct ManageLists: View {
    @Environment(Session.self) private var session
    @State private var draft: ListDraft?
    struct ListDraft: Identifiable {
        let id = UUID()
        var original: VideoList?
    }

    var body: some View {
        LibraryForm {
            Button("New list",systemImage:"plus") { draft = ListDraft() }
            ForEach(session.library.lists) { list in
                Button { draft = ListDraft(original:list) } label: {
                    LabeledContent {
                        Image(systemName:"pencil")
                    } label: { Label(list.name,systemImage:list.hidden ? "eye.slash" : "folder") }
                }
            }
            Button("Channel and category rules",systemImage:"slider.horizontal.3") { session.display(.summaries,"lists") }
        }
        .navigationTitle("Manage lists")
        .sheet(item:$draft) { ListEditor(list:$0.original) }
    }
}

private struct ListEditor: View {
    @Environment(Session.self) private var session
    @Environment(\.dismiss) private var dismiss
    let list: VideoList?
    @State private var name: String
    @State private var hidden: Bool
    @State private var confirm = false
    @State private var busy = false
    @State private var issue: String?

    init(list: VideoList?) {
        self.list = list
        _name = State(initialValue:list?.name ?? "")
        _hidden = State(initialValue:list?.hidden ?? false)
    }

    var body: some View {
        NavigationStack {
            LibraryForm {
                TextField("List name",text:$name)
                Toggle("Hide videos from the main library",isOn:$hidden)
                if let list, list.id != "shortlist" {
                    Button("Delete list",role:.destructive) { confirm = true }
                        .confirmationDialog("Remove this list? Its videos will stay in your library.",isPresented:$confirm,titleVisibility:.visible) {
                            Button("Delete list",role:.destructive) { save(remove:true) }
                        }
                }
                if let issue { Text(issue).foregroundStyle(.red) }
            }.navigationTitle(list == nil ? "New list" : "Edit list").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement:.cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement:.confirmationAction) {
                    Button("Save") { save() }.disabled(name.trimmingCharacters(in:.whitespaces).isEmpty || name.utf16.count > 60)
                }
            }
        }.disabled(busy).interactiveDismissDisabled(busy).presentationDetents([.medium,.large])
    }

    private func save(remove: Bool = false) {
        busy = true
        Task {
            defer { busy = false }
            var fields: [String:Any] = ["name":name,"hidden":hidden,"remove":remove]
            if let list { fields["id"] = list.id; fields["original"] = list.name; fields["wasHidden"] = list.hidden }
            do {
                _ = try await session.native("manageList",fields,as:Receipt.self)
                try await session.refresh()
                dismiss()
            } catch { issue = error.localizedDescription }
        }
    }
}

struct ReviewList: View {
    @Environment(Session.self) private var session
    var body: some View {
        let videos = session.library.selection().filter { !$0.reviewed && $0.summary }
        LibraryCards(videos: videos)
            .toolbar { LayoutButton() }
            .navigationTitle("Review")
            .overlay {
                if videos.isEmpty { ContentUnavailableView("All caught up",systemImage:"checkmark.circle") }
            }
            .refreshable { await session.pullToRefresh() }
    }
}

struct Takeaways: View {
    struct Idea: Identifiable, Decodable {
        let id, text, title, videoUrl: String
        let seconds: Int?
        let done: Bool
    }
    struct Result: Decodable { let items:[Idea] }
    @Environment(Session.self) private var session
    @State private var ideas: [Idea]?
    @State private var showDone = false
    var body: some View {
        LibraryForm {
            Toggle("Include completed",isOn:$showDone)
            if let ideas {
                let shown = ideas.filter { showDone || !$0.done }
                ForEach(shown) { idea in
                    HStack(alignment:.top) {
                        Button {
                            session.run {
                                _ = try await session.native("takeaways",["id":idea.id,"done":!idea.done],as:Receipt.self)
                                await load()
                            }
                        } label: { Image(systemName:idea.done ? "checkmark.circle.fill" : "circle").font(.title3) }
                            .buttonStyle(.borderless).accessibilityLabel(idea.done ? "Reopen" : "Complete")
                        VStack(alignment:.leading,spacing:6) {
                            Text(idea.text).textSelection(.enabled)
                            if let id = VideoLink(idea.videoUrl)?.id, let video = session.library.items.first(where:{$0.id == id}) {
                                NavigationLink {
                                    VideoDetailView(reference:video.reference,match:LibraryMatch(id:id,savedAt:video.savedAt,source:.summaries,text:"",seconds:idea.seconds))
                                } label: { Text(idea.title).font(.caption).foregroundStyle(.secondary) }
                            } else { Text(idea.title).font(.caption).foregroundStyle(.secondary) }
                        }
                    }
                }
                if shown.isEmpty { Text("Touch and hold a summary point to save it here.").foregroundStyle(.secondary) }
            } else { ProgressView() }
        }.navigationTitle("Takeaways").task { await load() }.refreshable { await load() }
    }
    private func load() async {
        do { ideas = try await session.native("takeaways",as:Result.self).items }
        catch { session.problem = WatchlaterIssue(error.localizedDescription) }
    }
}

struct LibraryInsights: View {
    struct Visit: Decodable { let id,title: String; let start:Int64; let seconds:Double }
    struct Result: Decodable { let visits:[Visit] }
    @Environment(Session.self) private var session
    @State private var history = [Visit]()
    var body: some View {
        let library = session.library.selection()
        LibraryForm {
            Section("Library") {
                LabeledContent("Saved videos",value:library.count.formatted())
                LabeledContent("Summarised",value:library.filter(\.summary).count.formatted())
                LabeledContent("Watched",value:library.filter(\.watched).count.formatted())
                LabeledContent("With notes",value:library.filter(\.notes).count.formatted())
            }
            Section("Watchlater history") {
                if history.isEmpty { Text("No playback recorded.").foregroundStyle(.secondary) }
                ForEach(history.indices,id:\.self) { index in
                    let visit = history[index]
                    VStack(alignment:.leading,spacing:5) {
                        Text(visit.title).lineLimit(2)
                        HStack {
                            Text(Date(timeIntervalSince1970:Double(visit.start)/1000),style:.date)
                            Spacer()
                            Text(Video.clock(visit.seconds)).monospacedDigit()
                        }.font(.caption).foregroundStyle(.secondary)
                    }
                }
            }
        }.navigationTitle("Insights").task {
            do { history = try await session.native("history",as:Result.self).visits }
            catch { session.problem = WatchlaterIssue(error.localizedDescription) }
        }
    }
}

struct AskLibrary: View {
    struct Answer: Decodable { let text,title,videoUrl: String; let seconds: Int? }
    struct Result: Decodable { let answers:[Answer] }
    @Environment(Session.self) private var session
    @State private var question = ""
    @State private var selected = Set<VideoReference>()
    @State private var answers: [Answer]?
    @State private var busy = false
    var body: some View {
        LibraryForm {
            Section {
                TextField("Ask about your summaries",text:$question,axis:.vertical).lineLimit(2...6)
                if busy { ProgressView("Asking…") }
                else {
                    Button("Ask",systemImage:"sparkles") { ask() }
                        .disabled(selected.isEmpty || question.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty || question.utf16.count > 600)
                }
            } footer: { Text("Select up to eight videos. Sending a question uses your OpenAI credits.") }
            if let answers {
                Section("Answers") {
                    if answers.isEmpty { Text("No answers in these summaries.") }
                    ForEach(answers.indices,id:\.self) { i in
                        let answer = answers[i]
                        VStack(alignment:.leading,spacing:6) {
                            Text(answer.text).textSelection(.enabled)
                            if let id = VideoLink(answer.videoUrl)?.id, let video = session.library.items.first(where:{$0.id == id}) {
                                NavigationLink {
                                    VideoDetailView(reference:video.reference, match:LibraryMatch(id:id,savedAt:video.savedAt,source:.summaries,text:"",seconds:answer.seconds))
                                } label: { Text(answer.title).font(.footnote).foregroundStyle(.secondary) }
                            }
                        }
                    }
                }
            }
            Section("Summaries · \(selected.count) selected") {
                ForEach(session.library.selection(.summary)) { video in
                    let checked = selected.contains(video.reference)
                    Button {
                        if checked { selected.remove(video.reference) } else { selected.insert(video.reference) }
                    } label: {
                        Label(video.title,systemImage:checked ? "checkmark.circle.fill" : "circle")
                    }.disabled(!checked && selected.count >= 8)
                }
            }
        }.navigationTitle("Ask your library").disabled(busy).scrollDismissesKeyboard(.interactively)
    }
    private func ask() {
        busy = true
        session.run {
            defer { busy = false }
            answers = try await session.native("ask",["sources":selected.map { ["id":$0.id,"savedAt":$0.savedAt] as [String:Any] },
                                                      "question":question],as:Result.self).answers
        }
    }
}
