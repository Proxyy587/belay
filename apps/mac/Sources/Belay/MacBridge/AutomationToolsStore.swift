import AppKit
import SwiftUI

/// What belayd said about workflows, team packs and skill imports. The requests go through `CoreLink`; the answers arrive by
/// `CampExtras` and land here. belayd decides and asks first (a workflow's start and every approval step reach you as a question);
/// this holds the lists and one calm line for what just happened.
@MainActor
final class AutomationToolsStore: ObservableObject {
    static let shared = AutomationToolsStore()
    @Published private(set) var runs: [WorkflowRunDTO] = []
    @Published var workflowNotice: String?
    @Published private(set) var preview: (path: String, team: TeamPreviewDTO)?
    @Published var packNotice: String?
    @Published var skillsNotice: String?
    @Published private(set) var busy = false

    private var core: CoreLink { CoreLink.shared }
    private struct Env<T: Decodable>: Decodable { let data: T }
    private struct RunsData: Decodable { let runs: [WorkflowRunDTO] }
    private struct RunData: Decodable { let run: WorkflowRunDTO }
    private struct WhyData: Decodable { let why: String }
    private struct PackDone: Decodable { let kind: String; let buddies: Int; let routines: Int; let notes: Int; let skipped: [String] }
    private struct SkillsDone: Decodable {
        struct Skip: Decodable { let name: String; let why: String }
        let added: [String]; let skipped: [Skip]
    }

    // MARK: workflows

    func reloadWorkflows() { core.request("workflow.list") }

    /// Runs the file you chose. belayd asks you before it starts, and again at every approval step.
    func startWorkflow(file url: URL) {
        workflowNotice = nil
        guard let data = try? Data(contentsOf: url), data.count <= 200_000, let text = String(data: data, encoding: .utf8) else {
            workflowNotice = "That file can't be read as text, or it is bigger than 200 KB."; return
        }
        busy = true
        core.request("workflow.start", ["text": text, "format": WorkflowLogic.format(forFile: url.lastPathComponent)])
    }
    func cancelWorkflow(_ id: String) { core.request("workflow.cancel", ["id": id]) }

    // MARK: team packs

    func previewPack(file url: URL) {
        packNotice = nil; preview = nil; busy = true
        core.request("team.pack.preview", ["path": url.path])
        pendingPath = url.path
    }
    private var pendingPath = ""

    /// Only what the preview showed can be installed: the engine checks the hash.
    func installPreviewed() {
        guard let p = preview else { return }
        busy = true
        core.request("team.pack.install", ["path": p.path, "hash": p.team.hash])
    }
    func dismissPreview() { preview = nil }

    func exportPack(to url: URL, name: String?) {
        packNotice = nil; busy = true
        var d: [String: Any] = ["path": url.path, "buddies": [String]()]
        if let name, !name.isEmpty { d["name"] = name }
        core.request("team.pack.export", d)
    }

    // MARK: skills

    func exportSkill(_ id: String, to folder: URL) {
        skillsNotice = nil
        core.request("skills.export", ["id": id, "folder": folder.path])
    }

    func importSkills(from source: String) {
        skillsNotice = nil
        guard let s = SkillsImportLogic.source(source) else { skillsNotice = "Type a folder path or a git address."; return }
        busy = true
        core.request("skills.import", ["source": s])
        core.request("skills.list")
    }

    // MARK: answers

    func receive(_ type: String, _ data: Data) {
        let dec = JSONDecoder()
        switch type {
        case "workflow.list.result", "workflow.started":
            if let r = try? dec.decode(Env<RunsData>.self, from: data) {
                if type == "workflow.started" { for run in r.data.runs { upsert(run) } } else { runs = r.data.runs }
            }
            busy = false
        case "workflow.updated", "workflow.get.result":
            if let r = try? dec.decode(Env<RunData>.self, from: data) { upsert(r.data.run) }
        case "workflow.refused":
            if let r = try? dec.decode(Env<WhyData>.self, from: data) { workflowNotice = r.data.why }
            busy = false
        case "team.pack.preview.result":
            if let r = try? dec.decode(Env<TeamPreviewDTO>.self, from: data) { preview = (pendingPath, r.data) }
            busy = false
        case "team.pack.done":
            if let r = try? dec.decode(Env<PackDone>.self, from: data) {
                packNotice = PackLogic.done(kind: r.data.kind, buddies: r.data.buddies, routines: r.data.routines, notes: r.data.notes, skipped: r.data.skipped)
                preview = nil
            }
            busy = false
        case "team.pack.refused":
            if let r = try? dec.decode(Env<WhyData>.self, from: data) { packNotice = r.data.why }
            busy = false
        case "skills.exported":
            struct Out: Decodable { let path: String }
            if let r = try? dec.decode(Env<Out>.self, from: data) { skillsNotice = SkillsImportLogic.exported(path: r.data.path) }
        case "skills.imported":
            if let r = try? dec.decode(Env<SkillsDone>.self, from: data) { skillsNotice = SkillsImportLogic.done(added: r.data.added, skipped: r.data.skipped.map { ($0.name, $0.why) }) }
            busy = false
        default: break
        }
    }

    private func upsert(_ run: WorkflowRunDTO) {
        if let i = runs.firstIndex(where: { $0.id == run.id }) { runs[i] = run } else { runs.append(run) }
    }
}
