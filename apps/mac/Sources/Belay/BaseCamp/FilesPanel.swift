import SwiftUI
import AppKit

// The Files tab: a tree of the workspace folder, search across this or every workspace, and a light editor
// (open, edit, save with ⌘S, an unsaved dot, and a banner when the file changed on disk). No syntax colours, no idle work.

struct FilesPanel: View {
    let workspace: WorkspaceEntry
    @ObservedObject private var files = FilesStore.shared
    @State private var expanded: Set<String> = [""]
    @State private var query = ""
    @State private var allWorkspaces = false
    @State private var showTree = true
    @State private var creating: Bool?          // nil: not creating; false: a file; true: a folder
    @State private var newName = ""
    @State private var renaming: String?
    @State private var renameText = ""
    @State private var mdPreview = true
    @FocusState private var searchFocused: Bool
    @FocusState private var nameFocused: Bool

    private var ws: String { workspace.id }
    private var currentPath: String? { files.current[ws] }
    private var searching: Bool { !query.trimmingCharacters(in: .whitespaces).isEmpty }

    var body: some View {
        VStack(spacing: 0) {
            if let p = currentPath, !showTree, !searching { editor(p) } else { browser }
        }
        .overlay { if let d = files.pendingDelete, d.ws == ws { deleteCard(d).transition(.opacity) } }
        .animation(Tok.hover, value: files.pendingDelete)
        .onAppear {
            files.list(ws)
            files.loadMarks(ws)
            files.recheck(ws)
            if currentPath != nil { showTree = false }
        }
        .onChange(of: files.current[ws]) { _, p in if p != nil { showTree = false } }
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Files")
    }

    // MARK: tree and search

    private var browser: some View {
        VStack(spacing: 0) {
            HStack(spacing: 8) {
                Image(systemName: "magnifyingglass").font(.system(size: 12)).foregroundStyle(Tok.ink3)
                TextField(allWorkspaces ? "Search all workspaces" : "Search this workspace", text: $query)
                    .textFieldStyle(.plain).font(BC.text(13)).foregroundStyle(Tok.ink)
                    .focused($searchFocused)
                    .onSubmit { files.search(query, in: allWorkspaces ? nil : ws) }
                if searching {
                    Button { query = ""; files.search("", in: nil) } label: { Image(systemName: "xmark.circle.fill").foregroundStyle(Tok.ink3) }
                        .buttonStyle(.plain).accessibilityLabel("Clear search")
                }
                Button { allWorkspaces.toggle(); if searching { files.search(query, in: allWorkspaces ? nil : ws) } } label: {
                    Text(allWorkspaces ? "All" : "This").font(BC.text(11, .medium)).foregroundStyle(Tok.ink2)
                        .padding(.horizontal, 8).frame(height: 22)
                        .background(Capsule().fill(BC.field))
                }
                .buttonStyle(.plain).help("Search this workspace or all of them").accessibilityLabel(allWorkspaces ? "Searching all workspaces" : "Searching this workspace")
            }
            .padding(.horizontal, 12).frame(height: 36)
            .background(RoundedRectangle(cornerRadius: BC.rRow, style: .continuous).fill(BC.field))
            .padding(.horizontal, 12).padding(.bottom, 8)
            if !searching { treeBar }
            if searching { results } else { tree }
            if let n = files.notices[ws] { Text(n).font(BC.text(12)).foregroundStyle(Tok.danger).padding(12).frame(maxWidth: .infinity, alignment: .leading) }
        }
    }

    private var results: some View {
        ScrollView(.vertical, showsIndicators: false) {
            LazyVStack(alignment: .leading, spacing: 2) {
                if files.searching { Text("Searching…").font(BC.text(12)).foregroundStyle(Tok.ink3).padding(12) }
                else if files.searchQuery != query { Text("Press Return to search").font(BC.text(12)).foregroundStyle(Tok.ink3).padding(12) }
                else if files.searchHits.isEmpty { Text("No matches").font(BC.text(12)).foregroundStyle(Tok.ink3).padding(12) }
                ForEach(files.searchHits) { h in
                    Button { openHit(h) } label: {
                        VStack(alignment: .leading, spacing: 2) {
                            HStack(spacing: 6) {
                                Text(h.path).font(BC.text(12, .medium)).foregroundStyle(Tok.ink).lineLimit(1).truncationMode(.head)
                                Text(":\(h.line)").font(BC.mono(11)).foregroundStyle(Tok.ink3)
                                if allWorkspaces, let w = WorkspaceStore.shared.workspace(h.workspaceId) {
                                    Spacer(minLength: 0)
                                    Text(w.title).font(BC.text(11)).foregroundStyle(Tok.ink3).lineLimit(1)
                                }
                            }
                            Text(h.text).font(BC.mono(11)).foregroundStyle(Tok.ink2).lineLimit(1)
                        }
                        .padding(.horizontal, 10).padding(.vertical, 6).frame(maxWidth: .infinity, alignment: .leading)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(RowButton())
                }
                if files.searchTruncated { Text("Showing the first matches").font(BC.text(11)).foregroundStyle(Tok.ink3).padding(12) }
            }
            .padding(.horizontal, 8).padding(.bottom, 8)
        }
    }

    private func openHit(_ h: SearchHitDTO) {
        if h.workspaceId == ws { files.open(ws, h.path, line: h.line); showTree = false }
        else {
            files.open(h.workspaceId, h.path, line: h.line)
            files.wantsFiles = h.workspaceId
            files.navigate?(h.workspaceId)
        }
        query = ""
    }

    private struct Row: Identifiable { let id: String; let path: String; let entry: FileEntryDTO; let depth: Int }

    private var rows: [Row] {
        var out: [Row] = []
        func walk(_ dir: String, _ depth: Int) {
            for e in files.listings[FilesStore.key(ws, dir)] ?? [] {
                let p = dir.isEmpty ? e.name : dir + "/" + e.name
                out.append(Row(id: p, path: p, entry: e, depth: depth))
                if e.dir, expanded.contains(p) { walk(p, depth + 1) }
            }
        }
        walk("", 0)
        return out
    }

    private var tree: some View {
        ScrollView(.vertical, showsIndicators: false) {
            LazyVStack(alignment: .leading, spacing: 0) {
                if files.listings[FilesStore.key(ws, "")] == nil { Text("Loading…").font(BC.text(12)).foregroundStyle(Tok.ink3).padding(12) }
                ForEach(rows) { r in
                    Button { tap(r) } label: {
                        HStack(spacing: 6) {
                            Image(systemName: r.entry.dir ? (expanded.contains(r.path) ? "chevron.down" : "chevron.right") : "doc")
                                .font(.system(size: r.entry.dir ? 9 : 11, weight: r.entry.dir ? .semibold : .regular)).foregroundStyle(Tok.ink3).frame(width: 14)
                            Text(r.entry.name).font(BC.text(13)).foregroundStyle(r.entry.dir ? Tok.ink : Tok.ink2).lineLimit(1)
                            if !r.entry.dir, files.doc(ws, r.path)?.dirty == true { Circle().fill(Tok.warning).frame(width: 6, height: 6) }
                            Spacer(minLength: 0)
                        }
                        .padding(.leading, CGFloat(r.depth) * 14 + 8).padding(.trailing, 8).frame(height: BC.rowHeight)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(RowButton())
                    .accessibilityLabel(r.entry.dir ? "Folder \(r.entry.name)" : r.entry.name)
                }
            }
            .padding(.horizontal, 6).padding(.bottom, 8)
        }
    }

    private func tap(_ r: Row) {
        if r.entry.dir {
            if expanded.contains(r.path) { expanded.remove(r.path) } else { expanded.insert(r.path); files.list(ws, dir: r.path) }
        } else { files.open(ws, r.path); showTree = false }
    }

    // MARK: editor

    private func editor(_ path: String) -> some View {
        let doc = files.doc(ws, path)
        return VStack(spacing: 0) {
            HStack(spacing: 6) {
                BCIconButton(symbol: "chevron.left", label: "Back to files", size: 24) { showTree = true }
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 4) {
                        ForEach(files.openPaths[ws] ?? [], id: \.self) { p in tab(p, on: p == path) }
                    }
                }
                Spacer(minLength: 0)
                if doc?.dirty == true || doc?.saving == true {
                    Button { files.save(ws, path) } label: {
                        Text(doc?.saving == true ? "Saving…" : "Save").font(BC.text(12, .medium)).foregroundStyle(Tok.ink)
                            .padding(.horizontal, 10).frame(height: 24).background(Capsule().fill(BC.selected))
                    }
                    .buttonStyle(.plain).keyboardShortcut("s", modifiers: .command).accessibilityLabel("Save \(path)")
                }
            }
            .padding(.horizontal, 10).padding(.bottom, 6)
            if let d = doc {
                if d.conflict { conflictBanner(path) }
                if let e = d.error { note(e, tone: Tok.danger) }
                if d.binary { note("This is not a text file, so it is not shown here.", tone: Tok.ink3) }
                else if d.truncated { note("This file is too large to edit here. Showing the start, read only.", tone: Tok.ink3) }
                if d.loading { Text("Loading…").font(BC.text(12)).foregroundStyle(Tok.ink3).padding(12).frame(maxWidth: .infinity, alignment: .leading) }
                if !d.binary {
                    CodeEditor(text: Binding(get: { files.doc(ws, path)?.text ?? "" }, set: { files.edit(ws, path, $0) }),
                               readOnly: d.readOnly || d.loading, jump: d.jump, token: FilesStore.key(ws, path))
                        .background(BC.frame.opacity(0.5))
                }
                Spacer(minLength: 0)
            } else { Spacer() }
        }
    }

    private func tab(_ p: String, on: Bool) -> some View {
        let dirty = files.doc(ws, p)?.dirty == true
        return HStack(spacing: 5) {
            Button { files.current[ws] = p } label: {
                Text((p as NSString).lastPathComponent).font(BC.text(12, on ? .medium : .regular)).foregroundStyle(on ? Tok.ink : Tok.ink2).lineLimit(1)
            }
            .buttonStyle(.plain).help(p)
            if dirty { Circle().fill(Tok.warning).frame(width: 6, height: 6).accessibilityLabel("Unsaved") }
            Button { files.close(ws, p); if files.current[ws] == nil { showTree = true } } label: {
                Image(systemName: "xmark").font(.system(size: 8, weight: .bold)).foregroundStyle(Tok.ink3)
            }
            .buttonStyle(.plain).accessibilityLabel("Close \(p)")
        }
        .padding(.horizontal, 8).frame(height: 24)
        .background(RoundedRectangle(cornerRadius: 6, style: .continuous).fill(on ? BC.selected : .clear))
    }

    private func conflictBanner(_ path: String) -> some View {
        HStack(spacing: 8) {
            Text("This file changed on disk since you opened it.").font(BC.text(12)).foregroundStyle(Tok.ink)
            Spacer(minLength: 0)
            Button { files.reload(ws, path) } label: { Text("Reload").font(BC.text(12, .medium)).foregroundStyle(Tok.ink).padding(.horizontal, 10).frame(height: 24).background(Capsule().fill(BC.selected)) }
                .buttonStyle(.plain)
            Button { files.save(ws, path, force: true) } label: { Text("Overwrite").font(BC.text(12, .medium)).foregroundStyle(Tok.danger).padding(.horizontal, 10).frame(height: 24).background(Capsule().fill(BC.selected)) }
                .buttonStyle(.plain)
        }
        .padding(.horizontal, 12).padding(.vertical, 8).background(Tok.warning.opacity(0.12))
        .accessibilityElement(children: .combine)
    }

    private func note(_ s: String, tone: Color) -> some View {
        Text(s).font(BC.text(12)).foregroundStyle(tone).padding(.horizontal, 12).padding(.vertical, 8).frame(maxWidth: .infinity, alignment: .leading)
    }
}

private struct RowButton: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label.background(RoundedRectangle(cornerRadius: 6, style: .continuous).fill(configuration.isPressed ? BC.selected : .clear))
    }
}

// MARK: - the text view

/// A plain NSTextView: monospaced, wrapping, undo, no colours. Reports edits; `token` changes when another file is shown.
struct CodeEditor: NSViewRepresentable {
    @Binding var text: String
    var readOnly: Bool
    var jump: Int?
    var token: String

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    func makeNSView(context: Context) -> NSScrollView {
        let tv = NSTextView()
        tv.isRichText = false
        tv.allowsUndo = true
        tv.isAutomaticQuoteSubstitutionEnabled = false
        tv.isAutomaticDashSubstitutionEnabled = false
        tv.isAutomaticTextReplacementEnabled = false
        tv.isAutomaticSpellingCorrectionEnabled = false
        tv.font = NSFont.monospacedSystemFont(ofSize: 12, weight: .regular)
        tv.textColor = NSColor(Tok.ink)
        tv.insertionPointColor = NSColor(Tok.ink)
        tv.drawsBackground = false
        tv.textContainerInset = NSSize(width: 8, height: 8)
        tv.isHorizontallyResizable = false
        tv.isVerticallyResizable = true
        tv.autoresizingMask = [.width]
        tv.textContainer?.widthTracksTextView = true
        tv.delegate = context.coordinator
        tv.setAccessibilityLabel("File editor")
        let sv = NSScrollView()
        sv.documentView = tv
        sv.hasVerticalScroller = true
        sv.drawsBackground = false
        sv.scrollerStyle = .overlay
        context.coordinator.textView = tv
        tv.string = text
        context.coordinator.token = token
        return sv
    }

    func updateNSView(_ sv: NSScrollView, context: Context) {
        guard let tv = sv.documentView as? NSTextView else { return }
        context.coordinator.parent = self
        tv.isEditable = !readOnly
        if context.coordinator.token != token {
            context.coordinator.token = token
            tv.string = text
            tv.undoManager?.removeAllActions()
        } else if tv.string != text {
            tv.string = text
        }
        if let line = jump, context.coordinator.jumped != "\(token)#\(line)", !text.isEmpty {
            context.coordinator.jumped = "\(token)#\(line)"
            let ns = tv.string as NSString
            var idx = 0, n = 1
            while n < line, idx < ns.length { idx = NSMaxRange(ns.lineRange(for: NSRange(location: idx, length: 0))); n += 1 }
            let r = ns.lineRange(for: NSRange(location: min(idx, max(0, ns.length - 1)), length: 0))
            tv.scrollRangeToVisible(r)
            tv.setSelectedRange(NSRange(location: r.location, length: 0))
            tv.showFindIndicator(for: r)
        }
    }

    final class Coordinator: NSObject, NSTextViewDelegate {
        var parent: CodeEditor
        weak var textView: NSTextView?
        var token = ""
        var jumped = ""
        init(_ p: CodeEditor) { parent = p }
        func textDidChange(_ n: Notification) {
            guard let tv = n.object as? NSTextView else { return }
            parent.text = tv.string
        }
    }
}

// MARK: - quick open (⌘P)

/// A small centred card: type part of a name, Return opens the first (or the highlighted) file.
struct QuickOpenView: View {
    let workspace: String
    var close: () -> Void
    var pick: (String) -> Void
    @ObservedObject private var files = FilesStore.shared
    @State private var query = ""
    @State private var sel = 0
    @FocusState private var focused: Bool

    private var paths: [String] { files.found[workspace]?.paths ?? [] }

    var body: some View {
        ZStack(alignment: .top) {
            Color.black.opacity(0.32).contentShape(Rectangle()).onTapGesture { close() }.accessibilityHidden(true)
            VStack(spacing: 0) {
                HStack(spacing: 10) {
                    Image(systemName: "doc.text.magnifyingglass").font(.system(size: 14)).foregroundStyle(Tok.ink3)
                    TextField("Open a file by name", text: $query)
                        .textFieldStyle(.plain).font(BC.text(15)).foregroundStyle(Tok.ink)
                        .focused($focused)
                        .onSubmit { if paths.indices.contains(sel) { pick(paths[sel]) } }
                        .onKeyPress(.upArrow) { sel = max(0, sel - 1); return .handled }
                        .onKeyPress(.downArrow) { sel = min(max(0, paths.count - 1), sel + 1); return .handled }
                        .onKeyPress(.escape) { close(); return .handled }
                }
                .padding(.horizontal, 16).frame(height: 48)
                if !paths.isEmpty {
                    Rectangle().fill(BC.line).frame(height: 1)
                    ScrollViewReader { proxy in
                        ScrollView(.vertical, showsIndicators: false) {
                            LazyVStack(spacing: 0) {
                                ForEach(Array(paths.enumerated()), id: \.offset) { i, p in
                                    Button { pick(p) } label: {
                                        HStack(spacing: 8) {
                                            Text((p as NSString).lastPathComponent).font(BC.text(13, .medium)).foregroundStyle(Tok.ink)
                                            Text((p as NSString).deletingLastPathComponent).font(BC.text(12)).foregroundStyle(Tok.ink3).lineLimit(1).truncationMode(.head)
                                            Spacer(minLength: 0)
                                        }
                                        .padding(.horizontal, 12).frame(height: 30).contentShape(Rectangle())
                                        .background(RoundedRectangle(cornerRadius: 6, style: .continuous).fill(i == sel ? BC.selected : .clear))
                                    }
                                    .buttonStyle(.plain).id(i)
                                }
                            }
                            .padding(6)
                        }
                        .frame(maxHeight: 320)
                        .onChange(of: sel) { _, s in proxy.scrollTo(s) }
                    }
                } else if !query.isEmpty, files.found[workspace]?.query == query {
                    Text("No file matches").font(BC.text(12)).foregroundStyle(Tok.ink3).padding(14)
                }
            }
            .frame(width: 520)
            .background(RoundedRectangle(cornerRadius: BC.rCard, style: .continuous).fill(BC.card))
            .overlay(RoundedRectangle(cornerRadius: BC.rCard, style: .continuous).strokeBorder(BC.line, lineWidth: 1))
            .padding(.top, 96)
        }
        .onAppear { focused = true; files.find(workspace, "") }
        .onChange(of: query) { _, q in sel = 0; files.find(workspace, q) }
        .accessibilityElement(children: .contain).accessibilityLabel("Quick open")
    }
}
