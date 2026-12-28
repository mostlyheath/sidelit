import Security
import SwiftUI
import UIKit

struct PairingInput {
    var address = ""
    var port = ""
    var code = ""
    var label = "iphone"

    var endpoint: HostAddress? {
        guard HostAddress.literal(address) != nil, let number = UInt16(port), number >= 1024,
              !label.isEmpty, label.unicodeScalars.count <= 40,
              label.trimmingCharacters(in: .whitespacesAndNewlines) == label,
              label.rangeOfCharacter(from: .controlCharacters) == nil,
              code.utf8.count == 10,
              code.uppercased().allSatisfy({ "ABCDEFGHJKLMNPQRSTUVWXYZ23456789".contains($0) })
        else { return nil }
        return HostAddress(address: address, port: number)
    }

    // Require a complete set. Never combine pasted credentials with an old destination.
    mutating func paste(_ text: String) -> Bool {
        guard text.utf8.count <= 1024 else { return false }
        var values = [String: String]()
        for line in text.split(whereSeparator: \.isNewline) {
            let parts = line.split(separator: ":", maxSplits: 1)
            guard parts.count == 2 else { return false }
            let key = parts[0].trimmingCharacters(in: .whitespaces)
            guard values[key] == nil, ["host", "address", "ip", "port", "code"].contains(key) else { return false }
            values[key] = parts[1].trimmingCharacters(in: .whitespaces)
        }
        guard let host = values["address"] ?? values["ip"] ?? values["host"],
              let number = values["port"], let secret = values["code"] else { return false }
        let parsed = PairingInput(address: host, port: number, code: secret, label: label)
        guard parsed.endpoint != nil else { return false }
        self = parsed
        return true
    }
}

struct PairedHost: Identifiable, Codable, Sendable {
    let version: Int
    let id, machine, token, label: String
    let endpoint: HostAddress
}

actor PairingVault {
    private let query: [String: Any]

    init(service: String = "Sidelit.Inbox.Pairings") {
        query = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service
        ]
    }

    func load() throws -> [PairedHost] {
        var search = query
        search[kSecMatchLimit as String] = kSecMatchLimitAll
        // iOS forbids fetching all password data in a single query.
        search[kSecReturnAttributes as String] = true
        var result: CFTypeRef?
        let status = SecItemCopyMatching(search as CFDictionary, &result)
        if status == errSecItemNotFound { return [] }
        guard status == errSecSuccess, let entries = result as? [[String: Any]] else { throw HostFailure.keychain }
        struct Version: Decodable { let version: Int }
        return try entries.map { attributes in
            guard let id = attributes[kSecAttrAccount as String] as? String else { throw HostFailure.keychain }
            var lookup = query
            lookup[kSecAttrAccount as String] = id
            lookup[kSecReturnData as String] = true
            var value: CFTypeRef?
            guard SecItemCopyMatching(lookup as CFDictionary, &value) == errSecSuccess,
                  let data = value as? Data else { throw HostFailure.keychain }
            let decoder = JSONDecoder()
            guard try decoder.decode(Version.self, from: data).version == 1 else { throw HostFailure.newer }
            let host = try decoder.decode(PairedHost.self, from: data)
            guard host.id == id else { throw HostFailure.keychain }
            return host
        }.sorted { $0.machine < $1.machine }
    }

    func save(_ host: PairedHost) throws {
        var item = query
        item[kSecAttrAccount as String] = host.id
        item[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
        item[kSecValueData as String] = try JSONEncoder().encode(host)
        guard SecItemAdd(item as CFDictionary, nil) == errSecSuccess else { throw HostFailure.keychain }
    }

    func forget(_ host: PairedHost) throws {
        var item = query
        item[kSecAttrAccount as String] = host.id
        let status = SecItemDelete(item as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound else { throw HostFailure.keychain }
    }
}

@MainActor
final class Hosts: ObservableObject {
    private let vault = PairingVault()
    @Published fileprivate var peers = [PairedHost]()
    @Published fileprivate var issues = [String: String]()
    @Published fileprivate var checked = [String: Date]()
    @Published fileprivate var loaded = false
    @Published private(set) var generation = 0
    @Published private(set) var syncing = false
    @Published private var loadError: String?
    private var work = [String: Task<Void, Never>]()
    private var pairing: InboxTransport?
    private var revoked = Set<String>()

    var isEmpty: Bool { peers.isEmpty }
    var error: String? {
        loadError ?? peers.compactMap { peer in issues[peer.id].map { "\(peer.machine) · \($0)" } }.first
    }

    fileprivate func pair(_ input: PairingInput) async throws {
        guard loaded, peers.count < 8, pairing == nil, let endpoint = input.endpoint,
              !peers.contains(where: { $0.endpoint == endpoint }) else { throw HostFailure.invalidAddress }
        let client = try InboxTransport(address: endpoint)
        pairing = client
        defer { client.close(); pairing = nil }
        let token = try await client.pair(code: input.code.uppercased(), label: input.label)
        let machine = try await client.authenticate(token: token)
        try Task.checkCancellation()
        guard pairing === client else { throw CancellationError() }
        let peer = PairedHost(version: 1, id: UUID().uuidString, machine: machine,
                              token: token, label: input.label, endpoint: endpoint)
        try await vault.save(peer)
        peers.append(peer)
        generation += 1
    }

    fileprivate func forget(_ host: PairedHost) async throws {
        revoked.insert(host.id)
        work[host.id]?.cancel()
        try await vault.forget(host)
        peers.removeAll { $0.id == host.id }
        if peers.isEmpty { InboxRefresh.stop() }
        issues.removeValue(forKey: host.id)
        checked.removeValue(forKey: host.id)
        revoked.remove(host.id)
    }

    func cancel() {
        pairing?.close()
        pairing = nil
        for task in work.values { task.cancel() }
    }

    func sync(_ store: any InboxStore) async {
        guard !Task.isCancelled, UIApplication.shared.isProtectedDataAvailable else { return }
        if !loaded {
            do {
                let saved = try await vault.load()
                guard !Task.isCancelled else { return }
                if !loaded {
                    peers = saved
                    loadError = nil
                    loaded = true
                }
            } catch {
                loadError = (error as? HostFailure ?? .keychain).localizedDescription
                return
            }
        }
        // Keep at most two full-size base64 transfers live during a catch-up.
        var scheduled = Array(work.values)
        for peer in peers where work[peer.id] == nil && !revoked.contains(peer.id) {
            syncing = true
            let previous = scheduled.count >= 2 ? scheduled[scheduled.count - 2] : nil
            let task = Task {
                defer {
                    work.removeValue(forKey: peer.id)
                    syncing = !work.isEmpty
                }
                do {
                    await previous?.value
                    try Task.checkCancellation()
                    let client = try InboxTransport(address: peer.endpoint)
                    defer { client.close() }
                    try await Self.pull(peer, using: client, into: store)
                    try Task.checkCancellation()
                    issues.removeValue(forKey: peer.id)
                    checked[peer.id] = Date()
                } catch {
                    guard !Task.isCancelled, !(error is CancellationError) else { return }
                    let reason = error as? HostFailure ?? .invalidReply
                    if case .denied = reason { revoked.insert(peer.id) }
                    issues[peer.id] = reason.localizedDescription
                }
            }
            scheduled.append(task)
            work[peer.id] = task
        }
        let active = Array(work.values)
        await withTaskCancellationHandler {
            for task in active { await task.value }
        } onCancel: {
            for task in active { task.cancel() }
        }
    }

    static func pull(_ host: PairedHost, using client: any InboxSession, into store: any InboxStore) async throws {
        try Task.checkCancellation()
        guard try await client.authenticate(token: host.token) == host.machine else { throw HostFailure.replaced }

        func confirmOpening(_ id: String, revision: String) async throws {
            try Task.checkCancellation()
            guard UIApplication.shared.isProtectedDataAvailable else { throw CancellationError() }
            do {
                try await client.acknowledge(.opened, id: id, revision: revision)
            } catch HostFailure.missing {
                // The host has already retired this receipt. Stop retrying it.
            }
            try Task.checkCancellation()
            do { try store.acknowledged(hostID: host.id, id: id) }
            catch { throw HostFailure.storage }
        }

        let items = try await client.list()
        // A full library must not block earlier receipts. A listed copy still
        // needs its offline acknowledgment, even if it was opened locally.
        let pending = Set(items.map(\.delivery))
        for (id, revision) in store.openedIDs(hostID: host.id) where !pending.contains(id) {
            try await confirmOpening(id, revision: revision)
        }

        for item in items {
            try Task.checkCancellation()
            guard UIApplication.shared.isProtectedDataAvailable else { throw CancellationError() }
            let text = try await client.read(item)
            try await client.acknowledge(.transferred, id: item.delivery, revision: item.revision)
            try Task.checkCancellation()
            guard UIApplication.shared.isProtectedDataAvailable else { throw CancellationError() }
            do {
                try store.receive(Delivery(
                    id: item.delivery, hostID: host.id, machine: host.machine,
                    documentID: item.document, revision: item.revision, title: item.title,
                    text: text, note: item.note, find: item.find,
                    sentAt: Date(timeIntervalSince1970: Double(item.at))
                ))
            } catch { throw HostFailure.storage }
            try await client.acknowledge(.offline, id: item.delivery, revision: item.revision)
            if store.openedIDs(hostID: host.id)[item.delivery] == item.revision {
                try await confirmOpening(item.delivery, revision: item.revision)
            }
        }
    }
}

struct HostsView: View {
    @ObservedObject var hosts: Hosts
    @Environment(\.scenePhase) private var phase
    @State private var form = PairingInput()
    @State private var pairing = false
    @State private var warning: String?
    @State private var selection: PairedHost?

    var body: some View {
        Form {
            if !hosts.peers.isEmpty {
                Section("Paired hosts") {
                    ForEach(hosts.peers) { peer in
                        VStack(alignment: .leading, spacing: 5) {
                            Text(peer.machine).font(.headline)
                            Text("Send to \(peer.label)").foregroundStyle(.secondary)
                            if let issue = hosts.issues[peer.id] {
                                Text(issue).font(.footnote).foregroundStyle(.orange)
                            } else if let date = hosts.checked[peer.id] {
                                Text("Checked \(date, style: .relative) ago")
                                    .font(.footnote).foregroundStyle(.secondary)
                            }
                        }
                        .swipeActions(allowsFullSwipe: false) {
                            Button("Forget", role: .destructive) { selection = peer }
                        }
                    }
                }
                DeliverySettings()
            }
            if hosts.peers.count < 8 {
                Section {
                    Text("Connect to Tailscale. On your machine, run the command below and paste its output here.")
                    Text("sidelit-host pair").font(.system(.body, design: .monospaced)).textSelection(.enabled)
                    PasteButton(payloadType: String.self) { strings in
                        if strings.count == 1, let text = strings.first, form.paste(text) {
                            warning = nil
                        } else {
                            warning = "Paste the code, numeric Tailscale IP and port together."
                        }
                    }
                    TextField("Tailscale IP", text: $form.address).keyboardType(.numbersAndPunctuation)
                    TextField("Port", text: $form.port).keyboardType(.numberPad)
                    SecureField("Pairing code", text: $form.code).textInputAutocapitalization(.characters)
                    LabeledContent("Send to") {
                        TextField("Device name", text: $form.label).multilineTextAlignment(.trailing)
                    }
                } header: {
                    Text("Add a host")
                } footer: {
                    Text("Choose a unique device name. Reusing one revokes its pairing and clears its pending deliveries.")
                }
                .autocorrectionDisabled()
                .textInputAutocapitalization(.never)
                .disabled(pairing)
                if let address = form.endpoint, hosts.peers.contains(where: { $0.endpoint == address }) {
                    Text("Already paired. Swipe left on the host to forget it first.")
                } else {
                    Button(pairing ? "Pairing…" : "Pair host") {
                        pairing = true
                        warning = nil
                        let input = form
                        form.code = ""
                        Task {
                            defer { pairing = false }
                            do {
                                try await hosts.pair(input)
                                form = PairingInput()
                            } catch {
                                warning = (error as? HostFailure ?? .unavailable).localizedDescription
                            }
                        }
                    }
                    .disabled(pairing || form.endpoint == nil || !hosts.loaded)
                }
            }
            if let message = warning ?? (hosts.loaded ? nil : hosts.error) {
                Text(message).foregroundStyle(.orange)
            }
        }
        .scrollDismissesKeyboard(.interactively)
        .navigationTitle("Hosts")
        .onChange(of: phase) {
            if phase == .background { form.code = "" }
        }
        .confirmationDialog("Forget host?", isPresented: Binding(
            get: { selection != nil }, set: { if !$0 { selection = nil } }
        ), presenting: selection) { host in
            Button("Forget \(host.machine)", role: .destructive) {
                Task {
                    do { try await hosts.forget(host) }
                    catch { warning = HostFailure.keychain.localizedDescription }
                }
            }
        } message: { host in
            Text("Offline copies stay on this device. To revoke access on the host, run sidelit-host unpair with the device name.")
        }
    }
}
