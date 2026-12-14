import SwiftUI
import AppKit
import UniformTypeIdentifiers

// The parts around the box that make it a replacement for the terminal: files and pictures attached (button, drag, paste), the "/" menu of
// commands and skills the agent has, the "@" menu of files in the folder, the context meter, and sessions. The agent's lists come from the
// agent itself through belayd (docs/agent-integration.md); the files come from git. Nothing here is invented.

struct PendingAttachment: Identifiable, Equatable {
    let id = UUID()
    let name: String
    /// A path on this Mac (a chosen file), or relative to the thread's folder (an "@" pick).
    var path: String?
    var data: Data?
    var mime: String?
    var thumb: NSImage?

    var wire: [String: Any] {
        var d: [String: Any] = ["name": name]
        if let path { d["path"] = path }
        if let data { d["data"] = data.base64EncodedString() }
        if let mime { d["mime"] = mime }
        return d
    }
    static func == (a: PendingAttachment, b: PendingAttachment) -> Bool { a.id == b.id }
}

@MainActor
final class ComposerExtras: ObservableObject {
    static let shared = ComposerExtras()
    @Published private(set) var attachments: [String: [PendingAttachment]] = [:]
    @Published var notice: String?

    func list(_ key: String) -> [PendingAttachment] { attachments[key] ?? [] }
    func remove(_ key: String, _ id: UUID) { attachments[key]?.removeAll { $0.id == id } }
    func clear(_ key: String) { attachments[key] = [] }

    func add(_ key: String, url: URL) {
        var isDir: ObjCBool = false
        guard FileManager.default.fileExists(atPath: url.path, isDirectory: &isDir), !isDir.boolValue else { notice = "\(url.lastPathComponent) is a folder: mention it with @ instead."; return }
        guard list(key).count < 10 else { notice = "Up to 10 attachments."; return }
        let type = UTType(filenameExtension: url.pathExtension)
        var a = PendingAttachment(name: url.lastPathComponent, path: url.path, mime: type?.preferredMIMEType)
        if type?.conforms(to: .image) == true { a.thumb = NSImage(contentsOf: url) }
        attachments[key, default: []].append(a)
    }

    /// A relative path chosen from the "@" menu.
    func add(_ key: String, relative path: String) {
        guard list(key).count < 10, !list(key).contains(where: { $0.path == path }) else { return }
        attachments[key, default: []].append(PendingAttachment(name: (path as NSString).lastPathComponent, path: path))
    }

    /// A picture that is only on the clipboard or was dropped as an image: its bytes are sent and kept by belayd.
    func add(_ key: String, image: NSImage, name: String = "pasted.png") {
        guard let tiff = image.tiffRepresentation, let rep = NSBitmapImageRep(data: tiff), let png = rep.representation(using: .png, properties: [:]) else { return }
        guard png.count <= 8_000_000 else { notice = "That picture is bigger than 8 MB."; return }
        attachments[key, default: []].append(PendingAttachment(name: name, data: png, mime: "image/png", thumb: image))
    }

    func choose(_ key: String) {
        let p = NSOpenPanel()
        p.allowsMultipleSelection = true; p.canChooseDirectories = false; p.canChooseFiles = true
        p.message = "Attach files or pictures"
        if p.runModal() == .OK { p.urls.forEach { add(key, url: $0) } }
    }

    /// Files and pictures dropped on the box.
    func drop(_ key: String, providers: [NSItemProvider]) -> Bool {
        var took = false
        for p in providers {
            if p.hasItemConformingToTypeIdentifier(UTType.fileURL.identifier) {
                took = true
                _ = p.loadObject(ofClass: URL.self) { url, _ in if let url { Task { @MainActor in self.add(key, url: url) } } }
            } else if p.canLoadObject(ofClass: NSImage.self) {
                took = true
                _ = p.loadObject(ofClass: NSImage.self) { img, _ in if let img = img as? NSImage { Task { @MainActor in self.add(key, image: img, name: "dropped.png") } } }
            }
        }
        return took
    }

    /// ⌘V with a picture or files on the clipboard. Returns true when it took something (plain text is left to the box).
    func paste(_ key: String) -> Bool {
        let pb = NSPasteboard.general
        if let urls = pb.readObjects(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true]) as? [URL], !urls.isEmpty {
            urls.forEach { add(key, url: $0) }
            return true
        }
        if pb.string(forType: .string) == nil, let img = NSImage(pasteboard: pb) { add(key, image: img); return true }
        return false
    }
}

// MARK: - the "/" menu

struct SlashItem: Identifiable, Equatable {
    let id: String
    let name: String
    let detail: String
    let hint: String?
    /// Belay's own command (clear, resume, stop) rather than one the agent has.
    let native: Bool
}

enum SlashLogic {
    /// Commands Belay itself answers, because they act on the conversation rather than ask the agent.
    static let native: [SlashItem] = [
        SlashItem(id: "n-clear", name: "clear", detail: "Start a fresh session in this conversation", hint: nil, native: true),
        SlashItem(id: "n-resume", name: "resume", detail: "Go back to an earlier session", hint: nil, native: true),
        SlashItem(id: "n-stop", name: "stop", detail: "Stop what the agent is doing", hint: nil, native: true),
    ]

    /// The word being typed after a leading "/", or nil when the draft is not a command being chosen (it must be the first word).
    static func query(_ draft: String) -> String? {
        guard draft.hasPrefix("/"), !draft.contains(where: { $0 == " " || $0 == "\n" }) else { return nil }
        return String(draft.dropFirst())
    }

    static func items(_ query: String, agent: [SlashCommandDTO]) -> [SlashItem] {
        let all = native + agent.filter { c in !native.contains { $0.name == c.name } }.map { SlashItem(id: "a-" + $0.name, name: $0.name, detail: $0.description, hint: $0.hint, native: false) }
        let q = query.lowercased()
        let hits = all.compactMap { it -> (SlashItem, Int)? in
            let n = it.name.lowercased()
            if q.isEmpty { return (it, it.native ? 0 : 5) }
            if n == q { return (it, 0) }
            if n.hasPrefix(q) { return (it, 1) }
            if n.contains(q) { return (it, 2) }
            if it.detail.lowercased().contains(q) { return (it, 4) }
            return nil
        }
        return hits.sorted { $0.1 != $1.1 ? $0.1 < $1.1 : $0.0.name < $1.0.name }.prefix(8).map(\.0)
    }
}

/// The word at the end of the draft that starts with "@", if the cursor is in one.
enum MentionLogic {
    static func query(_ draft: String) -> String? {
        guard let at = draft.lastIndex(of: "@") else { return nil }
        if at != draft.startIndex, !(draft[draft.index(before: at)].isWhitespace) { return nil }
        let tail = draft[draft.index(after: at)...]
        return tail.contains(where: { $0.isWhitespace }) ? nil : String(tail)
    }
    /// The draft with the "@word" at its end removed (or replaced).
    static func replacing(_ draft: String, with text: String) -> String {
        guard let at = draft.lastIndex(of: "@") else { return draft }
        return String(draft[..<at]) + text
    }
}

struct ComposerPopup<Row: View>: View {
    let count: Int
    @ViewBuilder var rows: Row
    var body: some View {
        VStack(alignment: .leading, spacing: 1) { rows }
            .padding(6)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(BC.card))
            .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(BC.line, lineWidth: 1))
            .shadow(color: .black.opacity(0.25), radius: 14, y: 6)
    }
}

struct PopupRow: View {
    let symbol: String
    let title: String
    let detail: String?
    let selected: Bool
    let action: () -> Void
    var body: some View {
        Button(action: action) {
            HStack(spacing: 8) {
                Image(systemName: symbol).font(.system(size: 12)).foregroundStyle(Tok.ink2).frame(width: 18)
                Text(title).font(BC.text(13, .medium)).foregroundStyle(Tok.ink).lineLimit(1)
                if let detail, !detail.isEmpty { Text(detail).font(BC.text(12)).foregroundStyle(Tok.ink3).lineLimit(1).truncationMode(.tail) }
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 8).frame(height: 28).contentShape(Rectangle())
            .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(selected ? BC.selected : .clear))
        }.buttonStyle(.plain).bcPointer()
    }
}

// MARK: - attachments row, context meter

struct AttachmentChips: View {
    let items: [PendingAttachment]
    let remove: (UUID) -> Void
    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 6) {
                ForEach(items) { a in
                    HStack(spacing: 6) {
                        if let t = a.thumb { Image(nsImage: t).resizable().scaledToFill().frame(width: 20, height: 20).clipShape(RoundedRectangle(cornerRadius: 4, style: .continuous)) }
                        else { Image(systemName: "doc").font(.system(size: 11)).foregroundStyle(Tok.ink2) }
                        Text(a.name).font(BC.text(12)).foregroundStyle(Tok.ink).lineLimit(1).frame(maxWidth: 160)
                        Button { remove(a.id) } label: { Image(systemName: "xmark").font(.system(size: 8, weight: .bold)).foregroundStyle(Tok.ink3) }
                            .buttonStyle(.plain).bcPointer().accessibilityLabel("Remove \(a.name)")
                    }
                    .padding(.horizontal, 8).frame(height: 26)
                    .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.hover))
                }
            }
        }
    }
}

/// A small ring and the share of the context window used. Click for what to do about it.
struct ContextMeter: View {
    let info: ContextDTO
    var compact: () -> Void
    private var tint: Color { info.percent >= 85 ? Tok.danger : info.percent >= 65 ? Tok.warning : Tok.ink3 }
    var body: some View {
        Button(action: compact) {
            HStack(spacing: 5) {
                ZStack {
                    Circle().stroke(BC.selected, lineWidth: 2)
                    Circle().trim(from: 0, to: min(1, info.percent / 100)).stroke(tint, style: StrokeStyle(lineWidth: 2, lineCap: .round)).rotationEffect(.degrees(-90))
                }.frame(width: 13, height: 13)
                Text("\(Int(info.percent.rounded()))%").font(BC.text(11, .medium)).foregroundStyle(tint)
            }
            .padding(.horizontal, 8).frame(height: 28).contentShape(Rectangle())
        }
        .buttonStyle(.plain).bcPointer()
        .bcTip("\(Self.k(info.used)) of \(Self.k(info.max)) tokens used\(info.cost.map { " · \($0)" } ?? "")\(info.autoCompactAt.map { ". It compacts itself at \(Self.k($0))." } ?? "") Click to compact now.", edge: .top)
        .accessibilityLabel("Context \(Int(info.percent)) percent used. Compact now")
    }
    static func k(_ n: Int) -> String { n >= 10_000 ? "\(n / 1000)k" : n >= 1000 ? String(format: "%.1fk", Double(n) / 1000) : "\(n)" }
}
