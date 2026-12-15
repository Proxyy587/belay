import SwiftUI

// Settings, Skills: how-to instructions you write once and a buddy follows when a task fits. A buddy is told only the name and the
// one-line description of the skills you switch on for it, and reads the full text when it uses one. A skill is your own text: it can
// never grant permission, so anything outward or risky still asks. Changing a skill keeps the old text; Restore brings one back.

struct SkillDTO: Decodable, Identifiable, Equatable {
    let id: String, name: String, description: String, body: String, buddies: [String], revisions: Int, updatedAt: String
}
struct SkillRevisionDTO: Decodable, Identifiable, Equatable { let n: Int, at: String, name: String, description: String, bytes: Int; var id: Int { n } }
struct SkillTemplateDTO: Decodable, Identifiable, Equatable { let key: String, name: String, description: String, body: String; var id: String { key } }

struct SkillsPage: View {
    @ObservedObject private var core = CoreLink.shared
    @ObservedObject private var store = BuddyStore.shared
    @State private var editing: String?          // skill id, or "new"
    @State private var name = ""
    @State private var summary = ""
    @State private var text = ""
    @State private var history: String?
    @ObservedObject private var tools = AutomationToolsStore.shared
    @State private var importSource = ""

    var body: some View {
        SPage(title: "Skills", subtitle: "Instructions you write once for your Crew buddies, like how you want a weekly report or a research brief done.") {
            if core.skills.isEmpty && editing == nil {
                SGroup { SRow(title: "No skills yet", detail: "Start from a template below, or write your own.") { EmptyView() } }
            }
            ForEach(core.skills) { s in card(s) }
            if editing != nil { editor }
            else { SGroup { SButton(title: "Write a skill", label: "New skill") { begin(nil) } } }
            SGroup(title: "Templates", footer: "Starting points in plain words. A template only fills the form; you read and change it before saving.") {
                ForEach(core.skillTemplates) { t in
                    SRow(title: t.name, detail: t.description) {
                        Button { begin(nil); name = t.name; summary = t.description; text = t.body } label: {
                            Text("Use").font(BC.text(12, .medium)).foregroundStyle(Tok.ink).padding(.horizontal, 12).frame(height: 28)
                                .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.field))
                        }.buttonStyle(.plain).bcPointer()
                    }
                }
            }
            importGroup
        }
        .onAppear { core.request("skills.list"); core.request("skills.templates") }
    }

    /// Bring in SKILL.md folders from a folder or a git address you name. They arrive switched off for every buddy and are read as untrusted text.
    private var importGroup: some View {
        SGroup(title: "Import skills", footer: tools.skillsNotice ?? "Point at a folder (or a git address) that holds SKILL.md files. Imported skills are switched off for every buddy until you turn them on, and they never grant permission.") {
            SRow(title: "From a folder or a git address") {
                HStack(spacing: 8) {
                    TextField("~/skills or https://…", text: $importSource).textFieldStyle(.plain).bcTextCursor().font(BC.mono(12)).foregroundStyle(Tok.ink)
                        .padding(.horizontal, 10).frame(width: 220, height: 28).background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.hover))
                        .onSubmit { tools.importSkills(from: importSource) }.accessibilityLabel("Folder or git address to import skills from")
                    chip("Choose a folder…") { chooseFolder() }
                    chip(tools.busy ? "Importing…" : "Import") { tools.importSkills(from: importSource) }
                        .disabled(SkillsImportLogic.source(importSource) == nil || tools.busy).opacity(SkillsImportLogic.source(importSource) == nil ? 0.5 : 1)
                }
            }
        }
    }

    private func chooseFolder() {
        let p = NSOpenPanel()
        p.canChooseDirectories = true; p.canChooseFiles = false; p.allowsMultipleSelection = false
        p.prompt = "Choose"; p.message = "Choose a folder that holds skills (folders with a SKILL.md)"
        if p.runModal() == .OK, let url = p.url { importSource = url.path }
    }

    private func card(_ s: SkillDTO) -> some View {
        SGroup(title: s.name) {
            SRow(title: s.description, detail: s.revisions > 0 ? "\(s.revisions) earlier version\(s.revisions == 1 ? "" : "s") kept" : nil) {
                HStack(spacing: 6) {
                    chip("Edit") { begin(s) }
                    chip("Export") { exportSkill(s.id) }
                    if s.revisions > 0 { chip(history == s.id ? "Hide history" : "History") { history = history == s.id ? nil : s.id; if history != nil { core.request("skills.revisions", ["id": s.id]) } } }
                }
            }
            if history == s.id {
                ForEach(core.skillRevisions[s.id] ?? []) { r in
                    SRow(title: r.name, detail: "\(r.bytes) characters · \(IssueLogic.ago(r.at.replacingOccurrences(of: #"\.\d+Z$"#, with: "Z", options: .regularExpression)))") {
                        chip("Restore") { core.request("skills.restore", ["id": s.id, "n": r.n]); history = nil }
                    }
                }
            }
            ForEach(store.buddies) { b in
                SRow(title: b.name, detail: s.buddies.contains(b.id) ? "On: it can use this skill" : nil) {
                    BCSwitch(isOn: Binding(get: { s.buddies.contains(b.id) }, set: { core.request("skills.enable", ["id": s.id, "buddy": b.id, "on": $0]) }), label: "\(b.name) can use this skill")
                }
            }
            SButton(title: "Delete", label: "Delete skill", destructive: true) { core.request("skills.delete", ["id": s.id]) }
        }
    }

    private var editor: some View {
        SGroup(title: editing == "new" ? "New skill" : "Edit skill", footer: core.skillNotice) {
            SRow(title: "Name") { field("Weekly report", $name) }
            SRow(title: "When to use it", detail: "One line. A Crew buddy sees this up front.") { field("when asked for a weekly summary", $summary) }
            TextEditor(text: $text).font(BC.text(12)).foregroundStyle(Tok.ink).scrollContentBackground(.hidden)
                .frame(height: 180).padding(8).background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.hover))
                .accessibilityLabel("Skill instructions")
            SButton(title: "Save", label: "Save skill") {
                var d: [String: Any] = ["name": name, "description": summary, "body": text]
                if let e = editing, e != "new" { d["id"] = e }
                core.skillNotice = nil
                core.request("skills.save", d)
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) { if core.skillNotice == nil { editing = nil } }
            }
            SButton(title: "Cancel", label: "Cancel") { editing = nil; core.skillNotice = nil }
        }
    }

    /// Writes the skill as a SKILL.md folder inside a folder you choose, so it can be shared or used by another tool.
    private func exportSkill(_ id: String) {
        let p = NSOpenPanel(); p.canChooseDirectories = true; p.canChooseFiles = false; p.canCreateDirectories = true
        p.prompt = "Export here"; p.message = "Choose where to write the skill folder"
        if p.runModal() == .OK, let url = p.url { tools.exportSkill(id, to: url) }
    }

    private func begin(_ s: SkillDTO?) {
        editing = s?.id ?? "new"; name = s?.name ?? ""; summary = s?.description ?? ""; text = s?.body ?? ""; core.skillNotice = nil
    }
    private func chip(_ title: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(title).font(BC.text(12, .medium)).foregroundStyle(Tok.ink).padding(.horizontal, 12).frame(height: 28)
                .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.field))
        }.buttonStyle(.plain).bcPointer()
    }
    private func field(_ prompt: String, _ t: Binding<String>) -> some View {
        TextField(prompt, text: t).textFieldStyle(.plain).bcTextCursor().font(BC.text(13)).foregroundStyle(Tok.ink)
            .padding(.horizontal, 10).frame(width: 300, height: 28).background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.hover))
    }
}
