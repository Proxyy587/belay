import SwiftUI
import AppKit
import UniformTypeIdentifiers

// Settings, Data: the vault (logins a buddy can use but never see), encrypted backups, and bringing memories in from another assistant.
// Belay's engine does the work. Nothing here ever shows a saved secret again: the vault lists names, sites and user names only, and a
// password you type is sent once and cleared from this window.

struct VaultEntryDTO: Decodable, Identifiable, Equatable {
    let name: String
    let site: String
    let username: String
    let createdAt: String
    let lastUsedAt: String?
    let reference: Bool
    var id: String { name }
}

struct DataPage: View {
    let accounts: AIAccounts
    @ObservedObject private var core = CoreLink.shared
    @ObservedObject private var store = BuddyStore.shared
    @State private var name = ""
    @State private var site = ""
    @State private var username = ""
    @State private var secret = ""
    @State private var backupPassword = ""
    @State private var importBuddy = ""
    @State private var importText = ""
    @State private var packBuddy = ""

    var body: some View {
        SPage(title: "Data", subtitle: "Logins your Crew buddies can use without seeing, a backup you can move to another Mac, and memories from other assistants.") {
            #if DEBUG
            if CommandLine.arguments.contains("--health") { HealthGroup(accounts: accounts) }
            #endif
            vault
            backups
            roles
            packs
            memories
            #if DEBUG
            if !CommandLine.arguments.contains("--health") { HealthGroup(accounts: accounts) }
            #else
            HealthGroup(accounts: accounts)
            #endif
        }
        .onAppear { core.request("vault.list") }
    }

    // MARK: vault

    private var vault: some View {
        Group {
            SGroup(title: "Vault", footer: core.vaultNotice ?? "A saved login is encrypted on this Mac. A Crew buddy can ask Belay to type it into the matching website, and you are asked each time. The Crew buddy never sees the value, and it is scrubbed from anything it reads back.") {
                if core.vault.isEmpty { SRow(title: "No saved logins", detail: "Add one below.") { EmptyView() } }
                ForEach(core.vault) { e in
                    SRow(title: e.name, detail: VaultRowText.detail(site: e.site, username: e.username, reference: e.reference)) {
                        Button { core.request("vault.delete", ["name": e.name]) } label: {
                            Text("Remove").font(BC.text(12, .medium)).foregroundStyle(Tok.danger).padding(.horizontal, 12).frame(height: 28)
                                .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.field))
                        }.buttonStyle(.plain)
                    }
                }
            }
            SGroup(title: "Add a login") {
                SRow(title: "Name", detail: "How a Crew buddy refers to it.") { field("github", $name) }
                SRow(title: "Website") { field("github.com", $site) }
                SRow(title: "User name", detail: "Optional.") { field("you@example.com", $username) }
                SRow(title: "Password or key", detail: "Or a 1Password reference like op://Private/GitHub/password. Belay asks your own 1Password each time and keeps no value.") { secureField($secret) }
                SButton(title: "Save", label: "Save login") {
                    core.request("vault.save", ["name": name.trimmingCharacters(in: .whitespaces), "site": site, "username": username, "secret": secret])
                    secret = ""
                    if core.vaultNotice == nil { name = ""; site = ""; username = "" }
                }
            }
        }
    }

    // MARK: backups

    private var backups: some View {
        SGroup(title: "Backups", footer: core.backupNotice ?? "One encrypted file with your Crew buddies, notes, Crew rooms, routines, reminders, reports, connectors and vault. Agent sign-ins are never in it. Use a password of at least 12 characters you will remember: it cannot be recovered.") {
            SRow(title: "Password") { secureField($backupPassword) }
            SButton(title: "Export a backup", detail: "Choose where to save it.", label: "Export…") {
                let p = NSSavePanel()
                p.nameFieldStringValue = "Belay backup.belaybackup"
                p.allowedContentTypes = [UTType(filenameExtension: "belaybackup") ?? .data]
                if p.runModal() == .OK, let url = p.url { core.backup("backup.export", path: url.path, password: backupPassword); backupPassword = "" }
            }
            SButton(title: "Restore a backup", detail: "Replaces your data with the file's. What it replaces is kept in a restore-undo folder. Belay must be restarted afterwards.", label: "Restore…") {
                let p = NSOpenPanel()
                p.allowsMultipleSelection = false; p.canChooseDirectories = false
                if p.runModal() == .OK, let url = p.url { core.backup("backup.import", path: url.path, password: backupPassword); backupPassword = "" }
            }
        }
    }

    // MARK: starting roles

    private var roles: some View {
        SGroup(title: "Starting roles", footer: core.packNotice ?? "Ready-made Crew buddies. Each starts as careful as any new Crew buddy: its notes wait for you to accept them and its skills start switched off. A role carries no tools, connectors or reach.") {
            ForEach(core.roleTemplates) { t in
                SRow(title: t.name, detail: "\(t.blurb)") {
                    Button { core.packNotice = nil; core.request("buddy.template.use", ["id": t.id]) } label: {
                        Text("Add").font(BC.text(12, .medium)).foregroundStyle(Tok.ink).padding(.horizontal, 12).frame(height: 28).background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.field))
                    }.buttonStyle(.plain)
                }
            }
        }
        .onAppear { core.request("buddy.template.list") }
    }

    // MARK: buddy packs

    private var packs: some View {
        SGroup(title: "Share a Crew buddy", footer: core.packNotice ?? "A Crew buddy as one file: its name, character, job, notes and the skills switched on for it. Never its tools, connectors, keys or logins. A Crew buddy you add from a file starts as careful as any new Crew buddy; its notes wait for you to accept them and its skills start switched off.") {
            SRow(title: "Crew buddy") {
                BCSegmented(items: store.buddies.prefix(6).map { ($0.id, $0.name) }, selection: Binding(get: { packBuddy.isEmpty ? (store.buddies.first?.id ?? "") : packBuddy }, set: { packBuddy = $0 }))
            }
            SButton(title: "Save a Crew buddy as a file", label: "Export…") {
                let id = packBuddy.isEmpty ? (store.buddies.first?.id ?? "") : packBuddy
                guard !id.isEmpty else { return }
                let p = NSSavePanel()
                p.nameFieldStringValue = "\(store.buddy(id)?.name ?? id).belaybuddy"
                p.allowedContentTypes = [UTType(filenameExtension: "belaybuddy") ?? .json]
                if p.runModal() == .OK, let url = p.url { core.packNotice = nil; core.request("buddy.pack.export", ["buddy": id, "path": url.path]) }
            }
            SButton(title: "Add a Crew buddy from a file", detail: "Only add files from people you trust.", label: "Import…") {
                let p = NSOpenPanel()
                p.allowsMultipleSelection = false; p.canChooseDirectories = false
                if p.runModal() == .OK, let url = p.url { core.packNotice = nil; core.request("buddy.pack.import", ["path": url.path]) }
            }
        }
    }

    // MARK: memories

    private var memories: some View {
        SGroup(title: "Bring memories in", footer: core.importNotice ?? "Paste what another assistant remembers about you, or a CLAUDE.md or AGENTS.md. Each line becomes a suggestion in the Crew buddy's Notes tab; nothing is kept until you accept it, and nothing in the text is run or obeyed.") {
            SRow(title: "For which Crew buddy") {
                BCSegmented(items: store.buddies.prefix(6).map { ($0.id, $0.name) }, selection: Binding(get: { importBuddy.isEmpty ? (store.buddies.first?.id ?? "") : importBuddy }, set: { importBuddy = $0 }))
            }
            TextEditor(text: $importText).font(BC.text(12)).foregroundStyle(Tok.ink).scrollContentBackground(.hidden)
                .frame(height: 120).padding(8).background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.hover))
                .accessibilityLabel("Memories to import")
            SButton(title: "Make suggestions", label: "Import") {
                let b = importBuddy.isEmpty ? (store.buddies.first?.id ?? "") : importBuddy
                guard !b.isEmpty, !importText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return }
                core.request("notes.import", ["buddy": b, "text": importText]); importText = ""
            }
        }
    }

    private func field(_ prompt: String, _ text: Binding<String>) -> some View {
        TextField(prompt, text: text).textFieldStyle(.plain).font(BC.text(13)).foregroundStyle(Tok.ink)
            .padding(.horizontal, 10).frame(width: 260, height: 28).background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.hover))
    }
    private func secureField(_ text: Binding<String>) -> some View {
        SecureField("", text: text).textFieldStyle(.plain).font(BC.mono(12)).foregroundStyle(Tok.ink)
            .padding(.horizontal, 10).frame(width: 260, height: 28).background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.hover))
    }
}
