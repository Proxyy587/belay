import SwiftUI

// A room: several buddies in one thread. Your words are a quiet bubble on the right; each buddy's reply is plain text under its name;
// a handoff is its own row ("sprout handed this to beepo"), so you always see who gave work to whom. Approval cards from any member
// appear here, in the room, and only your answer settles them. belayd routes everything; this view only shows and sends.

struct RoomScreen: View {
    @ObservedObject var store: BuddyStore
    @ObservedObject var extras = CampExtras.shared
    let id: String
    @ObservedObject private var prefs = AgentPrefs.shared
    @State private var draft = ""
    @State private var adding = false
    @State private var confirmRemove = false
    @FocusState private var focused: Bool

    var body: some View {
        if let room = extras.rooms.first(where: { $0.id == id }) {
            VStack(spacing: 0) {
                header(room)
                members(room)
                thread(room)
                composer(room)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .onAppear { extras.loadRoom(id) }
            .accessibilityElement(children: .contain)
            .accessibilityLabel("Crew room: \(room.name)")
        } else {
            Text("This Crew room is gone").font(BC.text(13)).foregroundStyle(Tok.ink3).frame(maxWidth: .infinity, maxHeight: .infinity)
        }
    }

    private func name(_ b: String) -> String { store.buddy(b)?.name ?? b }

    private func header(_ room: RoomDTO) -> some View {
        HStack(spacing: 8) {
            Image(systemName: "bubble.left.and.bubble.right").font(.system(size: 12)).foregroundStyle(Tok.ink2)
            Text(room.name).font(BC.text(13, .medium)).foregroundStyle(Tok.ink).lineLimit(1)
            Text("\(room.members.count) \(room.members.count == 1 ? "Crew buddy" : "Crew buddies")").font(BC.text(12)).foregroundStyle(Tok.ink3)
            Spacer(minLength: 8)
            if confirmRemove {
                Button { withAnimation(Tok.open) { extras.removeRoom(room.id) } } label: {
                    Text("Delete Crew room?").font(BC.text(12, .medium)).foregroundStyle(Tok.notch).padding(.horizontal, 12).frame(height: 26).background(Capsule().fill(Tok.danger))
                }.buttonStyle(.plain).bcPointer()
            } else {
                BCIconButton(symbol: "trash", label: "Delete this Crew room") { withAnimation(Tok.hover) { confirmRemove = true } }
            }
        }
        .padding(.leading, 16).padding(.trailing, 10).frame(height: 44)
    }

    /// The members as chips. A chip's menu mutes (it hears nothing and is given no handoffs) or removes it.
    private func members(_ room: RoomDTO) -> some View {
        FlowLayout(spacing: 6) {
            ForEach(room.members, id: \.buddy) { m in
                HStack(spacing: 6) {
                    BuddyView(id: store.sprite(of: m.buddy), mood: m.muted ? .sleep : .idle, size: 16)
                    Text(name(m.buddy)).font(BC.text(12, .medium)).foregroundStyle(m.muted ? Tok.ink3 : Tok.ink)
                    if m.muted { Text("muted").font(BC.text(11)).foregroundStyle(Tok.ink3) }
                    BCIconButton(symbol: m.muted ? "speaker.slash" : "speaker.wave.1", label: m.muted ? "Unmute \(name(m.buddy))" : "Mute \(name(m.buddy))", size: 22) { extras.mute(room.id, m.buddy, !m.muted) }
                    BCIconButton(symbol: "xmark", label: "Remove \(name(m.buddy)) from the Crew room", size: 22) { extras.removeMember(room.id, m.buddy) }
                }
                .padding(.leading, 8).padding(.trailing, 2).frame(height: 28)
                .background(Capsule().fill(BC.hover))
            }
            let rest = store.buddies.filter { b in !room.members.contains { $0.buddy == b.id } }
            if !rest.isEmpty {
                Button { withAnimation(Tok.hover) { adding.toggle() } } label: {
                    Label("Add", systemImage: adding ? "minus" : "plus").font(BC.text(12)).foregroundStyle(Tok.ink2).padding(.horizontal, 10).frame(height: 28)
                        .background(Capsule().fill(BC.hover))
                }.buttonStyle(.plain).bcPointer().accessibilityLabel("Add a Crew buddy to the Crew room")
                if adding {
                    ForEach(rest) { b in
                        Button { extras.addMember(room.id, b.id); adding = false } label: {
                            HStack(spacing: 6) { BuddyView(id: b.sprite, size: 16); Text(b.name).font(BC.text(12)).foregroundStyle(Tok.ink) }
                                .padding(.horizontal, 10).frame(height: 28).background(Capsule().strokeBorder(BC.line, lineWidth: 1))
                        }.buttonStyle(.plain).bcPointer()
                    }
                }
            }
        }
        .padding(.horizontal, 16).padding(.bottom, 8)
    }

    private func thread(_ room: RoomDTO) -> some View {
        let log = extras.logs[room.id] ?? []
        let live = extras.live[room.id] ?? [:]
        return ScrollView(.vertical, showsIndicators: false) {
            VStack(alignment: .leading, spacing: 20) {
                if log.isEmpty && live.isEmpty {
                    VStack(spacing: 8) {
                        Text("Nothing yet").font(BC.text(14, .medium)).foregroundStyle(Tok.ink2)
                        Text("Write to the Crew room and \(name(room.members.first(where: { !$0.muted })?.buddy ?? "the first Crew buddy")) answers. Use @name for one Crew buddy, or @all for everyone.")
                            .font(BC.text(13)).foregroundStyle(Tok.ink3).multilineTextAlignment(.center)
                    }.frame(maxWidth: .infinity).padding(.top, 48)
                }
                ForEach(log) { m in row(m) }
                ForEach(live.keys.sorted(), id: \.self) { b in liveBlock(room, b, live[b]!) }
            }
            .frame(maxWidth: 720, alignment: .leading).padding(.horizontal, 20).padding(.vertical, 12)
            .frame(maxWidth: .infinity, alignment: .center)
        }
        .defaultScrollAnchor(.bottom).frame(maxHeight: .infinity)
    }

    @ViewBuilder private func row(_ m: RoomMessageDTO) -> some View {
        switch m.kind {
        case "you":
            VStack(alignment: .trailing, spacing: 4) {
                Text(m.text).font(BC.text(15)).foregroundStyle(Tok.ink).textSelection(.enabled).lineSpacing(4)
                    .padding(.horizontal, 14).padding(.vertical, 9)
                    .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(BC.field))
                // Why this buddy answered, when you named nobody: Belay chose, and says how.
                if let r = m.route, RouteLogic.shows(by: r.by) {
                    HStack(spacing: 5) {
                        Image(systemName: "arrow.turn.down.right").font(.system(size: 9, weight: .medium))
                        Text("\(name(r.buddy)) · \(RouteLogic.chip(by: r.by, reason: r.reason))").lineLimit(1)
                    }
                    .font(BC.text(11)).foregroundStyle(Tok.ink3).padding(.trailing, 4)
                    .help(r.reason)
                    .accessibilityElement(children: .combine)
                    .accessibilityLabel("Sent to \(name(r.buddy)). \(RouteLogic.chip(by: r.by, reason: r.reason))")
                }
            }
            .frame(maxWidth: .infinity, alignment: .trailing)
        case "handoff":
            if let h = m.handoff {
                VStack(alignment: .leading, spacing: 4) {
                    HStack(spacing: 6) {
                        Image(systemName: "arrow.turn.down.right").font(.system(size: 11)).foregroundStyle(Tok.ink3)
                        Text("\(name(h.from)) handed work to \(name(h.to))").font(BC.text(12, .medium)).foregroundStyle(Tok.ink2)
                        Text("\(h.hop) of 3").font(BC.text(11)).foregroundStyle(Tok.ink3)
                    }
                    Text(h.task).font(BC.text(13)).foregroundStyle(Tok.ink2).lineLimit(6).textSelection(.enabled)
                }
                .padding(10).frame(maxWidth: 560, alignment: .leading)
                .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(BC.card))
                .accessibilityElement(children: .combine)
                .accessibilityLabel("\(name(h.from)) handed work to \(name(h.to)): \(h.task)")
            }
        case "system":
            Text(m.text).font(BC.text(12)).foregroundStyle(Tok.warning).frame(maxWidth: .infinity, alignment: .leading)
        default:
            VStack(alignment: .leading, spacing: 8) {
                who(m.from)
                MessageText(text: m.text)
            }
        }
    }

    private func who(_ b: String) -> some View {
        HStack(spacing: 8) {
            BuddyView(id: store.sprite(of: b), size: 20)
            Text(name(b)).font(BC.text(13, .medium)).foregroundStyle(Tok.ink)
        }
    }

    private func liveBlock(_ room: RoomDTO, _ b: String, _ l: RoomLive) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            who(b)
            if !l.text.isEmpty { MessageText(text: l.text) }
            ForEach(l.steps, id: \.id) { s in
                HStack(spacing: 9) {
                    Image(systemName: bcStepSymbol(s.label)).font(.system(size: 12)).foregroundStyle(s.status == "failed" ? Tok.danger : Tok.ink3).frame(width: 16)
                    Text(bcSentence(s.label)).font(BC.text(13)).foregroundStyle(s.status == "failed" ? Tok.danger : Tok.ink2).lineLimit(1).truncationMode(.middle)
                    if s.status == "running" { Circle().fill(Tok.live).frame(width: 5, height: 5) }
                }
            }
            if let a = l.approval {
                RoomApprovalCard(buddy: name(b), approval: a) { opt in extras.answer(room.id, buddy: b, approval: a.id, option: opt) }
            } else if l.text.isEmpty && l.steps.isEmpty {
                ThinkingRow(label: "Working")
            }
        }
    }

    private func composer(_ room: RoomDTO) -> some View {
        let empty = draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        let working = !(extras.live[room.id] ?? [:]).isEmpty
        let pick = prefs.resolved(thread: room.id)
        return VStack(alignment: .leading, spacing: 6) {
            VStack(alignment: .leading, spacing: 8) {
                TextField("Write to \(room.name)…  @name or @all", text: $draft, axis: .vertical)
                    .textFieldStyle(.plain).bcTextCursor().font(BC.text(14)).foregroundStyle(Tok.ink).lineLimit(1...8).focused($focused)
                    .onSubmit { send(room, pick) }
                    .accessibilityLabel("Message to the Crew room")
                HStack(spacing: 8) {
                    Spacer(minLength: 0)
                    AgentPickerBar(thread: room.id)
                    BCSendButton(enabled: !empty && pick != nil, stop: working, label: "Send") { if working { extras.stopRoom(room.id) } else { send(room, pick) } }
                }
            }
            .padding(.horizontal, 14).padding(.top, 12).padding(.bottom, 8)
            .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(BC.card))
            .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(BC.line, lineWidth: 1))
            if let n = extras.roomNotice { Text(n).font(BC.text(12)).foregroundStyle(Tok.warning).lineLimit(2).padding(.horizontal, 8) }
        }
        .frame(maxWidth: 740).frame(maxWidth: .infinity).padding(.horizontal, 20).padding(.bottom, 14).padding(.top, 6)
    }

    private func send(_ room: RoomDTO, _ pick: AgentPick?) {
        guard let pick, pick.canChat, !draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return }
        extras.say(room.id, text: draft, pick: pick)
        draft = ""
    }
}

/// The same lettered card as everywhere else, shown inside the room and saying which buddy asks.
struct RoomApprovalCard: View {
    let buddy: String
    let approval: AgentApproval
    let answer: (String) -> Void
    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 6) {
                Image(systemName: "hand.raised").font(.system(size: 11)).foregroundStyle(Tok.warning)
                Text("\(buddy) needs your approval").font(BC.text(12, .medium)).foregroundStyle(Tok.warning)
            }.padding(.horizontal, 4)
            VStack(alignment: .leading, spacing: 3) {
                Text(bcSentence(approval.title)).font(BC.text(14, .semibold)).foregroundStyle(Tok.ink).fixedSize(horizontal: false, vertical: true).textSelection(.enabled)
                if let d = approval.detail { Text(d).font(BC.text(12)).foregroundStyle(Tok.ink2).fixedSize(horizontal: false, vertical: true).lineLimit(4) }
            }.padding(.horizontal, 4)
            VStack(spacing: 4) {
                ForEach(Array(approval.options.enumerated()), id: \.element.id) { i, o in
                    Button { answer(o.id) } label: {
                        HStack(spacing: 10) {
                            Text(String(UnicodeScalar(65 + i)!)).font(BC.text(12, .medium)).foregroundStyle(Tok.ink2).frame(width: 24, height: 24)
                                .background(RoundedRectangle(cornerRadius: 7, style: .continuous).fill(BC.field))
                            Text(o.label).font(BC.text(14)).foregroundStyle(Tok.ink)
                            Spacer(minLength: 0)
                        }
                        .padding(.horizontal, 8).frame(height: 38)
                        .background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(i == 0 ? BC.field : .clear)).contentShape(Rectangle())
                    }.buttonStyle(.plain).bcPointer().accessibilityLabel(o.label)
                }
            }
        }
        .padding(10).background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(BC.card)).frame(maxWidth: 560, alignment: .leading)
    }
}

/// The sidebar's list of rooms, with a small form to make one.
struct RoomsList: View {
    @ObservedObject var store: BuddyStore
    @ObservedObject var extras = CampExtras.shared
    @ObservedObject var nav: CampNav
    @State private var making = false
    @State private var name = ""
    @State private var chosen: Set<String> = []

    var body: some View {
        VStack(alignment: .leading, spacing: 1) {
            HStack(spacing: 6) {
                Text("Crew rooms").font(BC.text(12, .medium)).foregroundStyle(Tok.ink2)
                Spacer(minLength: 0)
                BCIconButton(symbol: making ? "minus" : "plus", label: making ? "Cancel" : "New Crew room", size: 24) { withAnimation(Tok.open) { making.toggle() } }
            }.padding(.horizontal, 8).padding(.bottom, 3)
            if making { form }
            if extras.rooms.isEmpty && !making {
                Text("No Crew rooms. A Crew room puts several Crew buddies in one thread so they can work together.").font(BC.text(12)).foregroundStyle(Tok.ink3).padding(.horizontal, 10).fixedSize(horizontal: false, vertical: true)
            }
            ForEach(extras.rooms) { r in
                let on = nav.current == .room(r.id)
                Button { withAnimation(Tok.hover) { nav.open(.room(r.id)) } } label: {
                    HStack(spacing: 8) {
                        HStack(spacing: -6) { ForEach(r.members.prefix(3), id: \.buddy) { m in BuddyView(id: store.sprite(of: m.buddy), size: 18) } }
                        Text(r.name).font(BC.text(13)).foregroundStyle(on ? Tok.ink : Tok.ink.opacity(0.82)).lineLimit(1)
                        Spacer(minLength: 0)
                    }
                    .padding(.horizontal, 8).frame(height: BC.rowHeight)
                    .background(RoundedRectangle(cornerRadius: BC.rRow, style: .continuous).fill(on ? BC.selected : .clear)).contentShape(Rectangle())
                }.buttonStyle(.plain).bcPointer().accessibilityLabel("Crew room \(r.name)").accessibilityAddTraits(on ? .isSelected : [])
            }
        }
    }

    private var form: some View {
        VStack(alignment: .leading, spacing: 8) {
            TextField("Crew room name", text: $name).textFieldStyle(.plain).bcTextCursor().font(BC.text(13)).foregroundStyle(Tok.ink)
                .padding(.horizontal, 10).frame(height: 30).background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.hover))
            FlowLayout(spacing: 6) {
                ForEach(store.buddies) { b in
                    let on = chosen.contains(b.id)
                    Button { if on { chosen.remove(b.id) } else { chosen.insert(b.id) } } label: {
                        HStack(spacing: 5) { BuddyView(id: b.sprite, size: 14); Text(b.name).font(BC.text(12)).foregroundStyle(on ? Tok.ink : Tok.ink2) }
                            .padding(.horizontal, 8).frame(height: 26).background(Capsule().fill(on ? BC.selected : BC.hover))
                    }.buttonStyle(.plain).bcPointer().accessibilityAddTraits(on ? .isSelected : [])
                }
            }
            Button {
                let members = store.buddies.map(\.id).filter { chosen.contains($0) }
                extras.createRoom(name: name.trimmingCharacters(in: .whitespaces), members: members)
                name = ""; chosen = []; making = false
            } label: {
                Text("Create Crew room").font(BC.text(12, .medium)).foregroundStyle(Tok.ink).padding(.horizontal, 12).frame(height: 28).background(Capsule().fill(BC.field))
            }.buttonStyle(.plain).bcPointer().disabled(name.trimmingCharacters(in: .whitespaces).isEmpty || chosen.isEmpty)
            if let n = extras.roomNotice { Text(n).font(BC.text(12)).foregroundStyle(Tok.warning) }
        }
        .padding(8).background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(BC.card)).padding(.horizontal, 4)
    }
}
