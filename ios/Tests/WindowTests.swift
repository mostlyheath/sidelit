import SwiftUI
import WebKit
import XCTest
@testable import Sidelit

/// Exercise the native view and its production bridge together. No launch
/// arguments, test commands or fixtures are compiled into the application.
final class WindowTests: XCTestCase {
    @MainActor func testReaderOpensAndRestoresWithoutAHost() async throws {
        let folder = FileManager.default.temporaryDirectory.appending(path:UUID().uuidString)
        defer { try? FileManager.default.removeItem(at:folder) }
        let library = Library(at:folder)
        let text = """
        # Light beneath the waves

        In clear water, the last daylight is blue. Below the reach of sunlight, animals carry their own light.

        ## A living language

        Tiny points of light can reveal a passing current, signal a mate or hide the outline of a fish from a hunter below.

        """ + (1...80).map { "\n\n## Observation \($0)\n\nAt dusk we lowered the instruments into the water." }.joined()
        try library.receive(Delivery(id:"one",hostID:"sample",machine:"Demo",documentID:"ocean",
                                     revision:digest(Data(text.utf8)), title:"Field notes",text:text,
                                     note:nil,find:nil,sentAt:Date()))
        let window = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first?.keyWindow)
        let original = window.rootViewController
        defer { window.rootViewController = original }
        let suite = UUID().uuidString
        let preferences = try XCTUnwrap(UserDefaults(suiteName:suite))
        defer { preferences.removePersistentDomain(forName:suite) }

        func present(_ store: Library) throws {
            let item = try XCTUnwrap(store.reports.first)
            // UIKit hosting outside the WindowGroup has no SwiftUI scene environment.
            let active = window.windowScene?.activationState == .foregroundActive
            XCTAssertTrue(active)
            window.rootViewController = UIHostingController(rootView: NavigationStack {
                ReadingView(library:store, item:item)
            }.defaultAppStorage(preferences).environment(\.scenePhase,active ? .active : .inactive))
        }
        func waitForPage(_ store: Library, after: Date?) async throws {
            for _ in 0..<300 {
                if let date = store.reports.first?.opened, date != after { return }
                try await Task.sleep(for:.milliseconds(50))
            }
            XCTFail("Reader did not become ready")
        }
        func webView(in view: UIView) -> WKWebView? {
            if let web = view as? WKWebView { return web }
            for child in view.subviews {
                if let web = webView(in:child) { return web }
            }
            return nil
        }
        try present(library)
        try await waitForPage(library,after:nil)
        let web = try XCTUnwrap(webView(in:window))
        let fontQuery = "getComputedStyle(document.querySelector('article')).fontFamily"
        let family = try await web.evaluateJavaScript(fontQuery)
        XCTAssertTrue((family as? String)?.contains("IBM Plex Sans Variable") == true)
        try await checkHighlight(web, library)
        _ = try await web.evaluateJavaScript("window.sidelit({type:'jump',block:100})")
        try await Task.sleep(for:.milliseconds(500))
        library.flush()
        let first = try XCTUnwrap(library.reports.first)
        XCTAssertGreaterThan(first.progress,0.3)
        window.rootViewController = nil
        let reopened = Library(at:folder)
        preferences.set("serif", forKey:"reader.font")
        try present(reopened)
        try await waitForPage(reopened,after:first.opened)
        let second = try XCTUnwrap(webView(in:window))
        let savedFamily = try await second.evaluateJavaScript(fontQuery)
        XCTAssertTrue((savedFamily as? String)?.contains("IBM Plex Serif") == true)
        let restored = try XCTUnwrap(reopened.reports.first)
        XCTAssertEqual(first.progress,restored.progress,accuracy:0.02)
        XCTAssertTrue(restored.pendingOpen)
    }

    @MainActor private func checkHighlight(_ web: WKWebView, _ library: Library) async throws {
        let page = try XCTUnwrap(web.navigationDelegate as? Page)
        let id = try XCTUnwrap(library.reports.first?.id)
        _ = try await web.evaluateJavaScript("""
            const text = document.querySelector("article p").firstChild;
            getSelection().setBaseAndExtent(text, 3, text, 14);
            """)
        for _ in 0..<50 where page.selection == nil { try await Task.sleep(for:.milliseconds(50)) }
        let entry = try XCTUnwrap(page.selection)
        let anchor = try XCTUnwrap(entry.anchor)
        library.update(id) { $0.marks.append(entry) }
        page.send("clearSelection")
        let count = "CSS.highlights.get('sidelit-mark').size"
        func waitForCount(_ expected: Int) async throws {
            for _ in 0..<50 {
                if try await web.evaluateJavaScript(count) as? Int == expected { return }
                try await Task.sleep(for:.milliseconds(50))
            }
            XCTFail("Highlight layer did not update")
        }
        try await waitForCount(1)
        _ = try await web.evaluateJavaScript("""
            const [range] = CSS.highlights.get("sidelit-mark");
            const rect = range.getClientRects()[0];
            text.parentElement.dispatchEvent(new MouseEvent("click", {
                bubbles:true, clientX:rect.left + rect.width / 2, clientY:rect.top + rect.height / 2
            }));
            void 0;
            """)
        for _ in 0..<50 where page.tappedAnchor == nil { try await Task.sleep(for:.milliseconds(50)) }
        XCTAssertTrue(page.tappedAnchor == anchor)
        page.tappedAnchor = nil
        library.update(id) { $0.removeHighlight(at:anchor) }
        try await waitForCount(0)
    }
}
