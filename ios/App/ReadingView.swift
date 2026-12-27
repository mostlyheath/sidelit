import SwiftUI

private enum Panel: String, Identifiable {
    case contents = "Contents", style = "Reading", notes = "Bookmarks & notes", edit = "Note"
    var id: Self { self }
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
    @State private var panel: Panel?
    @State private var search = false
    @State private var query = ""
    @State private var draft = Mark(position:"", title:"")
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
        else if let find = item.find { input["find"] = find }
        return input
    }

    private func remember(_ delayed: Bool) {
        guard page.ready, !page.position.isEmpty else { return }
        library.update(item.id, delayedWrite: delayed) {
            $0.position = page.position
            $0.progress = page.progress
        }
    }
    private func reopen() {
        remember(false)
        page.failed = false
        page.ready = false
        page.selection = nil
        page.tappedAnchor = nil
        page.back = false
        epoch = UUID()
    }
    private func reveal(_ entry: Mark) {
        panel = nil
        if let anchor = entry.anchor { page.send("reveal", ["anchor":anchor]) }
        else { page.send("restore", ["position":entry.position]) }
    }
    private func save(_ entry: Mark) {
        library.update(item.id) {
            if let i = $0.marks.firstIndex(where: { $0.id == entry.id }) { $0.marks[i] = entry }
            else if $0.marks.count < 500 { $0.marks.append(entry) }
            else { library.warning = "This copy has reached 500 marks." }
        }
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
        .onChange(of: page.ready) {
            guard page.ready, phase == .active else { return }
            library.update(item.id) {
                if $0.opened == nil && !$0.host.isEmpty { $0.pendingOpen = true }
                $0.opened = Date()
                $0.unread = false
            }
            if let entry = entries.first(where: { $0.id == mark }) { reveal(entry) }
            else if item.position.isEmpty, let find = item.find { query = find; search = true }
            remember(true)
        }
        .onChange(of: page.position) { remember(true) }
        .onChange(of: phase) {
            if phase != .active { page.send("flush"); remember(false); library.flush() }
        }
        .onDisappear { remember(false); library.flush() }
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
                        Button(sheet == .edit ? "Save" : "Done") {
                            if sheet == .edit { save(draft); clearSelection() }
                            panel = nil
                        }
                    }
            }.presentationDetents([.medium,.large])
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
                    try? await Task.sleep(for:.milliseconds(180))
                    if !Task.isCancelled { page.send("find",["query":query]) }
                }
            Text(page.result).font(.caption).monospacedDigit()
            Button("Previous match", systemImage:"chevron.up") { page.send("previous") }
            Button("Next match", systemImage:"chevron.down") { page.send("next") }
            Button("Close search", systemImage:"xmark.circle.fill") { search = false; page.send("find",["query":""]) }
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
                        if let anchor = entry.anchor, !marks.contains(anchor) { save(entry) }
                        clearSelection()
                    }
                    Spacer()
                    Button("Note", systemImage:"square.and.pencil") { draft = entry; panel = .edit }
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
                    Button("Find “\(term)”") { query = term; search = true; panel = nil; page.send("find",["query":term]) }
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
                Button { reveal(entry) } label: {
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
                    Button("Edit note") { draft = entry; panel = .edit }
                    if let url = URL(string:"sidelit-reader://\(item.id)/\(entry.id)") { ShareLink("Share local link",item:url) }
                }
            }.overlay {
                if entries.isEmpty {
                    ContentUnavailableView("No saved passages", systemImage:"bookmark", description:Text("Select text to highlight it or write a note."))
                }
            }
        case .edit:
            Form {
                Text(draft.title).font(.system(.body, design:.serif)).lineLimit(5)
                TextField("Private note",text:$draft.note,axis:.vertical).lineLimit(4...12)
                    .onChange(of:draft.note) { draft.note = String(draft.note.prefix(4096)) }
            }
        }
    }
}
