// Generated-fixture-only AppKit host. Build with mac-text-view.py.
import AppKit
import CryptoKit
import JavaScriptCore

private struct Ranges: Decodable {
    let starts, styles: [Int]
}

private struct Result: Decodable {
    let target: Match
    let query: String
}

private struct Styles {
    typealias Attributes = [NSAttributedString.Key: Any]
    let normal, strong, link: Attributes
    let titles: [Attributes]

    init() throws {
        func paragraph(_ size: CGFloat, _ spacing: CGFloat) -> NSParagraphStyle {
            let style = NSMutableParagraphStyle()
            style.minimumLineHeight = size * spacing
            style.paragraphSpacing = 17.8
            return style.copy() as! NSParagraphStyle
        }
        normal = [.font: try face(400, 20), .paragraphStyle: paragraph(20, 1.63), .foregroundColor: NSColor.black]
        strong = [.font: try face(600, 20)]
        link = [.underlineStyle: NSUnderlineStyle.single.rawValue, .foregroundColor: NSColor.systemBlue]
        titles = try [49, 31.4, 24.6].map { size in
            [.font: try face(500, size), .paragraphStyle: paragraph(size, 1.22)]
        }
    }

    func styled(_ text: String, _ styles: [Int]) -> NSAttributedString {
        let value = NSMutableAttributedString(string: text, attributes: normal)
        value.beginEditing()
        for i in stride(from: 0, to: styles.count, by: 3) {
            let kind = styles[i + 2]
            let attributes = kind < 0 ? strong : kind == 0 ? link : titles[kind - 1]
            value.addAttributes(attributes, range: NSRange(location: styles[i], length: styles[i + 1]))
        }
        value.endEditing()
        return value
    }
}

// Accessed exclusively on one serial queue. No JavaScript values escape to AppKit.
private final class Parser {
    let context = JSContext()!
    let engine: JSValue
    let decoder = JSONDecoder()

    init(_ folder: URL) throws {
        context.evaluateScript(try String(contentsOf: folder.appendingPathComponent("reader.js"), encoding: .utf8))
        engine = context.objectForKeyedSubscript("Scorro")
        precondition(context.exception == nil && !engine.isUndefined)
    }

    @discardableResult
    func call(_ name: String, _ args: [Any] = []) -> JSValue {
        let result = engine.invokeMethod(name, withArguments: args)!
        precondition(context.exception == nil)
        return result
    }
}

private final class Page {
    let scroll = NSScrollView(frame: NSRect(x: 0, y: 0, width: width + 40, height: height))
    let window: NSWindow
    let view: NSTextView
    let image: NSBitmapImageRep
    let layout = NSLayoutManager()
    let storage: NSTextStorage
    let modern: Bool

    init(_ mode: String, interactive: Bool = false) {
        modern = mode == "modern"
        let size = NSSize(width: width, height: 10_000_000)
        if modern {
            view = NSTextView(usingTextLayoutManager: true)
            view.frame = scroll.bounds
            storage = view.textStorage!
            view.textContainer!.containerSize = size
        } else {
            layout.allowsNonContiguousLayout = mode == "lazy"
            layout.backgroundLayoutEnabled = false
            let container = NSTextContainer(containerSize: size)
            storage = NSTextStorage()
            storage.addLayoutManager(layout)
            layout.addTextContainer(container)
            view = NSTextView(frame: scroll.bounds, textContainer: container)
        }
        view.textContainer!.lineFragmentPadding = 0
        view.isEditable = false
        view.isSelectable = true
        view.isVerticallyResizable = true
        view.isHorizontallyResizable = false
        view.minSize = scroll.bounds.size
        view.maxSize = NSSize(width: width + 40, height: 10_000_000)
        view.textContainerInset = NSSize(width: 20, height: 20)
        view.backgroundColor = .white
        view.drawsBackground = true
        scroll.documentView = view
        scroll.drawsBackground = true
        window = NSWindow(contentRect: scroll.bounds, styleMask: [.titled, .closable],
                          backing: .buffered, defer: false)
        window.isRestorable = false
        window.isReleasedWhenClosed = false
        window.contentView = scroll
        window.makeFirstResponder(view)
        image = scroll.bitmapImageRepForCachingDisplay(in: scroll.bounds)!
        precondition(interactive || image.pixelsWide == (width + 40) * 2)
    }

    func paint() {
        scroll.layoutSubtreeIfNeeded()
        scroll.cacheDisplay(in: scroll.bounds, to: image)
    }

    func pixels() -> String {
        let bytes = Data(bytesNoCopy: image.bitmapData!, count: image.bytesPerRow * image.pixelsHigh,
                         deallocator: .none)
        return SHA256.hash(data: bytes).map { String(format: "%02x", $0) }.joined()
    }

    func check(_ range: NSRange, _ text: String) {
        precondition(view.accessibilityNumberOfCharacters() == storage.length)
        precondition(view.accessibilitySelectedTextRange() == range)
        precondition(view.accessibilityString(for: range) == text)
    }

    func install(_ value: NSAttributedString) {
        view.setSelectedRange(NSRange(location: 0, length: 0))
        storage.setAttributedString(value)
        view.scroll(.zero)
        if modern { scroll.contentView.setBoundsOrigin(.zero) }
        paint()
    }

    func back() {
        reveal(NSRange(location: 0, length: 1))
        // TextKit 2 can retain a fractional origin even after scrolling to zero.
        if modern { scroll.contentView.setBoundsOrigin(.zero) }
        view.setSelectedRange(NSRange(location: 0, length: 0))
        paint()
    }

    func reveal(_ range: NSRange) {
        view.setSelectedRange(range)
        view.scrollRangeToVisible(range)
        paint()
        let box: NSRect
        if modern {
            // Accessing view.layoutManager would switch this view to TextKit 1.
            precondition(view.textLayoutManager != nil)
            let rect = view.firstRect(forCharacterRange: range, actualRange: nil)
            box = view.convert(window.convertFromScreen(rect), from: nil)
        } else {
            let glyphs = layout.glyphRange(forCharacterRange: range, actualCharacterRange: nil)
            box = layout.boundingRect(forGlyphRange: glyphs, in: view.textContainer!)
                .offsetBy(dx: view.textContainerOrigin.x, dy: view.textContainerOrigin.y)
        }
        precondition(!box.isEmpty && view.visibleRect.contains(box) && view.selectedRange() == range)
    }
}

private struct Sample: Encodable {
    let visit, blocks, characters, selection: Int
    let previewMs, parseMs, installMs, readyMs, lookupMs, searchMs, scrollMs, returnMs: Double
    let activeBytes, peakBytes: UInt64
    let opening, destination, scrolled: String
}

private final class Trial {
    let queue = DispatchQueue(label: "scorro.parser", qos: .userInitiated)
    let folder: URL
    let parser: Parser
    let styles: Styles
    let page: Page
    let visits: Int

    init() throws {
        let args = CommandLine.arguments
        folder = URL(fileURLWithPath: args[1], isDirectory: true)
        visits = Int(args[3])!
        page = Page(args[2])
        styles = try Styles()
        parser = try Parser(folder)
    }

    func run(_ i: Int) {
        let start = now()
        let tag = String(format: "%02d", (i / 2) % 50)
        let file = folder.appendingPathComponent("report" + tag + ".md")
        queue.async { [self] in
            autoreleasepool {
                let text = try! String(contentsOf: file, encoding: .utf8)
                let prefix = String(decoding: text.utf16.prefix(1024), as: UTF16.self)
                let json = parser.call("preview", [prefix]).toString()!
                let preview = try! parser.decoder.decode([Block].self, from: Data(json.utf8))
                let provisional = styles.styled(preview[0].text + "\n" + preview[1].text,
                                            [0, preview[0].text.utf16.count, 1])
                let first = DispatchQueue.main.sync {
                    page.install(provisional)
                    precondition(preview[1].text.hasPrefix("The observatory logged"))
                    return now()
                }
                parser.call("startReport", [text])
                while !parser.call("advanceReport").toBool() {}
                let parsed = now()
                let projection = parser.call("textStorage")
                let plain = projection.forProperty("text")!.toString()!
                let data = Data(projection.forProperty("ranges")!.toString()!.utf8)
                let ranges = try! parser.decoder.decode(Ranges.self, from: data)
                let styled = styles.styled(plain, ranges.styles)
                let install = now()
                let selected = DispatchQueue.main.sync {
                    page.install(styled)
                    let ready = now()
                    let opening = page.pixels()
                    let before = now()
                    // Foundation search on the actual view backing string. No Find pasteboard.
                    let range = (page.storage.string as NSString).range(of: "Hawthorn observatory archive, leaf 938",
                                                                       options: .caseInsensitive)
                    let lookup = now()
                    precondition(range.location != NSNotFound)
                    page.reveal(range)
                    let search = now()
                    let destination = page.pixels()
                    let back = now()
                    page.back()
                    let returned = now()
                    precondition(page.pixels() == opening)
                    return (range, ready, lookup - before, search - before, returned - back, opening, destination)
                }
                // Validate the exact revision and range against Scorro, outside the clock.
                let found = parser.call("search", [tag]).toString()!
                let result = try! parser.decoder.decode(Result.self, from: Data(found.utf8))
                let match = result.target
                let expected = NSRange(location: ranges.starts[match.block] + match.start, length: match.end - match.start)
                let (range, ready, lookup, search, back, opening, destination) = selected
                precondition(range == expected)
                DispatchQueue.main.sync {
                    page.reveal(range)
                    page.check(range, result.query)
                    page.back()
                    var worst = 0.0
                    for step in 1...30 {
                        let before = now()
                        autoreleasepool {
                            page.view.scroll(NSPoint(x: 0, y: step * 96))
                            page.paint()
                            precondition(abs(page.view.visibleRect.minY - CGFloat(step * 96)) < 1)
                        }
                        worst = max(worst, now() - before)
                    }
                    let scrolled = page.pixels()
                    let across = NSRange(location: 0, length: NSMaxRange(range))
                    page.view.setSelectedRange(across)
                    precondition(page.view.selectedRange() == across)
                    page.check(across, (plain as NSString).substring(with: across))
                    page.view.setSelectedRange(NSRange(location: range.location, length: 0))
                    for _ in 0..<range.length { page.view.moveRightAndModifySelection(nil) }
                    page.check(range, result.query)
                    precondition(!NSApp.isActive && !page.window.isVisible)
                    let usage = footprint()
                    let sample = Sample(visit: i, blocks: ranges.starts.count, characters: page.storage.length,
                                        selection: across.length, previewMs: first - start, parseMs: parsed - first,
                                        installMs: ready - install, readyMs: ready - start, lookupMs: lookup,
                                        searchMs: search, scrollMs: worst, returnMs: back,
                                        activeBytes: usage.current, peakBytes: usage.peak, opening: opening,
                                        destination: destination, scrolled: scrolled)
                    print(String(decoding: try! JSONEncoder().encode(sample), as: UTF8.self))
                    fflush(stdout)
                    page.install(NSAttributedString())
                }
                parser.call("closeReport")
            }
            DispatchQueue.main.async { [self] in
                if i + 1 == visits {
                    print("{\"finalPeakBytes\":\(footprint().peak)}")
                    exit(0)
                }
                else { run(i + 1) }
            }
        }
    }
}

// An opt-in reader and a deterministic race test use the same replacement path.
// The UI holds no VM reference. A cancelled parse cannot install a stale page.
private final class Reader: NSObject, NSWindowDelegate {
    let page: Page
    let queue = DispatchQueue(label: "scorro.replacement", qos: .userInitiated)
    let parser: Parser
    let styles: Styles
    let folder: URL
    let testing: Bool
    let positions: Bool
    var generation = 0
    var request: Progress?
    var started = 0.0
    var index = 0
    var visits = 0

    init(_ folder: URL, mode: String) throws {
        self.folder = folder
        testing = mode != "demo"
        positions = mode == "positions"
        page = Page(mode == "demo" ? "modern" : CommandLine.arguments[3], interactive: !testing)
        parser = try Parser(folder)
        styles = try Styles()
        super.init()
    }

    func open(_ number: Int) {
        started = now()
        request?.cancel()
        let token = Progress(totalUnitCount: 1)
        request = token
        generation += 1
        let revision = generation
        index = number
        let tag = String(format: "%02d", number)
        let url = folder.appendingPathComponent("report" + tag + ".md")
        page.view.isSelectable = false
        page.install(NSAttributedString())
        if !testing { page.window.title = "Opening report \(tag)…" }
        queue.async { [self] in
            autoreleasepool {
                guard !token.isCancelled else { return }
                let text = try! String(contentsOf: url, encoding: .utf8)
                let prefix = String(decoding: text.utf16.prefix(1024), as: UTF16.self)
                let json = parser.call("preview", [prefix]).toString()!
                let blocks = try! parser.decoder.decode([Block].self, from: Data(json.utf8))
                let preview = styles.styled(blocks[0].text + "\n" + blocks[1].text,
                                             [0, blocks[0].text.utf16.count, 1])
                DispatchQueue.main.sync {
                    if revision == generation { page.install(preview) }
                }
                guard !token.isCancelled else { return }
                defer { parser.call("closeReport") }
                parser.call("startReport", [text])
                var sections = 0
                while !parser.call("advanceReport").toBool() {
                    sections += 1
                    if testing && !positions && revision % 3 == 1 && sections == 1 {
                        DispatchQueue.main.sync { open((number + 1) % 50) }
                    }
                    if token.isCancelled { return }
                }
                let value = parser.call("textStorage")
                let raw = value.forProperty("text")!.toString()!
                let ranges = Data(value.forProperty("ranges")!.toString()!.utf8)
                let metadata = try! parser.decoder.decode(Ranges.self, from: ranges)
                let styled = styles.styled(raw, metadata.styles)
                DispatchQueue.main.async { [self] in
                    // Race a fully prepared delivery as well as a partial parse.
                    if testing && !positions && revision % 3 == 2 { open((number + 1) % 50) }
                    guard revision == generation else { return }
                    page.install(styled)
                    page.view.isSelectable = true
                    if testing {
                        if positions { measurePosition(tag) }
                        else { verify(tag) }
                    } else {
                        page.window.title = "Scorro  ·  Report \(tag)  ·  ⌘→ next  ·  ⌘F find"
                        page.window.makeFirstResponder(page.view)
                    }
                }
            }
        }
    }

    func measurePosition(_ tag: String) {
        precondition(!page.window.isVisible && !NSApp.isActive)
        let headings = ["1", "128", "320", tag + "V", "960", "1152", "1280"]
        let query = "Observation " + headings[visits] + "\n"
        let start = now()
        let range = (page.storage.string as NSString).range(of: query)
        let found = now()
        precondition(range.location != NSNotFound)
        if !page.modern { page.layout.ensureGlyphs(forCharacterRange: range) }
        let prepared = now()
        page.reveal(range)
        let drawn = now()
        page.check(range, query)
        let checked = now()
        let times = ["lookup": found - start, "glyphs": prepared - found, "reveal": drawn - prepared,
                     "accessibility": checked - drawn, "total": checked - start]
        print(String(decoding: try! JSONEncoder().encode(times), as: UTF8.self))
        visits += 1
        if visits == headings.count { exit(0) }
        DispatchQueue.main.async { [self] in open((index + 1) % 50) }
    }

    func verify(_ tag: String) {
        let ready = now() - started
        precondition(generation == (visits + 1) * 3 && !page.window.isVisible && !NSApp.isActive)
        let query = "Observation " + tag + "V"
        let start = now()
        let range = (page.storage.string as NSString).range(of: query)
        precondition(range.location != NSNotFound)
        page.reveal(range)
        page.check(range, query)
        let seek = now() - start
        visits += 1
        print("{\"requests\":\(generation),\"readyMs\":\(ready),\"middleMs\":\(seek),\"peakBytes\":\(footprint().peak)}")
        fflush(stdout)
        if visits == 50 { exit(0) }
        DispatchQueue.main.async { [self] in open((index + 1) % 50) }
    }

    @objc func nextReport() { open((index + 1) % 50) }
    @objc func previousReport() { open((index + 49) % 50) }
    func windowWillClose(_ notification: Notification) { NSApp.terminate(nil) }

    func show() {
        let bar = NSMenu()
        let app = NSMenu()
        bar.addItem(withTitle: "Scorro", action: nil, keyEquivalent: "").submenu = app
        app.addItem(withTitle: "Quit Scorro", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        let menu = NSMenu(title: "Report")
        bar.addItem(withTitle: "Report", action: nil, keyEquivalent: "").submenu = menu
        menu.addItem(withTitle: "Next report", action: #selector(nextReport),
                     keyEquivalent: String(UnicodeScalar(NSRightArrowFunctionKey)!)).target = self
        menu.addItem(withTitle: "Previous report", action: #selector(previousReport),
                     keyEquivalent: String(UnicodeScalar(NSLeftArrowFunctionKey)!)).target = self
        menu.addItem(withTitle: "Find…", action: #selector(NSTextView.performFindPanelAction(_:)),
                     keyEquivalent: "f").tag = NSTextFinder.Action.showFindInterface.rawValue
        menu.addItem(withTitle: "Copy", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        menu.addItem(withTitle: "Select All", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        NSApp.mainMenu = bar
        page.view.usesFindBar = true
        page.window.delegate = self
        page.window.center()
        page.window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
    }
}

func runTextView() throws {
    let app = NSApplication.shared
    let mode = CommandLine.arguments[2]
    app.setActivationPolicy(mode == "demo" ? .regular : .prohibited)
    if ["demo", "replace", "positions"].contains(mode) {
        let folder = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
        let reader = try Reader(folder, mode: mode)
        DispatchQueue.main.async {
            if !reader.testing { reader.show() }
            reader.open(0)
        }
        withExtendedLifetime(reader) { app.run() }
    } else {
        let trial = try Trial()
        DispatchQueue.main.async { trial.run(0) }
        app.run()
    }
}
