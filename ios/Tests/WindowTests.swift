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

        func present(_ store: Library) throws {
            let item = try XCTUnwrap(store.reports.first)
            // UIKit hosting outside the WindowGroup has no SwiftUI scene environment.
            let active = window.windowScene?.activationState == .foregroundActive
            XCTAssertTrue(active)
            window.rootViewController = UIHostingController(rootView: NavigationStack {
                ReadingView(library:store, item:item)
            }.environment(\.scenePhase,active ? .active : .inactive))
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
        _ = try await web.evaluateJavaScript("window.sidelit({type:'jump',block:100})")
        try await Task.sleep(for:.milliseconds(500))
        library.flush()
        let first = try XCTUnwrap(library.reports.first)
        XCTAssertGreaterThan(first.progress,0.3)
        window.rootViewController = nil
        let reopened = Library(at:folder)
        try present(reopened)
        try await waitForPage(reopened,after:first.opened)
        let restored = try XCTUnwrap(reopened.reports.first)
        XCTAssertEqual(first.progress,restored.progress,accuracy:0.02)
        XCTAssertTrue(restored.pendingOpen)
    }
}
