import SwiftUI
import WebKit

struct Heading: Identifiable {
    var id, depth: Int
    var text: String
}

@MainActor
final class Page: NSObject, ObservableObject, WKNavigationDelegate, WKScriptMessageHandler {
    @Published var headings = [Heading]()
    @Published var ready = false
    @Published var failed = false
    @Published var hidden = false
    @Published var back = false
    @Published var previous = false
    @Published var next = false
    @Published var title = ""
    @Published var result = ""
    @Published var link: URL?
    @Published var selection: Mark?
    @Published var tappedAnchor: String?
    @Published var position = ""
    @Published var progress = 0.0
    private var initial: [String:Any] = [:]
    private var id = "", revision = ""
    private var started = false
    private(set) weak var web: WKWebView?

    func resetForReopen() {
        // Ignore outstanding callbacks as soon as the previous page is retired.
        web = nil
        started = false
        failed = false
        ready = false
        selection = nil
        tappedAnchor = nil
        back = false
        result = ""
    }

    func make(_ input: [String:Any]) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.userContentController.add(self, name: "reader")
        let view = WKWebView(frame: .zero, configuration: config)
        view.isOpaque = false
        view.backgroundColor = .clear
        view.navigationDelegate = self
        view.allowsLinkPreview = false
        view.scrollView.contentInsetAdjustmentBehavior = .never
        web = view
        initial = input
        started = false
        id = input["id"] as? String ?? ""
        revision = input["revision"] as? String ?? ""
        guard let file = Bundle.main.url(forResource:"index", withExtension:"html", subdirectory:"dist")
        else { Task { failed = true }; return view }
        view.loadFileURL(file, allowingReadAccessTo: file.deletingLastPathComponent())
        return view
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        let file = Bundle.main.url(forResource:"index", withExtension:"html", subdirectory:"dist")
        decisionHandler(!started && action.targetFrame?.isMainFrame == true && action.request.url == file ? .allow : .cancel)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard webView === web, !started else { return }
        started = true
        send("open", initial)
        initial = [:]
    }
    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        if webView === web { failed = true }
    }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        if webView === web { failed = true }
    }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        if webView === web { failed = true }
    }

    func send(_ type: String, _ fields: [String:Any] = [:]) {
        var message = fields
        message["type"] = type
        if !started {
            if type == "settings" { initial["settings"] = fields["settings"] }
            return
        }
        guard let web else { return }
        web.callAsyncJavaScript("window.sidelit(message)", arguments:["message":message], in:nil, in:.page) {
            [weak self, weak web] result in
            guard let self, let web, web === self.web else { return }
            if case .failure = result { self.failed = true }
        }
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.webView === web, message.frameInfo.isMainFrame, started,
              let data = message.body as? [String:Any], data["v"] as? Int == 1,
              data["id"] as? String == id, data["revision"] as? String == revision else { return }
        switch data["type"] as? String {
        case "ready":
            headings = (data["headings"] as? [[String:Any]] ?? []).compactMap {
                guard let block = $0["block"] as? Int, let label = $0["text"] as? String else { return nil }
                return Heading(id:block, depth:$0["depth"] as? Int ?? 1, text:label)
            }
            ready = true
        case "error": failed = true
        case "tap": withAnimation { hidden.toggle() }
        case "history": back = data["canGoBack"] as? Bool ?? false
        case "link":
            if let path = data["url"] as? String, path.utf8.count <= 4096, let url = URL(string:path),
               ["http","https"].contains(url.scheme?.lowercased()), url.host != nil, url.user == nil, url.password == nil {
                link = url
            }
        case "results":
            let count = data["count"] as? Int ?? 0
            let index = data["index"] as? Int ?? 0
            result = "\(index) / \(count)" + (data["truncated"] as? Bool == true ? "+" : "")
        case "position":
            guard let spot = data["position"] as? String, spot.utf8.count <= 4096,
                  let ratio = data["progress"] as? Double, ratio.isFinite else { return }
            position = spot
            title = data["title"] as? String ?? ""
            progress = min(1,max(0,ratio))
            previous = data["hasPrevious"] as? Bool ?? false
            next = data["hasNext"] as? Bool ?? false
        case "highlight":
            guard let anchor = data["anchor"] as? String, !anchor.isEmpty, anchor.utf8.count <= 65536 else { return }
            tappedAnchor = anchor
        case "selection":
            guard let anchor = data["anchor"] as? String, !anchor.isEmpty, anchor.utf8.count <= 65536,
                  let text = data["text"] as? String else { selection = nil; return }
            selection = Mark(position:position, title:text, anchor:anchor)
        default: break
        }
    }
}

struct Paper: UIViewRepresentable {
    let page: Page
    let snapshot: () throws -> [String:Any]
    func makeUIView(context: Context) -> WKWebView {
        do { return page.make(try snapshot()) }
        catch { Task { page.failed = true }; return WKWebView() }
    }
    func updateUIView(_ view: WKWebView, context: Context) {}
    static func dismantleUIView(_ view: WKWebView, coordinator: ()) {
        view.configuration.userContentController.removeScriptMessageHandler(forName:"reader")
        view.stopLoading()
    }
}
