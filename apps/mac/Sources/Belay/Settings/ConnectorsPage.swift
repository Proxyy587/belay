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
    @State private var pickBuddy = ""
    @State private var only = false
    @State private var allowText = ""
    @State private var excludeText = ""
    /// An Add that belayd has not answered yet: the form is cleared only when the connector really appears, so a refusal keeps what was typed.
    @State private var adding = false
    @State private var shown = 0
    /// "Add custom" is closed by default: the page is service rows, and a token or URL field appears only here.
    @State private var customOpen = false

    var body: some View {
        SPage(title: "Connectors", subtitle: "Sign in to the services your Crew works with, and add tools from outside Belay. Each is off for every Crew buddy until you switch it on.") {
            LoginsGroup()
            appsGroup
            ForEach(extras.connectors) { c in card(c) }
            customGroup
            toolSelectionGroup
        }
        .onAppear { shown = extras.connectors.count; CoreLink.shared.request("connectors.list"); CoreLink.shared.request("connectors.catalog"); autoCheck() }
        .onChange(of: extras.connectors.map(\.id)) { autoCheck() }
        .onChange(of: extras.connectors.count) { _, n in
            if adding && n > shown { name = ""; command = ""; url = ""; env = ""; adding = false }
            shown = n
        }
        .onChange(of: extras.connectorNotice) { _, n in if n != nil { adding = false } }
    }

    private func card(_ c: ConnectorDTO) -> some View {
        let probe = extras.probes[c.id]
        return SGroup(title: c.name) {
            SRow(title: c.transport == "http" ? "Address" : "Command", detail: c.envKeys.isEmpty ? nil : "Environment: \(c.envKeys.joined(separator: ", ")) (values are hidden)") {
                Text(c.url ?? c.command.joined(separator: " ")).font(BC.mono(12)).foregroundStyle(Tok.ink2).lineLimit(2).truncationMode(.middle).frame(maxWidth: 320, alignment: .trailing).textSelection(.enabled)
            }
            if c.transport == "http", let a = c.auth, a != "none" || probe?.needsSignIn == true { signInRow(c) }
            SRow(title: "Check", detail: probe == nil ? (c.transport == "http" ? "Calls the address once and asks for its tools." : "Starts it once and asks for its tools.") : probe!.ok ? "\(probe!.serverName ?? "Server"): \(probe!.tools.count) tools" : probe!.error) {
                Button { extras.probe(c.id) } label: {
                    Text(extras.probing.contains(c.id) ? "Checking…" : "Check").font(BC.text(12, .medium)).foregroundStyle(Tok.ink).padding(.horizontal, 12).frame(height: 28).background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.field))
                }.buttonStyle(.plain).bcPointer().disabled(extras.probing.contains(c.id))
            }
            if let p = probe, p.ok {
                ForEach(p.tools) { t in SRow(title: t.name, detail: t.description.isEmpty ? nil : t.description) { EmptyView() } }
            }
            ForEach(store.buddies) { b in
                SRow(title: b.name, detail: c.buddies.contains(b.id) ? "On: it asks before each new chat uses it" : nil) {
                    BCSwitch(isOn: Binding(get: { c.buddies.contains(b.id) }, set: { extras.enable(c.id, buddy: b.id, $0) }), label: "\(b.name) can use this connector")
                }
            }
            SButton(title: "Remove", label: "Remove connector", destructive: true) { extras.removeConnector(c.id) }
        }
    }

    /// The hosted catalog: one click adds the server and opens the browser sign-in. No token or URL is typed.
    private var appsGroup: some View {
        let apps = extras.templates.filter { $0.url != nil }
        return SGroup(title: "Apps", footer: extras.connectorNotice ?? "Connect opens the app's own sign-in page in your browser. When you approve there, Belay is connected. Belay has not tested every server in this list.") {
            ForEach(apps) { t in
                let linked = extras.connectors.first { $0.url == t.url }
                if let c = linked {
                    let s = status(c)
                    ServiceRowView(name: t.name, status: s, detail: ServiceStatusLogic.detail(status: s, account: c.account ?? extras.probes[c.id]?.serverName, note: c.authError ?? extras.probes[c.id]?.error, setup: nil, hint: t.note), button: s.button, buttonEnabled: s.buttonEnabled, destructive: s == .connected) { act(c, s) }
                } else {
                    ServiceRowView(name: t.name, status: nil, detail: t.note, button: "Connect") { extras.connectorNotice = nil; CoreLink.shared.request("connectors.connect", ["template": t.id]) }
                }
            }
            if apps.isEmpty { Text("Asking belayd…").font(BC.text(12.5)).foregroundStyle(Tok.ink3).padding(.vertical, 10) }
        }
    }

    private func status(_ c: ConnectorDTO) -> ServiceStatus {
        ServiceStatusLogic.connector(auth: c.auth, errorKind: c.authErrorKind, probeOK: extras.probes[c.id]?.ok, probing: extras.probing.contains(c.id))
    }
    private func act(_ c: ConnectorDTO, _ s: ServiceStatus) {
        switch s {
        case .connected: extras.removeConnector(c.id)
        case .waiting: CoreLink.shared.request("connectors.signin.cancel", ["id": c.id])
        default: extras.connectorNotice = nil; CoreLink.shared.request("connectors.signin", ["id": c.id])
        }
    }
    /// A server that needs no sign-in is checked once so its row can say Connected or Error truthfully.
    private func autoCheck() {
        for c in extras.connectors where c.transport == "http" && (c.auth ?? "none") == "none" && extras.probes[c.id] == nil && !extras.probing.contains(c.id) && c.envKeys.isEmpty { extras.probe(c.id) }
    }
    /// The sign-in row of a connector card: a 401 shows Sign in here instead of a token field.
    private func signInRow(_ c: ConnectorDTO) -> some View {
        let s = status(c)
        return SRow(title: "Sign in", detail: ServiceStatusLogic.detail(status: s, account: c.account, note: c.authError ?? extras.probes[c.id]?.error, setup: nil, hint: "This server signs in through your browser.")) {
            Button { act(c, s == .connected ? .connected : s) } label: {
                Text(s == .connected ? "Sign out" : s.button).font(BC.text(12, .medium)).foregroundStyle(Tok.ink).padding(.horizontal, 12).frame(height: 28).background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.field))
            }.buttonStyle(.plain).bcPointer()
        }
    }

    /// Add custom: a command or an address, with an optional environment. Closed until asked for.
    private var customGroup: some View {
        VStack(alignment: .leading, spacing: 16) {
            SGroup {
                SRow(title: "Add custom", detail: "Your own MCP server, by command or by web address.") {
                    Button { withAnimation(Tok.hover) { customOpen.toggle() } } label: {
                        Text(customOpen ? "Hide" : "Add custom").font(BC.text(12, .medium)).foregroundStyle(Tok.ink).padding(.horizontal, 12).frame(height: 28).background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.field))
                    }.buttonStyle(.plain).bcPointer()
                }
            }
            if customOpen { addGroup; templates }
        }
    }

    private var addGroup: some View {
        SGroup(title: "Add a connector", footer: extras.connectorNotice ?? "Environment values, one per line as NAME=value, go in a private file on this Mac and are never shown or logged.") {
            SRow(title: "Name") { field("files", $name) }
            SSegment(title: "Kind", selection: $remote, options: [(false, "Command"), (true, "URL")])
            if remote { SRow(title: "URL", detail: "https only (http for this Mac).") { field("https://example.com/mcp", $url) } }
            else { SRow(title: "Command", detail: "Run directly, not through a shell: program and arguments.") { field("npx -y some-mcp-server", $command) } }
            SRow(title: "Environment", detail: "Optional.") {
                SecureField("NAME=value", text: $env).textFieldStyle(.plain).bcTextCursor().font(BC.mono(12)).foregroundStyle(Tok.ink)
                    .padding(.horizontal, 10).frame(width: 260, height: 28).background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.hover))
            }
            SButton(title: "Add", label: "Add connector") {
                adding = true
                extras.addConnector(name: name.trimmingCharacters(in: .whitespaces), command: remote ? nil : command, url: remote ? url : nil, env: Self.parse(env))
            }
        }
    }

    private var templates: some View {
        SGroup(title: "Templates", footer: "Well-known open-source servers, as command lines for you to read and confirm. Belay installs nothing, and has not run any of them. A template only fills the form above.") {
            ForEach(extras.templates.filter { $0.url == nil }) { t in
                SRow(title: t.name, detail: t.note) {
                    Button { name = t.name; command = t.command; remote = false } label: {
                        Text("Use").font(BC.text(12, .medium)).foregroundStyle(Tok.ink).padding(.horizontal, 12).frame(height: 28).background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.field))
                    }.buttonStyle(.plain).bcPointer()
                }
            }
        }
    }

    /// Tool selection per buddy: narrow the tools Belay lends that buddy's agents. Exclude wins. It only ever removes tools.
    private var toolSelectionGroup: some View {
        let sel = extras.toolSelections[pickBuddy]
        return SGroup(title: "Tool selection", footer: extras.toolNotice ?? "One name per line, or a prefix ending in *, such as browser_*. With the switch on, only the Allow list is offered (empty offers none). Otherwise every tool is offered except Exclude. Changes apply from the next turn.") {
            SRow(title: "Crew buddy") {
                BCDropdown(options: store.buddies.map { ($0.id, $0.name) }, selection: $pickBuddy, width: 180, placeholder: "Choose a Crew buddy")
            }
            SRow(title: "Only allow listed tools") { BCSwitch(isOn: $only, label: "Only allow listed tools") }
            SRow(title: "Allow") { editor($allowText) }
            SRow(title: "Exclude") { editor($excludeText) }
            if let sel, !sel.tools.isEmpty {
                SRow(title: "Tools Belay lends", detail: sel.tools.joined(separator: ", ")) { EmptyView() }
            }
            SButton(title: "Save tool selection", label: "Save tool selection") {
                extras.saveToolSelection(pickBuddy, only: only, allow: Self.lines(allowText), exclude: Self.lines(excludeText))
            }
        }
        .onAppear { if pickBuddy.isEmpty, let f = store.buddies.first { pickBuddy = f.id } ; if !pickBuddy.isEmpty { extras.loadToolSelection(pickBuddy) } }
        .onChange(of: pickBuddy) { extras.loadToolSelection(pickBuddy) }
        .onChange(of: extras.toolSelections[pickBuddy]) { _, v in
            if let v { only = v.only; allowText = v.allow.joined(separator: "\n"); excludeText = v.exclude.joined(separator: "\n") }
        }
    }

    private func editor(_ text: Binding<String>) -> some View {
        TextEditor(text: text).font(BC.mono(12)).foregroundStyle(Tok.ink).scrollContentBackground(.hidden)
            .padding(4).frame(width: 260, height: 64).background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.hover))
    }

    static func lines(_ s: String) -> [String] { s.split(whereSeparator: \.isNewline).map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty } }

    private func field(_ prompt: String, _ text: Binding<String>) -> some View {
        TextField(prompt, text: text).textFieldStyle(.plain).bcTextCursor().font(BC.text(13)).foregroundStyle(Tok.ink)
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
