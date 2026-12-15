import SwiftUI
import AppKit

// Base camp page "Automations" (B-043): a prompt for your own agent plus a trigger. The list is in the sidebar, the chosen one is
// the page, and the create/edit sheet floats over it (inside the window, so Belay's menus open above it). Everything is decided by
// belayd: this file shows what it said, lets you edit the draft, and asks. A run always asks like any other; it is never offered a
// mode that skips questions, and what arrives with a trigger reaches the agent as marked, untrusted data.

// MARK: - Sidebar list

struct AutomationsSidebarList: View {
    @ObservedObject var nav: CampNav
    @ObservedObject private var core = CoreLink.shared

    var body: some View {
        VStack(alignment: .leading, spacing: 1) {
            if core.automations.isEmpty {
                VStack(alignment: .leading, spacing: 6) {
                    Text("No automations yet").font(BC.text(13, .medium)).foregroundStyle(Tok.ink2)
                    Text("Run an agent every morning, or when a file, a commit or an event arrives.").font(BC.text(12)).foregroundStyle(Tok.ink3).fixedSize(horizontal: false, vertical: true)
                }.padding(.horizontal, 10).padding(.top, 6)
            }
            ForEach(core.automations) { a in
                let on = nav.current == .automations && nav.automationId == a.id
                Button { withAnimation(Tok.hover) { nav.automationId = a.id; nav.open(.automations) } } label: {
                    HStack(spacing: 8) {
                        Circle().fill(dot(a)).frame(width: 7, height: 7)
                        VStack(alignment: .leading, spacing: 1) {
                            Text(a.name).font(BC.text(13, .medium)).foregroundStyle(a.enabled ? Tok.ink : Tok.ink3).lineLimit(1)
                            Text(a.enabled ? a.when : "\(a.when) · off").font(BC.text(12)).foregroundStyle(Tok.ink2).lineLimit(1)
                        }
                        Spacer(minLength: 0)
                    }
                    .padding(.horizontal, 8).padding(.vertical, 6)
                    .background(RoundedRectangle(cornerRadius: BC.rRow, style: .continuous).fill(on ? BC.selected : .clear))
                    .contentShape(Rectangle())
                }
                .buttonStyle(.bcRow).accessibilityLabel("\(a.name), \(a.when)").accessibilityAddTraits(on ? .isSelected : [])
            }
        }
    }

    private func dot(_ a: AutomationDTO) -> Color {
        if a.active?.status == "needs-you" { return Tok.warning }
        if a.active != nil { return Tok.live }
        if a.issue != nil || a.last?.status == "failed" { return Tok.danger }
        return a.enabled ? Tok.ink3 : Tok.ink.opacity(0.15)
    }
}

// MARK: - Page

struct AutomationsScreen: View {
    @ObservedObject var nav: CampNav
    @ObservedObject var work: WorkspaceStore
    @ObservedObject private var core = CoreLink.shared
    @State private var draft: AutoDraft?
    @State private var confirmRemove = false

    private var current: AutomationDTO? { core.automations.first { $0.id == nav.automationId } ?? core.automations.first }

    var body: some View {
        ZStack {
            VStack(spacing: 0) {
                HStack(spacing: 8) {
                    Image(systemName: "bolt.horizontal").font(.system(size: 13)).foregroundStyle(Tok.ink2)
                    Text("Automations").font(BC.text(13, .medium)).foregroundStyle(Tok.ink)
                    Spacer(minLength: 0)
                    Menu {
                        ForEach(AutoRecipe.all) { r in Button { var d = newDraft(); r.apply(&d); draft = d } label: { Label(r.title, systemImage: r.symbol) } }
                    } label: {
                        HStack(spacing: 6) { Image(systemName: "sparkles").font(.system(size: 11, weight: .medium)); Text("From a recipe").font(BC.text(12, .medium)) }
                            .foregroundStyle(Tok.ink).padding(.horizontal, 12).frame(height: 28).background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.field))
                    }.menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize().accessibilityLabel("Start from a recipe")
                    pill("New automation", symbol: "plus") { draft = newDraft() }
                }
                .padding(.horizontal, 16).frame(height: 44)
                if core.state != .ready {
                    empty("The engine isn't running", "Automations need Belay's engine. Open Settings, Agents, to see why.")
                } else if let a = current {
                    detail(a)
                } else {
                    VStack(spacing: 14) {
                        empty("Nothing automatic yet", "Give an agent a standing job. Every run asks before it acts. Start from a recipe, or write your own.")
                            .frame(maxHeight: 110)
                        ScrollView(.vertical, showsIndicators: false) {
                            VStack(spacing: 6) { ForEach(AutoRecipe.all) { r in recipeRow(r) } }.frame(maxWidth: 520).padding(.bottom, 24)
                        }
                    }
                }
            }
            if let d = draft { editor(d) }
        }
        .onAppear { if let a = current { core.automationLoadRuns(a.id); core.automationLoadDeliveries(a.id) } }
        .onChange(of: nav.automationId) { _, id in if let id { core.automationLoadRuns(id); core.automationLoadDeliveries(id) } }
        .onChange(of: core.automations.map(\.id)) { _, ids in if let d = draft, let id = d.id, !ids.contains(id) { draft = nil } }
    }

    private func recipeRow(_ r: AutoRecipe) -> some View {
        Button { var d = newDraft(); r.apply(&d); draft = d } label: {
            HStack(spacing: 12) {
                SIcon(symbol: r.symbol)
                VStack(alignment: .leading, spacing: 2) {
                    Text(r.title).font(BC.text(13, .medium)).foregroundStyle(Tok.ink)
                    Text(r.detail).font(BC.text(12)).foregroundStyle(Tok.ink3).fixedSize(horizontal: false, vertical: true)
                }
                Spacer(minLength: 0)
                Image(systemName: "chevron.right").font(.system(size: 10)).foregroundStyle(Tok.ink3)
            }
            .padding(.horizontal, 12).padding(.vertical, 10).background(RoundedRectangle(cornerRadius: BC.rRow, style: .continuous).fill(BC.card)).contentShape(Rectangle())
        }.buttonStyle(.bcRow).accessibilityLabel("\(r.title). \(r.detail)")
    }

    private func newDraft() -> AutoDraft {
        var d = AutoDraft()
        d.projectId = work.projects.first?.id ?? ""
        d.engine = AgentPrefs.shared.defaultAgent ?? AgentPrefs.shared.usable.first?.id ?? ""
        return d
    }

    private func empty(_ title: String, _ detail: String) -> some View {
        VStack(spacing: 10) {
            Spacer()
            Text(title).font(BC.text(15, .medium)).foregroundStyle(Tok.ink)
            Text(detail).font(BC.text(13)).foregroundStyle(Tok.ink2).multilineTextAlignment(.center).frame(maxWidth: 420)
            Spacer(); Spacer()
        }.frame(maxWidth: .infinity)
    }

    private func pill(_ title: String, symbol: String? = nil, destructive: Bool = false, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 6) {
                if let symbol { Image(systemName: symbol).font(.system(size: 11, weight: .medium)) }
                Text(title).font(BC.text(12, .medium))
            }
            .foregroundStyle(destructive ? Tok.danger : Tok.ink).padding(.horizontal, 12).frame(height: 28)
            .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.field)).contentShape(Rectangle())
        }.buttonStyle(.bcPill)
    }

    // MARK: detail

    private func detail(_ a: AutomationDTO) -> some View {
        SPage(title: a.name, subtitle: a.prompt.count > 140 ? String(a.prompt.prefix(140)) + "…" : a.prompt) {
            if let n = core.automationNotice { Text(n).font(BC.text(12)).foregroundStyle(Tok.warning) }
            SGroup {
                SToggle(title: "On", detail: a.enabled ? "Its trigger starts runs." : "Its trigger does nothing. Run now still works.", isOn: Binding(get: { a.enabled }, set: { core.automationEnable(a.id, $0) }))
                SRow(title: "When", detail: whenDetail(a)) { Text(a.when).font(BC.text(13)).foregroundStyle(Tok.ink2) }
                SRow(title: "Works in", detail: nil) { Text(targetWords(a)).font(BC.text(13)).foregroundStyle(Tok.ink2).lineLimit(1) }
                SRow(title: "Agent", detail: "Ask first: it stops and asks, like any other run.") { Text(agentWords(a)).font(BC.text(13)).foregroundStyle(Tok.ink2) }
                SRow(title: "Limits", detail: nil) { Text("\(a.runsToday) of \(a.limits.maxRunsPerDay) runs today · \(a.limits.overlap == "queue" ? "queues overlaps" : "skips overlaps")").font(BC.text(13)).foregroundStyle(Tok.ink2) }
                if let g = a.gate, !g.isEmpty { SRow(title: "Gate", detail: "Runs first. A non-zero exit skips the run.") { Text(g).font(BC.mono(12)).foregroundStyle(Tok.ink2).lineLimit(1).truncationMode(.middle) } }
                if let issue = a.issue { SRow(title: "Needs attention") { Text(issue).font(BC.text(13)).foregroundStyle(Tok.warning).multilineTextAlignment(.trailing) } }
                SRow(title: "Actions") {
                    HStack(spacing: 8) {
                        if let r = a.active { pill("Stop", action: { core.automationStop(r.id) }) }
                        pill("Run now", symbol: "play.fill") { core.automationRun(a.id) }
                        pill("Edit") { draft = AutoDraft(a) }
                        pill("Remove", destructive: true) { confirmRemove = true }
                    }
                }
            }
            if a.trigger.kind == "webhook" { webhook(a) }
            history(a)
        }
        .confirmationDialog("Remove \(a.name)?", isPresented: $confirmRemove) { Button("Remove", role: .destructive) { core.automationRemove(a.id) } }
    }

    private func whenDetail(_ a: AutomationDTO) -> String? {
        guard a.enabled, let d = AutoDates.parse(a.next) else { return nil }
        return "Next: " + d.formatted(.dateTime.weekday(.abbreviated).hour().minute())
    }
    private func targetWords(_ a: AutomationDTO) -> String {
        if a.target.kind == "project" { return PlainWords.t("A fresh worktree of \(work.project(a.target.projectId ?? "")?.name ?? a.target.projectId ?? "a project") each run") }
        return work.workspace(a.target.workspaceId ?? "")?.title ?? "an existing workspace"
    }
    private func agentWords(_ a: AutomationDTO) -> String {
        let name = AgentPrefs.shared.choice(a.agent.engine)?.name ?? a.agent.engine
        return a.agent.model.map { "\(name) · \($0)" } ?? name
    }

    // MARK: webhook

    private func webhook(_ a: AutomationDTO) -> some View {
        let s = core.automationSecret?.id == a.id ? core.automationSecret : nil
        return SGroup(title: "Webhook", footer: "Anything on this Mac that can post to this private socket can start the automation, with the secret. The body is handed to the agent as untrusted data and can never approve anything.") {
            SInfo(title: "Address", value: "\(core.automationSocket)  /hook/\(a.id)")
            if let s {
                SInfo(title: "Secret", value: s.secret)
                SRow(title: "Copy") {
                    HStack(spacing: 8) {
                        pill("Secret") { copy(s.secret) }
                        pill("curl line") { copy(s.curl) }
                        pill("belay-trigger line") { copy(s.cli) }
                    }
                }
                SRow(title: "Secret", detail: "A new one stops the old one working.") {
                    HStack(spacing: 8) { pill("Make a new one") { core.automationRotate(a.id) }; pill("Hide") { core.automationSecret = nil } }
                }
            } else {
                SRow(title: "Secret", detail: "Made by Belay for this automation. Shown only when you ask.") { pill("Show secret") { core.automationShowSecret(a.id) } }
            }
            deliveries(a)
        }
    }

    /// The last webhook deliveries, refused ones included, so "why did nothing happen?" has an answer.
    @ViewBuilder private func deliveries(_ a: AutomationDTO) -> some View {
        let list = core.automationDeliveries[a.id] ?? []
        SRow(title: "Deliveries", detail: list.isEmpty ? "Nothing has arrived yet." : "The last \(list.count), newest first.") {
            pill("Refresh") { core.automationLoadDeliveries(a.id) }
        }
        ForEach(list.prefix(10)) { d in
            SRow(title: d.note, detail: [d.event, d.date?.formatted(.dateTime.month(.abbreviated).day().hour().minute())].compactMap { $0 }.joined(separator: " · ")) {
                Text(String(d.status)).font(BC.mono(12)).foregroundStyle(d.accepted ? Tok.ink2 : Tok.warning)
            }
        }
    }

    private func copy(_ s: String) { NSPasteboard.general.clearContents(); NSPasteboard.general.setString(s, forType: .string) }

    // MARK: history

    @ViewBuilder private func history(_ a: AutomationDTO) -> some View {
        let runs = core.automationRuns[a.id] ?? []
        VStack(alignment: .leading, spacing: 8) {
            Text("Runs").font(BC.text(12, .medium)).foregroundStyle(Tok.ink3).padding(.horizontal, 4)
            if runs.isEmpty {
                Text("No runs yet.").font(BC.text(13)).foregroundStyle(Tok.ink3).padding(.horizontal, 4)
            } else {
                VStack(spacing: 0) { ForEach(runs) { RunRow(run: $0) { nav.open(.workspace($0)) } } }
                    .background(RoundedRectangle(cornerRadius: BC.rCard, style: .continuous).fill(BC.card))
                    .overlay(RoundedRectangle(cornerRadius: BC.rCard, style: .continuous).strokeBorder(BC.line, lineWidth: 1))
                    .clipShape(RoundedRectangle(cornerRadius: BC.rCard, style: .continuous))
            }
        }
    }

    // MARK: editor

    private func editor(_ d: AutoDraft) -> some View {
        ZStack {
            Color.black.opacity(0.45).onTapGesture { draft = nil }
            AutomationEditor(draft: Binding(get: { draft ?? d }, set: { draft = $0 }), work: work, close: { draft = nil })
                .frame(width: 560).frame(maxHeight: 640)
                .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(BC.content))
                .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(BC.line, lineWidth: 1))
                .shadow(color: .black.opacity(0.4), radius: 24, y: 8)
        }
        .transition(.opacity)
    }
}

private struct RunRow: View {
    let run: AutoRunDTO
    let open: (String) -> Void
    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(spacing: 8) {
                Circle().fill(color).frame(width: 7, height: 7)
                Text(AutoWords.status(run.status) + (run.repeats > 1 ? " ×\(run.repeats)" : "")).font(BC.text(13, .medium)).foregroundStyle(run.status == "needs-you" ? Tok.warning : Tok.ink)
                Text(AutoWords.source(run.source) + (run.cause.map { " · \($0)" } ?? "")).font(BC.text(12)).foregroundStyle(Tok.ink3).lineLimit(1)
                Spacer(minLength: 8)
                if let d = run.date { Text(d.formatted(.dateTime.month(.abbreviated).day().hour().minute())).font(BC.text(11)).foregroundStyle(Tok.ink3) }
                if let ws = run.workspaceId {
                    Button { open(ws) } label: { Text(run.status == "needs-you" ? "Open to answer" : "Open workspace").font(BC.text(12, .medium)).foregroundStyle(run.status == "needs-you" ? Tok.warning : Tok.ink2) }
                        .buttonStyle(.plain).bcPointer()
                }
            }
            if let w = run.waiting { Text("Waiting for you: \(w)").font(BC.text(12)).foregroundStyle(Tok.warning) }
            if let n = run.note { Text(n).font(BC.text(12)).foregroundStyle(Tok.ink3) }
            if let o = run.outcome, !o.isEmpty { Text(o).font(BC.text(12)).foregroundStyle(Tok.ink2).lineLimit(4).textSelection(.enabled) }
            if !run.files.isEmpty { Text("\(run.files.count) file\(run.files.count == 1 ? "" : "s") changed: " + run.files.prefix(4).joined(separator: ", ") + (run.files.count > 4 ? "…" : "")).font(BC.mono(11)).foregroundStyle(Tok.ink3).lineLimit(2) }
        }
        .padding(.horizontal, 14).padding(.vertical, 10).frame(maxWidth: .infinity, alignment: .leading)
        .overlay(alignment: .top) { Rectangle().fill(BC.line).frame(height: 1) }
    }
    private var color: Color {
        switch run.status {
        case "needs-you", "missed": Tok.warning
        case "running", "queued": Tok.live
        case "done": BC.add
        case "failed", "interrupted": Tok.danger
        default: Tok.ink3
        }
    }
}

// MARK: - Create and edit

private struct AutomationEditor: View {
    @Binding var draft: AutoDraft
    @ObservedObject var work: WorkspaceStore
    @ObservedObject private var core = CoreLink.shared
    @ObservedObject private var prefs = AgentPrefs.shared
    let close: () -> Void
    @State private var parseTask: Task<Void, Never>?

    private var choices: [AgentChoice] { prefs.usable }
    private var models: [ModelOptionDTO] { prefs.choice(draft.engine)?.models ?? [] }

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                Text(draft.id == nil ? "New automation" : "Edit automation").font(BC.text(15, .semibold)).foregroundStyle(Tok.ink)
                Spacer()
                BCIconButton(symbol: "xmark", label: "Close", size: 26) { close() }
            }.padding(.horizontal, 20).frame(height: 52)
            ScrollView(.vertical, showsIndicators: false) {
                VStack(alignment: .leading, spacing: 18) {
                    field("Name") { text("Morning review", $draft.name) }
                    field("What should the agent do?") {
                        TextEditor(text: $draft.prompt).font(BC.text(13)).foregroundStyle(Tok.ink).scrollContentBackground(.hidden)
                            .frame(height: 96).padding(8).background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.field))
                            .accessibilityLabel("Prompt")
                    }
                    targetSection
                    agentSection
                    triggerSection
                    limitsSection
                    gateSection
                    if let n = core.automationNotice { Text(n).font(BC.text(12)).foregroundStyle(Tok.warning) }
                }
                .padding(.horizontal, 20).padding(.bottom, 16)
            }
            HStack(spacing: 8) {
                Text("Runs ask before they act, like any other.").font(BC.text(12)).foregroundStyle(Tok.ink3)
                Spacer()
                Button { close() } label: { Text("Cancel").font(BC.text(13)).foregroundStyle(Tok.ink2).padding(.horizontal, 14).frame(height: 32) }.buttonStyle(.plain).bcPointer()
                Button(action: save) {
                    Text(draft.id == nil ? "Create" : "Save").font(BC.text(13, .medium)).foregroundStyle(BC.frame).padding(.horizontal, 16).frame(height: 32)
                        .background(Capsule().fill(draft.complete ? Tok.ink : Tok.ink.opacity(0.25)))
                }.buttonStyle(.plain).bcPointer().disabled(!draft.complete)
            }
            .padding(.horizontal, 20).frame(height: 56).overlay(alignment: .top) { Rectangle().fill(BC.line).frame(height: 1) }
        }
        .onAppear { core.automationNotice = nil; core.automationClearParse(); if draft.triggerKind == "schedule", draft.parsed == nil { ask() } }
        .onChange(of: core.automations.count) { _, _ in }
        .onChange(of: core.automationParse) { _, r in if let r, r.text == draft.whenText { draft.parsed = r } }
    }

    private func save() {
        if let id = draft.id { core.automationUpdate(id, draft.spec) } else { core.automationCreate(draft.spec) }
        // The core answers by pushing the list; a refusal shows above. Close only when the list grew or the edit was accepted.
        let before = core.automations.count
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) {
            if core.automationNotice == nil, draft.id != nil || core.automations.count > before { close() }
        }
    }

    private func field<C: View>(_ title: String, @ViewBuilder _ c: () -> C) -> some View {
        VStack(alignment: .leading, spacing: 6) { Text(title).font(BC.text(12, .medium)).foregroundStyle(Tok.ink3); c() }
    }
    private func text(_ placeholder: String, _ b: Binding<String>, mono: Bool = false) -> some View {
        TextField(placeholder, text: b).textFieldStyle(.plain).bcTextCursor().font(mono ? BC.mono(12) : BC.text(13)).foregroundStyle(Tok.ink)
            .padding(.horizontal, 10).frame(height: 32).background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.field)).accessibilityLabel(placeholder)
    }

    // Where it works
    private var targetSection: some View {
        field("Where it works") {
            VStack(alignment: .leading, spacing: 8) {
                BCSegmented(items: [("project", PlainWords.t("A fresh worktree each run")), ("workspace", PlainWords.t("An existing workspace"))], selection: $draft.targetKind)
                if draft.targetKind == "project" {
                    BCDropdown(options: work.projects.map { ($0.id, $0.name) }, selection: $draft.projectId, width: 300, placeholder: "Choose a project")
                    if work.projects.isEmpty { Text("Add a project from the new workspace screen first.").font(BC.text(12)).foregroundStyle(Tok.ink3) }
                } else {
                    BCDropdown(options: work.workspaces.filter { !$0.archived }.map { ($0.id, $0.title) }, selection: $draft.workspaceId, width: 300, placeholder: "Choose a workspace")
                }
            }
        }
    }

    private var agentSection: some View {
        field("Agent") {
            VStack(alignment: .leading, spacing: 8) {
                HStack(spacing: 8) {
                    BCDropdown(options: choices.map { ($0.id, $0.name) }, selection: $draft.engine, width: 180, placeholder: "Choose an agent")
                    BCDropdown(options: [("", "Default model")] + models.map { ($0.id, $0.name) }, selection: $draft.model, width: 220)
                }
                BCSegmented(items: [("manual", "Ask first"), ("plan", "Plan")], selection: $draft.mode)
                Text("An automation runs while you are away, so it only ever uses a mode that asks. Questions wait for you.").font(BC.text(12)).foregroundStyle(Tok.ink3)
            }
        }
    }

    private var triggerSection: some View {
        field("Trigger") {
            VStack(alignment: .leading, spacing: 10) {
                BCDropdown(options: [("schedule", "On a schedule"), ("webhook", "Webhook or provider event"), ("files", "When files change"), ("git", "When git changes"), ("manual", "Only when I press Run now")], selection: $draft.triggerKind, width: 300)
                switch draft.triggerKind {
                case "schedule": scheduleFields
                case "webhook": webhookFields
                case "files":
                    HStack(spacing: 8) { text("/path/to/folder", $draft.folder, mono: true); chooser("Choose") { draft.folder = $0 } }
                    stepper("Wait until it is quiet for", $draft.debounceSeconds, 1...600, "s")
                    Text("Changes inside .git and node_modules are ignored.").font(BC.text(12)).foregroundStyle(Tok.ink3)
                case "git":
                    HStack(spacing: 8) { text("/path/to/repository", $draft.repo, mono: true); chooser("Choose") { draft.repo = $0 } }
                    BCSegmented(items: [("commit", "A new commit"), ("tag", "A new tag")], selection: $draft.gitOn)
                    if draft.gitOn == "commit" { text("Branch (empty: any)", $draft.branch, mono: true) }
                    Text("Belay looks at the repository's branches and tags every 30 seconds while it runs.").font(BC.text(12)).foregroundStyle(Tok.ink3)
                default: EmptyView()
                }
            }
        }
    }

    private var scheduleFields: some View {
        VStack(alignment: .leading, spacing: 8) {
            text("weekdays at 8:30", $draft.whenText).onChange(of: draft.whenText) { _, _ in draft.parsed = nil; ask() }
            if let p = draft.parsed, p.ok {
                Text("Runs " + (p.words ?? "") + (AutoDates.parse(p.next).map { ", next " + $0.formatted(.dateTime.weekday(.abbreviated).hour().minute()) } ?? "")).font(BC.text(12)).foregroundStyle(BC.add)
            } else if let p = core.automationParse, !p.ok, p.text == draft.whenText {
                Text(p.why ?? "I could not read that.").font(BC.text(12)).foregroundStyle(Tok.warning)
            } else {
                Text("Try: weekdays at 8:30 · every 2 hours · mon, wed, fri at 5pm · every morning · or a cron line").font(BC.text(12)).foregroundStyle(Tok.ink3)
            }
            BCSegmented(items: [("once", "If the Mac slept: run once"), ("skip", "If the Mac slept: skip")], selection: $draft.catchUp)
        }
    }

    private var webhookFields: some View {
        VStack(alignment: .leading, spacing: 8) {
            BCDropdown(options: [("webhook", "Any webhook"), ("github", "GitHub"), ("slack", "Slack"), ("linear", "Linear"), ("sentry", "Sentry"), ("email", "Email")], selection: $draft.source, width: 200)
            text(placeholderEvent, $draft.event, mono: true)
            HStack(spacing: 8) { text("Only when (path, e.g. pull_request.base.ref)", $draft.filterPath, mono: true); text("equals", $draft.filterValue, mono: true).frame(width: 140) }
            Text("Events arrive on a private socket Belay owns; the address and secret appear on the automation's page. Provider events are posted by you or a forwarder you run. Nothing is sent to a cloud service.").font(BC.text(12)).foregroundStyle(Tok.ink3).fixedSize(horizontal: false, vertical: true)
        }
    }
    private var placeholderEvent: String {
        switch draft.source { case "github": "pull_request.opened"; case "slack": "app_mention"; case "linear": "issue.create"; case "sentry": "issue.created"; case "email": "email.received"; default: "event type (empty: any)" }
    }

    private var gateSection: some View {
        field("Gate command (optional)") {
            VStack(alignment: .leading, spacing: 6) {
                text("git diff --quiet origin/main", $draft.gate)
                Text("A cheap check before the agent. If it exits with anything but 0, the run is skipped and the history says so. Run now ignores it. It runs in the project folder as a program with arguments, not a shell line.").font(BC.text(12)).foregroundStyle(Tok.ink3).fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    private var limitsSection: some View {
        field("Limits") {
            VStack(alignment: .leading, spacing: 8) {
                stepper("At most", $draft.maxRunsPerDay, 1...200, "runs a day")
                BCSegmented(items: [("skip", "Skip a trigger while one runs"), ("queue", "Queue it for after")], selection: $draft.overlap)
                Text("Only one run of an automation goes at a time.").font(BC.text(12)).foregroundStyle(Tok.ink3)
            }
        }
    }

    private func stepper(_ lead: String, _ v: Binding<Int>, _ range: ClosedRange<Int>, _ unit: String) -> some View {
        HStack(spacing: 8) {
            Text(lead).font(BC.text(13)).foregroundStyle(Tok.ink2)
            BCIconButton(symbol: "minus", label: "Less", size: 26) { v.wrappedValue = max(range.lowerBound, v.wrappedValue - (range.upperBound > 60 ? 5 : 1)) }
            Text("\(v.wrappedValue)").font(BC.mono(13)).foregroundStyle(Tok.ink).frame(minWidth: 30)
            BCIconButton(symbol: "plus", label: "More", size: 26) { v.wrappedValue = min(range.upperBound, v.wrappedValue + (range.upperBound > 60 ? 5 : 1)) }
            Text(unit).font(BC.text(13)).foregroundStyle(Tok.ink2)
        }
    }

    private func chooser(_ label: String, set: @escaping (String) -> Void) -> some View {
        Button {
            let p = NSOpenPanel(); p.canChooseDirectories = true; p.canChooseFiles = false; p.allowsMultipleSelection = false
            if p.runModal() == .OK, let url = p.url { set(url.path) }
        } label: {
            Text(label).font(BC.text(12, .medium)).foregroundStyle(Tok.ink).padding(.horizontal, 12).frame(height: 32)
                .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.field))
        }.buttonStyle(.bcPill)
    }

    /// Ask the core what the words mean, a moment after typing stops. The core decides; this only shows it.
    private func ask() {
        parseTask?.cancel()
        let t = draft.whenText
        parseTask = Task { @MainActor in
            try? await Task.sleep(for: .milliseconds(250))
            if !Task.isCancelled { core.automationParse(t) }
        }
    }
}
