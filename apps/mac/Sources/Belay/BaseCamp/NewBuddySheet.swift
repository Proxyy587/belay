import SwiftUI

// New buddy: a sheet over Base camp, opened by the plus beside "Buddies" in the list. Pick a starting role (or none), a character, a name and what
// it is for; Create makes the buddy and opens its chat. A role only fills the name and job: it carries no tools, connectors or reach, and the
// new buddy starts as careful as any other (Settings, Data, Starting roles).

struct NewBuddySheet: View {
    @ObservedObject var nav: CampNav
    @ObservedObject var store = BuddyStore.shared
    @ObservedObject private var core = CoreLink.shared

    private func close() { withAnimation(Tok.open) { nav.newBuddy = false } }

    var body: some View {
        ZStack {
            Color.black.opacity(0.55).ignoresSafeArea().onTapGesture { close() }
            VStack(alignment: .leading, spacing: 16) {
                HStack {
                    Text("New buddy").font(BC.text(24, .semibold)).foregroundStyle(Tok.ink)
                    Spacer()
                    BCIconButton(symbol: "xmark", label: "Close  esc", size: 30, round: true) { close() }
                }
                if !core.roleTemplates.isEmpty {
                    VStack(alignment: .leading, spacing: 8) {
                        Text("Start from a role").font(BC.text(13, .medium)).foregroundStyle(Tok.ink3)
                        FlowLayout(spacing: 8) {
                            ForEach(core.roleTemplates) { t in
                                Button { core.packNotice = nil; core.request("buddy.template.use", ["id": t.id]); nav.buddySnapshot = Set(store.buddies.map(\.id)); close() } label: {
                                    Text(t.name).font(BC.text(13, .medium)).foregroundStyle(Tok.ink).padding(.horizontal, 14).frame(height: 30).background(Capsule().fill(BC.card))
                                }.buttonStyle(.plain).help(t.blurb).accessibilityLabel("Add \(t.name)")
                            }
                        }
                    }
                }
                Text("Or make your own").font(BC.text(13, .medium)).foregroundStyle(Tok.ink3)
                NewBuddyForm(store: store, close: close, showsHeader: false, beforeCreate: { nav.buddySnapshot = Set(store.buddies.map(\.id)) })
            }
            .padding(28)
            .frame(maxWidth: 640)
            .background(RoundedRectangle(cornerRadius: 22, style: .continuous).fill(BC.sidebar))
            .overlay(RoundedRectangle(cornerRadius: 22, style: .continuous).strokeBorder(BC.line, lineWidth: 1))
            .shadow(color: .black.opacity(0.5), radius: 40, y: 12)
            .padding(32)
            Button("") { close() }.keyboardShortcut(.cancelAction).opacity(0).allowsHitTesting(false)
        }
        .onAppear { core.request("buddy.template.list") }
        .accessibilityElement(children: .contain).accessibilityLabel("New buddy")
    }
}
