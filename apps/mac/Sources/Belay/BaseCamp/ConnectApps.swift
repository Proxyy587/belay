import SwiftUI

// Connect apps: one sheet to put an outside app in reach of your buddies. Apps that sign in with a token (GitHub, Slack, Notion, Figma) show a short
// numbered guide and a field; the token goes into the connector's private environment file and is never shown again. Apps that need a hosted
// sign-in (Google, Microsoft, Zoom, Dropbox, Jira) are listed so you can see what is coming, and cannot be connected yet. Behind each app is an
// ordinary connector (Settings, Connectors), so Check, per-buddy switches and tool selection all work on it. The command lines are
// UNVERIFIED: Belay has not run these servers.

struct AppEntry: Identifiable, Equatable {
    enum Kind { case token(command: String, fields: [(key: String, label: String)], steps: [String], link: String), remote(url: String), signIn }
    let id: String
    let name: String
    let blurb: String
    let symbol: String
    let tint: Color
    let category: String
    let kind: Kind
    static func == (a: AppEntry, b: AppEntry) -> Bool { a.id == b.id }

    static let all: [AppEntry] = [
        AppEntry(id: "github", name: "GitHub", blurb: "Issues, pull requests, and code", symbol: "chevron.left.forwardslash.chevron.right", tint: Color(hex: "#b79cf0"), category: "Code",
                 kind: .token(command: "npx -y @modelcontextprotocol/server-github", fields: [("GITHUB_PERSONAL_ACCESS_TOKEN", "Access token")],
                              steps: ["Open github.com/settings/tokens and make a new token.", "Tick the repo scope, and nothing you do not need.", "Paste the token here."], link: "https://github.com/settings/tokens")),
        AppEntry(id: "slack", name: "Slack", blurb: "Post updates and read channels", symbol: "number", tint: Color(hex: "#e58bb0"), category: "Communication",
                 kind: .token(command: "npx -y @modelcontextprotocol/server-slack", fields: [("SLACK_BOT_TOKEN", "Bot token (xoxb-…)"), ("SLACK_TEAM_ID", "Workspace ID (T…)")],
                              steps: ["Create an app at api.slack.com/apps for your workspace.", "Give it the channel read and chat write scopes, then install it.", "Paste the bot token and your workspace ID."], link: "https://api.slack.com/apps")),
        AppEntry(id: "notion", name: "Notion", blurb: "Search, read and write pages and databases", symbol: "doc.text", tint: Dyn.color(dark: "#d8d4cc", light: "#7b766c"), category: "Productivity",
                 kind: .token(command: "npx -y @notionhq/notion-mcp-server", fields: [("NOTION_TOKEN", "Integration token")],
                              steps: ["Make an integration at notion.so/profile/integrations.", "Copy its secret.", "Share the pages you want with it from Notion, then paste the secret here."], link: "https://www.notion.so/profile/integrations")),
        AppEntry(id: "figma", name: "Figma", blurb: "Files and comments", symbol: "pencil.and.ruler", tint: Color(hex: "#e57f6a"), category: "Design",
                 kind: .token(command: "npx -y figma-developer-mcp --stdio", fields: [("FIGMA_API_KEY", "Personal access token")],
                              steps: ["In Figma, open Settings, Security, Personal access tokens.", "Make a token that can read files.", "Paste it here."], link: "https://www.figma.com/settings")),
        AppEntry(id: "linear", name: "Linear", blurb: "Issues, projects and cycles", symbol: "circle.lefthalf.filled", tint: Color(hex: "#8f9bf0"), category: "Productivity",
                 kind: .remote(url: "https://mcp.linear.app/mcp")),
        AppEntry(id: "gmail", name: "Gmail", blurb: "Read and send email", symbol: "envelope.fill", tint: Color(hex: "#e5736b"), category: "Communication", kind: .signIn),
        AppEntry(id: "gcal", name: "Google Calendar", blurb: "See your schedule, and add or change events", symbol: "calendar", tint: Color(hex: "#6fb3f2"), category: "Productivity", kind: .signIn),
        AppEntry(id: "gdrive", name: "Google Drive", blurb: "Files your Crew buddies make or you open with them", symbol: "triangle.fill", tint: Color(hex: "#7cc98f"), category: "Productivity", kind: .signIn),
        AppEntry(id: "gdocs", name: "Google Docs", blurb: "Read and write documents", symbol: "doc.fill", tint: Color(hex: "#6fb3f2"), category: "Productivity", kind: .signIn),
        AppEntry(id: "gsheets", name: "Google Sheets", blurb: "Read and update spreadsheets", symbol: "tablecells.fill", tint: Color(hex: "#7cc98f"), category: "Productivity", kind: .signIn),
        AppEntry(id: "outlook", name: "Outlook", blurb: "Microsoft's email and calendar", symbol: "envelope.badge.fill", tint: Color(hex: "#6fb3f2"), category: "Communication", kind: .signIn),
        AppEntry(id: "zoom", name: "Zoom", blurb: "Meetings and recordings", symbol: "video.fill", tint: Color(hex: "#6f9bf2"), category: "Communication", kind: .signIn),
        AppEntry(id: "dropbox", name: "Dropbox", blurb: "Files and folders in your Dropbox", symbol: "shippingbox.fill", tint: Color(hex: "#6fb3f2"), category: "Productivity", kind: .signIn),
        AppEntry(id: "jira", name: "Jira", blurb: "Issues and sprints", symbol: "triangle.fill", tint: Color(hex: "#6f9bf2"), category: "Code", kind: .signIn),
    ]
    static let categories = ["All", "Productivity", "Communication", "Design", "Code"]
}

extension AppEntry {
    var facts: ConnectAppsLogic.Facts { .init(id: id, name: name, blurb: blurb, category: category) }
    @MainActor func linked(in connectors: [ConnectorDTO]) -> ConnectorDTO? { connectors.first { ConnectAppsLogic.connected(name: name, connectorNames: [$0.name]) } }
}

struct ConnectAppsSheet: View {
    @ObservedObject var nav: CampNav
    @ObservedObject private var extras = CampExtras.shared
    @State private var query = ""
    @State private var category = "All"
    @State private var open: String?
    @State private var values: [String: String] = [:]

    private func close() { withAnimation(Tok.open) { nav.connectApps = false } }

    var body: some View {
        let ids = ConnectAppsLogic.filter(AppEntry.all.map(\.facts), query: query, category: category)
        let shown = AppEntry.all.filter { ids.contains($0.id) }
        let count = AppEntry.all.filter { $0.linked(in: extras.connectors) != nil }.count
        ZStack {
            Color.black.opacity(0.55).ignoresSafeArea().onTapGesture { close() }
            VStack(alignment: .leading, spacing: 16) {
                HStack {
                    Text("Connect apps").font(BC.text(24, .semibold)).foregroundStyle(Tok.ink)
                    Spacer()
                    Text("\(count) connected").font(BC.text(13)).foregroundStyle(Tok.ink3)
                    BCIconButton(symbol: "xmark", label: "Close  esc", size: 30, round: true) { close() }
                }
                HStack(spacing: 8) {
                    Image(systemName: "magnifyingglass").font(.system(size: 13)).foregroundStyle(Tok.ink3)
                    TextField("Search across apps", text: $query).textFieldStyle(.plain).bcTextCursor().font(BC.text(14)).foregroundStyle(Tok.ink)
                }
                .padding(.horizontal, 14).frame(height: 40).background(Capsule().fill(BC.card))
                HStack(spacing: 8) {
                    ForEach(AppEntry.categories, id: \.self) { c in
                        Button { withAnimation(Tok.hover) { category = c } } label: {
                            Text(c).font(BC.text(13, .medium)).foregroundStyle(category == c ? BC.frame : Tok.ink)
                                .padding(.horizontal, 14).frame(height: 30).background(Capsule().fill(category == c ? Tok.ink : BC.card))
                        }.buttonStyle(.plain).bcPointer().accessibilityAddTraits(category == c ? .isSelected : [])
                    }
                }
                ScrollView(.vertical, showsIndicators: false) {
                    LazyVGrid(columns: [GridItem(.flexible(), spacing: 16), GridItem(.flexible(), spacing: 16)], alignment: .leading, spacing: 4) {
                        ForEach(shown) { app in row(app) }
                    }
                    if shown.isEmpty { Text("No app called that").font(BC.text(13)).foregroundStyle(Tok.ink3).padding(.top, 20) }
                    if let n = extras.connectorNotice { Text(n).font(BC.text(12)).foregroundStyle(Tok.warning).padding(.top, 8) }
                }
            }
            .padding(28)
            .frame(maxWidth: 940, maxHeight: 720)
            .background(RoundedRectangle(cornerRadius: 22, style: .continuous).fill(BC.sidebar))
            .overlay(RoundedRectangle(cornerRadius: 22, style: .continuous).strokeBorder(BC.line, lineWidth: 1))
            .shadow(color: .black.opacity(0.5), radius: 40, y: 12)
            .padding(32)
            Button("") { close() }.keyboardShortcut(.cancelAction).opacity(0).allowsHitTesting(false)
        }
        .onAppear { CoreLink.shared.request("connectors.list") }
        .accessibilityElement(children: .contain).accessibilityLabel("Connect apps")
    }

    private func row(_ app: AppEntry) -> some View {
        let linked = app.linked(in: extras.connectors)
        return VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 12) {
                Image(systemName: app.symbol).font(.system(size: 17, weight: .semibold)).foregroundStyle(app.tint)
                    .frame(width: 40, height: 40).background(RoundedRectangle(cornerRadius: 11, style: .continuous).fill(app.tint.opacity(0.14)))
                VStack(alignment: .leading, spacing: 2) {
                    Text(app.name).font(BC.text(14, .medium)).foregroundStyle(Tok.ink)
                    Text(app.blurb).font(BC.text(12.5)).foregroundStyle(Tok.ink3).lineLimit(1).truncationMode(.tail)
                }
                Spacer(minLength: 8)
                action(app, linked)
            }
            if open == app.id, linked == nil, case .token(_, let fields, let steps, let link) = app.kind { guide(app, fields, steps, link) }
        }
        .padding(8)
        .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(open == app.id ? BC.card : .clear))
    }

    @ViewBuilder private func action(_ app: AppEntry, _ linked: ConnectorDTO?) -> some View {
        if let linked {
            if linked.auth == "needs-signin" || linked.auth == "expired" {
                pill("Sign in", filled: true) { CoreLink.shared.request("connectors.signin", ["id": linked.id]) }.help("Opens your browser to sign in")
            } else if linked.auth == "signing-in" {
                pill("Waiting", filled: false) { CoreLink.shared.request("connectors.signin.cancel", ["id": linked.id]) }.help("Finish in your browser, or press to cancel")
            } else {
                pill("Connected", filled: false) { extras.removeConnector(linked.id) }.help("Press to disconnect")
            }
        } else {
            switch app.kind {
            case .signIn: Text("Soon").font(BC.text(12)).foregroundStyle(Tok.ink3).padding(.horizontal, 12).frame(height: 30).help("This app needs a hosted sign-in Belay does not have yet.")
            case .remote: pill("Connect", filled: true) { CoreLink.shared.request("connectors.connect", ["template": app.id]) }
            case .token: pill(open == app.id ? "Cancel" : "Connect", filled: true) { withAnimation(Tok.hover) { open = open == app.id ? nil : app.id } }
            }
        }
    }

    private func pill(_ title: String, filled: Bool, _ action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(title).font(BC.text(13, .medium)).foregroundStyle(Tok.ink).padding(.horizontal, 16).frame(height: 30)
                .background(Capsule().fill(filled ? BC.selected : BC.hover))
        }.buttonStyle(.plain).bcPointer().accessibilityLabel("\(title) \(title == "Connected" ? "(disconnect)" : "")")
    }

    private func guide(_ app: AppEntry, _ fields: [(key: String, label: String)], _ steps: [String], _ link: String) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            ForEach(Array(steps.enumerated()), id: \.offset) { i, s in
                HStack(alignment: .top, spacing: 8) {
                    Text("\(i + 1)").font(BC.text(11, .medium)).foregroundStyle(Tok.ink2).frame(width: 20, height: 20).background(Circle().fill(BC.hover))
                    Text(s).font(BC.text(12.5)).foregroundStyle(Tok.ink2).fixedSize(horizontal: false, vertical: true)
                }
            }
            ForEach(fields, id: \.key) { f in
                SecureField(f.label, text: Binding(get: { values[f.key] ?? "" }, set: { values[f.key] = $0 })).textFieldStyle(.plain).bcTextCursor().font(BC.mono(12)).foregroundStyle(Tok.ink)
                    .padding(.horizontal, 12).frame(height: 34).background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(BC.hover))
            }
            HStack(spacing: 8) {
                if let u = URL(string: link) { Button { NSWorkspace.shared.open(u) } label: { Text("Open the page").font(BC.text(12, .medium)).foregroundStyle(Tok.ink2) }.buttonStyle(.plain).bcPointer() }
                Spacer()
                if case .token(let cmd, _, _, _) = app.kind {
                    let ready = ConnectAppsLogic.ready(keys: fields.map(\.key), values: values)
                    Button {
                        var env: [String: String] = [:]
                        for f in fields { env[f.key] = values[f.key] ?? "" }
                        extras.addConnector(name: app.name, command: cmd, url: nil, env: env)
                        for f in fields { values[f.key] = nil }
                        open = nil
                    } label: {
                        Text("Save and connect").font(BC.text(13, .medium)).foregroundStyle(ready ? BC.frame : Tok.ink3).padding(.horizontal, 16).frame(height: 30)
                            .background(Capsule().fill(ready ? Tok.ink : BC.hover))
                    }.buttonStyle(.plain).bcPointer().disabled(!ready)
                }
            }
            Text("The token stays on this Mac in a private file and is never shown again.").font(BC.text(11.5)).foregroundStyle(Tok.ink3)
        }
        .padding(.leading, 52)
    }
}
