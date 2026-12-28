import SwiftUI

private enum Panel: String, Identifiable {
    case contents = "Contents", style = "Reading", notes = "Bookmarks & notes", edit = "Note"
    var id: Self { self }
}

struct NoteDraft {
    private let original: Mark?
    var entry: Mark
    private(set) var failure: MarkFailure?

    init(_ entry: Mark, editing: Bool = false) {
        self.entry = entry
        original = editing ? entry : nil
    }

    var needsConfirmation: Bool { failure != nil || entry.note != (original?.note ?? "") }

    @MainActor mutating func save(in library: Library, report: UUID, replacing passage: Mark? = nil) -> Bool {
        do {
            try library.saveMark(entry, in: report, replacing: original ?? passage)
            failure = nil
            return true
        } catch {
            failure = error
            return false
        }
    }
}

struct ReadingView: View {
    @ObservedObject var library: Library
    var item: Report
    var mark: UUID?
    @Environment(\.scenePhase) private var phase
    @Environment(\.colorScheme) private var scheme
    @Environment(\.openURL) private var openURL
    @ScaledMetric private var scale: CGFloat = 1
    @AppStorage("reader.theme") private var theme = "auto"
    @AppStorage("reader.font") private var font = "sans"
    @AppStorage("reader.size") private var size = 19.0
    @AppStorage("reader.leading") private var leading = 1.58
    @AppStorage("reader.margin") private var margin = 22.0
    @AppStorage("reader.sections") private var sections = false
    @StateObject private var page = Page()
    @State private var visible = false
    @State private var presented = false
    @State private var panel: Panel?
    @State private var search = false
    @State private var query = ""
    @State private var appliedQuery = ""
    @State private var draft = NoteDraft(Mark(position:"", title:""))
    @State private var discarding = false
    @State private var replacement: Mark?
    @State private var epoch = UUID()
    @FocusState private var focused: Bool

    private var paper: String { theme == "auto" ? (scheme == .dark ? "deep" : "white") : theme }
    // Match --sc-paper and --sc-link in Scorro's page.css, including the safe areas.
    private var pageColor: Color {
        switch paper {
        case "deep": Color(red:23/255, green:26/255, blue:36/255)
        case "paper": Color(red:250/255, green:248/255, blue:242/255)
        default: .white
        }
    }
    private var linkColor: Color {
        paper == "deep" ? Color(red:131/255, green:216/255, blue:209/255)
                        : Color(red:26/255, green:101/255, blue:94/255)
    }
    private var settings: [String:Any] {
        ["theme":paper, "font":font, "fontSize":min(56, size * scale), "lineHeight":leading, "margin":margin]
    }
    private var entries: [Mark] { library.reports.first { $0.id == item.id }?.marks ?? [] }
    private var marks: [String] { entries.compactMap(\.highlight) }
    private var tapped: Mark? {
        guard let anchor = page.tappedAnchor else { return nil }
        return entries.first { $0.highlight == anchor }
    }
    private func clearSelection() {
        page.selection = nil
        page.send("clearSelection")
    }
    private func removeHighlight(_ anchor: String) {
        library.update(item.id) { $0.removeHighlight(at:anchor) }
    }

    private func snapshot() throws -> [String:Any] {
        var input: [String:Any] = ["id":item.id.uuidString, "revision":item.revision, "text":try library.text(item),
                                   "settings":settings, "sections":sections, "marks":marks]
        if !item.position.isEmpty { input["position"] = item.position }
        else if !presented, initialMark == nil, let find = item.find { input["find"] = find }
        return input
    }

    private func remember(_ delayed: Bool) {
        // WebKit can report its initial position before the reader is foregrounded.
        guard presented, page.ready, !page.position.isEmpty else { return }
        library.update(item.id, delayedWrite: delayed) {
            $0.position = page.position
            $0.progress = page.progress
        }
    }
    private func reopen() {
        remember(false)
        page.resetForReopen()
        search = false
        appliedQuery = ""
        epoch = UUID()
    }
    private var initialMark: Mark? { entries.first { $0.id == mark } }
    private func reveal(_ entry: Mark) {
        if let anchor = entry.anchor { page.send("reveal", ["anchor":anchor]) }
        else { page.send("restore", ["position":entry.position]) }
    }
    @discardableResult private func save(_ entry: Mark) -> Bool {
        do {
            try library.saveMark(entry, in:item.id)
            return true
        } catch {
            library.warning = error.rawValue
            return false
        }
    }
    private func saveNote(replacing passage: Mark? = nil) {
        guard draft.save(in:library, report:item.id, replacing:passage) else { return }
        clearSelection()
        panel = nil
    }
    private var surface: some View {
        VStack(spacing:0) {
            if search { findBar }
            Paper(page:page, snapshot:snapshot).id(epoch)
                .overlay(alignment:.top) {
                    if !page.ready && !page.failed { ProgressView().padding(8).background(.thinMaterial, in: Circle()) }
                }
                .overlay {
                    if page.failed {
                        ContentUnavailableView {
                            Label("Couldn’t open this copy", systemImage:"doc")
                        } description: {
                            Text("Your notes are still saved.")
                        } actions: { Button("Try again", action:reopen) }
                        .background(.background)
                    }
                }
            if page.ready && (page.selection != nil || !page.hidden || page.back || sections) { controls }
        }
        .background(pageColor.ignoresSafeArea())
        .toolbarBackground(.hidden, for:.navigationBar)
        .preferredColorScheme(theme == "auto" ? nil : theme == "deep" ? .dark : .light)
        .navigationTitle(page.title.isEmpty ? item.title : page.title)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar(page.hidden && !page.failed ? .hidden : .visible, for:.navigationBar)
        .toolbar(.hidden, for:.tabBar)
        .toolbar {
            ToolbarItem(placement:.topBarTrailing) {
                Button("Reading settings", systemImage:"textformat.size") { panel = .style }
            }
        }
    }

    private var tracked: some View {
        surface
        .onAppear { visible = true }
        .onChange(of: visible && phase == .active && page.ready && !page.failed) { _, ready in
            // One opening per destination, even if the scene resumes or the layout reloads.
            guard ready, !presented else { return }
            presented = true
            library.update(item.id) {
                if $0.opened == nil && !$0.host.isEmpty { $0.pendingOpen = true }
                $0.opened = Date()
                $0.unread = false
            }
            if let entry = initialMark { reveal(entry) }
            else if item.position.isEmpty, let find = item.find {
                appliedQuery = find // The opening snapshot already ran this search.
                query = find
                search = true
            }
            remember(true)
        }
        .onChange(of: page.position) { remember(true) }
        .onChange(of: phase) {
            if phase != .active { page.send("flush"); remember(false); library.flush() }
        }
        .onDisappear { visible = false; remember(false); library.flush() }
        .onChange(of: sections) { reopen() }
        .onChange(of: marks) { page.send("marks", ["marks":marks]) }
        .onChange(of: [paper,font,String(size),String(leading),String(margin),String(Double(scale))]) {
            page.send("settings",["settings":settings])
        }
    }

    var body: some View {
        tracked
        .sheet(item:$panel) { sheet in
            NavigationStack {
                sheetBody(sheet)
                    .navigationTitle(sheet.rawValue)
                    .navigationBarTitleDisplayMode(.inline)
                    .toolbar {
                        if sheet == .edit {
                            ToolbarItem(placement:.cancellationAction) {
                                Button("Cancel") {
                                    if draft.needsConfirmation { discarding = true }
                                    else { panel = nil }
                                }
                                .alert("Discard changes to this note?", isPresented:$discarding) {
                                    Button("Discard changes", role:.destructive) { panel = nil }
                                    Button("Keep editing", role:.cancel) {}
                                }
                            }
                        }
                        ToolbarItem(placement:.confirmationAction) {
                            Button(sheet == .edit ? "Save" : "Done") {
                                if sheet == .edit { saveNote() }
                                else { panel = nil }
                            }
                        }
                    }
            }.presentationDetents([.medium,.large])
            .interactiveDismissDisabled(sheet == .edit && draft.needsConfirmation)
        }
        .confirmationDialog("Highlight", isPresented: Binding(get:{ tapped != nil },set:{ if !$0 { page.tappedAnchor = nil } }),
                            titleVisibility:.visible, presenting:tapped) { entry in
            if let anchor = entry.highlight {
                Button("Remove Highlight", role:.destructive) { removeHighlight(anchor) }
            }
            Button("Cancel", role:.cancel) {}
        } message: { entry in
            Text(verbatim:String(entry.title.prefix(120)) + (entry.note.isEmpty ? "" : "\n\nYour note will be kept."))
        }
        .confirmationDialog("Open in your browser?", isPresented: Binding(get:{ page.link != nil },set:{ if !$0 { page.link = nil } }),
                            titleVisibility:.visible, presenting:page.link) { url in
            Button("Open \(url.host ?? "link")") { openURL(url) }
        } message: { url in Text(verbatim:url.absoluteString) }
    }

    private var findBar: some View {
        HStack {
            TextField("Find in report", text:$query).focused($focused)
                .textInputAutocapitalization(.never).autocorrectionDisabled()
                .onSubmit { focused = false }
                .task(id: query) {
                    guard query != appliedQuery else { return }
                    try? await Task.sleep(for:.milliseconds(180))
                    if !Task.isCancelled { appliedQuery = query; page.send("find",["query":query]) }
                }
            Text(page.result).font(.caption).monospacedDigit()
            Button("Previous match", systemImage:"chevron.up") { page.send("previous") }
            Button("Next match", systemImage:"chevron.down") { page.send("next") }
            Button("Close search", systemImage:"xmark.circle.fill") {
                search = false; appliedQuery = ""; page.send("find",["query":""])
            }
        }.labelStyle(.iconOnly).padding(12).tint(linkColor)
    }

    private var controls: some View {
        VStack(spacing:0) {
            ProgressView(value:page.progress)
                .scaleEffect(x:1, y:0.5)
                .accessibilityLabel("Reading progress")
            HStack {
                if let entry = page.selection {
                    Button("Highlight", systemImage:"highlighter") {
                        if let anchor = entry.anchor, !marks.contains(anchor), !save(entry) { return }
                        clearSelection()
                    }
                    Spacer()
                    Button("Note", systemImage:"square.and.pencil") { draft = NoteDraft(entry); panel = .edit }
                    Spacer()
                    ShareLink(item:entry.title)
                    Spacer()
                    Button("Dismiss", systemImage:"xmark") { clearSelection() }
                } else {
                    if page.back {
                        Button("Return",systemImage:"arrow.uturn.backward") { page.send("back") }
                        Spacer()
                    }
                    if sections {
                        Button("Previous section",systemImage:"chevron.left") { page.send("previousSection") }.disabled(!page.previous)
                        Spacer()
                    }
                    Button("Contents",systemImage:"list.bullet") { panel = .contents }
                    Spacer()
                    Button("Find",systemImage:"magnifyingglass") { search = true; focused = true }
                    Spacer()
                    let existing = entries.first { $0.anchor == nil && $0.position == page.position }
                    Button("Bookmark",systemImage:existing == nil ? "bookmark" : "bookmark.fill") {
                        if let existing { library.update(item.id) { $0.marks.removeAll { $0.id == existing.id } } }
                        else { save(Mark(position:page.position,title:page.title.isEmpty ? item.title : page.title)) }
                    }.disabled(page.position.isEmpty)
                    Spacer()
                    Button("Bookmarks and notes",systemImage:"text.book.closed") { panel = .notes }
                    if sections {
                        Spacer()
                        Button("Next section",systemImage:"chevron.right") { page.send("nextSection") }.disabled(!page.next)
                    }
                }
            }.labelStyle(.iconOnly).buttonStyle(.borderless).font(.title3).padding(.horizontal,22).frame(minHeight:50)
        }.tint(linkColor)
    }

    @ViewBuilder
    private func sheetBody(_ sheet: Panel) -> some View {
        switch sheet {
        case .style:
            Form {
                Picker("Appearance",selection:$theme) {
                    Text("System").tag("auto")
                    Text("Light").tag("white")
                    Text("Paper").tag("paper")
                    Text("Dark").tag("deep")
                }.pickerStyle(.segmented)
                Picker("Typeface",selection:$font) {
                    Text("IBM Plex Sans").tag("sans")
                    Text("IBM Plex Serif").tag("serif")
                }
                Stepper("Text size · \(Int(size))",value:$size,in:14...34)
                Text("Line spacing")
                Slider(value:$leading,in:1.25...2.1,step:0.05).accessibilityLabel("Line spacing")
                Text("Margins")
                Slider(value:$margin,in:10...44,step:2).accessibilityLabel("Margins")
                Section("Large reports") {
                    Toggle("Read one section at a time",isOn:$sections)
                    Text("Search still covers the entire report.").font(.footnote)
                }
            }
        case .contents:
            List {
                if let note = item.note { Text(note).foregroundStyle(.secondary) }
                if let term = item.find {
                    Button("Find “\(term)”") {
                        query = term; appliedQuery = term; search = true; panel = nil; page.send("find",["query":term])
                    }
                }
                Button("Beginning") { page.send("jump",["block":0]); panel = nil }
                ForEach(page.headings) { heading in
                    Button { page.send("jump",["block":heading.id]); panel = nil } label: {
                        Text(heading.text).font(heading.depth <= 2 ? .headline : .body)
                            .padding(.leading, CGFloat(min(4,max(0,heading.depth-1)) * 10))
                    }
                }
            }
        case .notes:
            List(entries) { entry in
                Button { panel = nil; reveal(entry) } label: {
                    VStack(alignment:.leading) {
                        Label(entry.title,systemImage:entry.anchor == nil ? "bookmark" : entry.noteOnly == true ? "note.text" : "highlighter").lineLimit(4)
                        if !entry.note.isEmpty { Text(entry.note).foregroundStyle(.secondary) }
                    }
                }.swipeActions {
                    Button("Delete",role:.destructive) { library.update(item.id) { $0.marks.removeAll { $0.id == entry.id } } }
                }.contextMenu {
                    if let anchor = entry.highlight {
                        Button("Remove Highlight", systemImage:"eraser") { removeHighlight(anchor) }
                    }
                    Button("Edit note") { draft = NoteDraft(entry, editing:true); panel = .edit }
                    if let url = URL(string:"sidelit-reader://\(item.id)/\(entry.id)") { ShareLink("Share local link",item:url) }
                }
            }.overlay {
                if entries.isEmpty {
                    ContentUnavailableView("No saved passages", systemImage:"bookmark", description:Text("Select text to highlight it or write a note."))
                }
            }
        case .edit:
            Form {
                if let failure = draft.failure {
                    Label(failure.rawValue, systemImage:"exclamationmark.triangle").foregroundStyle(.red)
                }
                Text(draft.entry.title).font(.system(.body, design:.serif)).lineLimit(5)
                TextField("Private note",text:$draft.entry.note,axis:.vertical).lineLimit(4...12)
                    .onChange(of:draft.entry.note) { draft.entry.note = String(draft.entry.note.prefix(4096)) }
                if draft.failure == .full {
                    DisclosureGroup("Replace a saved passage…") {
                        ForEach(entries) { entry in
                            Button { replacement = entry } label: {
                                VStack(alignment:.leading) {
                                    Text(entry.title)
                                    if !entry.note.isEmpty { Text(entry.note).foregroundStyle(.secondary) }
                                }.lineLimit(3)
                            }
                        }
                    }
                    .confirmationDialog("Remove this passage and its note to save your new note?",
                        isPresented:Binding(get:{ replacement != nil }, set:{ if !$0 { replacement = nil } }),
                        titleVisibility:.visible, presenting:replacement) { entry in
                        Button("Replace and save", role:.destructive) { saveNote(replacing:entry) }
                        Button("Cancel", role:.cancel) {}
                    } message: { entry in Text(verbatim:entry.title + "\n" + entry.note) }
                }
            }
        }
    }
}
