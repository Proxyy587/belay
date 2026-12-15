import Combine
import SwiftUI

// What the notch shows of the crew. belayd owns the truth (docs/buddies.md, ADR 0001); the shell holds what the core last
// reported. Until the core is connected, `--buddies-demo` fills this in memory with sample data, like `--calendar-demo`.

struct BuddyEntry: Identifiable, Equatable {
    /// The core's id for this buddy (the name as a slug): its identity everywhere in the shell (ADR 0027).
    let id: String
    /// The face. Characters repeat once there are more than 15 buddies, so this is never an identity.
    var sprite: BuddyID
    /// You, or the buddy that made this one (never made on its own, docs/buddies.md §2a).
    var madeBy: String = "you"
    var name: String
    var job: String
    var state: BuddyRunState
    var detail: String?
    /// How far it may reach: look, errands, hands (the core's `tiers`).
    var tiers: [String] = ["observe"]
    /// What the buddy is told about its job, and which agent, model and folder it uses (T-05). Empty: not set.
    var description: String = ""
    var provider: String = ""
    var model: String = ""
    var folder: String = ""
    /// How much it may do without asking, in the core's word: ask, edits or full (T-07).
    var autonomy: String = "ask"
    /// Marks you set on your list (T-21): pinned rises to the top, unread shows a dot, hidden leaves the list until you unhide it.
    var pinned = false
    var unread = false
    var hidden = false
}

struct ChatStep: Equatable, Identifiable {
    let id = UUID()
    var label: String
    /// The agent's own id for this tool call, so its result updates the same row. nil for steps that never change.
    var toolId: String? = nil
    /// running | done | failed
    var status = "done"
    /// What the tool was given and returned (a command and its output, an edit as a diff), opened by clicking the row.
    var detail: String? = nil
}

/// A question an agent is waiting on you for, in one conversation. Nothing runs until it is answered (ADR 0005).
struct AgentApproval: Equatable {
    let id: String
    let title: String
    let detail: String?
    let options: [AgentOptionDTO]
}

struct ChatLine: Identifiable, Equatable {
    let id = UUID()
    /// The buddy's id; nil is you.
    var from: String?
    var text: String
    var steps: [ChatStep] = []
    /// When it was said; nil for history restored from disk, which carries no time.
    var at: Date? = Date()
    /// A line that says the agent could not finish: it offers a retry.
    var failed = false
    /// On a failed line: what to do about it (sign in, wait, install). nil for an ordinary line.
    var notice: ChatErrorNotice?
    /// On your lines: the turn id that names the checkpoint saved before it (Rewind). Nil until belayd says.
    var turnId: String?
    /// On the first line a backup agent wrote (T-13): who answered, shown as a small chip under the bubble.
    var answeredBy: String?
    /// A quiet one-line note in the transcript ("continued on OpenCode"), not a message: it has no bubble and is never read aloud.
    var marker = false
    /// On a marker: the reason in words (why the first agent did not answer), shown on hover.
    var why: String?
}

struct TaskStepEntry: Identifiable, Equatable {
    let id: String
    var label: String
    var kind: String
    var status: String
}

struct TaskEntry: Identifiable, Equatable {
    let id: String
    var buddy: String
    var goal: String
    var state: TaskRunState
    var steps: [TaskStepEntry]
    var moved: Double
    var maxMoney: Double?
    var currency: String?
    var note: String?

    /// The step the task is on, or waiting at.
    var current: TaskStepEntry? { steps.first { $0.status == "doing" } }
    var done: Int { steps.filter { $0.status == "done" || $0.status == "skipped" }.count }
}

struct RoutineEntry: Identifiable, Equatable {
    let id: String
    var buddy: String
    var goal: String
    /// "weekdays 08:30" (from the core's `describe`).
    var when: String
    var next: Date?
    var paused: Bool
}

@MainActor
final class BuddyStore: ObservableObject {
    static let shared = BuddyStore()
    /// beepo is always on the crew: it is how you reach the rest. Every other buddy exists because you (or a buddy you made)
    /// made it; none appears on its own.
    @Published private(set) var buddies: [BuddyEntry] = [BuddyStore.beepo]
    @Published private(set) var routines: [RoutineEntry] = []
    @Published private(set) var threads: [String: [ChatLine]] = [:]
    @Published private(set) var tasks: [TaskEntry] = []
    @Published var selected: String? = "beepo"
    @Published var draft = ""
    /// What is typed and not sent, per buddy, so switching buddies in Base camp never loses a line.
    @Published var drafts: [String: String] = [:]
    /// Why the last attempt was refused, in the core's words (a full crew, a limit): shown until the next try.
    @Published var notice: String?
    /// Conversations whose agent is working now, and the question each is waiting on (keyed by the workspace's id).
    @Published private(set) var agentRunning: Set<String> = [] {
        didSet {
            for k in agentRunning.subtracting(oldValue) { runningSince[k] = Date() }
            for k in oldValue.subtracting(agentRunning) { runningSince[k] = nil }
        }
    }
    /// When the app began believing each thread was working (see `reconcileRunning`).
    private var runningSince: [String: Date] = [:]
    /// Threads whose message waits for a free place (over the working-at-once limit), and their place in line (1 is next).
    @Published private(set) var queuePosition: [String: Int] = [:]
    /// The question showing for each thread (the oldest still waiting). An agent can ask several at once, so the rest wait in `queue` and none is lost.
    @Published private(set) var approvals: [String: AgentApproval] = [:]
    @Published private(set) var queued: [String: Int] = [:]
    private var queue: [String: [AgentApproval]] = [:]
    /// Messages typed while a buddy was still working, per chat, in the order they will go (MessageQueue.swift).
    struct HeldMessage: Identifiable {
        let id = UUID()
        let buddyID: String, text: String, shown: [String], attachments: [[String: Any]], pick: AgentPick?
        /// Set while belayd holds this message (queued, or about to go first). Nil: it was handed back and is only here, for you to send or remove.
        var coreID: String? = nil
        /// This is the message that cut in on a turn: belayd is waiting for the agent to confirm the cancel.
        var cutsIn = false
    }
    @Published private(set) var held: [String: [HeldMessage]] = [:]
    /// What you said while the buddy worked, in order, so a message belayd hands back can be rebuilt with its pick and files.
    private var steerMeta: [String: [HeldMessage]] = [:]
    /// Chats where belayd still holds something to send: the working row stays up between the cancelled turn and the next one.
    private var steerBusy = Set<String>()
    enum SteerMode { case queue, interrupt }
    private func syncApprovals(_ key: String) {
        let q = queue[key] ?? []
        approvals[key] = q.first
        queued[key] = max(0, q.count - 1)
    }
    /// The assistant message being written in each conversation, so streamed text lands in one bubble.
    private var openLine: [String: UUID] = [:]
    /// Per thread: the backup agent that took this turn, until its first line is drawn (T-13, T-21).
    private var answerer: [String: String] = [:]
    /// Threads whose saved conversation was already asked for.
    private var historyAsked: Set<String> = []
    #if DEBUG
    @Published private(set) var isDemo = false
    #else
    let isDemo = false
    #endif
    private var link: AnyCancellable?
    private var refusalLink: AnyCancellable?
    private var taskLink: AnyCancellable?
    private var routineLink: AnyCancellable?

    static let beepo = BuddyEntry(id: "beepo", sprite: .beepo, name: "beepo", job: "routes what you ask", state: .idle, detail: nil)

    var hasBuddies: Bool { !buddies.isEmpty }
    var current: BuddyEntry? { buddies.first { $0.id == selected } ?? buddies.first }
    func thread(_ id: String) -> [ChatLine] { threads[id] ?? [] }
    func buddy(_ id: String) -> BuddyEntry? { buddies.first { $0.id == id } }
    /// The buddy as it should look right now: one with a task waiting on you is waiting on you, whatever else it reports.
    func shown(_ e: BuddyEntry) -> BuddyEntry {
        // A real agent working for this buddy in one of its workspaces: waiting on you beats working.
        let mine = WorkspaceStore.shared.workspaces.filter { $0.buddy == e.id }.map(\.id) + [e.id]   // its workspaces, and a chat with the buddy itself
        if mine.contains(where: { approvals[$0] != nil }) { var out = e; out.state = .waiting; out.detail = "needs your ok"; return out }
        if mine.contains(where: { agentRunning.contains($0) }) { var out = e; out.state = .working; return out }
        guard let t = tasks.first(where: { $0.buddy == e.id && $0.state.needsYou }) else { return e }
        var out = e
        out.state = .waiting
        out.detail = t.state == .planOK ? "plan ready" : (t.current?.kind == "payment" ? "your turn to pay" : "needs your ok")
        return out
    }
    /// The face of the buddy with this id (beepo's if it has gone).
    func sprite(of id: String) -> BuddyID { buddy(id)?.sprite ?? .beepo }
    /// The face the next buddy gets unless you pick: the cast cycles, so the crew can be any size (ADR 0027).
    var nextCharacter: BuddyID { BuddyID(rawValue: BuddyLogic.nextCharacter(count: buddies.count)) ?? .beepo }
    /// A name for a new buddy with this face: its own, or the next one in its pool.
    func suggestedName(for c: BuddyID) -> String { BuddyLogic.suggestName(character: c.rawValue, taken: buddies.map(\.name)) }
    var activeTasks: [TaskEntry] { tasks.filter { $0.state.isActive } }
    /// Tasks waiting on your OK, plus cards an agent is holding in a chat.
    var needsYouCount: Int { tasks.filter { $0.state.needsYou }.count + approvals.count }
    var taskSummary: String {
        let n = needsYouCount
        if n > 0 { return "\(n) need\(n == 1 ? "s" : "") you" }
        let a = activeTasks.count
        return a == 0 ? "none running" : "\(a) running"
    }

    func select(_ id: String) { selected = id }

    func draft(for id: String) -> Binding<String> {
        Binding(get: { [weak self] in self?.drafts[id] ?? "" }, set: { [weak self] in self?.drafts[id] = $0 })
    }

    /// Follows what the core reports: the roster, the tasks and its refusals. The core decides, the shell shows.
    func attach(_ core: CoreLink) {
        core.onAgentEvent = { [weak self] ws, e in self?.agentEvent(ws, e) }
        core.onAgentRefused = { [weak self] ws, why in self?.agentRefused(ws, why) }
        core.onConnected = { [weak self] in self?.coreReconnected() }
        core.onAgentLoad = { [weak self] load in self?.reconcileRunning(load) }
        core.onAgentHistory = { [weak self] key, lines in self?.restore(key, lines) }
        core.onCheckpoints = { key in CoreLink.shared.request("agent.history", ["workspaceId": key]) }
        core.onRewound = { [weak self] key in self?.rewound.insert(key) }
        link = core.$buddies.sink { [weak self] list in
            guard let self, !self.isDemo, !list.isEmpty else { return }
            self.apply(roster: list)
        }
        refusalLink = core.$refusal.sink { [weak self] why in
            guard let self, let why else { return }
            self.notice = why
            core.refusal = nil
        }
        routineLink = core.$routines.sink { [weak self] list in
            guard let self, !self.isDemo else { return }
            self.routines = list.compactMap { r in
                guard self.buddies.contains(where: { $0.id == r.buddy }) else { return nil }
                return RoutineEntry(id: r.id, buddy: r.buddy, goal: r.goal, when: r.when, next: r.next, paused: r.paused)
            }
        }
        taskLink = core.$tasks.sink { [weak self] list in
            guard let self, !self.isDemo else { return }
            self.tasks = list.compactMap { self.entry($0) }
        }
    }

    private func apply(roster: [BuddyDTO]) {
        let old = Dictionary(uniqueKeysWithValues: buddies.map { ($0.id, $0) })
        buddies = roster.compactMap { b in
            guard let face = BuddyID(rawValue: b.sprite) else { return nil }
            return BuddyEntry(id: b.id, sprite: face, madeBy: b.createdBy, name: b.name, job: b.job, state: old[b.id]?.state ?? .idle, detail: old[b.id]?.detail, tiers: b.tiers, description: b.description ?? "", provider: b.provider ?? "", model: b.model ?? "", folder: b.folder ?? "", autonomy: b.autonomy, pinned: b.pinned ?? false, unread: b.unread ?? false, hidden: b.hidden ?? false)
        }
        if let s = selected, !buddies.contains(where: { $0.id == s }) { selected = buddies.first?.id }
        BuddyVoices.shared.ensure(buddies.map(\.id))
    }

    private func entry(_ t: TaskDTO) -> TaskEntry? {
        guard buddies.contains(where: { $0.id == t.buddy }) else { return nil }
        return TaskEntry(id: t.id, buddy: t.buddy, goal: t.goal, state: TaskRunState(rawValue: t.status) ?? .failed,
                         steps: t.steps.map { TaskStepEntry(id: $0.id, label: $0.label, kind: $0.kind, status: $0.status) },
                         moved: t.moved, maxMoney: t.limits.maxMoney, currency: t.limits.currency, note: t.note)
    }

    /// Makes a buddy. The core checks the rules (names, the crew's size, one of each character) and answers with the roster.
    func create(name: String, job: String, character: BuddyID, reach: [String], provider: String = "") {
        notice = nil
        let clean = name.trimmingCharacters(in: .whitespaces)
        if isDemo {
            guard !clean.isEmpty else { return }
            let key = Self.slug(clean)
            guard !buddies.contains(where: { $0.id == key }) else { notice = "there is already a Crew buddy called \(key)"; return }
            buddies.append(BuddyEntry(id: key, sprite: character, name: clean, job: job, state: .idle, detail: nil))
            selected = key
            return
        }
        CoreLink.shared.createBuddy(name: clean, sprite: character.rawValue, job: job, tiers: reach, provider: provider)
        selected = Self.slug(clean)
    }

    /// The core's id for a name (`slug` in registry.ts): lowercase, runs of other characters become one dash, 24 at most.
    static func slug(_ name: String) -> String {
        let dashed = name.lowercased().map { $0.isASCII && ($0.isLetter || $0.isNumber) ? String($0) : "-" }.joined()
        let parts = dashed.split(separator: "-", omittingEmptySubsequences: true)
        return String(parts.joined(separator: "-").prefix(24)).trimmingCharacters(in: CharacterSet(charactersIn: "-"))
    }

    /// Pin, mark unread or hide a buddy in your list. belayd keeps the marks (they survive a restart); the demo roster keeps them in memory.
    func mark(_ id: String, pinned: Bool? = nil, unread: Bool? = nil, hidden: Bool? = nil) {
        guard let i = buddies.firstIndex(where: { $0.id == id }) else { return }
        if hidden == true, id == "beepo" { return }
        if isDemo {
            if let pinned { buddies[i].pinned = pinned }
            if let unread { buddies[i].unread = unread }
            if let hidden { buddies[i].hidden = hidden }
        } else { CoreLink.shared.markBuddy(id, pinned: pinned, unread: unread, hidden: hidden) }
    }

    /// A copy under a new name (same job, reach, agent and folder). belayd makes it and answers with the roster.
    func duplicate(_ id: String) {
        guard id != "beepo", let b = buddy(id) else { return }
        if isDemo {
            var n = 1, key = Self.slug(b.name + " copy")
            while buddies.contains(where: { $0.id == key }) { n += 1; key = Self.slug("\(b.name) copy \(n)") }
            let c = BuddyEntry(id: key, sprite: b.sprite, name: key.replacingOccurrences(of: "-", with: " "), job: b.job, state: .idle, detail: nil, tiers: b.tiers)
            buddies.append(c)
        } else { CoreLink.shared.duplicateBuddy(id) }
    }

    func remove(_ id: String) {
        guard id != "beepo", buddies.contains(where: { $0.id == id }) else { return }
        if isDemo { buddies.removeAll { $0.id == id }; if selected == id { selected = "beepo" } }
        else { CoreLink.shared.removeBuddy(id) }
    }

    /// Your line goes into the thread. Delivering it to a buddy's engine is the runtime's job, which isn't built yet: until it
    /// is, the buddy says so instead of pretending.
    func send() {
        guard let id = current?.id else { return }
        send(to: id, text: draft)
        draft = ""
    }

    /// The same, for any buddy: Base camp keeps a draft per buddy window.
    func send(to id: String, text raw: String) { send(thread: id, from: id, text: raw) }

    /// A line into one conversation: a buddy's own chat, or one of its workspaces (the thread key is then the workspace's id).
    /// With an agent picked, the line goes to that agent in the workspace's folder and its answer streams back as events.
    func send(thread key: String, from buddyID: String, text raw: String, pick: AgentPick? = nil, attachments: [[String: Any]] = [], shown: [String] = [], steer: SteerMode = .queue) {
        let text = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty, buddy(buddyID) != nil else { return }
        // Still working: belayd decides what happens (queue after the turn, or cancel it and go first). This only hands it over.
        // After Stop the agent may still be confirming the cancel; a message then goes the same way, first, instead of being refused.
        let stillEnding = stopped.contains(key)
        if !isDemo, agentRunning.contains(key) || stillEnding, let pick, pick.canChat {
            steerMeta[key, default: []].append(HeldMessage(buddyID: buddyID, text: text, shown: shown, attachments: attachments, pick: pick))
            CoreLink.shared.agentSteer(workspace: key, mode: steer == .interrupt || stillEnding ? "interrupt" : "queue", engine: pick.engine, text: text, model: pick.model, permission: pick.mode, effort: pick.effort, account: pick.account, attachments: attachments, auto: pick.model == nil)
            return
        }
        threads[key, default: []].append(ChatLine(from: nil, text: shown.isEmpty ? text : text + "\n\n" + shown.map { "📎 \($0)" }.joined(separator: "\n")))
        openLine[key] = nil
        stopped.remove(key)
        guard !isDemo else { return }
        if let pick, pick.canChat, key.hasPrefix("ws-") || buddy(key) != nil {
            agentRunning.insert(key)
            CoreLink.shared.agentSend(workspace: key, engine: pick.engine, text: text, model: pick.model, mode: pick.mode, effort: pick.effort, account: pick.account, attachments: attachments, auto: pick.model == nil)
        } else {
            threads[key, default: []].append(ChatLine(from: buddyID, text: "No agent is picked. Choose a model under the box (install an agent in Settings, Agents), and I'll answer."))
        }
    }

    /// Take a waiting message out of the line.
    func unhold(_ key: String, id: UUID) {
        if let coreID = held[key]?.first(where: { $0.id == id })?.coreID { CoreLink.shared.agentSteerDrop(workspace: key, id: coreID) }
        held[key]?.removeAll { $0.id == id }
        if held[key]?.isEmpty == true { held[key] = nil }
    }

    /// Send the first waiting message now (when the chat is idle: after Stop, or a failed turn).
    func sendHeld(_ key: String) {
        guard !agentRunning.contains(key), let first = held[key]?.first(where: { $0.coreID == nil }) else { return }
        unhold(key, id: first.id)
        send(thread: key, from: first.buddyID, text: first.text, pick: first.pick, attachments: first.attachments, shown: first.shown)
    }

    /// Start a fresh session in this thread, or go back to an earlier one. The words on screen are replaced by the ones belayd keeps for it.
    func useSession(_ key: String, id: String?) {
        guard !agentRunning.contains(key) else { notice = "It is still working: stop it first."; return }
        threads[key] = []
        openLine[key] = nil
        held[key] = nil
        queue[key] = nil
        syncApprovals(key)
        CoreLink.shared.useSession(key, id: id)
    }

    /// Stop the agent in this conversation. A question it was waiting on is refused, never allowed.
    /// Stop takes effect on screen at once: the box is free and the "working" row goes, even if the agent is slow to confirm the cancel.
    /// Whatever it still streams until it confirms is ignored; the next send starts clean.
    private var stopped = Set<String>()
    #if DEBUG
    /// `--demo-chat`: a few lines in a thread so bubbles can be looked at without an agent running.
    /// `--workbench-demo`: a workspace conversation with file paths, so the links and the change rows can be looked at.
    func workbenchDemo(_ key: String, buddy id: String) {
        threads[key] = [
            ChatLine(from: nil, text: "move the theme controls into their own tab"),
            ChatLine(from: id, text: "Done. The controls now live in `Sources/Belay/Settings/ThemeTab.swift`, and I removed the old section from Sources/Belay/Settings/SettingsWindow.swift. I also fixed the tab name in docs/tickets.md.", steps: [ChatStep(label: "Edited ThemeTab.swift", toolId: "a", status: "done", detail: nil)]),
        ]
    }

    func demoLines(_ key: String, buddy id: String) {
        threads[key] = [
            ChatLine(from: nil, text: "create a new bot which handles my gym routine"),
            ChatLine(from: id, text: "I made a Crew buddy called **gym**. You can open it from your Crew buddy list."),
            ChatLine(from: id, text: "It will ask for your goals and schedule the first time you talk to it.", steps: [ChatStep(label: "Used create_buddy", toolId: "x", status: "done", detail: nil)]),
            ChatLine(from: nil, text: "nice"),
            ChatLine(from: id, text: "🎉"),
        ]
    }
    #endif

    func stopAgent(_ key: String) {
        stopped.insert(key)
        agentRunning.remove(key)
        CoreLink.shared.agentStop(workspace: key)
        if let i = openLine[key] { _ = i; openLine[key] = nil }
    }

    /// Emergency stop: every working chat stops at once on screen, and the core cancels every turn, refuses waiting cards and ends computer leases.
    func stopEverything() {
        for key in agentRunning { stopped.insert(key); openLine[key] = nil }
        agentRunning.removeAll()
        CoreLink.shared.agentStopAll()
    }

    func answer(_ key: String, option: String) {
        guard let a = approvals[key] else { return }
        CoreLink.shared.agentApprove(workspace: key, approval: a.id, option: option)
    }

    // MARK: events from the agent

    private func lineIndex(_ key: String) -> Int? {
        guard let id = openLine[key] else { return nil }
        return threads[key]?.lastIndex { $0.id == id }
    }

    /// The assistant message being written, started if there is none.
    private func openMessage(_ key: String) -> Int {
        if let i = lineIndex(key) { return i }
        var line = ChatLine(from: owner(of: key), text: "")
        // The first words of a turn a backup agent answers carry its name; later lines of the same turn do not repeat it.
        line.answeredBy = answerer.removeValue(forKey: key)
        threads[key, default: []].append(line)
        openLine[key] = line.id
        return threads[key]!.count - 1
    }

    /// Who speaks in a thread: the buddy a workspace belongs to, or the buddy itself when you talk to it directly.
    func owner(of key: String) -> String {
        if let w = WorkspaceStore.shared.workspace(key), buddy(w.buddy) != nil { return w.buddy }
        return buddy(key) != nil ? key : "beepo"
    }

    /// Ask the engine for what was said here before, once per thread per run of the app.
    func loadHistory(_ key: String) {
        guard !isDemo, threads[key]?.isEmpty ?? true, historyAsked.insert(key).inserted else { return }
        CoreLink.shared.agentHistory(key)
    }

    /// Threads where an approved rewind just finished: the next history from belayd replaces what is on screen (it may have been cut back).
    private var rewound: Set<String> = []

    /// Put a saved conversation back, unless something has already been said here since. On screen already, it only learns turn ids.

    private func restore(_ key: String, _ lines: [TranscriptLineDTO]) {
        let who = owner(of: key)
        func make(_ l: TranscriptLineDTO) -> ChatLine {
            var c = ChatLine(from: l.role == "you" ? nil : who, text: l.text, steps: l.steps.map { ChatStep(label: $0.label, toolId: $0.id, status: $0.status, detail: $0.detail) }, at: nil)
            c.turnId = l.turnId
            // A failover note saved in history: the same quiet marker as when it happened live.
            if let o = l.continuedOn { c.text = FailoverLogic.marker(o.name); c.marker = true; c.why = l.text }
            return c
        }
        if rewound.remove(key) != nil { threads[key] = lines.map(make); openLine[key] = nil; return }
        guard !lines.isEmpty else { return }
        if let have = threads[key], !have.isEmpty {
            // Already on screen: only learn which of your messages is which checkpoint (lines you just sent have no id yet).
            let mine = have.indices.filter { have[$0].from == nil }
            let ids = CheckpointLogic.align(localCount: mine.count, remote: lines.filter { $0.role == "you" }.map(\.turnId))
            for (n, id) in ids where threads[key]?[mine[n]].turnId != id { threads[key]?[mine[n]].turnId = id }
            return
        }
        threads[key] = lines.map(make)
    }

    func agentEvent(_ key: String, _ e: AgentEventDTO) {
        // What belayd holds for this chat is always drawn, even in the quiet after Stop.
        if e.kind == "steer" { applySteer(key, e); return }
        // A helper started by another agent works without you sending anything: any sign of life marks it as working.
        if stopped.contains(key) {
            // After Stop, drop what the agent still streams; its own "done" ends the quiet.
            if e.kind == "done" { stopped.remove(key) }
            return
        }
        if e.kind != "done" && e.kind != "approval.resolved" { agentRunning.insert(key) }
        switch e.kind {
        case "text":
            guard let t = e.text, !t.isEmpty else { return }
            let i = openMessage(key)
            threads[key]![i].text += t
        case "tool":
            guard let id = e.id else { return }
            let i = openMessage(key)
            if let j = threads[key]![i].steps.firstIndex(where: { $0.toolId == id }) {
                if let t = e.title, !t.isEmpty { threads[key]![i].steps[j].label = t }
                threads[key]![i].steps[j].status = e.status ?? "done"
                if let d = e.detail { threads[key]![i].steps[j].detail = d }
            } else if let t = e.title, !t.isEmpty {
                threads[key]![i].steps.append(ChatStep(label: t, toolId: id, status: e.status ?? "running", detail: e.detail))
            } else if let owner = threads[key]!.indices.reversed().first(where: { threads[key]![$0].steps.contains { $0.toolId == id } }),
                      let j = threads[key]![owner].steps.firstIndex(where: { $0.toolId == id }) {
                // The result arrives after the next message started: it still belongs to the row that asked.
                threads[key]![owner].steps[j].status = e.status ?? "done"
                if let d = e.detail { threads[key]![owner].steps[j].detail = d }
            }
        case "approval":
            guard let id = e.id, let options = e.options else { return }
            if !(queue[key] ?? []).contains(where: { $0.id == id }) {
                queue[key, default: []].append(AgentApproval(id: id, title: e.title ?? "The agent asks to continue", detail: e.detail, options: options))
            }
            syncApprovals(key)
        case "approval.resolved":
            queue[key]?.removeAll { $0.id == e.id }
            syncApprovals(key)
        case "queued":
            // Waiting is shown as its own row, not as working: the turn has not started (position 0: it has).
            if let p = e.position, p > 0 { queuePosition[key] = p } else { queuePosition[key] = nil }
        case "resumed":
            // Belay picked this up after a restart, or a backup agent took the message. A note, not words of yours.
            if let c = e.continuedOn {
                // Failover: one quiet line, and the reason in words when you hover it. The answer below carries the agent's name.
                var m = ChatLine(from: owner(of: key), text: FailoverLogic.marker(c.name), marker: true)
                m.why = e.message
                threads[key, default: []].append(m)
                answerer[key] = c.name
                openLine[key] = nil
            } else if let m = e.message { threads[key, default: []].append(ChatLine(from: owner(of: key), text: m)) }
        case "done":
            queuePosition[key] = nil
            answerer[key] = nil
            if agentRunning.contains(key) {
                if AppSettings.shared.readRepliesAloud, CallMode.shared.session == nil, let last = threads[key]?.last(where: { $0.from != nil && !$0.marker }) { Speaker.shared.toggle("auto-\(key)", text: last.text, buddy: last.from) }
            }
            // belayd is about to send the next message: keep the working row up so the box does not flicker between turns.
            if !steerBusy.contains(key) { agentRunning.remove(key) }
            queue[key] = nil
            syncApprovals(key)
            openLine[key] = nil
            if e.reason == "error" {
                let eng = e.engine ?? AgentPrefs.shared.resolved(thread: key)?.engine
                // The commands belayd found on this Mac (providers.setup) are the exact ones to copy; the built-in table is the fallback.
                let found = CoreLink.shared.providerSetup.first { $0.id == eng }
                let n = ErrorKindLogic.notice(kind: e.errorKind, engine: eng, message: e.message, signin: found?.signin?.command,
                                              install: found?.install.map(\.command).flatMap { $0.hasPrefix("See ") ? nil : $0 })
                threads[key, default: []].append(ChatLine(from: owner(of: key), text: n.headline, failed: true, notice: n))
            }
        case "plan":
            // The agent's plan is one row that updates in place; opening it lists every step.
            guard let entries = e.entries, !entries.isEmpty else { return }
            let i = openMessage(key)
            let done = entries.filter { $0.status == "done" }.count
            let now = entries.first { $0.status == "running" }?.text
            let label = "Plan: \(done) of \(entries.count) done" + (now.map { ", now \($0)" } ?? "")
            let detail = entries.map { ($0.status == "done" ? "[x] " : $0.status == "running" ? "[~] " : "[ ] ") + $0.text }.joined(separator: "\n")
            let status = done == entries.count ? "done" : "running"
            if let j = threads[key]![i].steps.firstIndex(where: { $0.toolId == "plan" }) {
                threads[key]![i].steps[j].label = label; threads[key]![i].steps[j].status = status; threads[key]![i].steps[j].detail = detail
            } else {
                threads[key]![i].steps.append(ChatStep(label: label, toolId: "plan", status: status, detail: detail))
            }
        default: break // started and thought: shown later
        }
    }

    /// What belayd holds for a chat changed: waiting messages, one that just went, or text it handed back (Stop, a refusal, a shutdown).
    private func applySteer(_ key: String, _ e: AgentEventDTO) {
        let waiting = e.waiting ?? [], returned = e.returned ?? []
        let previous = held[key] ?? []
        let metas = steerMeta[key] ?? []
        func build(_ item: SteerItemDTO, core: Bool) -> HeldMessage {
            let parts = metas.filter { item.text.contains($0.text) }
            let base = previous.first { $0.coreID == item.id } ?? parts.first ?? metas.last
            return HeldMessage(buddyID: base?.buddyID ?? key, text: item.text, shown: parts.flatMap(\.shown), attachments: parts.flatMap(\.attachments), pick: base?.pick, coreID: core ? item.id : nil, cutsIn: core && (previous.first { $0.coreID == item.id }?.cutsIn == true || (e.phase == "interrupting" && item.id == waiting.first?.id)))
        }
        let gone = Set(waiting.map(\.id)).union(returned.map(\.id))
        let local = previous.filter { $0.coreID == nil }
        var back: [HeldMessage] = []
        for item in returned where !local.contains(where: { $0.text == item.text }) { back.append(build(item, core: false)) }
        // A message that left the waiting list and was not handed back has been sent: it now shows in the chat and the buddy is working on it.
        func showSent(_ m: HeldMessage) {
            threads[key, default: []].append(ChatLine(from: nil, text: m.shown.isEmpty ? m.text : m.text + "\n\n" + m.shown.map { "📎 \($0)" }.joined(separator: "\n")))
            openLine[key] = nil
            stopped.remove(key)
            agentRunning.insert(key)
        }
        var sentNow: [HeldMessage] = previous.filter { $0.coreID != nil && !gone.contains($0.coreID!) }
        // The agent had already finished: belayd sent it straight away and it never waited.
        if sentNow.isEmpty, e.phase == "sent",
           let m = metas.first(where: { m in !waiting.contains { $0.text.contains(m.text) } && !returned.contains { $0.text.contains(m.text) } }) { sentNow = [m] }
        sentNow.forEach(showSent)
        let rebuilt = waiting.map { build($0, core: true) } + local + back
        held[key] = rebuilt.isEmpty ? nil : rebuilt
        steerMeta[key] = metas.filter { m in waiting.contains { $0.text.contains(m.text) } }
        if steerMeta[key]?.isEmpty == true { steerMeta[key] = nil }
        if waiting.isEmpty { steerBusy.remove(key) } else { steerBusy.insert(key) }
        if e.phase == "returned" && waiting.isEmpty && !stopped.contains(key) { agentRunning.remove(key) }
        if let why = e.why, !why.isEmpty { notice = why }
    }

    /// belayd says which turns are really running. A thread this app still shows as working that belayd does not know about missed its "done"
    /// (the connection dropped, or belayd restarted): let it go, so the Stop square does not stay for ever.
    func reconcileRunning(_ load: AgentLoadDTO) {
        guard !isDemo else { return }
        let stale = ThreadTurnLogic.staleRunning(since: runningSince.filter { !steerBusy.contains($0.key) && !stopped.contains($0.key) }, now: Date(), load: load)
        for key in stale { agentRunning.remove(key); queuePosition[key] = nil; openLine[key] = nil }
    }

    /// belayd handed the connection back after a restart: it forgot what it held, so those messages stay here as ones you send or remove yourself.
    func coreReconnected() {
        for (key, list) in held { held[key] = list.map { var m = $0; m.coreID = nil; return m } }
        steerMeta = [:]
        steerBusy = []
    }

    func agentRefused(_ key: String, _ why: String) {
        // A refused steer (the line was full, or it could not go) keeps your words and leaves the working buddy alone.
        if let m = steerMeta[key]?.popLast() {
            if steerMeta[key]?.isEmpty == true { steerMeta[key] = nil }
            if !(held[key] ?? []).contains(where: { $0.text == m.text && $0.coreID == nil }) { held[key, default: []].append(m) }
            notice = why
            return
        }
        agentRunning.remove(key)
        threads[key, default: []].append(ChatLine(from: owner(of: key), text: "I can't do that yet: \(why)."))
    }

    /// Hands the goal to the core as a task. Nothing runs until the plan comes back and you approve it.
    func startTask(goal: String, limit: Double?) {
        guard let b = current else { return }
        startTask(for: b.id, goal: goal, limit: limit)
    }

    func startTask(for id: String, goal: String, limit: Double?) {
        let text = goal.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty, let b = buddy(id) else { return }
        notice = nil
        if isDemo {
            tasks.insert(TaskEntry(id: "demo\(tasks.count)", buddy: b.id, goal: text, state: .planning, steps: [], moved: 0, maxMoney: limit, currency: nil,
                                   note: "Demo: nothing plans or runs here."), at: 0)
        } else {
            CoreLink.shared.createTask(buddy: b.id, goal: text, maxMoney: limit)
        }
    }

    /// approve, deny, stop. The core moves the task on; in the demo the card just records the press.
    func act(_ id: String, _ action: String) {
        if isDemo {
            guard let i = tasks.firstIndex(where: { $0.id == id }) else { return }
            if action == "stop" { tasks[i].state = .stopped; tasks[i].note = "You stopped it." }
            if action == "deny" { tasks[i].state = .stopped; tasks[i].note = "You said no." }
            if action == "approve" { tasks[i].state = .running; tasks[i].note = nil }
        } else {
            CoreLink.shared.taskAction(id, action)
        }
    }

    func setPaused(_ id: String, _ paused: Bool) {
        if isDemo, let i = routines.firstIndex(where: { $0.id == id }) { routines[i].paused = paused }
        else { CoreLink.shared.pauseRoutine(id, paused: paused) }
    }

    func removeRoutine(_ id: String) {
        if isDemo { routines.removeAll { $0.id == id } } else { CoreLink.shared.removeRoutine(id) }
    }

    /// Schedules a goal for the buddy on screen. When its time comes the core makes a task, which waits for your OK to its plan.
    func schedule(goal: String, every: RoutineRepeat, time: String, for id: String? = nil) {
        let text = goal.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty, let b = id.flatMap({ buddy($0) }) ?? current else { return }
        notice = nil
        if isDemo {
            routines.append(RoutineEntry(id: "demo-r\(routines.count + 1)", buddy: b.id, goal: text,
                                         when: every == .hourly ? "every hour" : "\(every == .daily ? "daily" : "weekdays") \(time)", next: nil, paused: false))
        } else {
            CoreLink.shared.createRoutine(buddy: b.id, goal: text, schedule: every.schedule(time: time))
        }
    }

    #if DEBUG
    /// `--buddies-demo`: sample crew, thread and routines, in memory only. Nothing is saved or sent anywhere.
    func loadDemo() {
        isDemo = true
        let now = Date()
        buddies = [
            BuddyEntry(id: "pip", sprite: .pip, name: "pip", job: "errands on your Mac", state: .working, detail: "playing something to focus", tiers: ["observe", "errands", "hands"]),
            BuddyEntry(id: "sprout", sprite: .sprout, name: "sprout", job: "code in your repos", state: .working, detail: "running tests", tiers: ["observe", "errands"]),
            BuddyEntry(id: "beepo", sprite: .beepo, name: "beepo", job: "routes your asks", state: .idle, detail: nil),
            BuddyEntry(id: "willo", sprite: .willo, name: "willo", job: "research with sources", state: .done, detail: "4 sources"),
            BuddyEntry(id: "otto", sprite: .otto, name: "otto", job: "inbox and calendar", state: .idle, detail: nil),
            BuddyEntry(id: "fizz", sprite: .fizz, name: "fizz", job: "music", state: .paused, detail: nil),
            BuddyEntry(id: "bramble", sprite: .sprout, name: "bramble", job: "the settings screen, in its own worktree", state: .working, detail: "editing Settings.swift"),
            BuddyEntry(id: "tester", sprite: .toby, name: "tester", job: "runs the tests", state: .working, detail: "running the suite", unread: true),
            BuddyEntry(id: "lint", sprite: .gloop, name: "lint", job: "checks style", state: .working, detail: "checking style", hidden: true),
            BuddyEntry(id: "docs", sprite: .fig, name: "docs", job: "keeps the docs in step", state: .idle, detail: nil, pinned: true),
        ]
        selected = "beepo"
        threads = [
            "beepo": [
                ChatLine(from: nil, text: "willo, find the Bun docs for Unix sockets", at: Date().addingTimeInterval(-86_400 - 600)),
                ChatLine(from: "beepo", text: "Handing that to willo.", at: Date().addingTimeInterval(-86_400 - 590)),
                ChatLine(from: "willo", text: "Bun.listen takes a unix path. The docs list `unix` next to `hostname`.", steps: [ChatStep(label: "searched the web · 2 s"), ChatStep(label: "read bun.sh/docs · 1 s")]),
                ChatLine(from: nil, text: "pip, open the PR in Safari when sprout is done"),
                ChatLine(from: "beepo", text: "pip is waiting on sprout. It will ask before it opens the PR."),
                ChatLine(from: nil, text: "make a gym routine for me, I train three days a week"),
                ChatLine(from: "beepo", text: "I couldn't finish. The agent stopped.", failed: true),
                ChatLine(from: nil, text: "summarise today's calendar"),
                { var m = ChatLine(from: "beepo", text: FailoverLogic.marker("OpenCode"), marker: true); m.why = "Claude Code is at its limit. Belay sent your message to OpenCode instead."; return m }(),
                { var l = ChatLine(from: "beepo", text: "Three things today: standup at 10, a design review at 2, and dinner at 7."); l.answeredBy = "OpenCode"; return l }(),
            ],
            "ws-theme": [
                ChatLine(from: nil, text: "Move the theme controls into their own tab, and keep the live preview working."),
                ChatLine(from: "bramble", text: "On it. I'm working in its own branch, so sprout's tests stay green. Plan: add a `Theme` tab, move the colour and type controls into it, then check the live preview.", steps: [ChatStep(label: "read 3 files"), ChatStep(label: "created worktree belay/theme-tab"), ChatStep(label: "edited SettingsWindow.swift · +86"), ChatStep(label: "ran swift build · 0 warnings")]),
                ChatLine(from: "bramble", text: "Build is clean. The new tab is one case in the enum:\n```swift\ncase theme = \"Theme\"\nvar symbol: String {\n    switch self {\n    case .theme: \"paintbrush\"\n    default: \"gearshape\"\n    }\n}\n```\nI asked tester to run the suite and lint to check style; both are working now."),
            ],
            "ws-flaky": [
                ChatLine(from: nil, text: "fix the flaky checkout test"),
                ChatLine(from: "sprout", text: "Found it: a race in the cart reducer. Running the suite again.", steps: [ChatStep(label: "edited cart.ts"), ChatStep(label: "ran bun test · 8 s")]),
            ],
            "bramble": [
                ChatLine(from: nil, text: "move the theme controls into their own tab"),
                ChatLine(from: "bramble", text: "On it. I'm working in its own branch, so sprout's tests stay green.", steps: [ChatStep(label: "created worktree bramble/theme-tab"), ChatStep(label: "edited Settings.swift")]),
            ],
            "sprout": [
                ChatLine(from: nil, text: "fix the flaky checkout test"),
                ChatLine(from: "sprout", text: "Found it: a race in the cart reducer. Running the suite again.", steps: [ChatStep(label: "edited cart.ts"), ChatStep(label: "ran bun test · 8 s")]),
            ],
        ]
        #if DEBUG
        // `--buddies-demo`: a reply with many tool steps and two pictures, to look at the collapsed row and the grid. `--long-chat` adds 500 lines.
        let pics = Self.demoPictures()
        threads["ws-theme", default: []].append(ChatLine(from: "bramble", text: "All green. Here is how the new tab looks, light, dark and accent.\n\n\(pics.map { "![theme](\($0))" }.joined(separator: " "))", steps:
            ["Read Settings.swift", "Read Theme.swift", "Ran ls Sources", "Ran cat Package.swift", "Ran rg \"Theme\"", "Edited SettingsWindow.swift", "Ran swift build · 41 s", "Ran bun test · 8 s"].map { ChatStep(label: $0) }))
        threads["ws-theme", default: []].append(ChatLine(from: "bramble", text: "", steps: [ChatStep(label: "Running cat Theme.swift", status: "running"), ChatStep(label: "Ran git status")]))
        if CommandLine.arguments.contains("--long-chat") {
            for i in 0..<250 {
                threads["ws-theme", default: []].append(ChatLine(from: nil, text: "Message \(i): please also adjust `padding` in row \(i)."))
                threads["ws-theme", default: []].append(ChatLine(from: "bramble", text: "Done with row \(i). I changed `padding` to \(i % 12) and checked the preview.\n```swift\nlet row\(i) = Padding(\(i % 12))\n```", steps: [ChatStep(label: "Read Row\(i).swift"), ChatStep(label: "Edited Row\(i).swift"), ChatStep(label: "Ran swift build")]))
            }
        }
        #endif
        buddies[buddies.firstIndex { $0.id == "fizz" }!].madeBy = "sprout"
        for k in ["tester", "lint", "docs"] { buddies[buddies.firstIndex { $0.id == k }!].madeBy = "bramble" }
        tasks = [
            TaskEntry(id: "d1", buddy: "pip", goal: "Open my browser and play something to focus", state: .running, steps: [
                TaskStepEntry(id: "1", label: "Open the browser", kind: "mac", status: "done"),
                TaskStepEntry(id: "2", label: "Search for a focus playlist", kind: "browse", status: "done"),
                TaskStepEntry(id: "3", label: "Press play", kind: "browse", status: "doing"),
            ], moved: 0, maxMoney: nil, currency: nil, note: nil),
            TaskEntry(id: "d2", buddy: "otto", goal: "Book a flight to Mumbai on Friday", state: .needsYou, steps: [
                TaskStepEntry(id: "1", label: "Search flights for Friday", kind: "browse", status: "done"),
                TaskStepEntry(id: "2", label: "Hold the 09:10 fare", kind: "spend", status: "done"),
                TaskStepEntry(id: "3", label: "Pay for the ticket", kind: "payment", status: "doing"),
            ], moved: 120, maxMoney: 150, currency: "USD", note: "You pay. Belay never types card or bank details; the page is yours."),
            TaskEntry(id: "d3", buddy: "beepo", goal: "Start trading with my money until it reaches 10,000", state: .blocked, steps: [],
                      moved: 0, maxMoney: 500, currency: "USD", note: "Trading isn't switched on: it needs a broker connection and a legal check first. Nothing was started."),
        ]
        routines = [
            RoutineEntry(id: "r1", buddy: "otto", goal: "Summarise my inbox and calendar", when: "weekdays 08:30", next: now.addingTimeInterval(3 * 3600), paused: false),
            RoutineEntry(id: "r2", buddy: "sprout", goal: "Run the tests on main", when: "every 2 hours", next: now.addingTimeInterval(40 * 60), paused: false),
            RoutineEntry(id: "r3", buddy: "willo", goal: "Check Bun release notes", when: "Mon 09:00", next: now.addingTimeInterval(3 * 86_400), paused: false),
            RoutineEntry(id: "r4", buddy: "fizz", goal: "Something calm at 22:00", when: "daily 22:00", next: nil, paused: true),
        ]
    }
    #endif

    #if DEBUG
    /// Three small pictures written to the temp folder, for the demo's picture grid.
    private static func demoPictures() -> [String] {
        let dir = NSTemporaryDirectory() + "belay-demo-pics"
        try? FileManager.default.createDirectory(atPath: dir, withIntermediateDirectories: true)
        return [("light", NSColor(white: 0.93, alpha: 1)), ("dark", NSColor(white: 0.14, alpha: 1)), ("accent", NSColor.systemTeal)].map { name, color in
            let path = "\(dir)/theme-\(name).png"
            let img = NSImage(size: NSSize(width: 480, height: 300), flipped: false) { r in
                color.setFill(); r.fill()
                NSColor.gray.withAlphaComponent(0.4).setFill()
                NSBezierPath(roundedRect: NSRect(x: 24, y: 200, width: 220, height: 76), xRadius: 12, yRadius: 12).fill()
                NSBezierPath(roundedRect: NSRect(x: 24, y: 24, width: 432, height: 150), xRadius: 12, yRadius: 12).fill()
                return true
            }
            if let t = img.tiffRepresentation, let rep = NSBitmapImageRep(data: t), let png = rep.representation(using: .png, properties: [:]) { try? png.write(to: URL(fileURLWithPath: path)) }
            return path
        }
    }
    #endif
}
