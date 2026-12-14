import SwiftUI

// The sub-agents the agent started (B-092), as a quiet list at the top of the Activity tab: one row each with a state dot, its name and its latest
// line. A row that waits on you says so; the card itself is in the chat, labelled with the sub-agent's name, and only you answer it (ADR 0005).
// Nothing is invented: belayd sends the rows, and an empty list is not drawn at all.

struct SubagentsSection: View {
    let subagents: [SubagentDTO]

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(alignment: .firstTextBaseline) {
                Text("SUBAGENTS").font(BC.text(10, .medium)).tracking(0.6).foregroundStyle(Tok.ink3)
                Spacer(minLength: 4)
                Text(SubagentsLogic.summary(subagents)).font(BC.text(11)).foregroundStyle(Tok.ink3).lineLimit(1)
            }
            ForEach(SubagentsLogic.ordered(subagents)) { s in SubagentRow(row: s) }
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Subagents, \(SubagentsLogic.summary(subagents))")
    }
}

private struct SubagentRow: View {
    let row: SubagentDTO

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
        }
        .padding(.horizontal, 10).padding(.vertical, 7)
        .frame(minHeight: 32)
        .background(RoundedRectangle(cornerRadius: BC.rRow, style: .continuous).fill(BC.card))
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
