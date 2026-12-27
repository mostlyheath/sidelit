import XCTest
@testable import Sidelit

final class LibraryTests: XCTestCase {
    @MainActor func testDurableRevisions() async throws {
        let dir = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: dir) }
        func delivery(_ host: String, _ id: String, _ text: String) -> Delivery {
            Delivery(id:id, hostID:host, machine:"source", documentID:"book", revision:digest(Data(text.utf8)),
                     title:"Book", text:text, note:nil, find:nil, sentAt:Date())
        }
        let library = Library(at:dir)
        let first = delivery("a","1","A\r\nFirst")
        try library.receive(first)
        let id = try XCTUnwrap(library.reports.first?.id)
        library.update(id) {
            $0.marks = [Mark(position:"spot",title:"First")]
            $0.pendingOpen = true
            $0.position = "spot"
        }
        try library.receive(first)
        XCTAssertEqual(library.reports.count,1)
        XCTAssertThrowsError(try library.receive(delivery("a","1","Changed")))
        try library.receive(delivery("a","2","New"))
        try library.receive(delivery("b","1","New"))
        let reopened = Library(at:dir)
        XCTAssertEqual(reopened.reports.count,3)
        XCTAssertEqual(reopened.reports.map { $0.marks.count },[0,0,1])
        let original = try XCTUnwrap(reopened.reports.last)
        XCTAssertEqual(original.position,"spot")
        XCTAssertEqual(try reopened.text(original),first.text)
        XCTAssertEqual(reopened.openedIDs(hostID:"a"),["1":first.revision])
        XCTAssertTrue(reopened.openedIDs(hostID:"b").isEmpty)
        try reopened.acknowledged(hostID:"a",id:"1")
        XCTAssertTrue(Library(at:dir).openedIDs(hostID:"a").isEmpty)
        reopened.remove(id)
        XCTAssertThrowsError(try reopened.text(original))
        XCTAssertEqual(Library(at:dir).reports.count,2)
    }

    @MainActor func testFutureCatalogLeftAlone() async throws {
        let dir = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at:dir) }
        try FileManager.default.createDirectory(at:dir,withIntermediateDirectories:true)
        let file = dir.appending(path:"Library.plist")
        let bytes = try PropertyListEncoder().encode(["version":2])
        try bytes.write(to:file)
        let store = Library(at:dir)
        XCTAssertNotNil(store.warning)
        store.flush()
        XCTAssertEqual(try Data(contentsOf:file),bytes)
    }
}
