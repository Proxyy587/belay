import SwiftUI

// The strip above the browser pane that says who holds it (B-094). While an agent acts: "Agent is driving" and Take control. After you
// take it: "You have control" and Hand back; the agent waits and carries on when you hand it back. It shows only when there is something
// to say, uses no repeating animation, and is read out to VoiceOver as a status.

struct PaneBanner: View {
    let workspace: String
    @ObservedObject private var state = PaneRegistry.shared

    private var status: PaneStatusDTO? { state.status[workspace] }
    private var mine: Bool { status?.control == "user" }
    private var driving: Bool { status?.driving == true && !mine }

    var body: some View {
        Group {
            if mine {
                row(dot: Tok.warning, title: "You have control", detail: "The agent waits until you hand it back.", button: "Hand back") { set("agent") }
            } else if driving {
                row(dot: Tok.live, title: "Agent is driving", detail: status?.action, button: "Take control") { set("user") }
            }
        }
        .animation(Tok.open, value: mine)
        .animation(Tok.open, value: driving)
    }

    private func set(_ mode: String) {
        // Show the change at once; belayd confirms with its own status.
        state.status[workspace] = PaneStatusDTO(workspaceId: workspace, driving: false, control: mode, action: nil)
        CoreLink.shared.paneControl(workspace, mode)
    }

    private func row(dot: Color, title: String, detail: String?, button: String, action: @escaping () -> Void) -> some View {
        HStack(spacing: 8) {
            Circle().fill(dot).frame(width: 7, height: 7)
            Text(title).font(BC.text(12, .medium)).foregroundStyle(Tok.ink)
            if let detail, !detail.isEmpty { Text(detail).font(BC.text(12)).foregroundStyle(Tok.ink3).lineLimit(1) }
            Spacer(minLength: 6)
            BannerButton(title: button, action: action)
        }
        .padding(.leading, 12).padding(.trailing, 6).frame(height: 36)
        .background(RoundedRectangle(cornerRadius: BC.rRow, style: .continuous).fill(BC.field))
        .padding(.horizontal, 10).padding(.bottom, 8)
        .transition(Tok.reduceMotion ? .opacity : .opacity.combined(with: .offset(y: -4)))
        .accessibilityElement(children: .combine)
        .accessibilityLabel("\(title). \(detail ?? "")")
        .accessibilityAddTraits(.updatesFrequently)
    }
}

/// A neutral pill: tonal fill that deepens on hover, ink text. Dusk has no accent buttons.
private struct BannerButton: View {
    let title: String
    let action: () -> Void
    @State private var hover = false
    var body: some View {
        Button(action: action) {
            Text(title).font(BC.text(12, .medium)).foregroundStyle(Tok.ink)
                .padding(.horizontal, 12).frame(height: 26)
                .background(Capsule().fill(hover ? BC.selected : BC.hover))
                .contentShape(Capsule())
        }
        .buttonStyle(.plain).bcPointer()
        .onHover { h in withAnimation(Tok.hover) { hover = h } }
        .accessibilityLabel(title)
    }
}
