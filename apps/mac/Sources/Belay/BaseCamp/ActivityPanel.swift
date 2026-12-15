import SwiftUI

// What the agent is doing with Belay's tools, live: the helpers it started, the terminals it opened (with their text), the browser tab it
// drives, and a Mac lease with a "Take back" button. Everything here is read from belayd; nothing is invented. Polling runs only while
// this tab is on screen, and only while something exists to look at.

struct ActivityPanel: View {
    @ObservedObject var store: BuddyStore
    @ObservedObject var work: WorkspaceStore
    @ObservedObject private var core = CoreLink.shared
    let workspace: WorkspaceEntry
    var openWorkspace: (String) -> Void
    /// Switch to the Terminal tab, on one shell or (nil) as it is.
    var showTerminal: (String?) -> Void = { _ in }

    private var helpers: [WorkspaceEntry] { work.workspaces.filter { $0.parent == workspace.id && !$0.archived } }
    private var mine: [TerminalDTO] { core.terminals.filter { $0.workspaceId == workspace.id } }
    private var rules: [AlwaysRuleDTO] { core.alwaysRules[workspace.id] ?? [] }
    private var subs: [SubagentDTO] { core.subagents[workspace.id] ?? [] }
    private var lines: [ActivityLine] { (core.activity[workspace.id] ?? []).reversed() }
    private var ports: [PortEntry] { core.workspacePorts[workspace.id] ?? [] }
    private var portCards: [PendingActionEntry] { core.pendingActions.filter { $0.workspaceId == workspace.id && $0.kind == "port.kill" } }
    private var browser: BrowserViewDTO? { core.browserViews[workspace.id].flatMap { $0.url == nil ? nil : $0 } }

    var body: some View {
        ScrollView(.vertical, showsIndicators: false) {
            VStack(alignment: .leading, spacing: 14) {
                if core.macLeases.contains(workspace.id) { lease }
                if !subs.isEmpty { SubagentsSection(workspace: workspace.id, subagents: subs) }
                if !helpers.isEmpty { helperList }
                portList
                rulesList
                HStack {
                    Text("Terminals").font(BC.text(12, .medium)).foregroundStyle(Tok.ink3)
                    Spacer(minLength: 0)
                    BCIconButton(symbol: "arrow.up.forward", label: "Open the Terminal tab", size: 24) { showTerminal(nil) }
                }
                if mine.isEmpty { Text("Shells keep running if you quit Belay, and come back when you open it again.").font(BC.text(11)).foregroundStyle(Tok.ink3).fixedSize(horizontal: false, vertical: true) }
                ForEach(mine) { t in TerminalRow(terminal: t) { showTerminal(t.id) } }
                if let b = browser { BrowserCard(view: b) { core.loadBrowser(workspace.id) } }
                if !lines.isEmpty { feed }
                if ActivityLogic.isEmpty(helpers: helpers.count, rules: rules.count, terminals: mine.count, hasBrowser: browser != nil, lines: lines.count, ports: ports.count, portCards: portCards.count, subagents: subs.count) { empty }
            }
            .padding(.horizontal, 12).padding(.bottom, 16)
        }
        .task(id: workspace.id) {
            // Look again every couple of seconds while this tab is open (cancelled when it closes or the workspace changes).
            while !Task.isCancelled {
                core.loadTerminals()
                core.loadPorts(workspace.id)
                if core.alwaysRules[workspace.id] == nil { core.loadRules(workspace.id) }
                if core.subagents[workspace.id] == nil { core.loadSubagents(workspace.id) }
                if core.activity[workspace.id]?.contains(where: { $0.kind == "browser" }) == true { core.loadBrowser(workspace.id) }
                // The terminal views get their bytes pushed; this look only keeps the list and "ended" marks fresh.
                try? await Task.sleep(nanoseconds: 2_000_000_000)
            }
        }
    }

    @State private var customCommand = ""
    /// Dev servers this workspace has running (belayd finds them by the folder their process works in). Open sends you to localhost in your
    /// browser; Stop only asks belayd, which answers with a card, and nothing is stopped until you say yes to it.
    private var portList: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text("PORTS").font(BC.text(10, .medium)).tracking(0.6).foregroundStyle(Tok.ink3)
            if let why = core.portsProblem[workspace.id] {
                Text(why).font(BC.text(11)).foregroundStyle(Tok.warning).fixedSize(horizontal: false, vertical: true)
            } else if core.workspacePorts[workspace.id] == nil && portCards.isEmpty {
                Text("Looking for dev servers…").font(BC.text(11)).foregroundStyle(Tok.ink3)
            } else if ports.isEmpty && portCards.isEmpty {
                Text("No dev server is running here. One you start in this workspace shows up with Open and Stop.").font(BC.text(11)).foregroundStyle(Tok.ink3).fixedSize(horizontal: false, vertical: true)
            }
            ForEach(ActivityLogic.shownPorts(ports, problem: core.portsProblem[workspace.id])) { p in
                HStack(spacing: 8) {
                    Text(String(p.port)).font(BC.mono(12)).foregroundStyle(Tok.ink)
                    Text(MigrateLogic.name(p)).font(BC.text(12)).foregroundStyle(Tok.ink2).lineLimit(1)
                    Spacer(minLength: 4)
                    if let url = MigrateLogic.safeURL(p) {
                        BCIconButton(symbol: "arrow.up.forward.app", label: "Open port \(p.port) in your browser", size: 22) { NSWorkspace.shared.open(url) }
                    }
                    BCIconButton(symbol: "stop.circle", label: "Stop \(MigrateLogic.name(p)) on port \(p.port)", size: 22) { core.askToStopPort(workspace.id, p) }
                }
                .padding(.horizontal, 10).frame(height: 32)
                .background(RoundedRectangle(cornerRadius: BC.rRow, style: .continuous).fill(BC.card))
            }
            ForEach(portCards) { ActionCard(action: $0, core: core) }
        }
    }

    /// What you told the agent it may always do here. Each can be taken back; anything else still asks.
    private var rulesList: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("Always allowed here").font(BC.text(12, .medium)).foregroundStyle(Tok.ink3)
            // Custom level: type one exact command line. Only that exact line skips the question.
            HStack(spacing: 8) {
                TextField("Allow one exact command, then Return", text: $customCommand).textFieldStyle(.plain).bcTextCursor()
                    .font(BC.text(12)).foregroundStyle(Tok.ink)
                    .onSubmit {
                        let c = customCommand.trimmingCharacters(in: .whitespacesAndNewlines)
                        guard !c.isEmpty else { return }
                        core.addExactRule(workspace.id, command: c); customCommand = ""
                    }
            }
            .padding(.horizontal, 10).frame(height: 32)
            .background(RoundedRectangle(cornerRadius: 9, style: .continuous).fill(BC.field))
            ForEach(rules) { r in
                HStack(spacing: 8) {
                    Text(r.label).font(BC.text(12)).foregroundStyle(Tok.ink2).lineLimit(1)
                    Spacer(minLength: 4)
                    BCIconButton(symbol: "xmark", label: "Ask again for: \(r.label)", size: 22) { core.removeRule(workspace.id, id: r.id) }
                }
                .padding(.horizontal, 10).frame(height: 32)
                .background(RoundedRectangle(cornerRadius: 9, style: .continuous).fill(BC.card))
            }
        }
    }

    private var empty: some View {
        Text("Nothing yet. When the agent starts a helper, opens a terminal or a web page, it shows here.")
            .font(BC.text(12)).foregroundStyle(Tok.ink3).fixedSize(horizontal: false, vertical: true).padding(.top, 8)
    }

    private var lease: some View {
        HStack(spacing: 10) {
            Image(systemName: "cursorarrow.rays").foregroundStyle(Tok.warning)
            VStack(alignment: .leading, spacing: 1) {
                Text("Using your Mac").font(BC.text(13, .medium)).foregroundStyle(Tok.ink)
                Text("It can look at the screen, click and type.").font(BC.text(11)).foregroundStyle(Tok.ink3)
            }
            Spacer(minLength: 4)
            Button { core.takeBackMac(workspace.id) } label: {
                Text("Take back").font(BC.text(12, .medium)).foregroundStyle(Tok.ink).padding(.horizontal, 10).frame(height: 26)
                    .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.field))
            }.buttonStyle(.plain).bcPointer()
        }
        .padding(12)
        .background(RoundedRectangle(cornerRadius: BC.rCard, style: .continuous).fill(BC.card))
        .overlay(RoundedRectangle(cornerRadius: BC.rCard, style: .continuous).strokeBorder(Tok.warning.opacity(0.5), lineWidth: 1))
    }

    private var helperList: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text("Helpers").font(BC.text(12, .medium)).foregroundStyle(Tok.ink3)
            ForEach(helpers) { h in
                let waiting = store.approvals[h.id] != nil
                let running = store.agentRunning.contains(h.id)
                Button { openWorkspace(h.id) } label: {
                    HStack(spacing: 8) {
                        Circle().fill(waiting ? Tok.warning : running ? Tok.live : Tok.ink3.opacity(0.5)).frame(width: 7, height: 7)
                        Text(h.title).font(BC.text(13)).foregroundStyle(Tok.ink).lineLimit(1)
                        Spacer(minLength: 4)
                        Text(waiting ? "needs you" : running ? "working" : "done").font(BC.text(11)).foregroundStyle(waiting ? Tok.warning : Tok.ink3)
                        Image(systemName: "chevron.right").font(.system(size: 9, weight: .semibold)).foregroundStyle(Tok.ink3)
                    }
                    .padding(.horizontal, 10).frame(height: 32).contentShape(Rectangle())
                    .background(RoundedRectangle(cornerRadius: BC.rRow, style: .continuous).fill(BC.card))
                }.buttonStyle(.plain).bcPointer()
            }
        }
    }

    private var feed: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text("Activity").font(BC.text(12, .medium)).foregroundStyle(Tok.ink3)
            ForEach(lines.prefix(12)) { l in
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    Text(l.title).font(BC.text(12)).foregroundStyle(Tok.ink2).lineLimit(1)
                    if let d = l.detail { Text(d).font(BC.text(11)).foregroundStyle(Tok.ink3).lineLimit(1).truncationMode(.middle) }
                }
            }
        }
    }
}

/// One shell, as a row. The shell itself is in the Terminal tab; a row here would otherwise be a second view of the same shell.
private struct TerminalRow: View {
    let terminal: TerminalDTO
    let open: () -> Void

    var body: some View {
        Button(action: open) {
            HStack(spacing: 8) {
                Image(systemName: "terminal").font(.system(size: 12)).foregroundStyle(Tok.ink2)
                Text(terminal.name).font(BC.text(13)).foregroundStyle(Tok.ink).lineLimit(1)
                Spacer(minLength: 4)
                Text(terminal.exit.map { "ended \($0)" } ?? "running").font(BC.text(11)).foregroundStyle(terminal.exit == nil ? Tok.ink3 : Tok.ink3)
                Image(systemName: "chevron.right").font(.system(size: 9, weight: .semibold)).foregroundStyle(Tok.ink3)
            }
            .padding(.horizontal, 10).frame(height: 32).contentShape(Rectangle())
            .background(RoundedRectangle(cornerRadius: BC.rRow, style: .continuous).fill(BC.card))
        }
        .buttonStyle(.plain).bcPointer().accessibilityLabel("Show terminal \(terminal.name)")
    }
}

private struct BrowserCard: View {
    let view: BrowserViewDTO
    let refresh: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 8) {
                Image(systemName: "globe").font(.system(size: 12)).foregroundStyle(Tok.ink2)
                Text(view.title?.isEmpty == false ? view.title! : (view.url ?? "")).font(BC.text(12, .medium)).foregroundStyle(Tok.ink).lineLimit(1)
                Spacer(minLength: 4)
                BCIconButton(symbol: "arrow.clockwise", label: "Refresh picture", size: 22, action: refresh)
            }
            .padding(.horizontal, 10).frame(height: 32)
            if let b64 = view.png, let d = Data(base64Encoded: b64), let img = NSImage(data: d) {
                Image(nsImage: img).resizable().scaledToFit().frame(maxWidth: .infinity)
            }
            if let u = view.url { Text(u).font(BC.text(11)).foregroundStyle(Tok.ink3).lineLimit(1).truncationMode(.middle).padding(10) }
        }
        .background(RoundedRectangle(cornerRadius: BC.rCard, style: .continuous).fill(BC.card))
        .clipShape(RoundedRectangle(cornerRadius: BC.rCard, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: BC.rCard, style: .continuous).strokeBorder(BC.line, lineWidth: 1))
    }
}
