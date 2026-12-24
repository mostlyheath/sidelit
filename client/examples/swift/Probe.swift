// Generated fixtures only. The test harness supplies two temporary loopback
// endpoints over a private pipe. No desktop app, UI or renderer dependency.
import Foundation
#if canImport(Glibc)
import Glibc
#else
import Darwin
#endif

typealias Object = [String: Any]
enum Failure: Error { case refused }
func check(_ value: Bool) throws {
    if !value { throw Failure.refused }
}
func object(_ bytes: Data) throws -> Object {
    guard let value = try JSONSerialization.jsonObject(with: bytes) as? Object else { throw Failure.refused }
    return value
}

struct Endpoint: Decodable {
    let port: UInt16
    let token: String
    let root: String
    let pdfSize: Int
}
final class Connection {
    let endpoint: Endpoint
    let socketFile: FileHandle
    var buffer = Data()
    private var chunk = [UInt8](repeating: 0, count: 64 * 1024)
    var sequence = 0
    var hash = ""
    var note: String { endpoint.root + "/same.md" }

    init(_ endpoint: Endpoint, wrongToken: Bool = false) throws {
        self.endpoint = endpoint
        #if canImport(Glibc)
        let fd = socket(AF_INET, Int32(SOCK_STREAM.rawValue), 0)
        #else
        let fd = socket(AF_INET, SOCK_STREAM, 0)
        #endif
        try check(fd >= 0)
        socketFile = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
        var address = sockaddr_in()
        #if canImport(Darwin)
        address.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
        #endif
        address.sin_family = sa_family_t(AF_INET)
        address.sin_port = endpoint.port.bigEndian
        address.sin_addr.s_addr = inet_addr("127.0.0.1")
        let result = withUnsafePointer(to: &address) {
            $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
                connect(fd, $0, socklen_t(MemoryLayout<sockaddr_in>.size))
            }
        }
        try check(result == 0)
        let hello = try call(["op":"hello", "token": wrongToken ? "invalid" : endpoint.token,
                              "client":"Swift fixture", "capabilities":["pdfFiles"]]).1
        try check(hello["root"] as? String == endpoint.root &&
                  (hello["protocols"] as? [Int])?.contains(1) == true &&
                  (hello["capabilities"] as? [String])?.contains("pdfFiles") == true)
    }

    // The harness bounds the entire run. Keep partial replies on this connection only.
    func line() throws -> (Data, Object) {
        let limit = 2 * 1024 * 1024
        var scanned = 0
        while true {
            if let end = buffer.dropFirst(scanned).firstIndex(of: 10) {
                let bytes = Data(buffer[..<end])
                try check(bytes.count <= limit)
                buffer.removeSubrange(...end)
                let fields = try object(bytes)
                try check(fields["v"] as? Int == 1 && fields["error"] == nil)
                return (bytes, fields)
            }
            scanned = buffer.count
            try check(scanned <= limit)
            // Foundation's availableData raises an Objective-C exception
            // on ECONNRESET. Treat reset and EOF as a failed connection.
            let capacity = min(chunk.count, limit + 1 - scanned)
            let fd = socketFile.fileDescriptor
            let count = chunk.withUnsafeMutableBytes { bytes in
                recv(fd, bytes.baseAddress!, capacity, 0)
            }
            if count < 0 && errno == EINTR { continue }
            try check(count > 0)
            buffer.append(contentsOf: chunk.prefix(count))
        }
    }

    func call(_ fields: Object) throws -> (Data, Object) {
        sequence += 1
        var request = fields
        request["v"] = 1
        request["id"] = sequence
        var bytes = try JSONSerialization.data(withJSONObject: request)
        bytes.append(10)
        try socketFile.write(contentsOf: bytes)
        let reply = try line()
        try check(reply.1["id"] as? Int == sequence)
        return reply
    }

    func read(pdf: Bool = false) throws -> Data? {
        let path = pdf ? endpoint.root + "/plates.pdf" : note
        let transaction = Transaction(self, path, pdf)
        let status = withExtendedLifetime(transaction) {
            sidelit_probe_read(Unmanaged.passUnretained(transaction).toOpaque(),
                                path, pdf ? "" : hash, pdf ? 1 : 0, fetchReply, acceptBytes)
        }
        if status == 2 && !pdf && !hash.isEmpty { return nil }
        guard status == 1, let bytes = transaction.output else { throw Failure.refused }
        if !pdf {
            guard let verified = transaction.revision else { throw Failure.refused }
            hash = verified
        }
        return bytes
    }
}

// Each synchronous SDK read pins one connection. NSData keeps the borrowed
// reply bytes alive between C calls even for short inline Swift Data values.
final class Transaction {
    let connection: Connection
    let path: String
    let pdf: Bool
    var storage: NSData?
    var revision: String?
    var output: Data?
    init(_ connection: Connection, _ path: String, _ pdf: Bool) {
        self.connection = connection
        self.path = path
        self.pdf = pdf
    }
}
func fetchReply(_ context: UnsafeMutableRawPointer?, _ offset: Int,
                _ length: UnsafeMutablePointer<Int>?) -> UnsafePointer<UInt8>? {
    guard let context, let length else { return nil }
    let tx = Unmanaged<Transaction>.fromOpaque(context).takeUnretainedValue()
    var fields: Object = ["path": tx.path, "op": tx.pdf ? "pdfChunk" : "read"]
    if tx.pdf { fields["offset"] = offset }
    else if !tx.connection.hash.isEmpty { fields["ifHash"] = tx.connection.hash }
    guard let (bytes, reply) = try? tx.connection.call(fields) else { return nil }
    tx.revision = (reply["snapshot"] as? Object)?["hash"] as? String
    let storage = bytes as NSData
    tx.storage = storage
    length.pointee = storage.length
    return storage.bytes.assumingMemoryBound(to: UInt8.self)
}
func acceptBytes(_ context: UnsafeMutableRawPointer?, _ bytes: UnsafePointer<UInt8>?, _ size: Int) {
    guard let context, let bytes else { return }
    let tx = Unmanaged<Transaction>.fromOpaque(context).takeUnretainedValue()
    tx.output = Data(bytes: bytes, count: size)
}

func nextEndpoint() throws -> Endpoint {
    guard let line = readLine() else { throw Failure.refused }
    return try JSONDecoder().decode(Endpoint.self, from: Data(line.utf8))
}
func notify(_ word: String) {
    FileHandle.standardOutput.write(Data((word + "\n").utf8))
}

func run() throws {
    let a = try nextEndpoint()
    let b = try nextEndpoint()
    try check((try? Connection(a, wrongToken: true)) == nil)
    let left = try Connection(a)
    let right = try Connection(b)
    try check(try left.read() == Data("# First".utf8))
    try check(try right.read() == Data("# Second".utf8))
    try check(try left.read() == nil)
    for client in [left, right] {
        guard let pdf = try client.read(pdf: true) else { throw Failure.refused }
        try check(pdf.count == client.endpoint.pdfSize && pdf.starts(with: "%PDF-".utf8))
    }
    // Even an authenticated connection must reject paths from the other root.
    try check((try? left.call(["op":"read", "path":right.note])) == nil)
    let watch = try left.call(["op":"watch", "path":left.note, "ifHash":left.hash]).1
    try check(watch["watching"] as? Bool == true)
    notify("watching")
    let event = try left.line().1
    try check(event["op"] as? String == "changed" && event["path"] as? String == left.note)
    try check(try left.read() == Data("# Updated".utf8))
    notify("replace")
    let replacement = try nextEndpoint()
    try check((try? left.call(["op":"ping"])) == nil)
    try check(try right.read() == nil)
    let stale = Endpoint(port: replacement.port, token: a.token, root: replacement.root, pdfSize: a.pdfSize)
    try check((try? Connection(stale)) == nil)
    let fresh = try Connection(replacement)
    try check(try fresh.read() == Data("# Replaced".utf8))
    let reset = try Connection(nextEndpoint())
    try check((try? reset.call(["op":"ping"])) == nil)
    try check(try right.read() == nil)
    notify("passed")
}
signal(SIGPIPE, SIG_IGN)
do { try run() } catch {
    FileHandle.standardError.write(Data("Swift fixture session failed.\n".utf8))
    exit(1)
}
