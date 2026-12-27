import CryptoKit
import XCTest
@testable import Sidelit

final class TransportTests: XCTestCase {
    func testOnlyTailnetLiterals() {
        for address in ["100.64.0.1", "100.127.255.254", "fd7a:115c:a1e0::1"] {
            XCTAssertNotNil(HostAddress.literal(address))
        }
        for address in ["localhost", "100.63.0.1", "100.128.0.1", "192.168.0.1", "127.0.0.1",
                        "::1", "::ffff:100.65.0.1", "fd7a:115c:a1ef::1", "fd7a:115c:a1e0::1%en0",
                        "100.64.0.1\u{0}.example.org", "100.64.0.1.example.org"] {
            XCTAssertNil(HostAddress.literal(address))
        }
    }

    func testPasteRequiresSingleCompleteDestinationAndCode() {
        var form = PairingInput()
        let output = "code: ABCDEFGHJK\nhost: fd7a:115c:a1e0::a\nport: 21888\n"
        XCTAssertTrue(form.paste(output))
        XCTAssertEqual(form.endpoint?.address, "fd7a:115c:a1e0::a")
        XCTAssertEqual(form.endpoint?.port, 21888)
        XCTAssertFalse(form.paste("code: ABCDEFGHJL"))
        XCTAssertFalse(form.paste(output + "host: 100.65.1.4"))
        XCTAssertFalse(form.paste(output.replacingOccurrences(of: "21888", with: "99999")))
        XCTAssertFalse(form.paste(output.replacingOccurrences(of: "ABCDEFGHJK", with: "ABCDEFGHIJ")))
        XCTAssertFalse(form.paste(output.replacingOccurrences(of: "fd7a:115c:a1e0::a", with: "127.0.0.1")))
        XCTAssertEqual(form.code, "ABCDEFGHJK")
    }

    func testRejectOtherRequestEventsVersionAndRevocation() throws {
        func check(_ text: String) throws {
            try InboxTransport.validate(Data(text.utf8), id: 1)
        }
        try check(#"{"v":1,"id":1,"future":true}"#)
        for reply in [#"{"v":1,"id":2}"#, #"{"v":2,"id":1}"#, #"{"v":1,"id":1,"op":"foo"}"#,
                      #"{"v":1,"id":1,"error":{"code":"future"}}"#, #"{"v":1,"id":1"#] {
            XCTAssertThrowsError(try check(reply))
        }
        XCTAssertThrowsError(try check(#"{"v":1,"id":1,"error":{"code":"denied"}}"#)) {
            guard case HostFailure.denied = $0 else { return XCTFail("Expected access denial") }
        }
    }

    func testVerifiedBytesAreExactUTF8() throws {
        func item(_ bytes: Data) -> InboxItem {
            let hash = SHA256.hash(data: bytes).map { String(format: "%02x", $0) }.joined()
            return InboxItem(delivery: hash, document: hash, revision: hash, title: "Sample",
                             note: nil, find: nil, bytes: bytes.count, at: 1)
        }
        let text = "A\r\nnaïve 🌍\n"
        let data = Data(text.utf8)
        let expected = item(data)
        let result = try expected.verifiedText(data.base64EncodedString())
        XCTAssertEqual(Data(result.utf8), data)
        XCTAssertThrowsError(try expected.verifiedText(data.dropLast().base64EncodedString()))
        var other = data
        other[0] = 66
        XCTAssertThrowsError(try expected.verifiedText(other.base64EncodedString()))
        let binary = Data([0xff])
        XCTAssertThrowsError(try item(binary).verifiedText(binary.base64EncodedString()))
    }

    func testSeparateKeychainEntriesSurviveReloadAndForget() async throws {
        let service = UUID().uuidString
        let vault = PairingVault(service: service)
        let hosts = (1...2).map { n in
            PairedHost(version: 1, id: UUID().uuidString, machine: "host\(n)", token: "sample",
                       label: "iphone", endpoint: HostAddress(address: "100.64.0.\(n)", port: 24242))
        }
        do {
            for host in hosts { try await vault.save(host) }
            let reloaded = PairingVault(service: service)
            let all = try await reloaded.load()
            XCTAssertEqual(all.map(\.id), hosts.map(\.id))
            try await reloaded.forget(hosts[0])
            let remaining = try await vault.load()
            XCTAssertEqual(remaining.map(\.id), [hosts[1].id])
        } catch {
            for host in hosts { try? await vault.forget(host) }
            throw error
        }
        for host in hosts { try await vault.forget(host) }
    }
}

private actor SimulatedHost: InboxSession {
    let machine: String
    let denyTransfer: Bool
    let loseOfflineAck: Bool
    private(set) var receipts = [InboxTransport.Receipt]()

    init(machine: String = "host", denyTransfer: Bool = false, loseOfflineAck: Bool = false) {
        self.machine = machine
        self.denyTransfer = denyTransfer
        self.loseOfflineAck = loseOfflineAck
    }

    func authenticate(token: String) async throws -> String { machine }
    func list() async throws -> [InboxItem] {
        [InboxItem(delivery: "delivery", document: "document", revision: "revision", title: "Sample",
                   note: nil, find: nil, bytes: 4, at: 1)]
    }
    func read(_ item: InboxItem) async throws -> String { "test" }
    func acknowledge(_ receipt: InboxTransport.Receipt, id: String, revision: String) async throws {
        if denyTransfer { throw HostFailure.denied }
        if loseOfflineAck && receipt == .offline { throw HostFailure.unavailable }
        receipts.append(receipt)
    }
}

@MainActor
private final class SimulatedStore: InboxStore {
    var copies = Set<String>()
    var full = false
    var opened = [String: String]()

    func receive(_ delivery: Delivery) throws {
        if full { throw HostFailure.storage }
        copies.insert(delivery.id)
    }

    func openedIDs(hostID: String) -> [String: String] { opened }
    func acknowledged(hostID: String, id: String) throws { opened.removeValue(forKey: id) }
}

extension TransportTests {
    @MainActor
    func testRevocationAndHostReplacementAbortBeforeStorage() async throws {
        let peer = PairedHost(version: 1, id: "peer", machine: "host", token: "token",
                              label: "iphone", endpoint: HostAddress(address: "100.64.0.1", port: 24242))
        let store = SimulatedStore()
        for host in [SimulatedHost(machine: "changed"), SimulatedHost(denyTransfer: true)] {
            do {
                try await Hosts.pull(peer, using: host, into: store)
                XCTFail("Expected rejection")
            } catch HostFailure.denied {
            } catch HostFailure.replaced {}
            let receipts = await host.receipts
            XCTAssertTrue(receipts.isEmpty)
            XCTAssertTrue(store.copies.isEmpty)
        }
    }

    @MainActor
    func testOfflineOnlyAfterSaveAndOpenOnlyWithEvidence() async throws {
        let peer = PairedHost(version: 1, id: "peer", machine: "host", token: "token",
                              label: "iphone", endpoint: HostAddress(address: "100.64.0.1", port: 24242))
        let store = SimulatedStore()
        store.full = true
        let first = SimulatedHost()
        do {
            try await Hosts.pull(peer, using: first, into: store)
            XCTFail("Expected storage failure")
        } catch HostFailure.storage {}
        let firstStates = await first.receipts
        XCTAssertEqual(firstStates, [.transferred])
        XCTAssertTrue(store.copies.isEmpty)

        store.full = false
        let interrupted = SimulatedHost(loseOfflineAck: true)
        do {
            try await Hosts.pull(peer, using: interrupted, into: store)
            XCTFail("Expected interruption")
        } catch HostFailure.unavailable {}
        XCTAssertEqual(store.copies.count, 1)

        let resumed = SimulatedHost()
        try await Hosts.pull(peer, using: resumed, into: store)
        let resumedStates = await resumed.receipts
        XCTAssertEqual(resumedStates, [.transferred, .offline])
        XCTAssertEqual(store.copies.count, 1)

        store.opened = ["delivery": "revision"]
        let opened = SimulatedHost()
        try await Hosts.pull(peer, using: opened, into: store)
        let finalStates = await opened.receipts
        XCTAssertEqual(finalStates, [.transferred, .offline, .opened])
        XCTAssertTrue(store.opened.isEmpty)
    }
}
