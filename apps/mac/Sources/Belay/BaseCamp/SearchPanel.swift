import SwiftUI

// The Search tab (T-44): text search across this workspace's files, results grouped by file, a click opens the file at that line in
// the Files tab. belayd searches (it skips ignored files and treats what you type as plain text); this asks and shows.

struct SearchPanel: View {
    let workspace: WorkspaceEntry
    var openFile: () -> Void
    @ObservedObject private var files = FilesStore.shared
    @State private var query = ""
    @FocusState private var focused: Bool

    private var ws: String { workspace.id }
    private var trimmed: String { query.trimmingCharacters(in: .whitespaces) }

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 8) {
                Image(systemName: "magnifyingglass").font(.system(size: 12)).foregroundStyle(Tok.ink3)
                TextField("Search the text of every file", text: $query)
                    .textFieldStyle(.plain).bcTextCursor().font(BC.text(13)).foregroundStyle(Tok.ink).focused($focused)
                    .onSubmit { files.search(trimmed, in: ws) }
                    // As you type, a beat after you stop; Return searches at once.
                    .task(id: query) {
                        guard !trimmed.isEmpty else { return }
                        try? await Task.sleep(nanoseconds: 300_000_000)
                        if !Task.isCancelled { files.search(trimmed, in: ws) }
                    }
                    .accessibilityLabel("Search this workspace")
                if !query.isEmpty {
                    Button { query = ""; files.search("", in: nil) } label: { Image(systemName: "xmark.circle.fill").foregroundStyle(Tok.ink3) }
                        .buttonStyle(.plain).bcPointer().accessibilityLabel("Clear search")
                }
            }
            .padding(.horizontal, 12).frame(height: 36)
            .background(RoundedRectangle(cornerRadius: BC.rRow, style: .continuous).fill(BC.field))
            .padding(.horizontal, 12).padding(.bottom, 8)
            if trimmed.isEmpty {
                PanelEmpty(title: "Search this workspace", detail: "Finds the text inside every file here, except the ones git ignores. Click a result to open the file at that line.")
            } else {
                results
            }
        }
        .onAppear {
            focused = true
            #if DEBUG
            if let i = CommandLine.arguments.firstIndex(of: "--search-query"), i + 1 < CommandLine.arguments.count, query.isEmpty { query = CommandLine.arguments[i + 1] }
            #endif
        }
        .accessibilityElement(children: .contain).accessibilityLabel("Search")
    }

    private struct Row: Identifiable { let id: String; let path: String; let line: (line: Int, text: String)? }

    private var results: some View {
        // Only what was asked for this very text: the Files tab shares the store, and its own search must not show up here.
        let current = files.searchQuery == trimmed
        let hits = current ? files.searchHits.filter { $0.workspaceId == ws } : []
        let groups = PanelSearch.group(hits.map { ($0.path, $0.line, $0.text) })
        let rows: [Row] = groups.flatMap { g in
            [Row(id: g.path, path: g.path, line: nil)] + g.lines.enumerated().map { Row(id: "\(g.path)#\($0.offset)", path: g.path, line: $0.element) }
        }
        return ScrollView(.vertical, showsIndicators: false) {
            LazyVStack(alignment: .leading, spacing: 2) {
                if !current || (files.searching && hits.isEmpty) { Text("Searching…").font(BC.text(12)).foregroundStyle(Tok.ink3).padding(12) }
                else if hits.isEmpty { Text("No matches").font(BC.text(12)).foregroundStyle(Tok.ink3).padding(12) }
                else { Text(PanelSearch.summary(matches: hits.count, files: groups.count, truncated: files.searchTruncated)).font(BC.text(11)).foregroundStyle(Tok.ink3).padding(.horizontal, 10).padding(.bottom, 2) }
                ForEach(rows) { r in
                    if let l = r.line {
                        Button { files.open(ws, r.path, line: l.line); openFile() } label: {
                            HStack(spacing: 8) {
                                Text("\(l.line)").font(BC.mono(11)).foregroundStyle(Tok.ink3).frame(minWidth: 26, alignment: .trailing)
                                diffText(l.text.trimmingCharacters(in: .whitespaces), query: trimmed).font(BC.mono(11)).foregroundStyle(Tok.ink2).lineLimit(1)
                                Spacer(minLength: 0)
                            }
                            .padding(.horizontal, 10).padding(.vertical, 4).frame(maxWidth: .infinity, alignment: .leading).contentShape(Rectangle())
                        }
                        .buttonStyle(RowButton())
                        .accessibilityLabel("\((r.path as NSString).lastPathComponent), line \(l.line): \(l.text)")
                    } else {
                        HStack(spacing: 6) {
                            FileIconView(name: (r.path as NSString).lastPathComponent)
                            Text((r.path as NSString).lastPathComponent).font(BC.text(12, .medium)).foregroundStyle(Tok.ink).lineLimit(1)
                            let dir = (r.path as NSString).deletingLastPathComponent
                            if !dir.isEmpty { Text(dir).font(BC.text(11)).foregroundStyle(Tok.ink3).lineLimit(1).truncationMode(.head) }
                        }
                        .padding(.horizontal, 10).padding(.top, 8)
                    }
                }
                if files.searchTruncated { Text("Showing the first matches. Narrow the search to see the rest.").font(BC.text(11)).foregroundStyle(Tok.ink3).padding(12) }
            }
            .padding(.horizontal, 8).padding(.bottom, 8)
        }
    }
}
