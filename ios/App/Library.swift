import CryptoKit
import SwiftUI

struct Mark: Identifiable, Codable, Equatable {
    var id = UUID()
    var position: String
    var title: String
    var anchor: String?
    var note = ""
    var noteOnly: Bool?
    var highlight: String? { noteOnly == true ? nil : anchor }
}

struct Report: Identifiable, Codable, Equatable {
    var id = UUID()
    let host, delivery, machine, document, revision, title: String
    let note, find: String?
    let received: Date
    let bytes, minutes: Int
    var opened: Date?
    var pendingOpen = false
    var unread = true
    var favorite = false
    var archived = false
    var position = ""
    var progress = 0.0
    var marks = [Mark]()

    mutating func removeHighlight(at anchor: String) {
        // An earlier build could save the same selection more than once.
        marks.removeAll { $0.highlight == anchor && $0.note.isEmpty }
        for index in marks.indices where marks[index].highlight == anchor {
            marks[index].noteOnly = true
        }
    }
}

func digest(_ data: Data) -> String {
    SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
}

@MainActor
final class Library: ObservableObject, InboxStore {
    private struct Catalog: Codable {
        var version = 1
        var reports = [Report]()
    }
    @Published private(set) var reports = [Report]()
    @Published var warning: String?
    private let directory: URL
    private var writable = false
    private var delayed: Task<Void, Never>?
    private let files = FileManager.default
    static let maximum = 512 * 1024 * 1024
    var usage: Int { reports.reduce(0) { $0 + $1.bytes } }
    private var index: URL { directory.appending(path: "Library.plist") }
    private func copy(_ id: UUID) -> URL { directory.appending(path: id.uuidString + ".snapshot") }

    init(at location: URL = URL.applicationSupportDirectory.appending(path: "Reading", directoryHint: .isDirectory)) {
        directory = location
        unlock()
    }

    func unlock() {
        guard !writable, UIApplication.shared.isProtectedDataAvailable else { return }
        do {
            try files.createDirectory(at: directory, withIntermediateDirectories: true,
                                      attributes: [.protectionKey: FileProtectionType.complete])
            var values = URLResourceValues()
            values.isExcludedFromBackup = true
            var folder = directory
            try folder.setResourceValues(values)
            if files.fileExists(atPath: index.path) {
                let data = try Data(contentsOf: index)
                struct Header: Decodable { let version: Int }
                let decoder = PropertyListDecoder()
                guard try decoder.decode(Header.self, from: data).version == 1 else {
                    warning = "Update Sidelit to open this library."
                    return
                }
                reports = try decoder.decode(Catalog.self, from: data).reports
            }
            // A crash between publishing the bytes and replacing the catalog can leave an orphan.
            let keep = Set(reports.map { $0.id })
            for file in try files.contentsOfDirectory(at: directory, includingPropertiesForKeys: nil)
            where file.pathExtension == "snapshot" {
                if let id = UUID(uuidString: file.deletingPathExtension().lastPathComponent), !keep.contains(id) {
                    try files.removeItem(at: file)
                }
            }
            writable = true
        } catch { warning = "Library unavailable. Unlock your device and reopen Sidelit." }
    }

    private func commit(_ items: [Report]) throws {
        guard writable else { throw HostFailure.storage }
        let data = try PropertyListEncoder().encode(Catalog(reports: items))
        guard data.count <= 32 * 1024 * 1024 else { throw HostFailure.storage }
        try data.write(to: index, options: [.atomic, .completeFileProtection])
        if reports != items { reports = items }
    }

    func receive(_ delivery: Delivery) throws {
        let bytes = Data(delivery.text.utf8)
        guard delivery.text.utf16.count <= 4_194_304, bytes.count <= 16 * 1024 * 1024, digest(bytes) == delivery.revision, writable else {
            throw HostFailure.invalidReply
        }
        if let old = reports.first(where: { $0.host == delivery.hostID && $0.delivery == delivery.id }) {
            guard old.revision == delivery.revision, old.document == delivery.documentID else {
                throw HostFailure.invalidReply
            }
            if (try? Data(contentsOf: copy(old.id))) != bytes {
                try bytes.write(to: copy(old.id), options: [.atomic, .completeFileProtection])
            }
            return
        }
        guard usage + bytes.count <= Self.maximum, reports.count < 512 else { throw HostFailure.storage }
        var words = 0, space = true
        for byte in bytes {
            if byte > 32 && space { words += 1 }
            space = byte <= 32
        }
        let item = Report(host: delivery.hostID, delivery: delivery.id, machine: delivery.machine,
                          document: delivery.documentID, revision: delivery.revision, title: delivery.title,
                          note: delivery.note, find: delivery.find, received: Date(), bytes: bytes.count,
                          minutes: max(1, (words + 219) / 220))
        try bytes.write(to: copy(item.id), options: [.atomic, .completeFileProtection])
        do { try commit([item] + reports) }
        catch { try? files.removeItem(at: copy(item.id)); throw error }
    }

    func text(_ item: Report) throws -> String {
        let bytes = try Data(contentsOf: copy(item.id))
        guard digest(bytes) == item.revision, let text = String(data: bytes, encoding: .utf8) else {
            throw HostFailure.storage
        }
        return text
    }

    func importFile(_ file: URL) throws -> UUID {
        guard file.isFileURL, ["md","markdown"].contains(file.pathExtension.lowercased()) else {
            throw HostFailure.storage
        }
        let access = file.startAccessingSecurityScopedResource()
        defer { if access { file.stopAccessingSecurityScopedResource() } }
        let handle = try FileHandle(forReadingFrom: file)
        defer { try? handle.close() }
        let limit = 16 * 1024 * 1024
        let data = try handle.read(upToCount: limit + 1) ?? Data()
        guard data.count <= limit, let text = String(data: data, encoding: .utf8) else { throw HostFailure.storage }
        let hash = digest(data)
        let title = String(file.deletingPathExtension().lastPathComponent.prefix(240))
        let identity = digest(Data(title.utf8))
        let id = identity + hash
        try receive(Delivery(id: id, hostID: "", machine: "Files", documentID: identity, revision: hash,
                             title: title, text: text, note: nil, find: nil, sentAt: Date()))
        guard let item = reports.first(where: { $0.host.isEmpty && $0.delivery == id }) else { throw HostFailure.storage }
        return item.id
    }

    func openedIDs(hostID: String) -> [String: String] {
        var ids = [String:String]()
        for item in reports where item.host == hostID && item.pendingOpen { ids[item.delivery] = item.revision }
        return ids
    }

    func acknowledged(hostID: String, id: String) throws {
        var items = reports
        guard let i = items.firstIndex(where: { $0.host == hostID && $0.delivery == id }) else { return }
        items[i].pendingOpen = false
        try commit(items)
    }

    func update(_ id: UUID, delayedWrite: Bool = false, _ edit: (inout Report) -> Void) {
        var items = reports
        guard let i = items.firstIndex(where: { $0.id == id }) else { return }
        edit(&items[i])
        guard items[i] != reports[i] else { return }
        if delayedWrite {
            reports = items
            if delayed == nil {
                delayed = Task {
                    try? await Task.sleep(for: .seconds(1))
                    if !Task.isCancelled { flush() }
                }
            }
        } else {
            do { try commit(items) }
            catch { warning = "Couldn’t save changes. Check device storage." }
        }
    }

    func flush() {
        delayed?.cancel()
        delayed = nil
        do { try commit(reports) }
        catch { warning = "Couldn’t save your reading position." }
    }

    func remove(_ id: UUID) {
        do {
            try commit(reports.filter { $0.id != id })
            try files.removeItem(at: copy(id))
        } catch { warning = "Couldn’t completely remove this copy. Reopen Sidelit to retry cleanup." }
    }
}
