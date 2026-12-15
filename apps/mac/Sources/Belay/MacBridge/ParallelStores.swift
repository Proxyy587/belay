import SwiftUI

/// Checks (T-42) and parallel work (T-47): what belayd said, and the requests that ask it. belayd detects, runs and decides; this holds answers.

@MainActor
final class ChecksStore: ObservableObject {
    static let shared = ChecksStore()
    @Published private(set) var rows: [String: [CheckRowDTO]] = [:]
    @Published private(set) var watching: Set<String> = []
    @Published var notice: [String: String] = [:]
    private var core: CoreLink { CoreLink.shared }
    private struct Env<T: Decodable>: Decodable { let data: T }
    private struct StateData: Decodable { let workspaceId: String; let watching: Bool; let rows: [CheckRowDTO] }
    private struct Refused: Decodable { let workspaceId: String?; let why: String }

    func load(_ ws: String) { core.request("checks.state", ["workspaceId": ws]) }
    func run(_ ws: String, ids: [String]? = nil) {
        notice[ws] = nil
        var d: [String: Any] = ["workspaceId": ws]
        if let ids { d["ids"] = ids }
        core.request("checks.run", d)
    }
    func setWatch(_ ws: String, _ on: Bool) { core.request("checks.watch", ["workspaceId": ws, "on": on]) }

    func receive(_ type: String, _ data: Data) {
        let dec = JSONDecoder()
        switch type {
        case "checks.state.result":
            if let r = try? dec.decode(Env<StateData>.self, from: data) {
                rows[r.data.workspaceId] = r.data.rows
                if r.data.watching { watching.insert(r.data.workspaceId) } else { watching.remove(r.data.workspaceId) }
            }
        case "checks.refused":
            if let r = try? dec.decode(Env<Refused>.self, from: data), let ws = r.data.workspaceId { notice[ws] = r.data.why }
        default: break
        }
    }
}

@MainActor
final class ParallelStore: ObservableObject {
    static let shared = ParallelStore()
    @Published private(set) var groups: [String: [FanoutGroupDTO]] = [:]
    @Published private(set) var recipes: [String: [RecipeDTO]] = [:]
    @Published private(set) var findings: [String: [RecipeFindingDTO]] = [:]   // "project/recipe"
    @Published private(set) var truncated: Set<String> = []
    @Published private(set) var alarms: [String: [ScopeAlarmDTO]] = [:]
    @Published private(set) var plans: [String: MergePlanDTO] = [:]
    @Published private(set) var results: [String: MergeResultDTO] = [:]
    @Published private(set) var busy: Set<String> = []
    @Published var notice: String?
    private var core: CoreLink { CoreLink.shared }
    private struct Env<T: Decodable>: Decodable { let data: T }
    private struct Why: Decodable { let why: String }
    private struct Started: Decodable { let group: FanoutGroupDTO; let skipped: [String] }
    private struct Groups: Decodable { let projectId: String; let groups: [FanoutGroupDTO] }
    private struct Recipes: Decodable { let projectId: String; let recipes: [RecipeDTO] }
    private struct Found: Decodable { let projectId: String; let id: String; let findings: [RecipeFindingDTO]; let truncated: Bool }
    private struct Alarms: Decodable { let workspaceId: String; let alarms: [ScopeAlarmDTO] }
    private struct One: Decodable { let alarm: ScopeAlarmDTO }
    private struct Plan: Decodable { let plan: MergePlanDTO }
    private struct Result: Decodable { let result: MergeResultDTO }

    static func key(_ project: String, _ recipe: String) -> String { "\(project)/\(recipe)" }

    func loadGroups(_ p: String) { core.request("fanout.list", ["projectId": p]) }
    func loadRecipes(_ p: String) { core.request("recipe.list", ["projectId": p]) }
    func saveRecipe(_ p: String, id: String, name: String, pattern: String, globs: [String], fix: String) {
        notice = nil
        core.request("recipe.save", ["projectId": p, "recipe": ["id": id, "name": name, "kind": "grep", "pattern": pattern, "globs": globs, "fix": fix]])
    }
    func deleteRecipe(_ p: String, _ id: String) { core.request("recipe.delete", ["projectId": p, "id": id]) }
    func runRecipe(_ p: String, _ id: String, workspace: String? = nil) {
        busy.insert(Self.key(p, id)); notice = nil
        var d: [String: Any] = ["projectId": p, "id": id]
        if let workspace { d["workspaceId"] = workspace }
        core.request("recipe.run", d)
    }
    func review(_ p: String, _ id: String, _ key: String, _ decision: String) {
        let k = Self.key(p, id)
        if let i = findings[k]?.firstIndex(where: { $0.key == key }) { findings[k]?[i].decision = decision }
        core.request("recipe.review", ["projectId": p, "id": id, "key": key, "decision": decision])
    }
    func start(_ p: String, findings f: [FanoutLogic.Finding], engine: String, mode: String?, instruction: String) {
        busy.insert("fanout"); notice = nil
        let list: [[String: Any]] = f.map { x in var d: [String: Any] = ["title": x.title, "detail": ""]; if let file = x.file { d["file"] = file }; if let l = x.line { d["line"] = l }; return d }
        var d: [String: Any] = ["projectId": p, "findings": list, "engine": engine, "instruction": instruction]
        if let mode { d["mode"] = mode }
        core.request("fanout.start", d)
    }
    func loadAlarms(_ ws: String) { core.request("scope.list", ["workspaceId": ws]) }
    func plan(_ ws: String) { core.request("merge.plan", ["workspaceId": ws]) }
    func merge(_ ws: String, checks: Bool) { busy.insert("merge.\(ws)"); results[ws] = nil; core.request("merge.run", ["workspaceId": ws, "runChecks": checks]) }

    func receive(_ type: String, _ data: Data) {
        let dec = JSONDecoder()
        switch type {
        case "fanout.started":
            busy.remove("fanout")
            if let r = try? dec.decode(Env<Started>.self, from: data) {
                groups[r.data.group.projectId, default: []].insert(r.data.group, at: 0)
                notice = r.data.skipped.isEmpty ? nil : "Not started: " + r.data.skipped.joined(separator: "; ")
            }
        case "fanout.list.result": if let r = try? dec.decode(Env<Groups>.self, from: data) { groups[r.data.projectId] = r.data.groups }
        case "recipe.list.result": if let r = try? dec.decode(Env<Recipes>.self, from: data) { recipes[r.data.projectId] = r.data.recipes }
        case "recipe.run.result":
            if let r = try? dec.decode(Env<Found>.self, from: data) {
                let k = Self.key(r.data.projectId, r.data.id)
                findings[k] = r.data.findings; busy.remove(k)
                if r.data.truncated { truncated.insert(k) } else { truncated.remove(k) }
            }
        case "scope.list.result": if let r = try? dec.decode(Env<Alarms>.self, from: data) { alarms[r.data.workspaceId] = r.data.alarms }
        case "scope.alarm": if let r = try? dec.decode(Env<One>.self, from: data) { alarms[r.data.alarm.workspaceId, default: []].append(r.data.alarm) }
        case "merge.plan.result": if let r = try? dec.decode(Env<Plan>.self, from: data) { plans[r.data.plan.workspaceId] = r.data.plan }
        case "merge.result":
            if let r = try? dec.decode(Env<Result>.self, from: data) {
                results[r.data.result.workspaceId] = r.data.result; busy.remove("merge.\(r.data.result.workspaceId)")
                plan(r.data.result.workspaceId)
            }
        case "fanout.refused":
            if let r = try? dec.decode(Env<Why>.self, from: data) { notice = r.data.why }
            busy.removeAll()
        default: break
        }
    }
}
