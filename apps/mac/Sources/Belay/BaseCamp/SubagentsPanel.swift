import SwiftUI

// The sub-agents the agent started (B-092), as a quiet list at the top of the Activity tab: one row each with a state dot, its name and its latest
// line. A row that waits on you says so; the card itself is in the chat, labelled with the sub-agent's name, and only you answer it (ADR 0005).
// Nothing is invented: belayd sends the rows, and an empty list is not drawn at all.

struct SubagentsSection: View {
    let workspace: String
    let subagents: [SubagentDTO]

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(alignment: .firstTextBaseline) {
                Text("SUBAGENTS").font(BC.text(10, .medium)).tracking(0.6).foregroundStyle(Tok.ink3)
                Spacer(minLength: 4)
                Text(SubagentsLogic.summary(subagents)).font(BC.text(11)).foregroundStyle(Tok.ink3).lineLimit(1)
            }
            ForEach(SubagentsLogic.ordered(subagents)) { s in SubagentRow(row: s) { SubagentDetail.shared.open(workspace, s.id) } }
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Subagents, \(SubagentsLogic.summary(subagents))")
    }
}

private struct SubagentRow: View {
    let row: SubagentDTO
    let open: () -> Void
    @State private var hover = false

    private var tint: Color {
        switch row.state {
        case "waiting": return Tok.warning
        case "running": return Tok.live
        case "failed": return Tok.danger
        default: return Tok.ink3.opacity(0.5)
        }
    }
    private var live: Bool { SubagentsLogic.isLive(row.state) }

    var body: some View {
        Button(action: open) { content }
            .buttonStyle(.plain).bcPointer().onHover { hover = $0 }
            .accessibilityHint("Opens its report")
    }

    private var content: some View {
        HStack(alignment: .top, spacing: 8) {
            Circle().fill(tint).frame(width: 7, height: 7).padding(.top, 5)
            VStack(alignment: .leading, spacing: 1) {
                Text(row.name).font(BC.text(13)).foregroundStyle(live ? Tok.ink : Tok.ink2).lineLimit(1)
                if let last = row.last, !last.isEmpty {
                    Text(last).font(BC.text(11)).foregroundStyle(Tok.ink3).lineLimit(2).fixedSize(horizontal: false, vertical: true)
                }
            }
            Spacer(minLength: 4)
            Text(SubagentsLogic.stateWord(row.state)).font(BC.text(11)).foregroundStyle(row.state == "waiting" ? Tok.warning : Tok.ink3)
                .padding(.top, 1)
            Image(systemName: "chevron.right").font(.system(size: 9, weight: .bold)).foregroundStyle(Tok.ink3).padding(.top, 3)
        }
        .padding(.horizontal, 10).padding(.vertical, 7)
        .frame(minHeight: 32)
        .background(RoundedRectangle(cornerRadius: BC.rRow, style: .continuous).fill(hover ? BC.hover : BC.card))
        .contentShape(Rectangle())
        .animation(Tok.lift, value: row.state)
        .accessibilityElement(children: .combine)
        .accessibilityLabel("\(row.name), \(SubagentsLogic.stateWord(row.state))\(row.last.map { ", \($0)" } ?? "")")
    }
}

/// "Continue with another agent", at the foot of the model panel: the same conversation and folder, a fresh session on the other agent that
/// is given a bounded summary (marked as untrusted history). The old session stays in the session list. Shown only once there is something to carry.
struct SwitchAgentRows: View {
    let thread: String
    let current: String
    let dismiss: () -> Void
    @ObservedObject private var prefs = AgentPrefs.shared
    @ObservedObject private var core = CoreLink.shared
    @State private var hover: String?

    private var others: [AgentChoice] { prefs.usable.filter { $0.id != current } }

    var body: some View {
        if !others.isEmpty {
            VStack(alignment: .leading, spacing: 0) {
                Text("Continue this thread with").font(BC.text(11, .medium)).foregroundStyle(Tok.ink3)
                    .padding(.horizontal, 14).padding(.top, 10).padding(.bottom, 4)
                ForEach(others) { a in
                    Button {
                        core.switchAgent(thread, to: a.id)
                        dismiss()
                    } label: {
                        HStack(spacing: 8) {
                            Image(systemName: "arrow.triangle.swap").font(.system(size: 11)).foregroundStyle(Tok.ink3).frame(width: 14)
                            Text(a.name).font(BC.text(12)).foregroundStyle(Tok.ink2).lineLimit(1)
                            Spacer(minLength: 0)
                        }
                        .padding(.horizontal, 14).frame(height: 30).contentShape(Rectangle())
                        .background(hover == a.id ? Tok.hoverFill : .clear)
                    }
                    .buttonStyle(.plain).bcPointer()
                    .onHover { hover = $0 ? a.id : (hover == a.id ? nil : hover) }
                    .accessibilityLabel("Continue this thread with \(a.name)")
                }
                Text("Starts a fresh session there with a short summary of this one. The old session stays in the list.")
                    .font(BC.text(11)).foregroundStyle(Tok.ink3).fixedSize(horizontal: false, vertical: true)
                    .padding(.horizontal, 14).padding(.top, 2).padding(.bottom, 8)
            }
        }
    }
}

/// One calm line under the conversation after a switch, until dismissed.
struct SwitchNoticeBar: View {
    let thread: String
    @ObservedObject private var core = CoreLink.shared

    var body: some View {
        if let note = core.switchNotice[thread] {
            HStack(spacing: 8) {
                Image(systemName: "arrow.triangle.swap").font(.system(size: 11)).foregroundStyle(Tok.ink3)
                Text(note).font(BC.text(12)).foregroundStyle(Tok.ink2).fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: 4)
                BCIconButton(symbol: "xmark", label: "Dismiss", size: 22) { core.clearSwitchNotice(thread) }
            }
            .padding(.horizontal, 12).padding(.vertical, 6)
            .background(RoundedRectangle(cornerRadius: BC.rRow, style: .continuous).fill(BC.card))
            .transition(.opacity)
        }
    }
}


// MARK: - Detail pane

/// Which sub-agent's report is open, and whether the pane is wide. One place, so a row anywhere can open it.
@MainActor final class SubagentDetail: ObservableObject {
    static let shared = SubagentDetail()
    @Published var selection: (workspace: String, id: String)?
    @Published var expanded = false
    func open(_ ws: String, _ id: String) { withAnimation(Tok.open) { selection = (ws, id) } }
    func close() { withAnimation(Tok.open) { selection = nil; expanded = false } }
}

/// A sub-agent's detail, sliding in over the side panel: its final report with file links that open, the files it touched, where it worked,
/// and one footer line of what was seen (tool calls, tokens, time). Nothing is shown that belayd did not report.
struct SubagentDetailPane: View {
    let workspace: WorkspaceEntry
    let row: SubagentDTO
    var branch: String?
    var openFile: (String) -> Void
    @ObservedObject private var detail = SubagentDetail.shared
    @State private var now = Date()

    private var live: Bool { SubagentsLogic.isLive(row.state) }
    private var tint: Color { row.state == "waiting" ? Tok.warning : row.state == "running" ? Tok.live : row.state == "failed" ? Tok.danger : Tok.ink3 }

    var body: some View {
        VStack(spacing: 0) {
            header
            ScrollView(.vertical, showsIndicators: false) {
                VStack(alignment: .leading, spacing: 18) {
                    section("Report") {
                        if let r = row.report, !r.isEmpty {
                            MessageText(text: r).environment(\.chatWorkspace, workspace.id)
                        } else if live {
                            Text("Still working. Its report appears here when it finishes.").font(BC.text(13)).foregroundStyle(Tok.ink3).fixedSize(horizontal: false, vertical: true)
                            if let l = row.last, !l.isEmpty { Text(l).font(BC.text(12)).foregroundStyle(Tok.ink2).lineLimit(3).padding(.top, 2) }
                        } else {
                            Text(row.last.map { $0.isEmpty ? "It ended without a report." : $0 } ?? "It ended without a report.").font(BC.text(13)).foregroundStyle(Tok.ink3).fixedSize(horizontal: false, vertical: true)
                        }
                    }
                    if let files = row.files, !files.isEmpty {
                        section("Key files") {
                            VStack(alignment: .leading, spacing: 2) { ForEach(files, id: \.self) { f in FileChip(path: f) { openFile(f) } } }
                        }
                    }
                    section("Where it worked") {
                        VStack(alignment: .leading, spacing: 4) {
                            Label { Text(branch ?? workspace.branch).lineLimit(1).truncationMode(.middle) } icon: { Image(systemName: "arrow.triangle.branch") }
                            Label { Text((workspace.path as NSString).abbreviatingWithTildeInPath).lineLimit(1).truncationMode(.middle) } icon: { Image(systemName: workspace.local ? "laptopcomputer" : "folder") }
                            Text(workspace.local ? "Helpers work in the project folder itself." : "Helpers work in this workspace's worktree, on its branch.").font(BC.text(11)).foregroundStyle(Tok.ink3).fixedSize(horizontal: false, vertical: true)
                        }
                        .font(BC.text(12)).foregroundStyle(Tok.ink2).labelStyle(DetailLabel())
                    }
                }
                .padding(.horizontal, 16).padding(.vertical, 14)
                .frame(maxWidth: 720, alignment: .leading)
            }
            let foot = SubagentsLogic.footer(row, now: now)
            if !foot.isEmpty {
                Text(foot).font(BC.text(12)).foregroundStyle(Tok.ink3).lineLimit(1).frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, 16).frame(height: 34).background(BC.card)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(BC.content)
        .task(id: row.state) { // the clock moves only while it works, once a second
            while live && !Task.isCancelled { now = Date(); try? await Task.sleep(nanoseconds: 1_000_000_000) }
            now = Date()
        }
        .accessibilityElement(children: .contain).accessibilityLabel("Report of \(row.name)")
    }

    private var header: some View {
        HStack(spacing: 6) {
            BCIconButton(symbol: "chevron.left", label: detail.expanded ? "Back to the narrow pane" : "Back", size: 28) {
                if detail.expanded { withAnimation(Tok.open) { detail.expanded = false } } else { detail.close() }
            }
            Circle().fill(tint).frame(width: 7, height: 7)
            Text(row.name).font(BC.text(13, .medium)).foregroundStyle(Tok.ink).lineLimit(1).truncationMode(.tail)
            Text(SubagentsLogic.stateWord(row.state)).font(BC.text(12)).foregroundStyle(row.state == "waiting" ? Tok.warning : Tok.ink3).lineLimit(1)
            Spacer(minLength: 4)
            BCIconButton(symbol: detail.expanded ? "arrow.down.right.and.arrow.up.left" : "arrow.up.left.and.arrow.down.right", label: detail.expanded ? "Make narrower" : "Make wider", size: 28) {
                withAnimation(Tok.open) { detail.expanded.toggle() }
            }
            BCIconButton(symbol: "xmark", label: "Close", size: 28) { detail.close() }
        }
        .padding(.horizontal, 10).frame(height: 44)
    }

    private func section<C: View>(_ title: String, @ViewBuilder _ c: () -> C) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(title).font(BC.text(12, .medium)).foregroundStyle(Tok.ink3)
            c()
        }
    }
}

private struct DetailLabel: LabelStyle {
    func makeBody(configuration: Configuration) -> some View {
        HStack(spacing: 8) { configuration.icon.font(.system(size: 11)).foregroundStyle(Tok.ink3).frame(width: 14); configuration.title }
    }
}

private struct FileChip: View {
    let path: String
    let action: () -> Void
    @State private var hover = false
    var body: some View {
        Button(action: action) {
            HStack(spacing: 8) {
                Image(systemName: "doc.text").font(.system(size: 11)).foregroundStyle(Tok.ink3).frame(width: 14)
                Text(path).font(BC.text(12)).foregroundStyle(Tok.ink).lineLimit(1).truncationMode(.middle)
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 8).frame(height: 28)
            .background(RoundedRectangle(cornerRadius: BC.rRow, style: .continuous).fill(hover ? BC.hover : BC.card))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain).bcPointer().onHover { hover = $0 }.help(path).accessibilityLabel("Open \(path)")
    }
}
