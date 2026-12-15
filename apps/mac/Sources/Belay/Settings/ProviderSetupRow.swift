import SwiftUI

// One provider on the setup screen (T-04F), used by Settings → Agents and the first-run welcome: a coloured dot, the name, the state and
// version, plan usage when the agent reported it, a Copy button for the exact install or sign-in command, and a Test button. The answer
// to Test sits under the row. belayd decides every state and sentence (`providers.setup`, `providers.test`); this only draws them.
// Belay never runs the copied command: the person pastes it into their own Terminal (ADR 0004, 0025).

struct ProviderSetupRow: View {
    let provider: ProviderSetupDTO
    var insight: EngineInsightDTO? = nil
    var test: ProviderTestDTO? = nil
    var testing = false
    var onTest: () -> Void
    /// Opens the agent's own page (models, modes, accounts). nil: the row has no page.
    var onOpen: (() -> Void)? = nil
    /// A hairline on the top edge, like Settings rows. The welcome card turns it off.
    var divider = true
    @State private var copied = false

    private var dotColor: Color {
        switch SetupLogic.dot(provider) {
        case .ready: BC.add
        case .attention: Tok.warning
        case .error: Tok.danger
        case .off: Tok.ink3.opacity(0.4)
        }
    }
    private var subline: String {
        var parts = [SetupLogic.stateWord(provider)]
        if let v = SetupLogic.version(provider) { parts.append(v) }
        if provider.state != "not-installed", let d = provider.detail, !d.isEmpty { parts.append(d) }
        return parts.joined(separator: " · ")
    }
    private var window: UsageWindowDTO? { insight?.usage.state == "ok" ? insight?.usage.windows.first : nil }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(alignment: .center, spacing: 12) {
                Circle().fill(dotColor).frame(width: 8, height: 8).accessibilityHidden(true)
                identity
                Spacer(minLength: 8)
                if let window {
                    Text(window.label).font(BC.text(12)).foregroundStyle(Tok.ink3)
                    BCMeter(percent: window.percent, width: 56)
                    Text(AgentsLogic.percent(window.percent)).font(BC.mono(12)).foregroundStyle(Tok.ink2).frame(width: 36, alignment: .trailing)
                }
                if let c = SetupLogic.command(provider) {
                    pill(copied ? "Copied" : "Copy command") {
                        NSPasteboard.general.clearContents(); NSPasteboard.general.setString(c, forType: .string)
                        copied = true
                        DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) { copied = false }
                    }
                    .help(c)
                }
                if SetupLogic.command(provider) == nil, let u = SetupLogic.page(provider) { pill("Open page") { NSWorkspace.shared.open(u) } }
                pill(testing ? "Checking…" : "Check", action: onTest).disabled(testing)
                if onOpen != nil { Image(systemName: "chevron.right").font(.system(size: 11, weight: .semibold)).foregroundStyle(Tok.ink3) }
            }
            if let c = SetupLogic.command(provider) {
                Text(c).font(BC.mono(11.5)).foregroundStyle(Tok.ink3).textSelection(.enabled)
                    .lineLimit(2).padding(.leading, 20)
            }
            if let test {
                Text(SetupLogic.testLine(test)).font(BC.text(12.5)).foregroundStyle(test.ok ? BC.add : Tok.warning)
                    .fixedSize(horizontal: false, vertical: true).padding(.leading, 20)
                    .accessibilityLabel("Check result: \(SetupLogic.testLine(test))")
            }
        }
        .padding(.horizontal, 16).padding(.vertical, 12).frame(minHeight: 56)
        .overlay(alignment: .top) { if divider { Rectangle().fill(BC.line).frame(height: 1) } }
    }

    @ViewBuilder private var identity: some View {
        let text = VStack(alignment: .leading, spacing: 2) {
            Text(provider.name).font(BC.text(14)).foregroundStyle(provider.state == "not-installed" ? Tok.ink2 : Tok.ink)
            Text(subline).font(BC.text(12.5)).foregroundStyle(Tok.ink3).fixedSize(horizontal: false, vertical: true)
        }
        if let onOpen {
            Button(action: onOpen) { text.frame(maxWidth: .infinity, alignment: .leading).contentShape(Rectangle()) }.buttonStyle(.plain).bcPointer()
        } else {
            text
        }
    }

    private func pill(_ title: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(title).font(BC.text(12, .medium)).foregroundStyle(Tok.ink).padding(.horizontal, 10).frame(height: 26)
                .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.field))
        }
        .buttonStyle(BCHoverButtonStyle(radius: 8))
    }
}
