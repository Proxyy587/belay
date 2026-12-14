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
    @FocusState private var searchFocused: Bool

    private var ws: String { workspace.id }
    private var currentPath: String? { files.current[ws] }
    private var searching: Bool { !query.trimmingCharacters(in: .whitespaces).isEmpty }

    var body: some View {
        VStack(spacing: 0) {
            if let p = currentPath, !showTree, !searching { editor(p) } else { browser }
        }
        .onAppear {
            files.list(ws)
            files.recheck(ws)
            if currentPath != nil { showTree = false }
            #if DEBUG
            // `--files-query needle`: type that into the search box, so a screenshot needs no typing.
            if let i = CommandLine.arguments.firstIndex(of: "--files-query"), i + 1 < CommandLine.arguments.count, query.isEmpty { query = CommandLine.arguments[i + 1] }
            #endif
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
                    .textFieldStyle(.plain).bcTextCursor().font(BC.text(13)).foregroundStyle(Tok.ink)
                    .focused($searchFocused)
                    .onSubmit { files.search(query, in: allWorkspaces ? nil : ws) }
                    // Search as you type, a beat after you stop; Return still searches at once.
                    .task(id: query) {
                        guard searching else { return }
                        try? await Task.sleep(nanoseconds: 300_000_000)
                        if !Task.isCancelled { files.search(query, in: allWorkspaces ? nil : ws) }
                    }
                if searching {
                    Button { query = ""; files.search("", in: nil) } label: { Image(systemName: "xmark.circle.fill").foregroundStyle(Tok.ink3) }
                        .buttonStyle(.plain).bcPointer().accessibilityLabel("Clear search")
                }
                Button { allWorkspaces.toggle(); if searching { files.search(query, in: allWorkspaces ? nil : ws) } } label: {
                    Text(allWorkspaces ? "All" : "This").font(BC.text(11, .medium)).foregroundStyle(Tok.ink2)
                        .padding(.horizontal, 8).frame(height: 22)
                        .background(Capsule().fill(BC.field))
                }
                .buttonStyle(.plain).bcPointer().help("Search this workspace or all of them").accessibilityLabel(allWorkspaces ? "Searching all workspaces" : "Searching this workspace")
                if !searching { BCIconButton(symbol: "arrow.clockwise", label: "Refresh files", size: 22) { refresh() } }
            }
            .padding(.horizontal, 12).frame(height: 36)
            .background(RoundedRectangle(cornerRadius: BC.rRow, style: .continuous).fill(BC.field))
            .padding(.horizontal, 12).padding(.bottom, 8)
            if searching { results } else { tree }
            if let n = files.notices[ws] { Text(n).font(BC.text(12)).foregroundStyle(Tok.danger).padding(12).frame(maxWidth: .infinity, alignment: .leading) }
        }
    }

    private var results: some View {
        let hits = files.searchHits
        let groups = PanelSearch.group(hits.map { ($0.path + (allWorkspaces ? "\u{1}" + $0.workspaceId : ""), $0.line, $0.text) })
        return ScrollView(.vertical, showsIndicators: false) {
            LazyVStack(alignment: .leading, spacing: 2) {
                if files.searching && hits.isEmpty { Text("Searching…").font(BC.text(12)).foregroundStyle(Tok.ink3).padding(12) }
                else if hits.isEmpty { Text("No matches").font(BC.text(12)).foregroundStyle(Tok.ink3).padding(12) }
                else {
                    Text(PanelSearch.summary(matches: hits.count, files: groups.count, truncated: files.searchTruncated)).font(BC.text(11)).foregroundStyle(Tok.ink3).padding(.horizontal, 10).padding(.bottom, 2)
                }
                // One flat list with its own ids: nested ForEachs inside a LazyVStack share ids across groups and drop rows.
                ForEach(flatRows(groups)) { row in
                    let parts = row.path.components(separatedBy: "\u{1}")
                    let path = parts[0], wsId = parts.count > 1 ? parts[1] : ws
                    if let l = row.line {
                        Button { openHit(path: path, workspaceId: wsId, line: l.line) } label: {
                            HStack(spacing: 8) {
                                Text("\(l.line)").font(BC.mono(11)).foregroundStyle(Tok.ink3).frame(minWidth: 26, alignment: .trailing)
                                Text(l.text).font(BC.mono(11)).foregroundStyle(Tok.ink2).lineLimit(1)
                                Spacer(minLength: 0)
                            }
                            .padding(.horizontal, 10).padding(.vertical, 4).frame(maxWidth: .infinity, alignment: .leading).contentShape(Rectangle())
                        }
                        .buttonStyle(RowButton())
                    } else {
                    HStack(spacing: 6) {
                        FileIconView(name: (path as NSString).lastPathComponent)
                        Text((path as NSString).lastPathComponent).font(BC.text(12, .medium)).foregroundStyle(Tok.ink).lineLimit(1)
                        let dir = (path as NSString).deletingLastPathComponent
                        if !dir.isEmpty { Text(dir).font(BC.text(11)).foregroundStyle(Tok.ink3).lineLimit(1).truncationMode(.head) }
                        if allWorkspaces, let w = WorkspaceStore.shared.workspace(wsId) { Spacer(minLength: 0); Text(w.title).font(BC.text(11)).foregroundStyle(Tok.ink3).lineLimit(1) }
                    }
                    .padding(.horizontal, 10).padding(.top, 8)
                    }
                }
                if files.searchTruncated { Text("Showing the first matches. Narrow the search to see the rest.").font(BC.text(11)).foregroundStyle(Tok.ink3).padding(12) }
            }
            .padding(.horizontal, 8).padding(.bottom, 8)
        }
    }

    private struct ResultRow: Identifiable { let id: String; let path: String; let line: (line: Int, text: String)? }
    private func flatRows(_ groups: [SearchGroup]) -> [ResultRow] {
        groups.flatMap { g in
            [ResultRow(id: g.path, path: g.path, line: nil)] + g.lines.enumerated().map { ResultRow(id: "\(g.path)#\($0.offset)", path: g.path, line: $0.element) }
        }
    }

    private func refresh() {
        files.list(ws)
        for d in expanded where !d.isEmpty { files.list(ws, dir: d) }
    }

    private func openHit(path: String, workspaceId: String, line: Int) {
        if workspaceId == ws { files.open(ws, path, line: line); showTree = false }
        else {
            files.open(workspaceId, path, line: line)
            files.wantsFiles = workspaceId
            files.navigate?(workspaceId)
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
                else if rows.isEmpty { PanelEmpty(title: PanelWords.filesEmpty.title, detail: PanelWords.filesEmpty.detail).frame(height: 220) }
                ForEach(rows) { r in
                    Button { tap(r) } label: {
                        HStack(spacing: 6) {
                            if r.entry.dir {
                                Image(systemName: "chevron.right").font(.system(size: 8, weight: .bold)).foregroundStyle(Tok.ink3).frame(width: 10)
                                    .rotationEffect(.degrees(expanded.contains(r.path) ? 90 : 0))
                            } else { Color.clear.frame(width: 10, height: 1) }
                            FileIconView(name: r.entry.name, dir: r.entry.dir, open: expanded.contains(r.path))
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
                    .buttonStyle(BCHoverButtonStyle(radius: 12)).keyboardShortcut("s", modifiers: .command).accessibilityLabel("Save \(path)")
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
            .buttonStyle(.plain).bcPointer().help(p)
            if dirty { Circle().fill(Tok.warning).frame(width: 6, height: 6).accessibilityLabel("Unsaved") }
            Button { files.close(ws, p); if files.current[ws] == nil { showTree = true } } label: {
                Image(systemName: "xmark").font(.system(size: 8, weight: .bold)).foregroundStyle(Tok.ink3)
            }
            .buttonStyle(.plain).bcPointer().accessibilityLabel("Close \(p)")
        }
        .padding(.horizontal, 8).frame(height: 24)
        .background(RoundedRectangle(cornerRadius: 6, style: .continuous).fill(on ? BC.selected : .clear))
    }

    private func conflictBanner(_ path: String) -> some View {
        HStack(spacing: 8) {
            Text("This file changed on disk since you opened it.").font(BC.text(12)).foregroundStyle(Tok.ink)
            Spacer(minLength: 0)
            Button { files.reload(ws, path) } label: { Text("Reload").font(BC.text(12, .medium)).foregroundStyle(Tok.ink).padding(.horizontal, 10).frame(height: 24).background(Capsule().fill(BC.selected)) }
                .buttonStyle(BCHoverButtonStyle(radius: 12))
            Button { files.save(ws, path, force: true) } label: { Text("Overwrite").font(BC.text(12, .medium)).foregroundStyle(Tok.danger).padding(.horizontal, 10).frame(height: 24).background(Capsule().fill(BC.selected)) }
                .buttonStyle(BCHoverButtonStyle(radius: 12))
        }
        .padding(.horizontal, 12).padding(.vertical, 8).background(Tok.warning.opacity(0.12))
        .accessibilityElement(children: .combine)
    }

    private func note(_ s: String, tone: Color) -> some View {
        Text(s).font(BC.text(12)).foregroundStyle(tone).padding(.horizontal, 12).padding(.vertical, 8).frame(maxWidth: .infinity, alignment: .leading)
    }
}

struct RowButton: ButtonStyle {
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
                        .textFieldStyle(.plain).bcTextCursor().font(BC.text(15)).foregroundStyle(Tok.ink)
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
                                    .buttonStyle(.bcRow).id(i)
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
