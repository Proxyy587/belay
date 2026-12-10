import SwiftUI

// The two cards an agent can raise instead of asking for a password in chat (B-095): "needs a secret" and "needs you to sign in".
// A secret is typed here and goes straight into the Vault (belayd stores it; the agent only ever hears "stored as NAME"). Nothing typed is
// kept in this view after Save, logged, or sent anywhere but the engine's socket. A sign-in card opens the pane at the address and
// waits for you to press Done. The agent's own words (why) are shown as theirs, in quotes, never as Belay's.

struct SecretCardDTO: Decodable, Identifiable, Equatable {
    let id: String
    let workspaceId: String
    let kind: String
    let name: String?
    let why: String
    let url: String?
    let site: String?
    let replaces: Bool
}

struct SecretCardView: View {
    let card: SecretCardDTO
    @ObservedObject private var core = CoreLink.shared
    @State private var value = ""
    @State private var busy = false
    @State private var opened = false
    @FocusState private var focused: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 6) {
                Image(systemName: card.kind == "signin" ? "person.badge.key" : "lock").font(.system(size: 11)).foregroundStyle(Tok.warning)
                Text(card.kind == "signin" ? "Needs you to sign in" : "Asks for a secret").font(BC.text(12, .medium)).foregroundStyle(Tok.warning)
            }
            .padding(.horizontal, 4)
            VStack(alignment: .leading, spacing: 4) {
                Text(card.kind == "signin" ? "Sign in to \(SecretCardLogic.host(of: card.url))" : "Save \u{201C}\(card.name ?? "a secret")\u{201D}")
                    .font(BC.text(14, .semibold)).foregroundStyle(Tok.ink).fixedSize(horizontal: false, vertical: true)
                if !card.why.isEmpty {
                    Text("The agent says: \u{201C}\(card.why)\u{201D}").font(BC.text(12)).foregroundStyle(Tok.ink2).fixedSize(horizontal: false, vertical: true).textSelection(.enabled)
                }
                if card.kind == "signin", let u = card.url { Text(u).font(BC.mono(11)).foregroundStyle(Tok.ink3).lineLimit(2).textSelection(.enabled) }
            }
            .padding(.horizontal, 4)
            if card.kind == "secret" { secretBody } else { signInBody }
            if let why = core.secretRefusals[card.id] {
                Text(why).font(BC.text(12)).foregroundStyle(Tok.danger).padding(.horizontal, 4).fixedSize(horizontal: false, vertical: true)
            }
        }
        .padding(10)
        .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(BC.card))
        .frame(maxWidth: 560, alignment: .leading)
        .accessibilityElement(children: .contain)
        .onChange(of: core.secretRefusals[card.id]) { _, w in if w != nil { busy = false } }
    }

    private var secretBody: some View {
        VStack(alignment: .leading, spacing: 8) {
            SecureField("Paste or type the value", text: $value)
                .textFieldStyle(.plain).font(BC.mono(12)).foregroundStyle(Tok.ink).focused($focused)
                .padding(.horizontal, 10).frame(height: 32)
                .background(RoundedRectangle(cornerRadius: BC.rRow, style: .continuous).fill(BC.field))
                .disabled(busy).onSubmit(save)
                .accessibilityLabel("Secret value")
                .onAppear { focused = true }
            Text(SecretCardLogic.footnote(site: card.site, replaces: card.replaces)).font(BC.text(11)).foregroundStyle(Tok.ink3).fixedSize(horizontal: false, vertical: true)
            HStack(spacing: 6) {
                CardPill(title: busy ? "Saving" : "Save", enabled: SecretCardLogic.canSave(value) && !busy, action: save)
                CardPill(title: "Not now", enabled: !busy) { core.answerSecret(card.id, "cancel") }
            }
        }
        .padding(.horizontal, 4)
    }

    private var signInBody: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(SecretCardLogic.signInNote(SecretCardLogic.host(of: card.url))).font(BC.text(11)).foregroundStyle(Tok.ink3).fixedSize(horizontal: false, vertical: true)
            HStack(spacing: 6) {
                CardPill(title: opened ? "Open again" : "Open sign-in page", enabled: card.url != nil) {
                    opened = true
                    if let u = card.url { BrowserState.shared.open(card.workspaceId, u) }
                }
                CardPill(title: "Done", enabled: true) { core.answerSecret(card.id, "done") }
                CardPill(title: "Not now", enabled: true) { core.answerSecret(card.id, "cancel") }
            }
        }
        .padding(.horizontal, 4)
    }

    private func save() {
        guard SecretCardLogic.canSave(value), !busy else { return }
        busy = true
        let v = value
        value = ""
        core.answerSecret(card.id, "stored", value: v)
    }
}

/// A neutral pill, as in the browser banner: no accent colour.
private struct CardPill: View {
    let title: String
    let enabled: Bool
    let action: () -> Void
    @State private var hover = false
    var body: some View {
        Button(action: action) {
            Text(title).font(BC.text(12, .medium)).foregroundStyle(enabled ? Tok.ink : Tok.ink3)
                .padding(.horizontal, 14).frame(height: 28)
                .background(Capsule().fill(hover && enabled ? BC.selected : BC.hover))
                .contentShape(Capsule())
        }
        .buttonStyle(.plain).disabled(!enabled)
        .onHover { h in withAnimation(Tok.hover) { hover = h } }
        .accessibilityLabel(title)
    }
}
