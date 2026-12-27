import XCTest
import WebKit
@testable import Sidelit

@MainActor
private final class Observer: NSObject, WKScriptMessageHandler {
    let page = Page()
    var metrics: [String:Int] = [:]
    let start = Date()
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        page.userContentController(controller, didReceive:message)
        guard let data = message.body as? [String:Any] else { return }
        for key in ["firstMs","readyMs","visibleMs"] {
            if let value = data[key] as? Int, metrics[key] == nil {
                metrics[key] = value
                metrics["wall" + key] = Int(Date().timeIntervalSince(start) * 1000)
            }
        }
    }
}

final class ReaderTests: XCTestCase {
    struct Fixture: Decodable {
        let text: String
        let terms: [String]
    }

    @MainActor func testWKReader() async throws {
        let text = (0..<300).map { "## Section \($0)\n\nText here \($0).\n\n" }.joined()
        let example = Fixture(text:text,terms:["Text here 298."])
        for mode in [false,true] { try await exercise(example, mode:mode, probe:nil) }
    }

    @MainActor func testPrivateCorpus() async throws {
        let dir = URL.documentsDirectory.appending(path:"Workload")
        guard FileManager.default.fileExists(atPath:dir.path) else { throw XCTSkip("No local inputs") }
        defer { try? FileManager.default.removeItem(at:dir) }
        let script = try String(contentsOf:dir.appending(path:"measure.js"), encoding:.utf8)
        for i in 0..<4 {
            let data = try Data(contentsOf:dir.appending(path:"\(i).json"))
            let input = try JSONDecoder().decode(Fixture.self,from:data)
            for mode in [i%2 == 0,i%2 != 0] { try await exercise(input, mode:mode, probe:script) }
        }
    }

    @MainActor private func exercise(_ input: Fixture, mode: Bool, probe: String?) async throws {
        let observer = Observer()
        let page = observer.page
        let window = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first?.keyWindow)
        let web = page.make(["id":"test","revision":"1","sections":mode,"text":input.text,"find":input.terms[0]])
        web.frame = window.bounds.insetBy(dx:0,dy:70)
        let controller = web.configuration.userContentController
        controller.removeScriptMessageHandler(forName:"reader")
        controller.add(observer,name:"reader")
        window.addSubview(web)
        defer {
            controller.removeScriptMessageHandler(forName:"reader")
            web.removeFromSuperview()
            web.stopLoading()
        }
        for _ in 0..<500 {
            if page.failed || (page.ready && observer.metrics["visibleMs"] != nil) { break }
            try await Task.sleep(for:.milliseconds(50))
        }
        XCTAssertFalse(page.failed)
        XCTAssertTrue(page.ready)
        XCTAssertNotNil(observer.metrics["visibleMs"])
        guard page.ready else { return }
        let spot = page.position
        XCTAssertFalse(spot.isEmpty)
        var row: [String:Any] = observer.metrics
        row["bytes"] = input.text.utf8.count
        row["sections"] = mode
        if let probe {
            let value: Any = try await withCheckedThrowingContinuation { continuation in
                web.callAsyncJavaScript(probe, arguments:["terms":input.terms],in:nil,in:.page) { result in
                    continuation.resume(with:result)
                }
            }
            let stats = try XCTUnwrap(value as? [String:Any])
            XCTAssertEqual(stats["hits"] as? Int,input.terms.count)
            row.merge(stats) { _, b in b }
        }
        page.send("jump",["block":0])
        try await Task.sleep(for:.milliseconds(250))
        page.send("restore",["position":spot])
        try await Task.sleep(for:.milliseconds(350))
        page.send("flush")
        try await Task.sleep(for:.milliseconds(150))
        func block(_ spot:String) -> Int? {
            let object = try? JSONSerialization.jsonObject(with:Data(spot.utf8)) as? [String:Any]
            return object?["block"] as? Int
        }
        let difference = abs((block(spot) ?? -1) - (block(page.position) ?? -2))
        XCTAssertLessThanOrEqual(difference,1)
        row["restoreBlocks"] = difference
        let json = try JSONSerialization.data(withJSONObject:row,options:[.sortedKeys])
        print("SIDELIT_METRICS",String(decoding:json,as:UTF8.self))
    }
}
