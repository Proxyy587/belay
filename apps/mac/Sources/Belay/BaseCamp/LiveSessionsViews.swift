import SwiftUI

// Where sessions from agents started outside Belay show up (B-017): the Base camp sidebar, the notch's Agents page, and the
// hook controls in Settings. Real sessions only. belayd owns every status; these views draw it.

@MainActor extension SessionDTO {
    /// Status colour only means status: asking and finished need you, working is live, failed is danger.
    var dot: Color? {
        switch status {
        case "permission", "review": Tok.warning
        case "working": Tok.live
        case "failed": Tok.danger
        default: nil
        }
    }
}

/// "Allow" and "Deny" for a question Belay is holding. Only these buttons can allow; they appear only while the hook is held.
struct HeldAnswer: View {
    let session: SessionDTO
    @ObservedObject var live = LiveSessions.shared
    var body: some View {
        if let p = session.pending, p.holdable {
            HStack(spacing: Tok.s2) {
                Text(p.summary).font(Tok.meta).foregroundStyle(Tok.ink2).lineLimit(1).truncationMode(.middle)
                Spacer(minLength: Tok.s2)
                Button("Deny") { live.answer(session, allow: false) }.buttonStyle(.plain).bcPointer().font(Tok.font(12, .medium)).foregroundStyle(Tok.ink2)
                    .accessibilityLabel("Deny \(p.tool)")
                PillButton(title: "Allow") { live.answer(session, allow: true) }
            }
        }
    }
}

// MARK: - Base camp sidebar

/// The "On your Mac" group: agents running anywhere, newest urgent first. Clicking one brings its terminal forward.
struct OutsideSessions: View {
    @ObservedObject var live = LiveSessions.shared
    var body: some View {
        let list = live.ordered
        if !list.isEmpty {
            VStack(alignment: .leading, spacing: 1) {
                HStack(spacing: 6) {
                    Text("On your Mac").font(BC.text(12, .medium)).foregroundStyle(Tok.ink3)
                    Text("\(list.count)").font(BC.text(11)).foregroundStyle(Tok.ink3)
                    Spacer(minLength: 0)
                }
                .padding(.horizontal, 8).padding(.bottom, 3)
                ForEach(list) { OutsideRow(session: $0) }
                if let n = live.notice { Text(n).font(BC.text(11)).foregroundStyle(Tok.warning).padding(.horizontal, 8) }
            }
        }
    }
}

private struct OutsideRow: View {
    let session: SessionDTO
    @ObservedObject var live = LiveSessions.shared
    @State private var hover = false
    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Button { live.focusTerminal(session) } label: {
                HStack(spacing: 8) {
                    Circle().fill(session.dot ?? Tok.ink3.opacity(0.4)).frame(width: 7, height: 7).frame(width: 20)
                    VStack(alignment: .leading, spacing: 1) {
                        Text(SessionsLogic.title(session)).font(BC.text(13)).foregroundStyle(Tok.ink.opacity(0.9)).lineLimit(1)
                        Text(SessionsLogic.detail(session)).font(BC.text(11)).foregroundStyle(session.status == "permission" ? Tok.warning : Tok.ink3).lineLimit(1).truncationMode(.tail)
                    }
                    Spacer(minLength: 4)
                    TimelineView(.everyMinute) { ctx in Text(SessionsLogic.ago(session.updatedAt, now: ctx.date)).font(BC.text(11)).foregroundStyle(Tok.ink3) }
                }
                .padding(.horizontal, 8).padding(.vertical, 4)
                .background(RoundedRectangle(cornerRadius: BC.rRow, style: .continuous).fill(hover ? BC.hover : .clear))
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain).bcPointer()
            .onHover { h in withAnimation(Tok.hover) { hover = h } }
            .help("\(session.cwd)\nClick to bring \(session.terminal?.name ?? "its terminal") forward")
            .contextMenu { Button("Dismiss") { live.dismiss(session) } }
            .accessibilityLabel("\(SessionsLogic.title(session)), \(SessionsLogic.agentName(session.agent)), \(SessionsLogic.label(session.status))")
            HeldAnswer(session: session).padding(.horizontal, 8)
        }
    }
}

// MARK: - Notch widget

/// The notch's "Sessions" widget: agents running on this Mac, one line each.
struct SessionsCard: View {
    @ObservedObject var live = LiveSessions.shared
    let columns: Int
    var body: some View {
        let rows = Array(live.ordered.prefix(columns >= 3 ? 5 : columns == 2 ? 3 : 1))
        VStack(alignment: .leading, spacing: Tok.s2) {
            HStack(spacing: Tok.s2) {
                Image(systemName: "terminal").font(Tok.icon).foregroundStyle(Tok.ink2).frame(width: Tok.gutter, height: Tok.gutter)
                Text(columns == 1 ? "\(live.sessions.count) on your Mac" : "On your Mac").font(Tok.rowTitle).foregroundStyle(Tok.ink).lineLimit(1)
                Spacer(minLength: Tok.s2)
                if live.attention > 0 { StatusLine(text: "\(live.attention) need you") }
            }
            if columns > 1 {
                ForEach(rows) { s in
                    VStack(alignment: .leading, spacing: Tok.s1) {
                        Button { live.focusTerminal(s) } label: {
                            HStack(spacing: Tok.s2) {
                                Circle().fill(s.dot ?? Tok.ink3.opacity(0.4)).frame(width: 7, height: 7)
                                Text(SessionsLogic.title(s)).font(Tok.body).foregroundStyle(Tok.ink).lineLimit(1)
                                Spacer(minLength: Tok.s2)
                                StatusLine(text: s.activity.map { _ in SessionsLogic.label(s.status) } ?? SessionsLogic.label(s.status), live: s.status == "working")
                            }
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain).bcPointer()
                        .accessibilityLabel("\(SessionsLogic.title(s)), \(SessionsLogic.label(s.status)). Brings its terminal forward.")
                        HeldAnswer(session: s)
                    }
                }
            }
        }
        .card()
    }
}

// MARK: - Settings

/// Settings → Agents: put Belay's hooks into Claude Code's and Codex's own settings, with the exact change shown first.
struct HooksGroup: View {
    @ObservedObject var live = LiveSessions.shared
    @ObservedObject var core = CoreLink.shared

    var body: some View {
        SGroup(title: "Agents you start yourself", footer: "Belay adds small hook entries to the agent's own settings file so it can see sessions you start in any terminal. You see the exact change before anything is written, only Belay's own marked entries are ever added or removed, and your own hooks are never touched. If Belay isn't running the hooks do nothing.") {
            if core.state != .ready {
                SRow(title: "Belay's engine isn't running", detail: "Hooks can be checked once it is.") { EmptyView() }
            } else if live.hooks.isEmpty {
                SRow(title: "Checking…") { ProgressView().controlSize(.small) }
            } else {
                ForEach(live.hooks) { h in HookRow(state: h) }
            }
            SRow(title: "Answer from Belay", detail: "Hold a Claude Code permission question so you can allow or deny it here. While held, the question waits in the terminal for up to a minute, then the agent asks there as usual. Off by default; Belay never answers for you.") {
                BCSwitch(isOn: Binding(get: { live.answerFromBelay }, set: { live.setAnswerFromBelay($0) }), label: "Answer from Belay")
            }
            if let p = live.preview { DiffPreview(preview: p) }
            if let n = live.notice { SRow(title: n) { EmptyView() }.foregroundStyle(Tok.warning) }
        }
        .onAppear { core.hooksStatus() }
    }
}

@MainActor private func hookChip(_ title: String, action: @escaping () -> Void) -> some View {
    Button(action: action) {
        Text(title).font(BC.text(12, .medium)).foregroundStyle(Tok.ink).padding(.horizontal, 10).frame(height: 26)
            .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.field))
    }.buttonStyle(.plain).bcPointer()
}

private struct HookRow: View {
    let state: HookStateDTO
    @ObservedObject var live = LiveSessions.shared
    var body: some View {
        SRow(title: SessionsLogic.agentName(state.agent), detail: SessionsLogic.hookSummary(state) + "\n" + (state.path as NSString).abbreviatingWithTildeInPath) {
            HStack(spacing: 6) {
                if state.blocked == nil {
                    hookChip(state.installed ? "Reinstall…" : state.needsRepair ? "Repair…" : "Install…") { live.previewHooks(agent: state.agent, action: "install") }
                    if state.installed || state.needsRepair { hookChip("Remove…") { live.previewHooks(agent: state.agent, action: "uninstall") } }
                }
            }
        }
    }
}

/// The change, line by line, with the button that writes exactly this and nothing else.
private struct DiffPreview: View {
    let preview: HookPreviewDTO
    @ObservedObject var live = LiveSessions.shared
    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(preview.changed ? "\(preview.action == "install" ? "This will be added to" : "This will be removed from") \((preview.path as NSString).abbreviatingWithTildeInPath)" : "Nothing to change in \((preview.path as NSString).abbreviatingWithTildeInPath)")
                .font(BC.text(12, .medium)).foregroundStyle(Tok.ink2)
            if preview.changed {
                ScrollView([.vertical, .horizontal]) {
                    VStack(alignment: .leading, spacing: 0) {
                        ForEach(Array(SessionsLogic.diffLines(preview.diff).enumerated()), id: \.offset) { _, l in
                            Text(l.text.isEmpty ? " " : l.text).font(BC.mono(11))
                                .foregroundStyle(l.kind == "+" ? BC.add : l.kind == "-" ? BC.remove : l.kind == " " ? Tok.ink2 : Tok.ink3)
                                .textSelection(.enabled)
                        }
                    }
                    .padding(8).frame(maxWidth: .infinity, alignment: .leading)
                }
                .frame(maxHeight: 260)
                .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.field))
            }
            HStack(spacing: 8) {
                Spacer(minLength: 0)
                hookChip("Cancel") { live.cancelPreview() }
                if preview.changed { hookChip(preview.action == "install" ? "Write this change" : "Remove these entries") { live.applyPreview() } }
            }
        }
        .padding(.horizontal, 14).padding(.vertical, 10)
        .overlay(alignment: .top) { Rectangle().fill(BC.line).frame(height: 1) }
    }
}
