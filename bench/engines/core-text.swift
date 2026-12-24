// Standalone layout comparison for generated input only. No app, UI or file grants.
import CoreText
import Foundation
import CryptoKit

struct Span: Decodable {
    let start, length: Int
    let bold: Bool
}

struct Block: Decodable {
    let text: String
    let heading: Int
    let spans: [Span]
}

struct Match: Decodable {
    let block, start, end: Int
}

struct Fixture: Decodable {
    let version: Int
    let blocks: [Block]
    let target: Match
    let query: String
}

// The directory contains UTF-8 byte offsets. Text matches within a block
// use Scorro's UTF-16 coordinates. This is a private generated test format.
struct Directory: Decodable {
    let version: Int
    let offsets: [Int]
    let target: Match
    let query: String
}

struct Projection {
    let count: Int
    let target: Match
    let query: String
    let block: (Int) throws -> Block

    init(_ url: URL, direct: Bool) throws {
        let data = try Data(contentsOf: url)
        let decoder = JSONDecoder()
        if direct {
            guard let newline = data.firstIndex(of: 10) else { throw CocoaError(.fileReadCorruptFile) }
            let index = try decoder.decode(Directory.self, from: data.prefix(newline))
            let start = newline + 1
            guard index.version == 1, index.offsets.first == 0, index.offsets.last == data.count - start,
                  zip(index.offsets, index.offsets.dropFirst()).allSatisfy({ $0.0 < $0.1 })
                else { throw CocoaError(.fileReadCorruptFile) }
            count = index.offsets.count - 1
            target = index.target
            query = index.query
            block = { i in
                let range = (start + index.offsets[i])..<(start + index.offsets[i + 1])
                return try decoder.decode(Block.self, from: data.subdata(in: range))
            }
        } else {
            let input = try decoder.decode(Fixture.self, from: data)
            precondition(input.version == 1)
            count = input.blocks.count
            target = input.target
            query = input.query
            block = { input.blocks[$0] }
        }
    }
}

func now() -> Double { Double(DispatchTime.now().uptimeNanoseconds) / 1e6 }

func footprint() -> (current: UInt64, peak: UInt64) {
    var usage = rusage_info_v4()
    let code = withUnsafeMutablePointer(to: &usage) {
        $0.withMemoryRebound(to: rusage_info_t?.self, capacity: 1) {
            proc_pid_rusage(getpid(), RUSAGE_INFO_V4, $0)
        }
    }
    precondition(code == 0)
    return (usage.ri_phys_footprint, usage.ri_lifetime_max_phys_footprint)
}

let width = 660
let height = 800

func face(_ weight: Int, _ size: CGFloat) throws -> CTFont {
    // Use the bundled Latin faces in this process only.
    let url = URL(fileURLWithPath: "packages/engine/node_modules/@fontsource/ibm-plex-serif/files/ibm-plex-serif-latin-\(weight)-normal.woff")
    let data = try Data(contentsOf: url)
    let descriptors = CTFontManagerCreateFontDescriptorsFromData(data as CFData) as! [CTFontDescriptor]
    guard descriptors.count == 1 else { throw CocoaError(.fileReadUnsupportedScheme) }
    let font = CTFontCreateWithFontDescriptor(descriptors[0], size, nil)
    precondition((CTFontCopyPostScriptName(font) as String).hasPrefix("IBMPlexSerif"))
    return font
}

#if SCORRO_TEXT_VIEW
try runTextView()
#else
let body = try face(400, 20)
let bold = try face(600, 20)
let headings = try [49, 31.4, 24.6].map { try face(500, $0) }
let fontKey = NSAttributedString.Key(kCTFontAttributeName as String)
let underline = NSAttributedString.Key(kCTUnderlineStyleAttributeName as String)

struct Layout {
    let lines: [CTLine]
    let step: CGFloat

    init(_ block: Block) {
        let font = block.heading == 0 ? body : headings[block.heading - 1]
        step = CTFontGetSize(font) * (block.heading == 0 ? 1.63 : 1.22)
        let source = NSMutableAttributedString(string: block.text, attributes: [fontKey: font])
        for span in block.spans {
            let range = NSRange(location: span.start, length: span.length)
            if span.bold { source.addAttribute(fontKey, value: bold, range: range) }
            else { source.addAttribute(underline, value: 1, range: range) }
        }
        let typesetter = CTTypesetterCreateWithAttributedString(source)
        var result: [CTLine] = []
        var start = 0
        while start < source.length {
            let count = CTTypesetterSuggestLineBreak(typesetter, start, Double(width))
            precondition(count > 0)
            result.append(CTTypesetterCreateLine(typesetter, CFRange(location: start, length: count)))
            start += count
        }
        lines = result
    }
}

let canvas = CGContext(data: nil, width: width * 2, height: height * 2, bitsPerComponent: 8,
                       bytesPerRow: width * 8, space: CGColorSpaceCreateDeviceRGB(),
                       bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
canvas.scaleBy(x: 2, y: 2)

func draw(_ count: Int, _ blockAt: (Int) throws -> Block, _ cache: [Layout], from start: Int) throws -> Int {
    let rect = CGRect(x: 0, y: 0, width: width, height: height)
    canvas.setFillColor(gray: 1, alpha: 1)
    canvas.fill(rect)
    canvas.setFillColor(gray: 0, alpha: 1)
    var y = CGFloat(height)
    var drawn = 0
    for index in start..<count {
        let layout = cache.isEmpty ? Layout(try blockAt(index)) : cache[index]
        for line in layout.lines {
            y -= layout.step
            if y < 0 { return drawn }
            canvas.textPosition = CGPoint(x: 0, y: y)
            CTLineDraw(line, canvas)
            drawn += 1
        }
        y -= 17.8
    }
    return drawn
}

func pixels() -> String {
    let data = Data(bytesNoCopy: canvas.data!, count: canvas.height * canvas.bytesPerRow, deallocator: .none)
    return SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
}

struct Sample: Encodable {
    let decodeMs, openingMs, prepareMs, destinationMs: Double
    let opening, destination: String
    let lines, blocks, measuredLines, cachedLines: Int
    let activeBytes, peakBytes: UInt64
}

enum Policy: String { case direct, window, stream, all }

func visit(_ url: URL, policy: Policy) throws -> Sample {
    let start = now()
    let fixture = try Projection(url, direct: policy == .direct)
    let decoded = now()
    let n = try draw(fixture.count, fixture.block, [], from: 0)
    let opening = now()
    let firstHash = pixels()
    let before = now()
    var cache: [Layout] = []
    var measured = 0
    if policy == .stream || policy == .all {
        for index in 0..<fixture.count {
            try autoreleasepool {
                let layout = Layout(try fixture.block(index))
                measured += layout.lines.count
                if policy == .all { cache.append(layout) }
            }
        }
    }
    let prepared = now()
    let target = fixture.target
    let range = NSRange(location: target.start, length: target.end - target.start)
    let selected = try fixture.block(target.block)
    precondition((selected.text as NSString).substring(with: range) == fixture.query)
    let m = try draw(fixture.count, fixture.block, cache, from: target.block)
    let destination = now()
    precondition(n > 1 && m > 0)
    let usage = withExtendedLifetime((fixture, cache)) { footprint() }
    let count = cache.reduce(0) { $0 + $1.lines.count }
    return Sample(decodeMs: decoded - start, openingMs: opening - start, prepareMs: prepared - before,
                  destinationMs: destination - prepared, opening: firstHash, destination: pixels(),
                  lines: n + m, blocks: fixture.count, measuredLines: measured, cachedLines: count,
                  activeBytes: usage.current, peakBytes: usage.peak)
}

#if SCORRO_JSC
import JavaScriptCore

struct Search: Decodable {
    let target: Match
    let query: String
}

struct Reading: Encodable {
    let readMs, previewMs, completeMs, findMs: Double
    let opening, destination: String
    let blocks, target, lines: Int
    let activeBytes, peakBytes: UInt64
}

let context = JSContext()!
let folder = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
// Only evaluate the Vite bundle built by the benchmark in a fresh temporary directory.
// Document bytes are always data, even when they contain markup.
context.evaluateScript(try String(contentsOf: folder.appendingPathComponent("reader.js"), encoding: .utf8))
guard context.exception == nil, let engine = context.objectForKeyedSubscript("Scorro"),
      !engine.isUndefined else { throw CocoaError(.executableLoad) }

func call(_ name: String, _ args: [Any] = []) throws -> JSValue {
    guard let result = engine.invokeMethod(name, withArguments: args), context.exception == nil
        else { throw CocoaError(.fileReadCorruptFile) }
    return result
}

func readReport(_ file: URL, tag: String) throws -> Reading {
    let decoder = JSONDecoder()
    let start = now()
    let text = try String(contentsOf: file, encoding: .utf8)
    let read = now()
    let prefix = String(decoding: text.utf16.prefix(1024), as: UTF16.self)
    let json = try call("preview", [prefix]).toString()!
    let preview = try decoder.decode([Block].self, from: Data(json.utf8))
    guard preview.count == 2, preview[1].text.hasPrefix("The observatory logged"),
          try draw(preview.count, { preview[$0] }, [], from: 0) > 1 else { throw CocoaError(.fileReadCorruptFile) }
    let first = now()
    let count = Int(try call("openReport", [text]).toInt32())
    func block(_ index: Int) throws -> Block {
        let payload = try call("blockAt", [index]).toString()!
        return try decoder.decode(Block.self, from: Data(payload.utf8))
    }
    let n = try draw(count, block, [], from: 0)
    let complete = now()
    let opening = pixels()
    let before = now()
    let match = try decoder.decode(Search.self, from: Data(call("search", [tag]).toString()!.utf8))
    let target = match.target
    let selected = try block(target.block)
    let range = NSRange(location: target.start, length: target.end - target.start)
    precondition((selected.text as NSString).substring(with: range) == match.query)
    let m = try draw(count, block, [], from: target.block)
    let found = now()
    let destination = pixels()
    let usage = footprint()
    _ = try call("closeReport")
    return Reading(readMs: read - start, previewMs: first - start, completeMs: complete - start,
                   findMs: found - before, opening: opening, destination: destination,
                   blocks: count, target: target.block, lines: n + m,
                   activeBytes: usage.current, peakBytes: usage.peak)
}

let switching = CommandLine.arguments.last == "switching"
for visit in 0..<100 {
    let tag = switching ? String(format: "%02d", visit / 2) : ""
    let file = folder.appendingPathComponent("report" + tag + ".md")
    let sample = try autoreleasepool { try readReport(file, tag: tag) }
    print(String(decoding: try JSONEncoder().encode(sample), as: UTF8.self))
}
#else
guard CommandLine.arguments.count == 3, let policy = Policy(rawValue: CommandLine.arguments[1]) else {
    fatalError("Expected direct, window, stream or all followed by the generated fixture")
}
let url = URL(fileURLWithPath: CommandLine.arguments[2])
for _ in 0..<20 {
    let sample = try autoreleasepool { try visit(url, policy: policy) }
    print(String(decoding: try JSONEncoder().encode(sample), as: UTF8.self))
}
#endif
#endif
