import SwiftUI

// Settings → Notifications. Belay interrupts for four reasons only (needs approval, has a question, finished with something to show,
// a routine failed). Everything here is stored and enforced by the core; this page only edits it.
struct NotificationsPage: View {
    @ObservedObject private var core = CoreLink.shared
    @ObservedObject private var buddies = BuddyStore.shared
    @State private var tellText = ""
    @State private var neverText = ""

    private var s: NotifySettingsDTO { core.notifySettings }
    private func edit(_ change: (inout NotifySettingsDTO) -> Void) { var n = core.notifySettings; change(&n); core.notifySave(n) }
    private let times = NotifyWords.times.map { (value: $0, title: $0) }

    var body: some View {
        SPage(title: "Notifications", subtitle: "Belay speaks up when an agent needs you, asks a question, finishes with something to show, or a routine fails. Nothing else.") {
            SGroup(title: "Quiet hours", footer: "Quiet hours hold every notice. Anything still waiting stays in Belay. Topics you asked to be told about still come through.") {
                SToggle(title: "Quiet hours", detail: "No banners between these times.", isOn: Binding(get: { s.quietEnabled }, set: { v in edit { $0.quietEnabled = v } }))
                if s.quietEnabled {
                    SChoice(title: "From", selection: Binding(get: { s.quietRange.start }, set: { v in edit { $0.quietRange.start = v } }), options: times, width: 120)
                    SChoice(title: "Until", selection: Binding(get: { s.quietRange.end }, set: { v in edit { $0.quietRange.end = v } }), options: times, width: 120)
                    ForEach(0..<7, id: \.self) { d in
                        SChoice(title: NotifyWords.days[d], selection: dayBinding(d),
                                options: [(value: QuietDayLogic.Mode.same, title: "Same hours"), (value: .custom, title: "Its own hours"), (value: .off, title: "No quiet hours")], width: 160)
                        if QuietDayLogic.mode(s, day: d) == .custom {
                            SChoice(title: "\(NotifyWords.days[d]) from", selection: Binding(get: { QuietDayLogic.range(s, day: d).start }, set: { v in setDay(d) { $0.start = v } }), options: times, width: 120)
                            SChoice(title: "\(NotifyWords.days[d]) until", selection: Binding(get: { QuietDayLogic.range(s, day: d).end }, set: { v in setDay(d) { $0.end = v } }), options: times, width: 120)
                        }
                    }
                }
            }
            SGroup(title: "When you are looking", footer: "Silent while Belay is in front on the workspace that asked. A notice for another workspace still comes.") {
                SToggle(title: "Stay quiet when I am already there", isOn: Binding(get: { s.silenceWhenFocused }, set: { v in edit { $0.silenceWhenFocused = v } }))
            }
            if core.state != .ready {
                Text("Belay's engine isn't running, so changes here can't be saved yet. It starts with the app; see Settings, Agents.")
                    .font(BC.text(12)).foregroundStyle(Tok.warning).fixedSize(horizontal: false, vertical: true)
            }
            SGroup(title: "Crew buddies", footer: "A muted Crew buddy never interrupts. Its work still shows in Belay.") {
                if buddies.buddies.isEmpty {
                    Text("No Crew buddies yet. Add one and you can mute it here.").font(BC.text(12)).foregroundStyle(Tok.ink3)
                        .padding(.horizontal, 14).padding(.vertical, 14).frame(maxWidth: .infinity, alignment: .leading)
                }
                ForEach(buddies.buddies) { b in
                    SToggle(title: b.name, detail: b.job, isOn: Binding(get: { !s.mutedBuddies.contains(b.id) }, set: { on in
                        edit { if on { $0.mutedBuddies.removeAll { $0 == b.id } } else if !$0.mutedBuddies.contains(b.id) { $0.mutedBuddies.append(b.id) } }
                    }))
                }
            }
            listGroup(title: "Always tell me about", footer: "Words in a notice. A match comes through quiet hours and mutes.", prompt: "a word or phrase", items: s.tell, text: $tellText,
                      add: { core.notifyTell($0) }, remove: { w in edit { $0.tell.removeAll { $0 == w } } })
            listGroup(title: "Never tell me about", footer: "A match is never shown. This wins over the list above. \"Stop sending me these\" on a routine's notice also pauses that routine.", prompt: "a word or phrase", items: s.never, text: $neverText,
                      add: { core.notifyNever($0) }, remove: { w in edit { $0.never.removeAll { $0 == w } } })
            if !s.mutedRoutines.isEmpty {
                SGroup(title: "Routines you silenced", footer: "Turn a routine back on from Automations.") {
                    ForEach(s.mutedRoutines, id: \.self) { id in
                        SRow(title: core.automations.first { $0.id == id }?.name ?? id) {
                            Button { edit { $0.mutedRoutines.removeAll { $0 == id } } } label: { Text("Allow again").font(BC.text(12, .medium)).foregroundStyle(Tok.ink).padding(.horizontal, 12).frame(height: 28).background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.field)) }.buttonStyle(.plain).bcPointer()
                        }
                    }
                }
            }
        }
    }

    private func dayBinding(_ d: Int) -> Binding<QuietDayLogic.Mode> {
        Binding(get: { QuietDayLogic.mode(s, day: d) }, set: { v in edit { QuietDayLogic.set(v, day: d, in: &$0) } })
    }

    private func setDay(_ d: Int, _ change: (inout QuietRangeDTO) -> Void) {
        edit { var r = QuietDayLogic.range($0, day: d); change(&r); QuietDayLogic.setRange(r, day: d, in: &$0) }
    }

    private func listGroup(title: String, footer: String, prompt: String, items: [String], text: Binding<String>, add: @escaping (String) -> Void, remove: @escaping (String) -> Void) -> some View {
        SGroup(title: title, footer: footer) {
            if items.isEmpty {
                Text("Nothing yet.").font(BC.text(12)).foregroundStyle(Tok.ink3)
                    .padding(.horizontal, 14).padding(.vertical, 12).frame(maxWidth: .infinity, alignment: .leading)
            }
            ForEach(items, id: \.self) { w in
                SRow(title: w) {
                    Button { remove(w) } label: { Text("Remove").font(BC.text(12, .medium)).foregroundStyle(Tok.ink2).padding(.horizontal, 12).frame(height: 28) }.buttonStyle(.plain).bcPointer()
                        .accessibilityLabel("Remove \(w)")
                }
            }
            SRow(title: "Add") {
                HStack(spacing: 8) {
                    TextField(prompt, text: text).textFieldStyle(.plain).bcTextCursor().font(BC.text(13)).foregroundStyle(Tok.ink)
                        .padding(.horizontal, 10).frame(width: 200, height: 28).background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.field))
                        .onSubmit { commit(text, add) }
                    Button { commit(text, add) } label: { Text("Add").font(BC.text(12, .medium)).foregroundStyle(Tok.ink).padding(.horizontal, 12).frame(height: 28).background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.field)) }.buttonStyle(.plain).bcPointer()
                }
            }
        }
    }

    private func commit(_ text: Binding<String>, _ add: (String) -> Void) {
        let t = text.wrappedValue.trimmingCharacters(in: .whitespaces)
        guard !t.isEmpty else { return }
        add(t); text.wrappedValue = ""
    }
}
