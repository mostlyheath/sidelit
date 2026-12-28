import XCTest
@testable import Sidelit

final class LibraryTests: XCTestCase {
    @MainActor func testNoteDraftSurvivesFullReportAndStaleReplacement() throws {
        let dir = FileManager.default.temporaryDirectory.appending(path:UUID().uuidString)
        defer { try? FileManager.default.removeItem(at:dir) }
        let library = Library(at:dir)
        let file = dir.appending(path:"sample.md")
        try Data("sample".utf8).write(to:file)
        let id = try library.importFile(file)
        let marks = (0..<500).map { Mark(position:String($0), title:"Old", note:"Original") }
        library.update(id) { $0.marks = marks }
        let selection = Mark(position:"spot", title:"sample", anchor:"anchor")
        var draft = NoteDraft(selection)
        XCTAssertFalse(draft.needsConfirmation)
        draft.entry.note = "Keep this"
        XCTAssertTrue(draft.needsConfirmation)
        XCTAssertFalse(draft.save(in:library, report:id))
        XCTAssertEqual(draft.failure, .full)
        XCTAssertEqual(draft.entry.anchor, selection.anchor)
        XCTAssertEqual(draft.entry.note, "Keep this")
        XCTAssertEqual(library.reports.first?.marks, marks)

        var edit = NoteDraft(marks[0], editing:true)
        XCTAssertFalse(edit.needsConfirmation)
        edit.entry.note = "Updated"
        XCTAssertTrue(edit.save(in:library, report:id))
        XCTAssertFalse(draft.save(in:library, report:id, replacing:marks[0]))
        XCTAssertEqual(draft.failure, .changed)
        XCTAssertTrue(draft.save(in:library, report:id, replacing:marks[1]))
        let saved = try XCTUnwrap(Library(at:dir).reports.first?.marks)
        XCTAssertEqual(saved.count, 500)
        XCTAssertEqual(saved.first?.note, "Updated")
        XCTAssertEqual(saved.filter { $0.id == selection.id }, [draft.entry])
        XCTAssertFalse(saved.contains(marks[1]))
    }

    @MainActor func testFailedNoteWriteKeepsOriginalAndAllowsRetry() throws {
        let files = FileManager.default
        let dir = files.temporaryDirectory.appending(path:UUID().uuidString)
        defer { try? files.removeItem(at:dir) }
        let library = Library(at:dir)
        let file = dir.appending(path:"sample.md")
        try Data("sample".utf8).write(to:file)
        let id = try library.importFile(file)
        let original = Mark(position:"start", title:"sample", anchor:"anchor", note:"Old")
        try library.saveMark(original, in:id)
        var draft = NoteDraft(original, editing:true)
        draft.entry.note = "New"
        // Block atomic replacement of the catalog without relying on permissions.
        let index = dir.appending(path:"Library.plist")
        let backup = dir.appending(path:"backup")
        try files.moveItem(at:index, to:backup)
        try files.createDirectory(at:index, withIntermediateDirectories:false)
        XCTAssertFalse(draft.save(in:library, report:id))
        XCTAssertEqual(draft.failure, .storage)
        XCTAssertTrue(draft.needsConfirmation)
        XCTAssertEqual(draft.entry.note, "New")
        XCTAssertEqual(library.reports.first?.marks, [original])
        try files.removeItem(at:index)
        try files.moveItem(at:backup, to:index)
        XCTAssertEqual(Library(at:dir).reports.first?.marks, [original])
        XCTAssertTrue(draft.save(in:library, report:id))
        XCTAssertNil(draft.failure)
        XCTAssertEqual(Library(at:dir).reports.first?.marks, [draft.entry])
    }

    @MainActor func testImportReportsSpecificLimitsAndReadFailures() throws {
        let dir = FileManager.default.temporaryDirectory.appending(path:UUID().uuidString)
        defer { try? FileManager.default.removeItem(at:dir) }
        let library = Library(at:dir)
        let file = dir.appending(path:"sample.markdown")
        func expect(_ reason: ImportFailure, at source: URL) {
            XCTAssertThrowsError(try library.importFile(source)) { XCTAssertEqual($0 as? ImportFailure, reason) }
        }
        expect(.format, at:dir.appending(path:"sample.pdf"))
        expect(.read, at:file)
        try Data([0xff]).write(to:file)
        expect(.encoding, at:file)
        try Data(repeating:65, count:5 * 1024 * 1024).write(to:file)
        expect(.length, at:file)
        let handle = try FileHandle(forWritingTo:file)
        try handle.truncate(atOffset:16 * 1024 * 1024 + 1)
        try handle.close()
        expect(.size, at:file)
        let exact = String(repeating:"🌍", count:2_097_152)
        try Data((exact + "a").utf8).write(to:file)
        expect(.length, at:file)
        XCTAssertTrue(library.reports.isEmpty)
        try Data(exact.utf8).write(to:file)
        let id = try library.importFile(file)
        XCTAssertEqual(library.reports.first?.id, id)
        XCTAssertEqual(try library.text(XCTUnwrap(library.reports.first)), exact)
        let locked = Library(at:dir, protectedDataAvailable:{ false })
        XCTAssertThrowsError(try locked.importFile(file)) { XCTAssertEqual($0 as? ImportFailure, .storage) }
    }

    @MainActor func testRemovingHighlightKeepsAnchoredNotesAndOtherMarks() throws {
        let dir = FileManager.default.temporaryDirectory.appending(path:UUID().uuidString)
        defer { try? FileManager.default.removeItem(at:dir) }
        let library = Library(at:dir)
        let text = "Light and light"
        try library.receive(Delivery(id:"one",hostID:"sample",machine:"Demo",documentID:"ocean",
                                     revision:digest(Data(text.utf8)),title:"Field notes",text:text,
                                     note:nil,find:nil,sentAt:Date()))
        let id = try XCTUnwrap(library.reports.first?.id)
        let note = Mark(position:"start",title:"light",anchor:"a",note:"Keep me")
        let other = Mark(position:"end",title:"light",anchor:"b")
        let bookmark = Mark(position:"start",title:"light")
        library.update(id) { $0.marks = [Mark(position:"start",title:"light",anchor:"a"), note, other, bookmark] }
        library.update(id) { $0.removeHighlight(at:"a") }
        let report = try XCTUnwrap(Library(at:dir).reports.first)
        XCTAssertEqual(report.marks.map(\.id), [note.id,other.id,bookmark.id])
        XCTAssertEqual(report.marks.compactMap(\.highlight), ["b"])
        XCTAssertEqual(report.marks.first?.anchor, note.anchor)
        XCTAssertEqual(report.marks.first?.note, note.note)
        XCTAssertEqual(try library.text(report), text)
    }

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
