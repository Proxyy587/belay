import SwiftUI

// What the Files tab knows: folder listings, open documents with their unsaved text, quick-open and search answers, dev ports.
// Mirrors core/packages/protocol/src/files.ts. belayd decides what a path may be (inside the workspace, never .git for writes);
// this only asks and shows.

struct FileEntryDTO: Decodable, Hashable { let name: String; let dir: Bool; let size: Int }
struct SearchHitDTO: Decodable, Hashable, Identifiable {
    let workspaceId: String; let path: String; let line: Int; let text: String
    var id: String { "\(workspaceId)|\(path)|\(line)" }
}
struct DevPortDTO: Decodable, Hashable, Identifiable { let port: Int; let pid: Int; let command: String; let declared: Bool; var id: Int { port } }

@MainActor
final class FilesStore: ObservableObject {
    static let shared = FilesStore()
    private init() {}

    @Published private(set) var listings: [String: [FileEntryDTO]] = [:]
    @Published private(set) var found: [String: (query: String, paths: [String])] = [:]
    @Published private(set) var searchQuery = ""
    @Published private(set) var searchHits: [SearchHitDTO] = []
    @Published private(set) var searchTruncated = false
    @Published private(set) var searching = false
    @Published var docs: [String: OpenDoc] = [:]
    /// Open files per workspace, in the order opened, and which one shows.
    @Published var openPaths: [String: [String]] = [:]
    @Published var current: [String: String] = [:]
    @Published private(set) var ports: [String: [DevPortDTO]] = [:]
    @Published private(set) var notices: [String: String] = [:]
    /// Git marks per workspace: by file, by folder (how many changed files inside), and whether the folder is a repository.
    @Published private(set) var marks: [String: (files: [String: String], folders: [String: Int], repo: Bool)] = [:]
    /// Images being previewed, by "workspace|path".
    @Published private(set) var images: [String: NSImage] = [:]
    /// A delete waiting for the user's yes: what, and how many items it is in all.
    @Published var pendingDelete: PendingDelete?
    struct PendingDelete: Equatable { let ws: String; let paths: [String]; let count: Int? }

    /// Set by Base camp: bring a workspace to the front (for a search hit in another workspace).
    var navigate: ((String) -> Void)?
    /// A file the Files tab should show as soon as its workspace screen is there.
    @Published var wantsFiles: String?

    static func key(_ ws: String, _ path: String) -> String { "\(ws)|\(path)" }
    func doc(_ ws: String, _ path: String) -> OpenDoc? { docs[Self.key(ws, path)] }
    func hasUnsaved(_ ws: String) -> Bool { (openPaths[ws] ?? []).contains { doc(ws, $0)?.dirty == true } }

    // MARK: asking

    func list(_ ws: String, dir: String = "") { CoreLink.shared.request("files.list", ["workspaceId": ws, "dir": dir]) }
    func find(_ ws: String, _ query: String) { CoreLink.shared.request("files.find", ["workspaceId": ws, "query": query]) }
    func search(_ query: String, in ws: String?) {
        searchQuery = query
        guard !query.trimmingCharacters(in: .whitespaces).isEmpty else { searchHits = []; searching = false; return }
        searching = true
        var d: [String: Any] = ["query": query]
        if let ws { d["workspaceId"] = ws }
        CoreLink.shared.request("files.search", d)
    }
    func loadPorts(_ ws: String) { CoreLink.shared.request("ports.list", ["workspaceId": ws]) }

    func open(_ ws: String, _ path: String, line: Int? = nil) {
        let k = Self.key(ws, path)
        if docs[k] == nil { docs[k] = OpenDoc(path: path) }
        docs[k]?.jump = line
        if !(openPaths[ws] ?? []).contains(path) { openPaths[ws, default: []].append(path) }
        current[ws] = path
        notices[ws] = nil
        askContent(ws, path)
    }

    /// An image is fetched as an image; anything else is read as text.
    private func askContent(_ ws: String, _ path: String) {
        if FilePreview.kind(path: path, binary: true) == .image { CoreLink.shared.request("files.image", ["workspaceId": ws, "path": path]) }
        else { CoreLink.shared.request("files.read", ["workspaceId": ws, "path": path]) }
    }

    // MARK: file operations (belayd checks every path again; the shell only asks)

    func loadMarks(_ ws: String) { CoreLink.shared.request("files.status", ["workspaceId": ws]) }
    func create(_ ws: String, path: String, dir: Bool) { notices[ws] = nil; CoreLink.shared.request("files.create", ["workspaceId": ws, "path": path, "kind": dir ? "dir" : "file"]) }
    func rename(_ ws: String, from: String, to: String) { notices[ws] = nil; CoreLink.shared.request("files.rename", ["workspaceId": ws, "from": from, "to": to]) }
    /// Always goes through `pendingDelete` first: the user sees what goes to the Trash before anything moves.
    func askDelete(_ ws: String, _ paths: [String]) { guard !paths.isEmpty else { return }; notices[ws] = nil; pendingDelete = PendingDelete(ws: ws, paths: paths, count: nil) }
    func confirmDelete() {
        guard let p = pendingDelete else { return }
        CoreLink.shared.request("files.delete", ["workspaceId": p.ws, "paths": p.paths, "confirmed": true])
        pendingDelete = nil
    }
    func cancelDelete() { pendingDelete = nil }
    /// True when any open file inside `path` has unsaved edits (shown in the delete card).
    func unsavedInside(_ ws: String, _ paths: [String]) -> [String] {
        (openPaths[ws] ?? []).filter { open in doc(ws, open)?.dirty == true && paths.contains { FileNaming.isInside(open, deleted: $0) } }
    }

    func close(_ ws: String, _ path: String) {
        openPaths[ws]?.removeAll { $0 == path }
        docs[Self.key(ws, path)] = nil
        if current[ws] == path { current[ws] = openPaths[ws]?.last }
    }

    /// Look at the disk again for the file on show: replaces it if you have no edits, flags a conflict if you do.
    func recheck(_ ws: String) { if let p = current[ws] { askContent(ws, p) }; loadMarks(ws) }

    func edit(_ ws: String, _ path: String, _ text: String) {
        let k = Self.key(ws, path)
        guard docs[k] != nil, docs[k]?.readOnly == false, docs[k]?.text != text else { return }
        docs[k]?.text = text
    }

    func save(_ ws: String, _ path: String, force: Bool = false) {
        let k = Self.key(ws, path)
        guard var d = docs[k], d.dirty || force, !d.readOnly, !d.saving else { return }
        let content = d.beginSave()
        docs[k] = d
        var req: [String: Any] = ["workspaceId": ws, "path": path, "content": content, "force": force]
        req["expectMtimeMs"] = d.mtimeMs as Any? ?? NSNull()
        CoreLink.shared.request("files.write", req)
    }

    /// Drop my edits and take what is on disk.
    func reload(_ ws: String, _ path: String) {
        let k = Self.key(ws, path)
        docs[k]?.text = docs[k]?.base ?? ""
        docs[k]?.conflict = false
        CoreLink.shared.request("files.read", ["workspaceId": ws, "path": path])
    }

    // MARK: answers (called by CoreLink)

    private struct Env<T: Decodable>: Decodable { let data: T }
    private struct ListR: Decodable { let workspaceId: String; let dir: String; let entries: [FileEntryDTO] }
    private struct FindR: Decodable { let workspaceId: String; let query: String; let paths: [String] }
    private struct SearchR: Decodable { let query: String; let hits: [SearchHitDTO]; let truncated: Bool }
    private struct ReadR: Decodable { let workspaceId: String; let path: String; let content: String; let mtimeMs: Double; let binary: Bool; let truncated: Bool }
    private struct WriteR: Decodable { let workspaceId: String; let path: String; let mtimeMs: Double }
    private struct ConflictR: Decodable { let workspaceId: String; let path: String; let mtimeMs: Double }
    private struct RefusedR: Decodable { let workspaceId: String; let path: String; let why: String }
    private struct PortsR: Decodable { let workspaceId: String; let ports: [DevPortDTO] }
    private struct CreateR: Decodable { let workspaceId: String; let path: String; let kind: String }
    private struct RenameR: Decodable { let workspaceId: String; let from: String; let to: String }
    private struct DeleteR: Decodable { let workspaceId: String; let paths: [String] }
    private struct ConfirmR: Decodable { let workspaceId: String; let paths: [String]; let count: Int }
    private struct StatusR: Decodable { let workspaceId: String; let repo: Bool; let entries: [FileMarkDTO] }
    private struct ImageR: Decodable { let workspaceId: String; let path: String; let mime: String; let base64: String; let size: Int }

    private func refreshParent(_ ws: String, of path: String) {
        let parent = (path as NSString).deletingLastPathComponent
        list(ws, dir: parent)
        loadMarks(ws)
    }

    func receive(_ type: String, _ data: Data) {
        let dec = JSONDecoder()
        switch type {
        case "files.list.result":
            if let r = try? dec.decode(Env<ListR>.self, from: data).data { listings[Self.key(r.workspaceId, r.dir)] = r.entries }
        case "files.find.result":
            if let r = try? dec.decode(Env<FindR>.self, from: data).data { found[r.workspaceId] = (r.query, r.paths) }
        case "files.search.result":
            if let r = try? dec.decode(Env<SearchR>.self, from: data).data, r.query == searchQuery { searchHits = r.hits; searchTruncated = r.truncated; searching = false }
        case "files.read.result":
            guard let r = try? dec.decode(Env<ReadR>.self, from: data).data else { return }
            let k = Self.key(r.workspaceId, r.path)
            guard var d = docs[k] else { return }
            if d.loading || !d.dirty {
                d.text = r.content; d.base = r.content; d.conflict = false; d.mtimeMs = r.mtimeMs
            } else if d.mtimeMs != r.mtimeMs {
                d.conflict = true      // you have edits and the disk moved on: never overwrite quietly
            }
            d.loading = false; d.binary = r.binary; d.truncated = r.truncated; d.error = nil
            docs[k] = d
        case "files.write.result":
            guard let r = try? dec.decode(Env<WriteR>.self, from: data).data else { return }
            let k = Self.key(r.workspaceId, r.path)
            docs[k]?.saved(mtimeMs: r.mtimeMs)
            // A new file shows in its folder.
            let parent = (r.path as NSString).deletingLastPathComponent
            list(r.workspaceId, dir: parent)
        case "files.conflict":
            guard let r = try? dec.decode(Env<ConflictR>.self, from: data).data else { return }
            docs[Self.key(r.workspaceId, r.path)]?.saving = false
            docs[Self.key(r.workspaceId, r.path)]?.conflict = true
        case "files.refused":
            guard let r = try? dec.decode(Env<RefusedR>.self, from: data).data else { return }
            let k = Self.key(r.workspaceId, r.path)
            if docs[k] != nil { docs[k]?.saving = false; docs[k]?.loading = false; docs[k]?.error = r.why } else { notices[r.workspaceId] = r.why }
        case "ports.result":
            if let r = try? dec.decode(Env<PortsR>.self, from: data).data { ports[r.workspaceId] = r.ports }
        case "files.status.result":
            if let r = try? dec.decode(Env<StatusR>.self, from: data).data { let i = FileMarkLogic.index(r.entries); marks[r.workspaceId] = (i.files, i.folders, r.repo) }
        case "files.create.result":
            guard let r = try? dec.decode(Env<CreateR>.self, from: data).data else { return }
            // Every folder on the way may be new: list each one so the tree shows it.
            var dir = ""
            for part in r.path.split(separator: "/").dropLast() { list(r.workspaceId, dir: dir); dir = dir.isEmpty ? String(part) : dir + "/" + part }
            list(r.workspaceId, dir: dir)
            loadMarks(r.workspaceId)
            if r.kind == "file" { open(r.workspaceId, r.path) }
        case "files.rename.result":
            guard let r = try? dec.decode(Env<RenameR>.self, from: data).data else { return }
            // Open files follow the rename: their text, unsaved edits and tab move to the new name.
            for p in openPaths[r.workspaceId] ?? [] {
                guard let np = FileNaming.moved(p, from: r.from, to: r.to), var d = docs[Self.key(r.workspaceId, p)] else { continue }
                docs[Self.key(r.workspaceId, p)] = nil
                d.path = np; d.jump = nil
                docs[Self.key(r.workspaceId, np)] = d
                if let i = openPaths[r.workspaceId]?.firstIndex(of: p) { openPaths[r.workspaceId]?[i] = np }
                if current[r.workspaceId] == p { current[r.workspaceId] = np }
            }
            refreshParent(r.workspaceId, of: r.from); refreshParent(r.workspaceId, of: r.to)
        case "files.delete.result":
            guard let r = try? dec.decode(Env<DeleteR>.self, from: data).data else { return }
            for p in openPaths[r.workspaceId] ?? [] where r.paths.contains(where: { FileNaming.isInside(p, deleted: $0) }) { close(r.workspaceId, p) }
            for p in r.paths { refreshParent(r.workspaceId, of: p) }
            notices[r.workspaceId] = DeleteWords.summary(r.paths.count)
        case "files.delete.confirm":
            if let r = try? dec.decode(Env<ConfirmR>.self, from: data).data { pendingDelete = PendingDelete(ws: r.workspaceId, paths: r.paths, count: r.count) }
        case "files.image.result":
            guard let r = try? dec.decode(Env<ImageR>.self, from: data).data else { return }
            let k = Self.key(r.workspaceId, r.path)
            if let d = Data(base64Encoded: r.base64), let img = NSImage(data: d) { images[k] = img; docs[k]?.loading = false; docs[k]?.error = nil }
            else { docs[k]?.loading = false; docs[k]?.error = "This image could not be shown." }
        default: break
        }
    }
}
