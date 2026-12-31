import SwiftUI
import WebKit

struct WorkspaceView: UIViewRepresentable {
    let session: Session
    func makeUIView(context: Context) -> WKWebView { session.web }
    func updateUIView(_ view: WKWebView, context: Context) {}
}

private final class EventEndpoint: NSObject, WKScriptMessageHandler {
    weak var session: Session?
    init(_ session: Session) { self.session = session }

    @MainActor
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        let frame = message.frameInfo
        let origin = frame.securityOrigin
        guard let session, message.webView === session.web, frame.isMainFrame,
              origin.protocol == "https", origin.host == WatchlaterHost.name,
              origin.port == 0 || origin.port == 443,
              WatchlaterHost.permits(frame.request.url), WatchlaterHost.permits(session.web.url),
              let body = message.body as? String, body.utf8.count < 4096,
              let event = try? JSONDecoder().decode(WebEvent.self, from: Data(body.utf8)) else { return }
        session.handle(event)
    }
}

extension Session: WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate {
    func makeWebView() -> WKWebView {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = isolated ? .nonPersistent() : .default()
        config.limitsNavigationsToAppBoundDomains = true
        config.allowsInlineMediaPlayback = true
        config.allowsPictureInPictureMediaPlayback = true
        // The app's Watch button and queue live outside the YouTube frame.
        // The library decides when to start, including its autoplay setting.
        config.mediaTypesRequiringUserActionForPlayback = []
        config.applicationNameForUserAgent = "WatchlaterIOS/1"
        config.userContentController.add(EventEndpoint(self), name: "watchlater")
        // Advanced tools can still open a summary in the shared workspace.
        // A fixed iframe outside a scrolling ancestor can be clipped by WebKit.
        // Keep it inside that scrollport, including during keyboard resizes.
        config.userContentController.addUserScript(WKUserScript(source: """
        document.addEventListener('close', event => {
          if (!event.target.matches?.('dialog.wl-dialog')) return;
          // The dialog can open another step as it closes.
          setTimeout(() => {
            if (!document.querySelector('dialog[open]')) {
              window.webkit.messageHandlers.watchlater.postMessage(JSON.stringify({v:1,event:'toolClosed'}));
            }
          }, 0);
        }, true);
        if (location.pathname === '/summaries.html') {
          const style=document.createElement('style');
          style.textContent=`
            @media (max-width:740px) {
              body[data-ios] .theatre-video {display:none!important}
              body[data-ios].focus-open:not(.chat-open) .videos {top:0}
              body[data-ios].focus-open:not(.chat-open) .videos .focus-video,
              body[data-ios].focus-open:not(.chat-open) .focus-video .video-details {display:contents}
              body[data-ios].focus-open:not(.chat-open) .focus-video .video-media {
                position:sticky; top:0; flex:none; order:-2; z-index:3;
              }
              body[data-ios].focus-open:not(.chat-open) .focus-video :is(.card-details,.video-copy,.pick-navigation) {
                order:-1; width:100%; flex:none;
              }
              body[data-ios].focus-open.chat-open .videos {top:0;height:calc(var(--stage-height) + var(--browse-height))}
              body[data-ios].focus-open.chat-open .focus-video .video-media {position:relative}
              @media (max-height:499px) {
                body[data-ios].focus-open.chat-open .videos {height:var(--stage-height)}
              }
            }`;
          document.head.append(style);
        }
        """, injectionTime:.atDocumentEnd, forMainFrameOnly:true))
        let page = WKWebView(frame: .zero, configuration: config)
        page.navigationDelegate = self
        page.uiDelegate = self
        page.isOpaque = false
        page.backgroundColor = .systemBackground
        page.scrollView.contentInsetAdjustmentBehavior = .never
        page.scrollView.keyboardDismissMode = .interactive
        return page
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction) async -> WKNavigationActionPolicy {
        guard let url = navigationAction.request.url else { return .cancel }
        if navigationAction.targetFrame?.isMainFrame == false {
            // The isolated player is an iframe. Its own CSP controls YouTube
            // embedding and its frames are ineligible to send bridge events.
            return ["https", "about", "blob"].contains(url.scheme) ? .allow : .cancel
        }
        let fromApp = navigationAction.sourceFrame.isMainFrame && WatchlaterHost.permits(webView.url)
        if fromApp && navigationAction.shouldPerformDownload &&
            WatchlaterHost.permitsDownload(url) {
            return .download
        }
        if WatchlaterHost.permits(url) {
            if navigationAction.targetFrame == nil {
                if fromApp { webView.load(navigationAction.request) }
                return .cancel
            }
            return .allow
        }
        if url.scheme == "https", url.user == nil, url.password == nil,
           navigationAction.navigationType == .linkActivated || (fromApp && navigationAction.targetFrame == nil) {
            await UIApplication.shared.open(url)
        }
        return .cancel
    }

    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        navigationStarted()
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        handleFailure(error)
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        handleFailure(error)
    }

    private func handleFailure(_ error: Error) {
        let error = error as NSError
        if error.domain == NSURLErrorDomain && error.code == NSURLErrorCancelled { return }
        // A link handed to Safari or a download intentionally cancels navigation.
        if error.domain == "WebKitErrorDomain" && error.code == 102 { return }
        fail("Couldn’t open Watchlater. Check your internet connection and try again.")
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        retry()
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping @MainActor (Bool) -> Void) {
        guard frame.isMainFrame, WatchlaterHost.permits(frame.request.url), confirm == nil else {
            completionHandler(false)
            return
        }
        confirm = Confirmation(message: message, answer: completionHandler)
    }

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        download.delegate = self
    }

    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) {
        download.delegate = self
    }

    private var exportRoot: URL {
        FileManager.default.temporaryDirectory.appendingPathComponent("WatchlaterExports", isDirectory: true)
    }

    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse,
                  suggestedFilename: String) async -> URL? {
        guard state == .ready, WatchlaterHost.permits(web.url), export == nil, downloads.isEmpty,
              let name = WatchlaterHost.downloadName(suggestedFilename) else {
            problem = WatchlaterIssue("Finish sharing the current file or choose another export format.")
            return nil
        }
        do {
            let folder = exportRoot.appendingPathComponent(UUID().uuidString, isDirectory: true)
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true,
                attributes: [.protectionKey: FileProtectionType.complete])
            let url = folder.appendingPathComponent(name)
            downloads[ObjectIdentifier(download)] = url
            return url
        } catch {
            problem = WatchlaterIssue("Couldn’t prepare the file. Check space on this device.")
            return nil
        }
    }

    func downloadDidFinish(_ download: WKDownload) {
        guard let url = downloads.removeValue(forKey: ObjectIdentifier(download)) else { return }
        export = ExportFile(url: url)
    }

    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        guard let url = downloads.removeValue(forKey: ObjectIdentifier(download)) else { return }
        discard(url)
        problem = WatchlaterIssue("The export was interrupted. Please try again.")
    }

    func discard(_ url: URL) {
        let folder = url.deletingLastPathComponent()
        guard folder.deletingLastPathComponent().standardizedFileURL == exportRoot.standardizedFileURL,
              UUID(uuidString: folder.lastPathComponent) != nil else { return }
        try? FileManager.default.removeItem(at: folder)
    }

    func removeInterruptedExports() {
        let folders = try? FileManager.default.contentsOfDirectory(at: exportRoot, includingPropertiesForKeys: nil)
        for folder in folders ?? [] { discard(folder.appendingPathComponent("unused")) }
    }
}

struct SystemShare: UIViewControllerRepresentable {
    let url: URL
    let onDismiss: () -> Void
    func makeUIViewController(context: Context) -> UIActivityViewController {
        let sheet = UIActivityViewController(activityItems: [url], applicationActivities: nil)
        sheet.completionWithItemsHandler = { _, _, _, _ in onDismiss() }
        return sheet
    }
    func updateUIViewController(_ controller: UIActivityViewController, context: Context) {}
}
