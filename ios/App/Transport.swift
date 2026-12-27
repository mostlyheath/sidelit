import Darwin
import Foundation
import Network

struct Delivery: Sendable {
    let id, hostID, machine, documentID, revision, title, text: String
    let note, find: String?
    let sentAt: Date
}

@MainActor
protocol InboxStore: AnyObject {
    /// Idempotent by pairing and delivery. Return only after the offline copy is durable.
    func receive(_ delivery: Delivery) throws
    func openedIDs(hostID: String) -> [String: String]
    func acknowledged(hostID: String, id: String) throws
}

enum HostFailure: Error, LocalizedError {
    case invalidAddress, tunnel, unavailable, invalidReply, badCode, tooManyDevices
    case denied, incompatible, missing, keychain, storage, replaced, newer

    var errorDescription: String? {
        switch self {
        case .invalidAddress: "Enter the Tailscale IP and port from the host."
        case .tunnel: "Connect to Tailscale and try again."
        case .unavailable: "Can’t reach the host. Check Tailscale and the host listener."
        case .invalidReply: "Couldn’t verify the host’s reply."
        case .badCode: "Get a fresh pairing code from the host."
        case .tooManyDevices: "Unpair an unused device on the host first."
        case .denied: "Access denied. Forget this host and pair again."
        case .incompatible: "Update sidelit-host for Inbox support."
        case .missing: "This delivery is no longer on the host."
        case .keychain: "Can’t access the device Keychain."
        case .storage: "Can’t save the delivery. Check offline storage and try again."
        case .replaced: "The host name changed. Verify the machine and pair again."
        case .newer: "Update Sidelit to use saved pairings."
        }
    }
}

struct HostAddress: Codable, Equatable, Sendable {
    let address: String
    let port: UInt16

    static func literal(_ text: String) -> NWEndpoint.Host? {
        guard !text.contains("%"), !text.utf8.contains(0) else { return nil }
        if let ip = IPv4Address(text), ip.rawValue.starts(with: [100]),
           (64...127).contains(ip.rawValue[1]) { return .ipv4(ip) }
        if let ip = IPv6Address(text), ip.rawValue.starts(with: [0xfd, 0x7a, 0x11, 0x5c, 0xa1, 0xe0]) {
            return .ipv6(ip)
        }
        return nil
    }

    // A carrier can also route 100.64/10. Require a Tailscale source on the VPN
    // before sending a code or token, even when reconnecting after sleep.
    private func tunnelSource(for destination: NWEndpoint.Host) throws -> NWEndpoint.Host {
        var head: UnsafeMutablePointer<ifaddrs>?
        guard getifaddrs(&head) == 0, let first = head else { throw HostFailure.tunnel }
        defer { freeifaddrs(first) }
        var next = head
        while let entry = next?.pointee {
            next = entry.ifa_next
            guard let addr = entry.ifa_addr,
                  entry.ifa_flags & UInt32(IFF_UP) != 0,
                  String(cString: entry.ifa_name).hasPrefix("utun"),
                  [AF_INET, AF_INET6].contains(Int32(addr.pointee.sa_family)) else { continue }
            var name = [CChar](repeating: 0, count: Int(NI_MAXHOST))
            guard getnameinfo(addr, socklen_t(addr.pointee.sa_len), &name, socklen_t(NI_MAXHOST),
                              nil, 0, NI_NUMERICHOST) == 0,
                  let source = Self.literal(String(cString: name)), source != destination else { continue }
            switch (source, destination) {
            case (.ipv4, .ipv4), (.ipv6, .ipv6): return source
            default: continue
            }
        }
        throw HostFailure.tunnel
    }

    func connection() throws -> NWConnection {
        guard let destination = Self.literal(address), port >= 1024,
              let remotePort = NWEndpoint.Port(rawValue: port) else { throw HostFailure.invalidAddress }
        let parameters = NWParameters.tcp
        parameters.requiredLocalEndpoint = .hostPort(host: try tunnelSource(for: destination), port: .any)
        return NWConnection(host: destination, port: remotePort, using: parameters)
    }
}

private func isDigest(_ text: String) -> Bool {
    text.utf8.count == 64 && text.utf8.allSatisfy { (48...57).contains($0) || (97...102).contains($0) }
}

struct InboxItem: Decodable, Sendable {
    let delivery, document, revision, title: String
    let note, find: String?
    let bytes, at: Int

    var valid: Bool {
        isDigest(delivery) && isDigest(document) && isDigest(revision) &&
        title.utf8.count <= 512 && (note?.utf8.count ?? 0) <= 2048 &&
        (find?.utf8.count ?? 0) <= 1024 && (0...16_777_216).contains(bytes) &&
        (0...253_402_300_799).contains(at)
    }

    func verifiedText(_ base64: String) throws -> String {
        guard valid, base64.utf8.count == ((bytes + 2) / 3) * 4,
              let data = Data(base64Encoded: base64), data.count == bytes,
              digest(data) == revision,
              let text = String(data: data, encoding: .utf8) else { throw HostFailure.invalidReply }
        return text
    }
}

private struct Envelope: Decodable {
    struct Failure: Decodable { let code: String }
    let v, id: Int
    let op: String?
    let error: Failure?
}

protocol InboxSession: Actor {
    func authenticate(token: String) async throws -> String
    func list() async throws -> [InboxItem]
    func read(_ item: InboxItem) async throws -> String
    func acknowledge(_ receipt: InboxTransport.Receipt, id: String, revision: String) async throws
}

/// Inbox connections issue one request at a time and never register as live
/// desktop clients. An unsolicited event, wrong ID or partial line ends the session.
actor InboxTransport: InboxSession {
    private let connection: NWConnection
    private var sequence = 0

    init(address: HostAddress) throws {
        connection = try address.connection()
        connection.start(queue: DispatchQueue(label: "Sidelit.Inbox", qos: .utility))
    }

    nonisolated func close() { connection.cancel() }

    static func validate(_ data: Data, id: Int) throws {
        guard let reply = try? JSONDecoder().decode(Envelope.self, from: data),
              reply.v == 1, reply.id == id, reply.op == nil else { throw HostFailure.invalidReply }
        switch reply.error?.code {
        case nil: break
        case "bad_code": throw HostFailure.badCode
        case "too_many_devices": throw HostFailure.tooManyDevices
        case "denied": throw HostFailure.denied
        case "unknown_op", "unsupported_version": throw HostFailure.incompatible
        case "not_found": throw HostFailure.missing
        default: throw HostFailure.invalidReply
        }
    }

    private func exchange(_ request: Data, limit: Int) async throws -> Data {
        try Task.checkCancellation()
        try await withCheckedThrowingContinuation { (finish: CheckedContinuation<Void, Error>) in
            connection.send(content: request, completion: .contentProcessed { failure in
                if failure != nil { finish.resume(throwing: HostFailure.unavailable) }
                else { finish.resume() }
            })
        }
        var line = Data()
        while true {
            try Task.checkCancellation()
            let part: Data = try await withCheckedThrowingContinuation { finish in
                connection.receive(minimumIncompleteLength: 1, maximumLength: 128 * 1024) { data, _, _, error in
                    guard error == nil, let data, !data.isEmpty else {
                        return finish.resume(throwing: HostFailure.unavailable)
                    }
                    finish.resume(returning: data)
                }
            }
            guard line.count + part.count <= limit else { throw HostFailure.invalidReply }
            if let newline = part.firstIndex(of: 10) {
                guard newline + 1 == part.endIndex else { throw HostFailure.invalidReply }
                line.append(part[..<newline])
                return line
            }
            line.append(part)
        }
    }

    private func call<T: Decodable>(_ op: String, fields: [String: String] = [:],
                                    limit: Int = 16_384) async throws -> T {
        sequence += 1
        let id = sequence
        var message: [String: Any] = fields
        message["v"] = 1
        message["id"] = id
        message["op"] = op
        let request = try JSONSerialization.data(withJSONObject: message) + Data([10])
        let timeout = DispatchWorkItem { [connection] in connection.cancel() }
        defer { timeout.cancel() }
        DispatchQueue.global().asyncAfter(deadline: .now() + (op == "inboxRead" ? 90 : 12), execute: timeout)
        let data = try await withTaskCancellationHandler {
            try await exchange(request, limit: limit)
        } onCancel: { [connection] in connection.cancel() }
        try Task.checkCancellation()
        try Self.validate(data, id: id)
        guard let reply = try? JSONDecoder().decode(T.self, from: data) else { throw HostFailure.invalidReply }
        return reply
    }

    func pair(code: String, label: String) async throws -> String {
        struct Pair: Decodable { let token, label: String }
        let reply: Pair = try await call("inboxPair", fields: ["code": code, "label": label])
        guard reply.label == label, isDigest(reply.token) else { throw HostFailure.invalidReply }
        return reply.token
    }

    func authenticate(token: String) async throws -> String {
        struct Hello: Decodable { let machine: String; let protocols: [Int]; let capabilities: [String] }
        let reply: Hello = try await call("inboxHello", fields: ["token": token])
        guard reply.protocols.contains(1), reply.capabilities.contains("inbox") else {
            throw HostFailure.incompatible
        }
        guard (1...255).contains(reply.machine.utf8.count),
              reply.machine.rangeOfCharacter(from: .controlCharacters) == nil else { throw HostFailure.invalidReply }
        return reply.machine
    }

    func list() async throws -> [InboxItem] {
        struct List: Decodable { let items: [InboxItem] }
        let reply: List = try await call("inbox", limit: 4 * 1024 * 1024)
        guard reply.items.count <= 128, reply.items.allSatisfy(\.valid),
              Set(reply.items.map(\.delivery)).count == reply.items.count else { throw HostFailure.invalidReply }
        return reply.items
    }

    func read(_ item: InboxItem) async throws -> String {
        struct Read: Decodable { let delivery, revision, data: String }
        let reply: Read = try await call("inboxRead", fields: ["delivery": item.delivery],
                                         limit: ((item.bytes + 2) / 3) * 4 + 16_384)
        guard reply.delivery == item.delivery, reply.revision == item.revision else { throw HostFailure.invalidReply }
        return try item.verifiedText(reply.data)
    }

    enum Receipt: String, CaseIterable { case transferred, offline, opened }

    func acknowledge(_ receipt: Receipt, id: String, revision: String) async throws {
        struct Ack: Decodable { let delivery, state: String }
        guard isDigest(id), isDigest(revision) else { throw HostFailure.invalidReply }
        let ack: Ack = try await call("inboxAck", fields: [
            "delivery": id, "revision": revision, "state": receipt.rawValue
        ])
        guard ack.delivery == id, let state = Receipt(rawValue: ack.state),
              Receipt.allCases.drop(while: { $0 != receipt }).contains(state) else { throw HostFailure.invalidReply }
    }
}
