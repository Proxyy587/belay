import SwiftUI

// Settings, Connectors: MCP servers you add (a command to run, or a URL), switched on per buddy. Belay installs nothing and starts a
// server only when you check it or an enabled buddy's agent starts. Every tool a connector offers is outward and untrusted: the agent
// asks you first, per chat, and what comes back is marked untrusted. Environment values are stored in a private file and never shown again.

struct ConnectorsPage: View {
    @ObservedObject private var extras = CampExtras.shared
    @ObservedObject private var store = BuddyStore.shared
    @State private var name = ""
    @State private var command = ""
    @State private var url = ""
    @State private var env = ""
    @State private var remote = false

    var body: some View {
        SPage(title: "Connectors", subtitle: "Tools from outside Belay, such as files, the web or a database, through MCP servers you add. They are off for every Crew buddy until you switch them on.") {
            if extras.connectors.isEmpty {
                SGroup { SRow(title: "No connectors yet", detail: "Add one below, or start from a template. Nothing is installed for you.") { EmptyView() } }
            }
            ForEach(extras.connectors) { c in card(c) }
            addGroup
            templates
            SGroup(title: "Saved logins", footer: "Design note only, not built: a way to let a Crew buddy use a website you are signed in to, with each login switched on per Crew buddy and every use asking first. Belay would keep no passwords in its own files. See docs/Crew rooms-notes-connectors.md.") {
                SRow(title: "Not available yet") { EmptyView() }
            }
        }
        .onAppear { CoreLink.shared.request("connectors.list"); CoreLink.shared.request("connectors.catalog") }
    }

    private func card(_ c: ConnectorDTO) -> some View {
        let probe = extras.probes[c.id]
        return SGroup(title: c.name) {
            SRow(title: c.transport == "http" ? "Address" : "Command", detail: c.envKeys.isEmpty ? nil : "Environment: \(c.envKeys.joined(separator: ", ")) (values are hidden)") {
                Text(c.url ?? c.command.joined(separator: " ")).font(BC.mono(12)).foregroundStyle(Tok.ink2).lineLimit(2).truncationMode(.middle).frame(maxWidth: 320, alignment: .trailing).textSelection(.enabled)
            }
            SRow(title: "Check", detail: probe == nil ? "Starts it once and asks for its tools." : probe!.ok ? "\(probe!.serverName ?? "Server"): \(probe!.tools.count) tools" : probe!.error) {
                Button { extras.probe(c.id) } label: {
                    Text(extras.probing.contains(c.id) ? "Checking…" : "Check").font(BC.text(12, .medium)).foregroundStyle(Tok.ink).padding(.horizontal, 12).frame(height: 28).background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.field))
                }.buttonStyle(.plain).disabled(extras.probing.contains(c.id))
            }
            if let p = probe, p.ok {
                ForEach(p.tools) { t in SRow(title: t.name, detail: t.description.isEmpty ? nil : t.description) { EmptyView() } }
            }
            ForEach(store.buddies) { b in
                SRow(title: b.name, detail: c.buddies.contains(b.id) ? "On: it asks before each new chat uses it" : nil) {
                    BCSwitch(isOn: Binding(get: { c.buddies.contains(b.id) }, set: { extras.enable(c.id, buddy: b.id, $0) }))
                }
            }
            SButton(title: "Remove", label: "Remove connector", destructive: true) { extras.removeConnector(c.id) }
        }
    }

    private var addGroup: some View {
        SGroup(title: "Add a connector", footer: extras.connectorNotice ?? "Environment values, one per line as NAME=value, go in a private file on this Mac and are never shown or logged.") {
            SRow(title: "Name") { field("files", $name) }
            SSegment(title: "Kind", selection: $remote, options: [(false, "Command"), (true, "URL")])
            if remote { SRow(title: "URL", detail: "https only (http for this Mac).") { field("https://example.com/mcp", $url) } }
            else { SRow(title: "Command", detail: "Run directly, not through a shell: program and arguments.") { field("npx -y some-mcp-server", $command) } }
            SRow(title: "Environment", detail: "Optional.") {
                SecureField("NAME=value", text: $env).textFieldStyle(.plain).font(BC.mono(12)).foregroundStyle(Tok.ink)
                    .padding(.horizontal, 10).frame(width: 260, height: 28).background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.hover))
            }
            SButton(title: "Add", label: "Add connector") {
                extras.addConnector(name: name.trimmingCharacters(in: .whitespaces), command: remote ? nil : command, url: remote ? url : nil, env: Self.parse(env))
                if extras.connectorNotice == nil { name = ""; command = ""; url = ""; env = "" }
            }
        }
    }

    private var templates: some View {
        SGroup(title: "Templates", footer: "Well-known open-source servers, as command lines for you to read and confirm. Belay installs nothing, and has not run any of them (UNVERIFIED). A template only fills the form above.") {
            ForEach(extras.templates) { t in
                SRow(title: t.name, detail: t.note) {
                    Button { name = t.name; command = t.command; remote = false } label: {
                        Text("Use").font(BC.text(12, .medium)).foregroundStyle(Tok.ink).padding(.horizontal, 12).frame(height: 28).background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.field))
                    }.buttonStyle(.plain)
                }
            }
        }
    }

    private func field(_ prompt: String, _ text: Binding<String>) -> some View {
        TextField(prompt, text: text).textFieldStyle(.plain).font(BC.text(13)).foregroundStyle(Tok.ink)
            .padding(.horizontal, 10).frame(width: 260, height: 28).background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.hover))
    }

    /// "NAME=value" lines into a dictionary (a secure field is one line, so `;`-separated pairs also work). Names are checked again by belayd.
    static func parse(_ s: String) -> [String: String] {
        var out: [String: String] = [:]
        for part in s.split(whereSeparator: { $0 == "\n" || $0 == ";" }) {
            guard let eq = part.firstIndex(of: "=") else { continue }
            let k = part[..<eq].trimmingCharacters(in: .whitespaces), v = String(part[part.index(after: eq)...])
            if !k.isEmpty { out[k] = v }
        }
        return out
    }
}
