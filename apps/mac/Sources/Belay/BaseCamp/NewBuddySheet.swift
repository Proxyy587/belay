import SwiftUI

// New buddy: a small dialog over Base camp, opened by the plus at the top of the Buddies list. A live face at the top, a name under it, the
// fifteen characters to pick from, then Cancel and Create. Create makes the buddy and opens its chat. Ready-made roles stay in
// Settings, Data, Starting roles; reach starts at the careful default and is changed on the buddy's own page.

struct NewBuddySheet: View {
    @ObservedObject var nav: CampNav
    @ObservedObject var store = BuddyStore.shared
    @State private var face: BuddyID?
    @State private var name = ""
    @State private var job = ""
    @State private var typed = false
    @State private var hop = 0
    @FocusState private var focused: Bool
    @ObservedObject private var core = CoreLink.shared

    private var chosen: BuddyID { face ?? store.nextCharacter }
    private var valid: Bool { !name.trimmingCharacters(in: .whitespaces).isEmpty }
    private func close() { withAnimation(Tok.open) { nav.newBuddy = false } }

    var body: some View {
        ZStack {
            Color.black.opacity(0.55).ignoresSafeArea().onTapGesture { close() }
            VStack(spacing: 0) {
                HStack {
                    Text("New Crew buddy").font(BC.text(15, .semibold)).foregroundStyle(Tok.ink)
                    Spacer()
                    BCIconButton(symbol: "xmark", label: "Close  esc", size: 28, round: true) { close() }
                }
                .padding(.horizontal, 18).padding(.top, 14)
                VStack(spacing: 10) {
                    BuddyView(id: chosen, mood: .idle, size: 84, hop: hop).padding(.top, 14)
                    TextField("Name", text: Binding(get: { name }, set: { name = $0; typed = true }))
                        .textFieldStyle(.plain).font(BC.text(17, .medium)).foregroundStyle(Tok.ink).multilineTextAlignment(.center)
                        .focused($focused).onSubmit(create).frame(height: 32)
                    TextField("What it does (optional)", text: $job)
                        .textFieldStyle(.plain).font(BC.text(13)).foregroundStyle(Tok.ink2).multilineTextAlignment(.center)
                        .onSubmit(create).frame(height: 22)
                    faces.padding(.top, 8)
                    templateRow
                    if let n = store.notice { Text(n).font(BC.text(12)).foregroundStyle(Tok.warning).multilineTextAlignment(.center) }
                }
                .padding(.horizontal, 22).padding(.bottom, 18)
                HStack(spacing: 8) {
                    Spacer()
                    Button(action: close) {
                        Text("Cancel").font(BC.text(13, .medium)).foregroundStyle(Tok.ink).padding(.horizontal, 16).frame(height: 32).background(Capsule().fill(BC.hover))
                    }.buttonStyle(.plain)
                    Button(action: create) {
                        Text("Create").font(BC.text(13, .medium)).foregroundStyle(valid ? BC.frame : Tok.ink3).padding(.horizontal, 18).frame(height: 32)
                            .background(Capsule().fill(valid ? Tok.ink : BC.hover))
                    }.buttonStyle(.plain).disabled(!valid).keyboardShortcut(.defaultAction)
                }
                .padding(.horizontal, 14).padding(.vertical, 12)
            }
            .frame(width: 440)
            .background(RoundedRectangle(cornerRadius: 18, style: .continuous).fill(BC.sidebar))
            .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).strokeBorder(BC.line, lineWidth: 1))
            .shadow(color: .black.opacity(0.5), radius: 40, y: 12)
            Button("") { close() }.keyboardShortcut(.cancelAction).opacity(0).allowsHitTesting(false)
        }
        .onAppear { name = store.suggestedName(for: chosen); focused = true; store.notice = nil; core.request("buddy.template.list") }
        .onChange(of: face) { _, _ in if !typed { name = store.suggestedName(for: chosen) }; hop += 1 }
        .accessibilityElement(children: .contain).accessibilityLabel("New Crew buddy")
    }

    /// Five to a row, centred: every character, whatever the number of buddies (a repeat gets a new name).
    private var faces: some View {
        let ids = BuddyID.allCases
        return VStack(spacing: 6) {
            ForEach(0..<(ids.count + 4) / 5, id: \.self) { row in
                HStack(spacing: 8) {
                    ForEach(ids[(row * 5)..<min(ids.count, row * 5 + 5)]) { c in
                        Button { withAnimation(Tok.hover) { face = c } } label: {
                            BuddyView(id: c, size: 32).frame(width: 52, height: 52)
                                .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(chosen == c ? BC.selected : .clear))
                                .contentShape(Rectangle())
                        }.buttonStyle(.plain).accessibilityLabel(c.rawValue).accessibilityAddTraits(chosen == c ? .isSelected : [])
                    }
                }
            }
        }
    }

    /// Ready-made roles: one tap makes a buddy that already has its job description.
    @ViewBuilder private var templateRow: some View {
        if !core.roleTemplates.isEmpty {
            VStack(spacing: 6) {
                Text("Or start from a role").font(BC.text(12)).foregroundStyle(Tok.ink3)
                HStack(spacing: 6) {
                    ForEach(core.roleTemplates.prefix(4)) { t in
                        Button { nav.buddySnapshot = Set(store.buddies.map(\.id)); core.request("buddy.template.use", ["id": t.id]); close() } label: {
                            Text(t.name).font(BC.text(12, .medium)).foregroundStyle(Tok.ink).padding(.horizontal, 10).frame(height: 26).background(Capsule().fill(BC.hover))
                        }.buttonStyle(.plain).accessibilityLabel("Start from the \(t.name) role: \(t.job)")
                    }
                }
            }.padding(.top, 6)
        }
    }

    private func create() {
        guard valid else { return }
        nav.buddySnapshot = Set(store.buddies.map(\.id))
        store.create(name: name, job: job, character: chosen, reach: ["observe"])
        close()
    }
}
