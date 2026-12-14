import SwiftUI

// A buddy's profile, as dusk bot lays it out: a face, a name, three tabs, and cards. Beside a buddy's own conversation.

// MARK: - Profile

private enum ProfileTab: Hashable { case details, computer, advanced }
private enum AdvancedPage: Hashable { case memory }

/// The buddy's profile, as dusk bot lays it out: a big face, a name, three tabs, and cards.
struct BCProfile: View {
    @ObservedObject var store: BuddyStore
    let buddy: BuddyEntry
    var close: () -> Void
    @State private var tab = ProfileTab.details
    @State private var scheduling = false
    @State private var confirmRemove = false
    @State private var page: AdvancedPage?
    @State private var draftJob: String?
    @State private var showHistory = false
    @State private var draftModel: String?
    @State private var draftFolder: String?
    @ObservedObject private var core = CoreLink.shared
    @ObservedObject private var prefs = AgentPrefs.shared
    @ObservedObject private var voices = BuddyVoices.shared

    private var tasks: [TaskEntry] { store.tasks.filter { $0.buddy == buddy.id }.sorted { $0.state.urgency < $1.state.urgency } }
    private var routines: [RoutineEntry] { store.routines.filter { $0.buddy == buddy.id } }

    var body: some View {
        ScrollView(.vertical, showsIndicators: false) {
            VStack(spacing: Tok.s4) {
                BuddyView(id: buddy.sprite, mood: buddy.state.mood(detail: buddy.detail), size: 84)
                    .padding(.top, 28)
                VStack(spacing: 4) {
                    Text(buddy.name).font(BC.text(17, .semibold)).foregroundStyle(Tok.ink)
                    Text(buddy.job).font(BC.text(13)).foregroundStyle(Tok.ink2).multilineTextAlignment(.center).fixedSize(horizontal: false, vertical: true)
                }
                BCSegmented(items: [(.details, "Details"), (.computer, "Browser"), (.advanced, "Advanced")], selection: $tab)
                VStack(alignment: .leading, spacing: Tok.s3) {
                    switch tab {
                    case .details: details
                    case .computer: computer
                    case .advanced: advanced
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .padding(.horizontal, Tok.s4).padding(.bottom, Tok.s5)
        }
        .overlay(alignment: .topTrailing) { BCIconButton(symbol: "xmark", label: "Hide the side panel", size: 36, round: true, action: close).padding(10) }
        .frame(maxHeight: .infinity)
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Profile of \(buddy.name)")
    }

    private func card<C: View>(@ViewBuilder _ content: () -> C) -> some View {
        VStack(alignment: .leading, spacing: Tok.s3) { content() }
            .padding(Tok.s4).frame(maxWidth: .infinity, alignment: .leading)
            .background(RoundedRectangle(cornerRadius: BC.rCard, style: .continuous).fill(BC.card))
    }

    private func row(_ key: String, _ value: String) -> some View {
        HStack(alignment: .firstTextBaseline) {
            Text(key).font(BC.text(14)).foregroundStyle(Tok.ink2)
            Spacer(minLength: Tok.s3)
            Text(value).font(BC.text(14)).foregroundStyle(Tok.ink).multilineTextAlignment(.trailing)
        }
    }

    @ViewBuilder private var details: some View {
        jobCard
        contactCard
        approvalCard
        if !tasks.isEmpty { tasksTab }
        routinesTab
        modelCard
    }

    // MARK: job description and contact card (T-05)

    /// The buddy's job description in full. The core hands it to whichever agent answers, on every turn; Save sends it.
    @ViewBuilder private var jobCard: some View {
        let text = draftJob ?? buddy.description
        Text("Job description").font(BC.text(13)).foregroundStyle(Tok.ink2).padding(.leading, 4)
        card {
            // As tall as what is written, two lines when it is short or empty, about seven at most and then it scrolls (it was a fixed 110 pt slab).
            let lines = text.split(separator: "\n", omittingEmptySubsequences: false).reduce(0) { $0 + max(1, Int((Double($1.count) / 38).rounded(.up))) }
            TextEditor(text: Binding(get: { text }, set: { draftJob = $0 }))
                .font(BC.text(14)).foregroundStyle(Tok.ink).scrollContentBackground(.hidden)
                .frame(height: CGFloat(min(7, max(2, lines))) * 20 + 14)
                .overlay(alignment: .topLeading) {
                    if text.isEmpty { Text("What is \(buddy.name)'s job? One or two lines is enough.").font(BC.text(14)).foregroundStyle(Tok.ink3).padding(.top, 7).padding(.leading, 5).allowsHitTesting(false) }
                }
                .bcTextCursor()
                .accessibilityLabel("Job description of \(buddy.name)")
            if draftJob != nil && draftJob != buddy.description {
                HStack {
                    Text("\(text.count) of 4000").font(BC.text(12)).foregroundStyle(text.count > 4000 ? Tok.danger : Tok.ink3)
                    Spacer(minLength: Tok.s3)
                    Button { draftJob = nil } label: { Text("Revert").font(BC.text(13, .medium)).foregroundStyle(Tok.ink2) }.buttonStyle(.plain).bcPointer()
                    Button { core.updateBuddy(buddy.id, patch: ["description": text]); draftJob = nil } label: {
                        Text("Save").font(BC.text(13, .medium)).foregroundStyle(BC.frame).padding(.horizontal, 14).frame(height: 28).background(Capsule().fill(Tok.ink))
                    }.buttonStyle(.plain).bcPointer().disabled(text.count > 4000)
                }
            } else {
                Text("\(buddy.name) is told this at the start of every chat, whichever agent answers.").font(BC.text(12)).foregroundStyle(Tok.ink3).fixedSize(horizontal: false, vertical: true)
            }
            historyRows
        }
        .onAppear { core.loadDescriptionHistory(buddy.id) }
        .onChange(of: buddy.description) { _, _ in core.loadDescriptionHistory(buddy.id) }
    }

    /// Earlier versions of the job description (the core keeps the last 20), each restorable. Restoring keeps the text it replaces.
    @ViewBuilder private var historyRows: some View {
        let versions = core.descriptionHistory[buddy.id] ?? []
        if !versions.isEmpty {
            Button { withAnimation(Tok.hover) { showHistory.toggle() } } label: {
                HStack(spacing: 4) {
                    Image(systemName: "chevron.right").font(.system(size: 9, weight: .semibold)).rotationEffect(.degrees(showHistory ? 90 : 0))
                    Text("Earlier versions (\(versions.count))").font(BC.text(12, .medium))
                }.foregroundStyle(Tok.ink2)
            }.buttonStyle(.plain).bcPointer()
            if showHistory {
                ForEach(versions.prefix(20)) { v in
                    HStack(alignment: .top, spacing: Tok.s3) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(v.text).font(BC.text(13)).foregroundStyle(Tok.ink).lineLimit(3)
                            Text(AutoDates.parse(v.at)?.formatted(.dateTime.month(.abbreviated).day().hour().minute()) ?? v.at).font(BC.text(11)).foregroundStyle(Tok.ink3)
                        }
                        Spacer(minLength: Tok.s3)
                        Button { core.restoreDescription(buddy.id, at: v.at); draftJob = nil } label: { Text("Restore").font(BC.text(12, .medium)).foregroundStyle(Tok.ink) }
                            .buttonStyle(.plain).bcPointer().accessibilityLabel("Restore this version of \(buddy.name)'s job description")
                    }
                }
            }
        }
    }

    /// Which agent, model and folder this buddy uses. Empty means the app's choice and the buddy's own folder.
    @ViewBuilder private var contactCard: some View {
        let ready = (core.providerSetup.isEmpty ? core.engines.filter { $0.status.installed }.map { (value: $0.status.id, title: $0.status.name) }
                     : SetupLogic.pickable(core.providerSetup).map { (value: $0.id, title: $0.name) })
        Text("Works with").font(BC.text(13)).foregroundStyle(Tok.ink2).padding(.leading, 4)
        card {
            HStack {
                Text("Agent").font(BC.text(14)).foregroundStyle(Tok.ink)
                Spacer(minLength: Tok.s3)
                BCDropdown(options: [(value: "", title: "App's choice")] + ready, selection: Binding(get: { buddy.provider }, set: { core.updateBuddy(buddy.id, patch: ["provider": $0]) }), width: 200, placeholder: "App's choice")
            }
            ForEach(SetupLogic.unavailableLines(core.providerSetup), id: \.self) { l in
                Text(l).font(BC.text(12)).foregroundStyle(Tok.ink3).frame(maxWidth: .infinity, alignment: .trailing)
            }
            HStack {
                Text("Model").font(BC.text(14)).foregroundStyle(Tok.ink)
                Spacer(minLength: Tok.s3)
                TextField("Agent's default", text: Binding(get: { draftModel ?? buddy.model }, set: { draftModel = $0 }))
                    .textFieldStyle(.plain).bcTextCursor().font(BC.text(14)).foregroundStyle(Tok.ink).multilineTextAlignment(.trailing)
                    .onSubmit { if let m = draftModel { core.updateBuddy(buddy.id, patch: ["model": m]); draftModel = nil } }
            }
            HStack {
                Text("Folder").font(BC.text(14)).foregroundStyle(Tok.ink)
                Spacer(minLength: Tok.s3)
                TextField("Its own folder", text: Binding(get: { draftFolder ?? buddy.folder }, set: { draftFolder = $0 }))
                    .textFieldStyle(.plain).bcTextCursor().font(BC.text(14)).foregroundStyle(Tok.ink).multilineTextAlignment(.trailing)
                    .onSubmit { if let f = draftFolder { core.updateBuddy(buddy.id, patch: ["folder": f]); draftFolder = nil } }
            }
            Text("Press return to save a model or folder. A folder must be a full path that exists.").font(BC.text(12)).foregroundStyle(Tok.ink3)
        }
    }

    // MARK: approvals (T-07F)

    /// How much this buddy may do without asking: three steps with a sentence each. Full access shows a warning. The safety floor is listed
    /// under it, because it asks at every level; the core owns that list.
    @ViewBuilder private var approvalCard: some View {
        let level = ApprovalLevel.from(buddy.autonomy)
        Text("Approvals").font(BC.text(13)).foregroundStyle(Tok.ink2).padding(.leading, 4)
        card {
            ForEach(ApprovalLevel.allCases, id: \.self) { l in
                Button { if l != level { core.setAutonomy(buddy.id, l) } } label: {
                    HStack(alignment: .top, spacing: Tok.s3) {
                        Image(systemName: l == level ? "largecircle.fill.circle" : "circle").font(.system(size: 16)).foregroundStyle(l == level ? Tok.ink : Tok.ink3).padding(.top, 1)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(l.title).font(BC.text(14, .medium)).foregroundStyle(Tok.ink)
                            Text(l.sentence).font(BC.text(12)).foregroundStyle(Tok.ink2).fixedSize(horizontal: false, vertical: true)
                        }
                        Spacer(minLength: 0)
                    }
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain).bcPointer()
                .accessibilityElement(children: .combine)
                .accessibilityLabel("\(l.title). \(l.sentence)")
                .accessibilityAddTraits(l == level ? .isSelected : [])
            }
            if let w = level.warning {
                HStack(alignment: .top, spacing: 8) {
                    Image(systemName: "exclamationmark.triangle.fill").font(.system(size: 12)).foregroundStyle(Tok.warning).padding(.top, 2)
                    Text(w).font(BC.text(12)).foregroundStyle(Tok.ink).fixedSize(horizontal: false, vertical: true)
                }
                .padding(Tok.s3).frame(maxWidth: .infinity, alignment: .leading)
                .background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(Tok.warning.opacity(0.14)))
            }
            VStack(alignment: .leading, spacing: 4) {
                Text("Always asks, at every level").font(BC.text(12, .medium)).foregroundStyle(Tok.ink2)
                ForEach(core.floorLines) { l in
                    HStack(alignment: .firstTextBaseline, spacing: 6) {
                        Text("•").foregroundStyle(Tok.ink3)
                        Text(l.plain).font(BC.text(12)).foregroundStyle(Tok.ink2).fixedSize(horizontal: false, vertical: true)
                    }
                }
            }
            .accessibilityElement(children: .contain)
            .onAppear { if core.floorLines.isEmpty { core.loadFloor() } }
        }
    }

    // MARK: model and usage

    /// The agent this buddy's chat runs on, its model, and how much of the plan's windows are used (asked of the agent's own CLI).
    @ViewBuilder private var modelCard: some View {
        if let pick = prefs.resolved(thread: buddy.id), prefs.choice(pick.engine) != nil {
            card {
                HStack {
                    Text("Model").font(BC.text(14)).foregroundStyle(Tok.ink)
                    Spacer(minLength: Tok.s3)
                    ModelPill(thread: buddy.id, pick: pick)
                }
                if let u = core.insights[pick.engine]?.usage, u.state == "ok" {
                    ForEach(u.windows) { w in
                        VStack(alignment: .leading, spacing: 6) {
                            HStack(alignment: .firstTextBaseline) {
                                VStack(alignment: .leading, spacing: 1) {
                                    Text(w.label).font(BC.text(14)).foregroundStyle(Tok.ink)
                                    if let r = AgentsLogic.resets(w.resetsAt) { Text(r).font(BC.text(12)).foregroundStyle(Tok.ink2) }
                                }
                                Spacer(minLength: Tok.s3)
                                Text(AgentsLogic.percent(w.percent) + " used").font(BC.text(13)).foregroundStyle(Tok.ink2)
                            }
                            BCMeter(percent: w.percent, width: nil)
                        }
                        .accessibilityElement(children: .combine)
                    }
                } else if core.insightLoading.contains(pick.engine) {
                    Text("Asking the agent for its usage…").font(BC.text(12)).foregroundStyle(Tok.ink3)
                } else if let u = core.insights[pick.engine]?.usage, let note = u.note {
                    Text(note).font(BC.text(12)).foregroundStyle(Tok.ink3).fixedSize(horizontal: false, vertical: true)
                }
            }
            .onAppear { if core.insights[pick.engine] == nil { core.loadInsight(pick.engine) } }
        }
    }

    // MARK: computer

    @ViewBuilder private var computer: some View {
        HStack(spacing: 8) {
            BuddyView(id: buddy.sprite, mood: .idle, size: 20)
            Text("\(buddy.name)'s browser").font(BC.text(13, .medium)).foregroundStyle(Tok.ink2)
            Spacer(minLength: 0)
        }
        BrowserPane(workspace: buddy.id)
            .frame(height: 420)
            .background(RoundedRectangle(cornerRadius: BC.rCard, style: .continuous).fill(BC.card))
            .clipShape(RoundedRectangle(cornerRadius: BC.rCard, style: .continuous))
        Text("When \(buddy.name) opens a page for you it shows here. You can go back, forward or reload; Belay never types a sign-in for you.")
            .font(BC.text(12)).foregroundStyle(Tok.ink3).fixedSize(horizontal: false, vertical: true)
    }

    // MARK: advanced

    private func navRow(_ title: String, _ value: String, action: (() -> Void)?) -> some View {
        Button { action?() } label: {
            HStack {
                Text(title).font(BC.text(14)).foregroundStyle(Tok.ink)
                Spacer(minLength: Tok.s3)
                Text(value).font(BC.text(14)).foregroundStyle(Tok.ink2).lineLimit(3).multilineTextAlignment(.trailing).fixedSize(horizontal: false, vertical: true)
                if action != nil { Image(systemName: "chevron.right").font(.system(size: 11, weight: .semibold)).foregroundStyle(Tok.ink3) }
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain).bcPointer().disabled(action == nil)
    }

    @ViewBuilder private var advanced: some View {
        if page == .memory {
            Button { withAnimation(Tok.hover) { page = nil } } label: {
                HStack(spacing: 6) { Image(systemName: "chevron.left").font(.system(size: 11, weight: .semibold)); Text("Advanced").font(BC.text(13, .medium)) }
                    .foregroundStyle(Tok.ink2).contentShape(Rectangle())
            }.buttonStyle(.plain).bcPointer()
            NotesTab(buddy: buddy)
        } else {
            Text("This Crew buddy").font(BC.text(13)).foregroundStyle(Tok.ink2).padding(.leading, 4)
            card {
                navRow("Role", buddy.job, action: nil)
                navRow("What it remembers", "Notes", action: { withAnimation(Tok.hover) { page = .memory } })
                navRow("Can", Self.reach(buddy.tiers), action: nil)
                navRow("Made by", buddy.madeBy, action: nil)
                navRow("Status", BuddyLogic.statusText(buddy.state, detail: buddy.detail).replacingOccurrences(of: " · ", with: ", "), action: nil)
            }
            voiceCard
            removeBlock
        }
    }

    // MARK: voice

    /// How this buddy sounds when it reads aloud or talks in a call. Each buddy is given its own voice; change it here.
    @ViewBuilder private var voiceCard: some View {
        let mine = voices.voice(buddy.id)
        let options: [(value: String, title: String)] = voices.choices().map { c in
            let q = BuddyVoiceLogic.qualityLabel(c.quality)
            return (c.id, q.isEmpty ? c.name : "\(c.name), \(q)")
        }
        Text("Voice").font(BC.text(13)).foregroundStyle(Tok.ink2).padding(.leading, 4)
        card {
            HStack {
                Text("Sounds like").font(BC.text(14)).foregroundStyle(Tok.ink)
                Spacer(minLength: Tok.s3)
                BCDropdown(options: options, selection: Binding(get: { mine?.voice ?? "" }, set: { id in voices.set(buddy.id) { $0.voice = id } }), width: 200, placeholder: "System default")
            }
            HStack {
                Text("Speed").font(BC.text(14)).foregroundStyle(Tok.ink)
                Spacer(minLength: Tok.s3)
                BCSlider(value: Binding(get: { mine?.rate ?? AppSettings.shared.speechRate }, set: { r in voices.set(buddy.id) { $0.rate = r } }),
                         range: BuddyVoice.rateRange, step: 0.01, label: "Speech speed", format: { String(format: "%.0f%%", $0 / 0.5 * 100) })
            }
            Button { Speaker.shared.toggle("hear-\(buddy.id)", text: "Hi, I'm \(buddy.name). This is how I sound.", buddy: buddy.id) } label: {
                Text("Hear it").font(BC.text(14, .medium)).foregroundStyle(Tok.ink)
                    .frame(maxWidth: .infinity).frame(height: 36).background(Capsule().fill(BC.hover))
            }.buttonStyle(.plain).bcPointer().accessibilityLabel("Hear \(buddy.name)'s voice")
        }
    }

    @ViewBuilder private var removeBlock: some View {
        if buddy.id != "beepo" {
            if confirmRemove {
                Button { withAnimation(Tok.open) { store.remove(buddy.id) } } label: {
                    Text("Remove \(buddy.name)?").font(BC.text(14, .medium)).foregroundStyle(Tok.notch)
                        .frame(maxWidth: .infinity).frame(height: 40).background(Capsule().fill(Tok.danger))
                }.buttonStyle(.plain).bcPointer()
            } else {
                Button { withAnimation(Tok.hover) { confirmRemove = true } } label: {
                    Text("Remove Crew buddy").font(BC.text(14, .medium)).foregroundStyle(Tok.danger)
                        .frame(maxWidth: .infinity).frame(height: 40).background(Capsule().fill(BC.hover))
                }.buttonStyle(.plain).bcPointer().accessibilityLabel("Remove \(buddy.name)")
            }
            Text("Removing a Crew buddy also removes the tasks it is running and any Crew buddy it made.").font(BC.text(12)).foregroundStyle(Tok.ink3)
        }
    }

    @ViewBuilder private var tasksTab: some View {
        if tasks.isEmpty {
            Text("Nothing running. Switch the box to Task and tell \(buddy.name) what to do; it plans first and waits for your ok.")
                .font(BC.text(13)).foregroundStyle(Tok.ink3).fixedSize(horizontal: false, vertical: true)
        }
        ForEach(tasks) { t in
            card {
                Text(t.goal).font(BC.text(14, .medium)).foregroundStyle(Tok.ink).fixedSize(horizontal: false, vertical: true)
                Text(Self.line(t)).font(BC.text(13)).foregroundStyle(t.state.needsYou ? Tok.warning : Tok.ink2)
                if let note = t.note, t.state.needsYou || t.state == .blocked || t.state == .stopped || t.state == .failed {
                    Text(note).font(BC.text(13)).foregroundStyle(Tok.ink2).fixedSize(horizontal: false, vertical: true)
                }
                TaskActions(store: store, task: t, labeled: true)
            }
        }
    }

    @ViewBuilder private var routinesTab: some View {
        HStack {
            Text("Routines").font(BC.text(14)).foregroundStyle(Tok.ink2)
            Spacer(minLength: 0)
            BCIconButton(symbol: scheduling ? "minus" : "plus", label: scheduling ? "Close" : "Schedule something", size: 26, round: true) { withAnimation(Tok.open) { scheduling.toggle() } }
        }
        if scheduling { card { ScheduleForm(store: store, buddy: buddy.id) { withAnimation(Tok.open) { scheduling = false } } }.transition(.opacity) }
        if routines.isEmpty && !scheduling {
            Text("Nothing scheduled. Press + to run a goal every day, on weekdays or every hour. Each time it comes round, a task is made and waits for your ok.")
                .font(BC.text(13)).foregroundStyle(Tok.ink3).fixedSize(horizontal: false, vertical: true)
        }
        if !routines.isEmpty {
            TimelineView(.everyMinute) { ctx in
                card {
                    ForEach(routines) { r in
                        HStack(spacing: Tok.s3) {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(r.goal).font(BC.text(14)).foregroundStyle(r.paused ? Tok.ink3 : Tok.ink).lineLimit(2)
                                Text(r.paused ? "Paused" : "\(bcSentence(r.when)), \(BuddyLogic.until(r.next, now: ctx.date))").font(BC.text(13)).foregroundStyle(Tok.ink2)
                            }
                            Spacer(minLength: Tok.s2)
                            Toggle("", isOn: Binding(get: { !r.paused }, set: { on in store.setPaused(r.id, !on) }))
                                .toggleStyle(.switch).labelsHidden().tint(Tok.accent)
                                .accessibilityLabel(r.paused ? "Resume routine" : "Pause routine")
                        }
                        .contextMenu { Button("Remove routine") { withAnimation(Tok.open) { store.removeRoutine(r.id) } } }
                    }
                }
            }
        }
    }

    private static func line(_ t: TaskEntry) -> String {
        var parts = [bcSentence(t.state.label)]
        if let s = t.current { parts.append(s.label) }
        if let p = BuddyLogic.progress(done: t.done, total: t.steps.count), t.state != .done { parts.append(p) }
        if let m = t.maxMoney { parts.append("\(BuddyLogic.money(t.moved, currency: nil)) of \(BuddyLogic.money(m, currency: t.currency))") }
        return parts.joined(separator: " · ")
    }

    private static func reach(_ tiers: [String]) -> String {
        let words = ["observe": "Look", "errands": "Errands", "hands": "Click and type", "sandbox": "Sandbox"]
        return tiers.compactMap { words[$0] }.joined(separator: ", ")
    }
}
