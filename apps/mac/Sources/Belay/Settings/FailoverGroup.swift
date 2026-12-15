import SwiftUI

/// Settings > Agents: what happens when an agent is signed out or at its plan limit. A backup agent takes the message, or it waits and
/// Belay sends it again when the limit resets (belayd `failover.*`; the choice and the timing are belayd's).
struct FailoverGroup: View {
    @ObservedObject private var core = CoreLink.shared
    @ObservedObject private var prefs = AgentPrefs.shared

    var body: some View {
        let c = core.failover.config
        let agents = prefs.usable
        SGroup(title: "When an agent hits its limit", footer: "A backup answers in the same chat when the first agent is signed out or at its plan limit. With no backup, the message waits and goes again by itself when the limit resets. Stop in the chat takes it back.") {
            SToggle(title: "Wait and send again when the limit resets", detail: "Off: a message at a limit just fails, and you decide.", isOn: Binding(get: { c.pauseAtLimit }, set: { var n = c; n.pauseAtLimit = $0; core.setFailover(n) }))
            if agents.count > 1 {
                ForEach(agents, id: \.id) { a in
                    SRow(title: "\(a.name) backup") {
                        BCDropdown(options: [("", "None")] + agents.filter { $0.id != a.id }.map { ($0.id, $0.name) },
                                   selection: Binding(get: { LimitsLogic.backup(c, a.id) }, set: { core.setFailover(LimitsLogic.setting(c, engine: a.id, backup: $0)) }), width: 160, placeholder: "None")
                    }
                }
            }
            ForEach(core.failover.limits) { l in
                SRow(title: "\(prefs.choice(l.engine)?.name ?? l.engine) is at its limit", detail: LimitsLogic.resetWords(l.date).prefix(1).uppercased() + LimitsLogic.resetWords(l.date).dropFirst()) { EmptyView() }
            }
            ForEach(core.failover.paused) { p in
                SRow(title: "Waiting: \(p.preview)", detail: "Sends again \(LimitsLogic.resetWords(p.date).replacingOccurrences(of: "back ", with: ""))") {
                    Button { core.cancelHeld(p.workspaceId) } label: { Text("Stop waiting").font(BC.text(12, .medium)).foregroundStyle(Tok.ink).padding(.horizontal, 10).frame(height: 26).background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.field)) }.buttonStyle(.plain).bcPointer()
                }
            }
        }
        .onAppear { core.loadFailover() }
    }
}

/// The top of the Usage page: which agents are at their limit and when they come back, and the messages waiting for that.
struct LimitsBanner: View {
    @ObservedObject private var core = CoreLink.shared
    @ObservedObject private var prefs = AgentPrefs.shared

    var body: some View {
        let f = core.failover
        Group {
            if !f.limits.isEmpty || !f.paused.isEmpty {
                VStack(alignment: .leading, spacing: 8) {
                    ForEach(f.limits) { l in
                        let n = prefs.choice(l.engine)?.name ?? l.engine
                        Text("\(n) is at its plan limit, \(LimitsLogic.resetWords(l.date)).").font(BC.text(13, .medium)).foregroundStyle(Tok.warning)
                    }
                    ForEach(f.paused) { p in
                        HStack(spacing: 8) {
                            Text("Waiting to send: \(p.preview)").font(BC.text(13)).foregroundStyle(Tok.ink2).lineLimit(1)
                            Spacer(minLength: 8)
                            Text("sends again \(LimitsLogic.resetWords(p.date).replacingOccurrences(of: "back ", with: ""))").font(BC.text(12)).foregroundStyle(Tok.ink3)
                            Button { core.cancelHeld(p.workspaceId) } label: { Text("Stop waiting").font(BC.text(12, .medium)).foregroundStyle(Tok.ink) }.buttonStyle(.plain).bcPointer()
                        }
                    }
                }
                .padding(12).frame(maxWidth: .infinity, alignment: .leading)
                .background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(BC.field))
                .padding(.horizontal, 16).padding(.bottom, 8)
            }
        }
        .onAppear { core.loadFailover() }
    }
}
