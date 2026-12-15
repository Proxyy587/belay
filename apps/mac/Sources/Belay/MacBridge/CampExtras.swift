import Foundation

// Rooms, notes and connectors, as the shell sees them (protocol v1: core/packages/protocol/src/{rooms,notes,connectors}.ts).
// belayd decides everything (who answers, what is kept, which limits hold); this file decodes, remembers what the screens show,
// and sends the user's choices back. The DTOs are hand-mirrored until the Swift codegen exists (ADR 0001): keep them in sync.

struct RoomMemberDTO: Decodable, Equatable { let buddy: String; let muted: Bool }
struct RoomDTO: Decodable, Equatable, Identifiable { let id: String; let name: String; let members: [RoomMemberDTO]; let createdAt: String }
struct HandoffDTO: Decodable, Equatable { let from: String; let to: String; let task: String; let hop: Int }
/// Who the auto-router chose for your message and why (T-24). `by`: model | keywords | lead | you.
struct RoomRouteDTO: Decodable, Equatable { let buddy: String; let reason: String; let by: String }
struct RoomMessageDTO: Decodable, Equatable, Identifiable {
    let id: String
    let at: String
    let kind: String            // you | buddy | handoff | system
    let from: String
    let to: [String]
    let text: String
    let handoff: HandoffDTO?
    var route: RoomRouteDTO? = nil
}
struct NoteDTO: Decodable, Equatable, Identifiable { let id: String; let kind: String; let text: String; let pinned: Bool; let createdAt: String; let updatedAt: String }
struct SuggestionDTO: Decodable, Equatable, Identifiable { let id: String; let buddy: String; let goal: String; let step: String; let at: String }
private struct SuggestionsData: Decodable { let suggestions: [SuggestionDTO] }

struct NoteProposalDTO: Decodable, Equatable, Identifiable { let id: String; let buddy: String; let kind: String; let text: String; let at: String }
struct ConnectorDTO: Decodable, Equatable, Identifiable {
    let id: String
    let name: String
    let transport: String       // stdio | http
    let command: [String]
    let url: String?
    let envKeys: [String]
    let buddies: [String]
    // Browser sign-in (ADR 0053). Absent from an older belayd, so optional.
    let auth: String?           // none | needs-signin | signing-in | signed-in | expired
    let account: String?
    let authError: String?
    let authErrorKind: String?
}
struct ConnectorToolDTO: Decodable, Equatable, Identifiable { let name: String; let description: String; var id: String { name } }
struct ProbeDTO: Decodable, Equatable { let id: String; let ok: Bool; let serverName: String?; let tools: [ConnectorToolDTO]; let error: String?; let needsSignIn: Bool? }
struct ToolSelectionDTO: Decodable, Equatable { let buddy: String; let only: Bool; let allow: [String]; let exclude: [String]; let tools: [String] }
struct TemplateDTO: Decodable, Equatable, Identifiable { let id: String; let name: String; let command: String; let note: String; let verified: Bool; let url: String?; let auth: String? }

/// What one member of a room is doing right now, built from the events that stream in. Cleared when its turn ends; the finished
/// reply then arrives as a message in the room's log.
struct RoomLive: Equatable {
    var text = ""
    var steps: [(id: String, label: String, status: String)] = []
    var approval: AgentApproval?
    static func == (a: RoomLive, b: RoomLive) -> Bool { a.text == b.text && a.approval == b.approval && a.steps.map(\.id) == b.steps.map(\.id) && a.steps.map(\.status) == b.steps.map(\.status) }
}

private struct Env<T: Decodable>: Decodable { let data: T }
private struct RoomsData: Decodable { let rooms: [RoomDTO] }
private struct RoomOne: Decodable { let room: RoomDTO }
private struct RoomGone: Decodable { let roomId: String }
private struct RoomMsg: Decodable { let roomId: String; let message: RoomMessageDTO }
private struct RoomEvt: Decodable { let roomId: String; let buddy: String; let event: AgentEventDTO }
private struct RoomHistory: Decodable { let roomId: String; let messages: [RoomMessageDTO] }
private struct Why: Decodable { let why: String }
private struct NotesData: Decodable { let buddy: String; let notes: [NoteDTO]; let proposals: [NoteProposalDTO]; let budgetTokens: Int }
private struct ProposalData: Decodable { let proposal: NoteProposalDTO }
private struct ConnectorsData: Decodable { let connectors: [ConnectorDTO] }
private struct TemplatesData: Decodable { let templates: [TemplateDTO] }
private struct ProbeData: Decodable { let probe: ProbeDTO }

// Plugins (protocol v1: core/packages/protocol/src/plugins.ts, ADR 0040). belayd plans and writes; this shows the plan and asks.
struct PluginFileDTO: Decodable, Hashable { let path: String; let bytes: Int; let executable: Bool }
struct PluginSkillDTO: Decodable, Hashable { let name: String; let files: [PluginFileDTO] }
struct PluginTargetDTO: Decodable, Hashable { let agent: String; let dir: String; let writes: [String]; let conflicts: [String] }
struct PluginPlanDTO: Decodable, Equatable {
    let planId: String; let source: String; let name: String; let version: String?; let description: String
    let skills: [PluginSkillDTO]; let targets: [PluginTargetDTO]; let diff: String; let warnings: [String]
}
struct PluginAgentsDTO: Decodable, Equatable { let claude: Bool; let codex: Bool }
struct InstalledPluginDTO: Decodable, Identifiable, Equatable {
    let id: String; let name: String; let version: String?; let description: String; let source: String; let skills: [String]; let agents: PluginAgentsDTO
}
private struct PluginStateData: Decodable { let plugins: [InstalledPluginDTO] }
private struct PluginPlanData: Decodable { let plan: PluginPlanDTO }
enum PluginIntent: Equatable { case install(source: String, agents: [String]); case enable(id: String, agent: String) }

// Paired devices (protocol v1: core/packages/protocol/src/remote.ts, ADR 0039). belayd decides; this only shows it.
struct RemoteDeviceDTO: Decodable, Identifiable, Equatable { let id: String; let name: String; let createdAt: Double; let lastSeen: Double? }
struct RemotePairingDTO: Decodable, Equatable { let code: String; let expiresAt: Double }
struct RemoteStateDTO: Decodable, Equatable {
    let enabled: Bool; let host: String; let port: Int; let listening: String?; let error: String?
    let devices: [RemoteDeviceDTO]; let pairing: RemotePairingDTO?
}

@MainActor
final class CampExtras: ObservableObject {
    static let shared = CampExtras()
    #if DEBUG
    /// `--buddies-demo` shows a sample suggestion so its card can be looked at.
    private init() {
        if CommandLine.arguments.contains(where: { $0.hasPrefix("--buddies-demo") }) {
            suggestions = [SuggestionDTO(id: "demo", buddy: "beepo", goal: "get stronger", step: "Plan my first week of workouts, three days, 45 minutes each", at: "")]
        }
    }
    #endif

    // Rooms
    @Published private(set) var rooms: [RoomDTO] = []
    @Published private(set) var logs: [String: [RoomMessageDTO]] = [:]
    /// room id, then buddy id
    @Published private(set) var live: [String: [String: RoomLive]] = [:]
    @Published var roomNotice: String?
    // Notes
    @Published private(set) var notes: [String: [NoteDTO]] = [:]
    @Published private(set) var proposals: [NoteProposalDTO] = []
    @Published private(set) var suggestions: [SuggestionDTO] = []
    @Published private(set) var noteBudget = 800
    @Published var noteNotice: String?
    // Connectors
    @Published private(set) var connectors: [ConnectorDTO] = []
    @Published private(set) var templates: [TemplateDTO] = []
    @Published private(set) var probes: [String: ProbeDTO] = [:]
    @Published private(set) var probing: Set<String> = []
    @Published private(set) var toolSelections: [String: ToolSelectionDTO] = [:]
    @Published var toolNotice: String?
    @Published var connectorNotice: String?
    // Plugins
    @Published private(set) var plugins: [InstalledPluginDTO] = []
    @Published var plan: PluginPlanDTO?
    @Published var planIntent: PluginIntent?
    @Published var pluginBusy = false
    @Published var pluginNotice: String?
    // Devices
    @Published private(set) var remote: RemoteStateDTO?

    private var historyAsked = Set<String>()
    private var core: CoreLink { CoreLink.shared }

    func attach(_ link: CoreLink) {
        link.onOther = { [weak self] type, data in self?.handle(type, data) }
        link.onReady = { [weak self] in self?.reload() }
    }

    func reload() {
        core.request("room.list")
        core.request("suggestion.list")
        core.request("connectors.list")
        core.request("connectors.catalog")
        core.request("remote.state.get")
        core.request("bridges.state.get")
        core.request("plugin.list")
    }

    func pluginPreview(source: String, agents: [String]) {
        pluginNotice = nil; plan = nil; pluginBusy = true
        planIntent = .install(source: source, agents: agents)
        core.request("plugin.preview", ["source": source, "agents": agents])
    }
    func pluginPreviewEnable(_ id: String, agent: String) {
        pluginNotice = nil; plan = nil; pluginBusy = true
        planIntent = .enable(id: id, agent: agent)
        core.request("plugin.preview", ["id": id, "agents": [agent]])
    }
    func pluginConfirm() {
        guard let plan, let intent = planIntent else { return }
        pluginBusy = true
        switch intent {
        case .install(let source, let agents): core.request("plugin.install", ["source": source, "planId": plan.planId, "agents": agents])
        case .enable(let id, let agent): core.request("plugin.enable", ["id": id, "agent": agent, "planId": plan.planId])
        }
    }
    func pluginCancel() { plan = nil; planIntent = nil; pluginBusy = false }
    func pluginDisable(_ id: String, agent: String) { core.request("plugin.disable", ["id": id, "agent": agent]) }
    func pluginRemove(_ id: String) { core.request("plugin.remove", ["id": id]) }

    func remoteConfigure(enabled: Bool, host: String, port: Int) { core.request("remote.config.set", ["enabled": enabled, "host": host, "port": port]) }
    func remotePair() { core.request("remote.pair.start") }
    func remoteRevoke(_ id: String) { core.request("remote.device.revoke", ["id": id]) }

    // MARK: requests

    func createRoom(name: String, members: [String]) { roomNotice = nil; core.request("room.create", ["name": name, "members": members]) }
    func removeRoom(_ id: String) { core.request("room.remove", ["roomId": id]) }
    func renameRoom(_ id: String, _ name: String) { core.request("room.rename", ["roomId": id, "name": name]) }
    func addMember(_ room: String, _ buddy: String) { core.request("room.member.add", ["roomId": room, "buddy": buddy]) }
    func removeMember(_ room: String, _ buddy: String) { core.request("room.member.remove", ["roomId": room, "buddy": buddy]) }
    func mute(_ room: String, _ buddy: String, _ muted: Bool) { core.request("room.member.mute", ["roomId": room, "buddy": buddy, "muted": muted]) }
    func loadRoom(_ id: String) { if historyAsked.insert(id).inserted { core.request("room.history", ["roomId": id]) } }
    func say(_ room: String, text: String, pick: AgentPick) {
        let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !t.isEmpty else { return }
        var run: [String: Any] = ["engine": pick.engine]
        if let m = pick.model { run["model"] = m }
        if let m = pick.mode { run["mode"] = m }
        if let e = pick.effort { run["effort"] = e }
        if let a = pick.account { run["account"] = a }
        roomNotice = nil
        core.request("room.send", ["roomId": room, "text": t, "run": run])
    }
    func stopRoom(_ id: String) { core.request("room.stop", ["roomId": id]) }
    func answer(_ room: String, buddy: String, approval: String, option: String) {
        core.request("room.approve", ["roomId": room, "buddy": buddy, "approvalId": approval, "optionId": option])
    }

    func loadNotes(_ buddy: String) { core.request("notes.list", ["buddy": buddy]) }
    func addNote(_ buddy: String, kind: String, text: String, pinned: Bool = false) { core.request("notes.add", ["buddy": buddy, "kind": kind, "text": text, "pinned": pinned]) }
    func editNote(_ buddy: String, id: String, kind: String?, text: String) {
        var d: [String: Any] = ["buddy": buddy, "id": id, "text": text]
        if let kind { d["kind"] = kind }
        core.request("notes.edit", d)
    }
    func deleteNote(_ buddy: String, id: String) { core.request("notes.delete", ["buddy": buddy, "id": id]) }
    func pinNote(_ buddy: String, id: String, _ pinned: Bool) { core.request("notes.pin", ["buddy": buddy, "id": id, "pinned": pinned]) }
    func acceptProposal(_ id: String, kind: String? = nil, text: String? = nil) {
        var d: [String: Any] = ["id": id]
        if let kind { d["kind"] = kind }
        if let text { d["text"] = text }
        core.request("notes.proposal.accept", d)
    }
    func dismissProposal(_ id: String) {
        proposals.removeAll { $0.id == id }
        core.request("notes.proposal.dismiss", ["id": id])
    }
    func suggestions(for buddy: String) -> [SuggestionDTO] { suggestions.filter { $0.buddy == buddy } }
    /// Do it sends the step to the buddy as if you had typed it; Not now and Don't suggest this only remember the choice.
    func act(on s: SuggestionDTO, _ action: String) {
        suggestions.removeAll { $0.id == s.id }
        core.request("suggestion.act", ["id": s.id, "action": action])
        if action == "do" { BuddyStore.shared.send(thread: s.buddy, from: s.buddy, text: s.step, pick: AgentPrefs.shared.resolved(thread: s.buddy)) }
    }
    func proposals(for buddy: String) -> [NoteProposalDTO] { proposals.filter { $0.buddy == buddy } }

    func addConnector(name: String, command: String?, url: String?, env: [String: String]) {
        connectorNotice = nil
        var d: [String: Any] = ["name": name]
        if let command, !command.isEmpty { d["command"] = command }
        if let url, !url.isEmpty { d["url"] = url }
        if !env.isEmpty { d["env"] = env }
        core.request("connectors.add", d)
    }
    func loadToolSelection(_ buddy: String) { core.request("tools.selection.get", ["buddy": buddy]) }
    func saveToolSelection(_ buddy: String, only: Bool, allow: [String], exclude: [String]) {
        toolNotice = nil
        core.request("tools.selection.set", ["buddy": buddy, "only": only, "allow": allow, "exclude": exclude])
    }
    func removeConnector(_ id: String) { probes[id] = nil; core.request("connectors.remove", ["id": id]) }
    func enable(_ id: String, buddy: String, _ on: Bool) { core.request("connectors.enable", ["id": id, "buddy": buddy, "enabled": on]) }
    func probe(_ id: String) {
        probing.insert(id)
        probes[id] = nil
        core.request("connectors.probe", ["id": id])
        DispatchQueue.main.asyncAfter(deadline: .now() + 20) { [weak self] in self?.probing.remove(id) }
    }

    // MARK: replies

    private func handle(_ type: String, _ data: Data) {
        let dec = JSONDecoder()
        switch type {
        case "room.list.result": if let r = try? dec.decode(Env<RoomsData>.self, from: data) { rooms = r.data.rooms }
        case "room.updated":
            if let r = try? dec.decode(Env<RoomOne>.self, from: data) {
                if let i = rooms.firstIndex(where: { $0.id == r.data.room.id }) { rooms[i] = r.data.room } else { rooms.append(r.data.room) }
            }
        case "room.removed": if let r = try? dec.decode(Env<RoomGone>.self, from: data) { rooms.removeAll { $0.id == r.data.roomId }; logs[r.data.roomId] = nil; live[r.data.roomId] = nil }
        case "room.message":
            if let r = try? dec.decode(Env<RoomMsg>.self, from: data) {
                logs[r.data.roomId, default: []].append(r.data.message)
                // A finished reply replaces what was streaming for that buddy.
                if r.data.message.kind == "buddy" { live[r.data.roomId]?[r.data.message.from] = nil }
            }
        case "room.history.result":
            if let r = try? dec.decode(Env<RoomHistory>.self, from: data) { if logs[r.data.roomId]?.isEmpty ?? true { logs[r.data.roomId] = r.data.messages } }
        case "room.event": if let r = try? dec.decode(Env<RoomEvt>.self, from: data) { apply(r.data.roomId, r.data.buddy, r.data.event) }
        case "room.refused": if let r = try? dec.decode(Env<Why>.self, from: data) { roomNotice = r.data.why }

        case "notes.result":
            if let r = try? dec.decode(Env<NotesData>.self, from: data) {
                notes[r.data.buddy] = r.data.notes
                proposals.removeAll { $0.buddy == r.data.buddy }
                proposals.append(contentsOf: r.data.proposals)
                noteBudget = r.data.budgetTokens
            }
        case "notes.proposal":
            if let r = try? dec.decode(Env<ProposalData>.self, from: data), !proposals.contains(where: { $0.id == r.data.proposal.id }) { proposals.append(r.data.proposal) }
        case "suggestion.result": if !BuddyStore.shared.isDemo, let r = try? dec.decode(Env<SuggestionsData>.self, from: data) { suggestions = r.data.suggestions }
        case "notes.refused": if let r = try? dec.decode(Env<Why>.self, from: data) { noteNotice = r.data.why }

        case "connectors.result": if let r = try? dec.decode(Env<ConnectorsData>.self, from: data) { connectors = r.data.connectors }
        case "connectors.catalog.result": if let r = try? dec.decode(Env<TemplatesData>.self, from: data) { templates = r.data.templates }
        case "connectors.probe.result": if let r = try? dec.decode(Env<ProbeData>.self, from: data) { probes[r.data.probe.id] = r.data.probe; probing.remove(r.data.probe.id) }
        case "tools.selection.result": if let r = try? dec.decode(Env<ToolSelectionDTO>.self, from: data) { toolSelections[r.data.buddy] = r.data }
        case "tools.selection.refused": if let r = try? dec.decode(Env<Why>.self, from: data) { toolNotice = r.data.why }
        case "plugin.state":
            if let r = try? dec.decode(Env<PluginStateData>.self, from: data) { plugins = r.data.plugins; plan = nil; planIntent = nil; pluginBusy = false }
        case "plugin.preview.result":
            if let r = try? dec.decode(Env<PluginPlanData>.self, from: data) { plan = r.data.plan; pluginBusy = false }
        case "plugin.refused":
            if let r = try? dec.decode(Env<Why>.self, from: data) { pluginNotice = r.data.why; pluginBusy = false; plan = nil }
        case "remote.state": if let r = try? dec.decode(Env<RemoteStateDTO>.self, from: data) { remote = r.data }
        case "bridges.state": BridgesStore.shared.apply(data)
        case "workflow.list.result", "workflow.started", "workflow.updated", "workflow.get.result", "workflow.refused", "team.pack.preview.result", "team.pack.done", "team.pack.refused", "skills.imported", "skills.exported":
            AutomationToolsStore.shared.receive(type, data)
        case "policy.result", "policy.suggested", "policy.active", "policy.blocked", "policy.refused", "worktree.plan.result", "worktree.create.result", "worktree.list.result", "worktree.remove.warning", "worktree.removed", "worktree.refused":
            ProjectSafetyStore.shared.receive(type, data)
        case "checks.state.result", "checks.refused": ChecksStore.shared.receive(type, data)
        case "fanout.started", "fanout.list.result", "recipe.list.result", "recipe.run.result", "scope.list.result", "scope.alarm", "merge.plan.result", "merge.result", "fanout.refused":
            ParallelStore.shared.receive(type, data)
        case "logins.result", "logins.refused", "connectors.signin.result": ServiceRowsStore.shared.receive(type, data)
        case "connectors.refused": if let r = try? dec.decode(Env<Why>.self, from: data) { connectorNotice = r.data.why }
        default: break
        }
    }

    private func apply(_ room: String, _ buddy: String, _ e: AgentEventDTO) {
        var l = live[room]?[buddy] ?? RoomLive()
        switch e.kind {
        case "text": l.text += e.text ?? ""
        case "tool":
            guard let id = e.id else { return }
            if let i = l.steps.firstIndex(where: { $0.id == id }) {
                if let t = e.title, !t.isEmpty { l.steps[i].label = t }
                l.steps[i].status = e.status ?? "done"
            } else if let t = e.title, !t.isEmpty { l.steps.append((id, t, e.status ?? "running")) }
        case "approval":
            guard let id = e.id, let options = e.options else { return }
            l.approval = AgentApproval(id: id, title: e.title ?? "The agent asks to continue", detail: e.detail, options: options)
        case "approval.resolved": l.approval = nil
        case "done":
            // The reply's words stay until the finished message arrives in the log (a moment later), so they never blink out.
            if l.text.isEmpty { live[room]?[buddy] = nil } else { l.approval = nil; live[room, default: [:]][buddy] = l }
            return
        default: return
        }
        live[room, default: [:]][buddy] = l
    }
}
