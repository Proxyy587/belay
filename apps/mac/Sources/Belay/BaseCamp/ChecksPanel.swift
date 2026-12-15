import SwiftUI

// The Checks tab (T-42): typecheck, lint and tests for this worktree, green or red, with failures that open at their line. belayd finds the
// commands from the project's own files and runs them only on Run (or, if you turn Auto on, a moment after files change). This asks and shows.

struct ChecksPanel: View {
    let workspace: WorkspaceEntry
    var openFile: () -> Void
    var openWorkspace: (String) -> Void = { _ in }
    @ObservedObject private var store = ChecksStore.shared
    @ObservedObject private var par = ParallelStore.shared
    @ObservedObject private var files = FilesStore.shared
    @State private var open: Set<String> = []
    @State private var sheet = false

    private var ws: String { workspace.id }
    private var rows: [CheckRowDTO] { store.rows[ws] ?? [] }
    private var auto: Bool { store.watching.contains(ws) }

    var body: some View {
        VStack(spacing: 0) {
            header
            if let a = FanoutLogic.alarmSummary(par.alarms[ws] ?? []) {
                Text(a).font(BC.text(12)).foregroundStyle(Tok.warning).lineLimit(3).frame(maxWidth: .infinity, alignment: .leading)
                    .padding(10).background(RoundedRectangle(cornerRadius: BC.rRow, style: .continuous).fill(Tok.raised))
                    .padding(.horizontal, 12).padding(.bottom, 8).accessibilityLabel(a)
            }
            if let n = store.notice[ws] { Text(n).font(BC.text(12)).foregroundStyle(Tok.warning).padding(.horizontal, 14).padding(.bottom, 6).frame(maxWidth: .infinity, alignment: .leading) }
            if rows.isEmpty {
                PanelEmpty(title: "No checks found", detail: "Belay looks for a typecheck, lint or test script in package.json, or a Cargo, Swift, Go or Python project, in this worktree.")
                    .frame(maxHeight: .infinity)
            } else {
                ScrollView(.vertical, showsIndicators: false) {
                    LazyVStack(alignment: .leading, spacing: 2) { ForEach(rows) { r in checkRow(r) } }.padding(.horizontal, 8).padding(.bottom, 8)
                }
            }
            Spacer(minLength: 0)
            footer
        }
        .onAppear { store.load(ws); par.loadAlarms(ws)
            #if DEBUG
            if CommandLine.arguments.contains("--checks-run") { store.run(ws) }
            #endif
        }
        .sheet(isPresented: $sheet) { ParallelSheet(workspace: workspace, close: { sheet = false }, openWorkspace: { sheet = false; openWorkspace($0) }) }
        .accessibilityElement(children: .contain).accessibilityLabel("Checks")
    }

    private var header: some View {
        HStack(spacing: 8) {
            Text(ChecksLogic.summary(rows)).font(BC.text(13, .medium)).foregroundStyle(ChecksLogic.overall(rows) == .fail ? Tok.danger : Tok.ink).lineLimit(1)
            Spacer(minLength: 4)
            Button { store.setWatch(ws, !auto) } label: {
                HStack(spacing: 5) {
                    Image(systemName: auto ? "checkmark.circle.fill" : "circle").font(.system(size: 11))
                    Text("Auto").font(BC.text(12, .medium))
                }
                .foregroundStyle(auto ? Tok.ink : Tok.ink2).padding(.horizontal, 10).frame(height: 26)
                .background(Capsule().fill(auto ? BC.selected : BC.hover)).contentShape(Capsule())
            }
            .buttonStyle(.plain).bcPointer().help("Run the checks again a moment after files change").accessibilityLabel("Auto re-run").accessibilityAddTraits(auto ? .isSelected : [])
            GitPill(title: ChecksLogic.overall(rows) == .running ? "Running…" : "Run", primary: true, enabled: !rows.isEmpty && ChecksLogic.overall(rows) != .running) { store.run(ws) }
        }
        .padding(.horizontal, 12).frame(height: 40)
    }

    private var footer: some View {
        HStack {
            Button { sheet = true } label: {
                HStack(spacing: 6) { Image(systemName: "arrow.triangle.branch").font(.system(size: 11)); Text("Fan out and merge back").font(BC.text(12, .medium)) }
                    .foregroundStyle(Tok.ink).padding(.horizontal, 12).frame(height: 28).background(Capsule().fill(BC.hover)).contentShape(Capsule())
            }
            .buttonStyle(.plain).bcPointer().accessibilityLabel("Fan out and merge back").help("Start several agents on a list of findings, or merge this branch back")
            Spacer()
        }
        .padding(12)
    }

    private func checkRow(_ r: CheckRowDTO) -> some View {
        let expandable = r.state == "fail" || r.state == "blocked"
        let isOpen = open.contains(r.id) || (r.state == "fail" && open.isEmpty && rows.filter { $0.state == "fail" }.count == 1)
        return VStack(alignment: .leading, spacing: 0) {
            Button {
                guard expandable else { return }
                withAnimation(Tok.hover) { if open.contains(r.id) { open.remove(r.id) } else { open.insert(r.id) } }
            } label: {
                HStack(spacing: 8) {
                    stateIcon(r.state).frame(width: 16)
                    Text(r.name).font(BC.text(13)).foregroundStyle(Tok.ink).lineLimit(1)
                    Spacer(minLength: 4)
                    Text(r.state == "fail" || r.state == "pass" ? [ChecksLogic.stateWord(r), r.durationMs.map(ChecksLogic.duration)].compactMap { $0 }.joined(separator: "  ") : ChecksLogic.stateWord(r))
                        .font(BC.text(11)).foregroundStyle(r.state == "fail" ? Tok.danger : Tok.ink3).lineLimit(1)
                    if expandable { Image(systemName: "chevron.right").font(.system(size: 9, weight: .bold)).foregroundStyle(Tok.ink3).rotationEffect(.degrees(isOpen ? 90 : 0)) }
                }
                .padding(.horizontal, 8).frame(height: 32).contentShape(Rectangle())
            }
            .buttonStyle(RowHover()).help(r.command).accessibilityLabel("\(r.name), \(ChecksLogic.stateWord(r))")
            if isOpen { detail(r) }
        }
    }

    @ViewBuilder private func stateIcon(_ s: String) -> some View {
        switch s {
        case "pass": Image(systemName: "checkmark").font(.system(size: 11, weight: .semibold)).foregroundStyle(Tok.live)
        case "fail": Image(systemName: "xmark").font(.system(size: 11, weight: .semibold)).foregroundStyle(Tok.danger)
        case "running": ProgressView().controlSize(.small).scaleEffect(0.6)
        case "blocked": Image(systemName: "minus").font(.system(size: 11)).foregroundStyle(Tok.ink3)
        default: Image(systemName: "circle").font(.system(size: 9)).foregroundStyle(Tok.ink3)
        }
    }

    private func detail(_ r: CheckRowDTO) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            if let n = r.note { Text(n).font(BC.text(12)).foregroundStyle(Tok.ink3).fixedSize(horizontal: false, vertical: true) }
            ForEach(ChecksLogic.groups(r.failures), id: \.title) { g in
                Text(g.title).font(BC.text(11, .medium)).foregroundStyle(g.failures.first?.kind == "unhandled" ? Tok.warning : Tok.ink3).padding(.top, 4)
                ForEach(g.failures) { f in failureRow(f) }
            }
            if r.more > 0 { Text("and \(r.more) more").font(BC.text(11)).foregroundStyle(Tok.ink3) }
            if r.failures.isEmpty && !r.tail.isEmpty {
                Text(r.tail).font(BC.mono(11)).foregroundStyle(Tok.ink2).textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
                    .padding(8).frame(maxWidth: .infinity, alignment: .leading).background(RoundedRectangle(cornerRadius: Tok.rThumb, style: .continuous).fill(Tok.raised))
            }
        }
        .padding(.leading, 32).padding(.trailing, 8).padding(.bottom, 8)
    }

    private func failureRow(_ f: CheckFailureDTO) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            Button {
                if let file = f.file { files.open(ws, file, line: f.line); openFile() }
            } label: {
                VStack(alignment: .leading, spacing: 2) {
                    Text(f.title).font(BC.text(12, .medium)).foregroundStyle(Tok.ink).lineLimit(2).multilineTextAlignment(.leading)
                    if !ChecksLogic.place(f).isEmpty { Text(ChecksLogic.place(f)).font(BC.mono(11)).foregroundStyle(Tok.accent).lineLimit(1).truncationMode(.head) }
                }
                .frame(maxWidth: .infinity, alignment: .leading).contentShape(Rectangle())
            }
            .buttonStyle(.plain).bcPointer().disabled(f.file == nil).accessibilityLabel("\(f.title), \(ChecksLogic.place(f))").accessibilityHint(f.file == nil ? "" : "Opens the file at this line")
            if !f.message.isEmpty, f.message != f.title {
                Text(f.message).font(BC.mono(11)).foregroundStyle(Tok.ink3).lineLimit(5).textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
            }
            if !f.stack.isEmpty {
                Text(f.stack.joined(separator: "\n")).font(BC.mono(10)).foregroundStyle(Tok.ink3).lineLimit(8).textSelection(.enabled)
            }
        }
        .padding(8).frame(maxWidth: .infinity, alignment: .leading).background(RoundedRectangle(cornerRadius: Tok.rThumb, style: .continuous).fill(Tok.raised))
    }

    private struct RowHover: ButtonStyle {
        func makeBody(configuration: Configuration) -> some View {
            configuration.label.background(RoundedRectangle(cornerRadius: 6, style: .continuous).fill(configuration.isPressed ? BC.selected : .clear)).bcPointer()
        }
    }
}
