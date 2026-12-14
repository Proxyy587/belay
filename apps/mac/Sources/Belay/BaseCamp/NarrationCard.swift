import SwiftUI

// Under the conversation while a turn runs (B-090): one calm line that says in plain words what the agent is doing ("reading 3 files",
// "running the tests"), and, when the buddy is working toward a goal, a single card with the goal, how far it is and a Stop button.
// belayd writes the sentence (no model call, nothing from files or output); both are hidden when Plain-language mode is off.

struct NarrationLine: View {
    let thread: String
    @ObservedObject var store: BuddyStore
    @ObservedObject private var core = CoreLink.shared
    @ObservedObject private var settings = AppSettings.shared

    var body: some View {
        let text = core.narration[thread]
        if NarrationLogic.lineVisible(plainMode: NarrationLogic.plainMode(gitWords: settings.gitWords), working: store.agentRunning.contains(thread), text: text) {
            HStack(spacing: 8) {
                Circle().fill(Tok.live).frame(width: 6, height: 6).opacity(0.9)
                Text(text ?? "").font(BC.text(12)).foregroundStyle(Tok.ink2).lineLimit(1)
                    .contentTransition(.opacity)
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 4)
            .animation(Tok.lift, value: text)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("The agent is \(text ?? "")")
            .transition(.opacity)
        }
    }
}

struct GoalRunCard: View {
    let thread: String
    let buddyId: String
    @ObservedObject var store: BuddyStore
    @ObservedObject private var core = CoreLink.shared
    @ObservedObject private var settings = AppSettings.shared

    private var task: TaskEntry? {
        store.tasks.filter { $0.buddy == buddyId && NarrationLogic.cardVisible(plainMode: NarrationLogic.plainMode(gitWords: settings.gitWords), taskState: $0.state.rawValue) }
            .min { $0.state.urgency < $1.state.urgency }
    }

    var body: some View {
        if let t = task {
            let total = t.steps.count
            let now = NarrationLogic.nowLine(narration: store.agentRunning.contains(thread) ? core.narration[thread] : nil, step: t.current?.label, taskState: t.state.rawValue)
            VStack(alignment: .leading, spacing: 8) {
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text("GOAL").font(BC.text(10, .medium)).tracking(0.6).foregroundStyle(Tok.ink3)
                    Spacer(minLength: 4)
                    if let left = NarrationLogic.leftLine(done: t.done, total: total) { Text(left).font(BC.text(11)).foregroundStyle(Tok.ink3) }
                }
                Text(t.goal).font(BC.text(13, .medium)).foregroundStyle(Tok.ink).lineLimit(3).fixedSize(horizontal: false, vertical: true)
                if total > 0 {
                    GeometryReader { g in
                        ZStack(alignment: .leading) {
                            Capsule().fill(Tok.ink.opacity(0.08))
                            Capsule().fill(Tok.live).frame(width: g.size.width * NarrationLogic.fraction(done: t.done, total: total))
                        }
                    }
                    .frame(height: 3).animation(Tok.lift, value: t.done)
                    .accessibilityHidden(true)
                }
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(now).font(BC.text(12)).foregroundStyle(t.state.needsYou ? Tok.warning : Tok.ink2).lineLimit(2).fixedSize(horizontal: false, vertical: true)
                        if let s = NarrationLogic.stepsLine(done: t.done, total: total) { Text(s).font(BC.text(11)).foregroundStyle(Tok.ink3) }
                    }
                    Spacer(minLength: 8)
                    Button {
                        core.agentStop(workspace: thread)
                        core.taskAction(t.id, "stop")
                    } label: {
                        Text("Stop").font(BC.text(12, .medium)).foregroundStyle(Tok.ink).padding(.horizontal, 12).frame(height: 26)
                            .background(Capsule().fill(BC.field))
                    }
                    .buttonStyle(.plain).bcPointer()
                    .accessibilityLabel("Stop working on this goal")
                }
            }
            .padding(12)
            .background(RoundedRectangle(cornerRadius: BC.rCard, style: .continuous).fill(BC.card))
            .accessibilityElement(children: .contain)
            .accessibilityLabel("Goal: \(t.goal)")
            .transition(.opacity)
        }
    }
}
