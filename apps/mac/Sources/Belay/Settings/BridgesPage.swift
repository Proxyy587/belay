import SwiftUI

// Settings, Chat bridges (B-101, ADR 0044): answer an approval from your own Telegram or Discord bot. You bring the bot and its
// token; Belay only calls out (no port is opened), only the ids you list may answer, and a tap only chooses one of the buttons
// the card itself offered. Nothing is ever allowed without a tap. belayd keeps the token (a 0600 file) and decides; this page shows.

struct BridgesPage: View {
    @ObservedObject private var store = BridgesStore.shared
    @ObservedObject private var buddies = BuddyStore.shared
    @ObservedObject private var core = CoreLink.shared

    var body: some View {
        SPage(title: "Chat bridges", subtitle: "Get the same short notice in your own Telegram, Discord or Slack bot, with the card's buttons. Quiet hours, muted buddies and \"never tell me\" words apply first. Off until you add a bot.") {
            if core.state != .ready {
                Text("Belay's engine isn't running, so bridges can't be saved yet. It starts with the app.")
                    .font(BC.text(12)).foregroundStyle(Tok.warning).fixedSize(horizontal: false, vertical: true)
            }
            BridgeGroup(kind: "telegram", store: store)
            BridgeGroup(kind: "discord", store: store)
            BridgeGroup(kind: "slack", store: store)
            SGroup(title: "Crew buddies", footer: "Turn a buddy off and its cards never go to chat. They still show in Belay.") {
                if buddies.buddies.isEmpty {
                    Text("No Crew buddies yet.").font(BC.text(12)).foregroundStyle(Tok.ink3)
                        .padding(.horizontal, 14).padding(.vertical, 14).frame(maxWidth: .infinity, alignment: .leading)
                }
                ForEach(buddies.buddies) { b in
                    SToggle(title: b.name, detail: b.job, isOn: Binding(get: { !(store.state?.offBuddies.contains(b.id) ?? false) }, set: { store.setBuddy(b.id, off: !$0) }))
                }
            }
            SGroup(title: "Recent", footer: "What Belay sent, answered or refused. It never holds a token or the text of a card's detail.") {
                let log = Array((store.state?.log ?? []).suffix(12).reversed())
                if log.isEmpty {
                    Text("Nothing yet.").font(BC.text(12)).foregroundStyle(Tok.ink3)
                        .padding(.horizontal, 14).padding(.vertical, 14).frame(maxWidth: .infinity, alignment: .leading)
                }
                ForEach(log) { l in
                    SRow(title: BridgesLogic.logLine(l)) {
                        Text(Date(timeIntervalSince1970: l.at / 1000), style: .time).font(BC.text(12)).foregroundStyle(Tok.ink3)
                    }
                }
            }
        }
        .onAppear { store.reload() }
    }
}

private struct BridgeGroup: View {
    let kind: String
    @ObservedObject var store: BridgesStore
    @State private var token = ""
    @State private var allowText = ""
    @State private var loaded = false
    @State private var bad = false
    /// The ids are saved when you leave the field as well as on Return: a typed id that is never saved is a card that never arrives.
    @FocusState private var idsFocused: Bool

    private var row: BridgeRowDTO? { store.row(kind) }

    var body: some View {
        SGroup(title: BridgesLogic.title(kind), footer: BridgesLogic.idHint(kind) + (kind == "discord" ? " (UNVERIFIED against live Discord.)" : kind == "slack" ? " (UNVERIFIED against live Slack: only a fake server was run.)" : "")) {
            SToggle(title: "Send cards to \(BridgesLogic.title(kind))", detail: row.map(BridgesLogic.status), isOn: Binding(get: { row?.enabled ?? false }, set: { save(enabled: $0) }))
            if row?.hasToken == true {
                SButton(title: "Bot token", detail: "Saved on this Mac, hidden. Belay never shows it again.", label: "Remove token", destructive: true) { store.clearToken(kind) }
            } else {
                SRow(title: "Bot token", detail: kind == "telegram" ? "From @BotFather." : kind == "slack" ? "Your own Slack app's bot token, starting xoxb-." : "From the Discord developer portal.") {
                    HStack(spacing: 8) {
                        SecureField("Paste token", text: $token).textFieldStyle(.plain).bcTextCursor().font(BC.mono(12)).foregroundStyle(Tok.ink)
                            .padding(.horizontal, 10).frame(width: 200, height: 28).background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.hover))
                            .accessibilityLabel("\(BridgesLogic.title(kind)) bot token")
                        Button { save(enabled: true) } label: {
                            Text("Save").font(BC.text(12, .medium)).foregroundStyle(Tok.ink).padding(.horizontal, 12).frame(height: 28)
                                .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.field))
                        }.buttonStyle(.plain).bcPointer().disabled(token.trimmingCharacters(in: .whitespaces).count < 10).opacity(token.trimmingCharacters(in: .whitespaces).count < 10 ? 0.5 : 1)
                    }
                }
            }
            SRow(title: kind == "telegram" ? "Allowed chat ids" : kind == "slack" ? "Allowed member ids" : "Allowed user ids", detail: bad ? (kind == "slack" ? "Member ids like U012ABC, separated by commas, at most 10." : "Digits only, separated by commas, at most 10.") : "Only these may answer.") {
                TextField("12345678", text: $allowText).textFieldStyle(.plain).bcTextCursor().font(BC.mono(12)).foregroundStyle(bad ? Tok.danger : Tok.ink)
                    .padding(.horizontal, 10).frame(width: 200, height: 28).background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.hover))
                    .focused($idsFocused)
                    .onSubmit { save(enabled: row?.enabled ?? false) }
                    .onChange(of: idsFocused) { _, f in
                        guard !f else { return }
                        if let ids = BridgesLogic.parseAllow(allowText) { if ids != (row?.allow ?? []) { save(enabled: row?.enabled ?? false) } } else { bad = true }
                    }
                    .accessibilityLabel("Allowed ids")
            }
            SButton(title: "Send a test message", detail: "One line to each allowed id.", label: "Send test") { store.test(kind) }
        }
        .onAppear { sync() }
        .onChange(of: row) { sync() }
    }

    private func sync() { if !loaded, let r = row { allowText = r.allow.joined(separator: ", "); loaded = true } }

    private func save(enabled: Bool) {
        guard let ids = BridgesLogic.parseAllow(allowText) else { bad = true; return }
        bad = false
        let t = token.trimmingCharacters(in: .whitespaces)
        store.configure(kind: kind, enabled: enabled, token: t.isEmpty ? nil : t, allow: ids)
        token = ""
    }
}
