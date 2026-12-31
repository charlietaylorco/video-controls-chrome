import SwiftUI
import WebKit

struct SignInView: View {
    @Environment(Session.self) private var session
    @State private var username = ""
    @State private var password = ""
    @State private var repeatPassword = ""
    @State private var create = false
    @State private var busy = false
    @State private var error: String?
    private var palette: Palette { session.preferences.palette }

    var body: some View {
        ScrollView {
            VStack(spacing:20) {
                Image("Brand").resizable().frame(width:68,height:68).clipShape(.rect(cornerRadius:16))
                VStack(spacing:8) {
                    Text("Watchlater").font(.largeTitle.bold()).tracking(-1)
                    Text("Your videos, summaries and notes on every device.").foregroundStyle(.secondary).multilineTextAlignment(.center)
                }
                VStack(alignment:.leading,spacing:16) {
                    Picker("Account",selection:$create) {
                        Text("Sign in").tag(false)
                        Text("Create account").tag(true)
                    }.pickerStyle(.segmented)
                    TextField("Username",text:$username).textContentType(.username)
                        .textInputAutocapitalization(.never).autocorrectionDisabled()
                    Divider()
                    SecureField(create ? "Password · at least 12 characters" : "Password",text:$password)
                        .textContentType(create ? .newPassword : .password)
                    if create {
                        Divider()
                        SecureField("Repeat password",text:$repeatPassword).textContentType(.newPassword)
                        Text("Keep your password safe. Create a recovery code in Account after signing in.").font(.footnote).foregroundStyle(.secondary)
                    }
                    if let error { Text(error).font(.callout).foregroundStyle(.red) }
                    Button(action:submit) {
                        Group {
                            if busy { ProgressView().tint(palette.canvas) }
                            else { Text(create ? "Create account" : "Sign in").bold() }
                        }.frame(maxWidth:.infinity).frame(height:32).foregroundStyle(palette.canvas)
                    }.buttonStyle(.borderedProminent).disabled(username.isEmpty || password.isEmpty)
                    if !create { Button("Use a recovery code") { session.showLoginTools() }.font(.subheadline) }
                }.padding(20).background(palette.surface,in:.rect(cornerRadius:20)).disabled(busy)
                Link("Privacy & help",destination:WatchlaterHost.base.appendingPathComponent("privacy.html")).font(.footnote)
            }.onSubmit(submit).frame(maxWidth:410).padding(.horizontal,20).padding(.vertical,42).frame(maxWidth:.infinity)
        }.background(palette.canvas).scrollDismissesKeyboard(.interactively)
    }

    private func submit() {
        guard !busy else { return }
        if create && password != repeatPassword { error = "The passwords don’t match."; return }
        busy = true
        error = nil
        Task {
            defer { busy = false }
            do { try await session.signIn(username:username,password:password,create:create) }
            catch { self.error = error.localizedDescription }
        }
    }
}

extension Session {
    func signIn(username: String, password: String, create: Bool) async throws {
        guard state == .login, !loading, WatchlaterHost.permits(web.url), web.url?.path == "/" else {
            throw WatchlaterIssue("Wait for Watchlater and try again.")
        }
        let script = """
        const {identity,checkDeviceStorage}=await import('/store.mjs');
        const {signIn}=await import('/api.mjs');
        const {normalizeName,validName}=await import('/crypto.mjs');
        const {explain}=await import('/ui.mjs');
        try {
            if (await identity()) return 'Reopen the app to unlock your saved account.';
            if (!validName(normalizeName(username))) return explain({code:'name'});
            if (create && password.trim().length<12) return explain({code:'short'});
            await checkDeviceStorage();
            await identity(await signIn(username,password,create));
            return '';
        } catch (error) { return explain(error); }
        """
        let message: String = try await withCheckedThrowingContinuation { continuation in
            web.callAsyncJavaScript(script, arguments:["username":username,"password":password,"create":create],
                                    in:nil,in:.page) { result in
                switch result {
                case .success(let value): continuation.resume(returning:value as? String ?? "Couldn’t open your account.")
                case .failure(let error): continuation.resume(throwing:error)
                }
            }
        }
        if !message.isEmpty { throw WatchlaterIssue(message) }
        web.load(URLRequest(url:WatchlaterHost.base.appendingPathComponent("summaries.html")))
    }
}
