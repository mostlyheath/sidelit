import SwiftUI
import UniformTypeIdentifiers

@main
struct SidelitApp: App {
    @StateObject private var library = Library()
    @StateObject private var hosts = Hosts()
    @Environment(\.scenePhase) private var phase

    var body: some Scene {
        WindowGroup {
            Shelf(library: library, hosts: hosts)
                .task(id: phase) {
                    guard phase == .active else {
                        hosts.cancel()
                        if phase == .background { InboxRefresh.schedule() }
                        return
                    }
                    library.unlock()
                    while !Task.isCancelled {
                        await hosts.sync(library)
                        try? await Task.sleep(for: .seconds(45))
                    }
                }
                .onChange(of: hosts.generation) {
                    if phase == .active { Task { await hosts.sync(library) } }
                }
                .overlay { if phase == .background { Color(uiColor: .systemBackground).ignoresSafeArea() } }
                .alert("Sidelit", isPresented: Binding(get: { library.warning != nil }, set: { if !$0 { library.warning = nil } })) {
                    Button("OK") { library.warning = nil }
                } message: { Text(library.warning ?? "") }
        }
        .backgroundTask(.appRefresh(InboxRefresh.identifier)) {
            await InboxRefresh.run(hosts: hosts, library: library)
        }
    }
}

struct Destination: Hashable {
    var id: UUID
    var mark: UUID?
}

struct Shelf: View {
    @ObservedObject var library: Library
    @ObservedObject var hosts: Hosts
    @State private var path = [Destination]()
    @State private var collection = 0
    @State private var filter = 0
    @State private var query = ""
    @State private var adding = false
    @State private var machines = false
    @State private var deleting: Report?

    private var items: [Report] {
        library.reports.filter { item in
            if collection == 0 && (item.archived || item.host.isEmpty) { return false }
            if collection == 1 && ((filter == 1 && !item.favorite) || (filter == 2 && !item.archived)) { return false }
            return query.isEmpty || [item.title,item.machine,item.note ?? ""].contains { $0.localizedStandardContains(query) }
        }.sorted { a,b in
            collection == 0 ? a.received > b.received : (a.opened ?? a.received) > (b.opened ?? b.received)
        }
    }

    var body: some View {
        NavigationStack(path: $path) {
            TabView(selection: $collection) {
                Tab("Inbox", systemImage: "tray", value: 0) { list }
                Tab("Library", systemImage: "books.vertical", value: 1) { list }
            }
            .navigationTitle(collection == 0 ? "Inbox" : "Library")
            .searchable(text: $query, prompt: "Titles, hosts and notes")
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button("Hosts", systemImage: hosts.error == nil ? "network" : "exclamationmark.icloud") { machines = true }
                }
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Import Markdown", systemImage: "plus") { adding = true }
                }
            }
            .navigationDestination(for: Destination.self) { destination in
                if let report = library.reports.first(where: { $0.id == destination.id }) {
                    ReadingView(library: library, item: report, mark: destination.mark).id(destination)
                }
            }
        }
        .sheet(isPresented: $machines) {
            NavigationStack {
                HostsView(hosts: hosts)
                    .toolbar { Button("Done") { machines = false } }
            }
        }
        .fileImporter(isPresented: $adding, allowedContentTypes: ["md", "markdown"].compactMap { UTType(filenameExtension:$0) }) {
            switch $0 {
            case .success(let url): open(url)
            case .failure(let error):
                if (error as? CocoaError)?.code != .userCancelled { library.warning = ImportFailure.read.rawValue }
            }
        }
        .onOpenURL(perform: open)
        .confirmationDialog("Remove this offline copy and all of its notes? This cannot be undone.",
                            isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } }),
                            titleVisibility: .visible, presenting: deleting) { item in
            Button("Remove", role: .destructive) { library.remove(item.id) }
        }
    }

    private func open(_ url: URL) {
        if url.isFileURL {
            do {
                let id = try library.importFile(url)
                collection = 1
                path = [Destination(id: id)]
            } catch { library.warning = error.rawValue }
        } else if url.scheme == "sidelit-reader", let key = url.host, let id = UUID(uuidString: key),
                  let item = library.reports.first(where: { $0.id == id }),
                  let mark = UUID(uuidString: url.lastPathComponent), item.marks.contains(where: { $0.id == mark }) {
            path = [Destination(id: id, mark: mark)]
        }
    }

    private var list: some View {
        List {
            if collection == 1 {
                Picker("Collection", selection: $filter) {
                    Text("Recent").tag(0)
                    Text("Favorites").tag(1)
                    Text("Archived").tag(2)
                }.pickerStyle(.segmented).listRowSeparator(.hidden)
            } else if let issue = hosts.error {
                Button(issue) { machines = true }.font(.callout)
            }
            if items.isEmpty {
                if !query.isEmpty { ContentUnavailableView.search(text: query) }
                else if collection == 0 {
                    ContentUnavailableView {
                        Label("Your inbox", systemImage: "tray")
                    } description: {
                        Text(hosts.isEmpty ? "Pair a host to receive reports here. Each one stays available offline." : "Pull down to check for new reports.")
                    } actions: {
                        Button(hosts.isEmpty ? "Pair a host" : "Manage hosts") { machines = true }.buttonStyle(.borderedProminent)
                    }
                } else {
                    ContentUnavailableView("No reports here", systemImage: "books.vertical",
                                           description: Text("Use + to import Markdown from Files."))
                }
            }
            ForEach(items) { item in
                NavigationLink(value: Destination(id: item.id)) {
                    ReportRow(item: item, updated: library.reports.contains {
                        $0.host == item.host && $0.document == item.document && $0.received < item.received && $0.revision != item.revision
                    })
                }
                .swipeActions(edge: .leading) {
                    Button(item.unread ? "Read" : "Unread", systemImage: item.unread ? "envelope.open" : "envelope.badge") {
                        library.update(item.id) { $0.unread.toggle() }
                    }.tint(.blue)
                }
                .swipeActions(allowsFullSwipe: false) {
                    Button("Remove", systemImage: "trash", role: .destructive) { deleting = item }
                    Button(item.archived ? "Unarchive" : "Archive", systemImage: "archivebox") {
                        library.update(item.id) { $0.archived.toggle() }
                    }.tint(.indigo)
                    Button(item.favorite ? "Unfavorite" : "Favorite", systemImage: item.favorite ? "star.slash" : "star") {
                        library.update(item.id) { $0.favorite.toggle() }
                    }.tint(.orange)
                }
            }
            if collection == 1 {
                Text("Offline · \(library.reports.count) of 512 reports · \(library.usage / 1_048_576) of 512 MiB")
                    .foregroundStyle(.secondary).font(.footnote).listRowSeparator(.hidden)
            }
        }.listStyle(.plain).refreshable { await hosts.sync(library) }
    }
}

struct ReportRow: View {
    var item: Report
    var updated: Bool
    var body: some View {
        VStack(alignment: .leading, spacing: 7) {
            HStack {
                if item.unread { Circle().fill(.tint).frame(width: 8, height: 8).accessibilityLabel("Unread") }
                Text(item.machine).bold()
                if updated { Text("Revision") }
                if item.favorite { Image(systemName: "star.fill").foregroundStyle(.orange) }
                Spacer()
                Text(item.received, style: .relative)
            }.font(.caption).foregroundStyle(.secondary)
            Text(item.title).font(.system(.title3, design: .serif, weight: .semibold)).lineLimit(3)
            if let note = item.note { Text(note).font(.subheadline).lineLimit(3) }
            HStack {
                Text("\(item.minutes) min read")
                if item.progress > 0 {
                    ProgressView(value: item.progress).frame(maxWidth: 80)
                    Text(item.progress, format: .percent.precision(.fractionLength(0)))
                }
            }.font(.caption).foregroundStyle(.secondary)
        }.padding(.vertical, 10)
    }
}
