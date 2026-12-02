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

    private var helpers: [WorkspaceEntry] { work.workspaces.filter { $0.parent == workspace.id && !$0.archived } }
    private var mine: [TerminalDTO] { core.terminals.filter { $0.workspaceId == workspace.id } }
    private var rules: [AlwaysRuleDTO] { core.alwaysRules[workspace.id] ?? [] }
    private var lines: [ActivityLine] { (core.activity[workspace.id] ?? []).reversed() }
    private var browser: BrowserViewDTO? { core.browserViews[workspace.id].flatMap { $0.url == nil ? nil : $0 } }

    var body: some View {
        ScrollView(.vertical, showsIndicators: false) {
            VStack(alignment: .leading, spacing: 14) {
                if core.macLeases.contains(workspace.id) { lease }
                if !helpers.isEmpty { helperList }
                if !rules.isEmpty { rulesList }
                HStack {
                    Text("TERMINALS").font(BC.text(10, .medium)).tracking(0.6).foregroundStyle(Tok.ink3)
                    Spacer(minLength: 0)
                    BCIconButton(symbol: "plus", label: "New terminal in this folder", size: 24) { core.openTerminal(workspace.id) }
                }
                if mine.isEmpty { Text("Shells keep running if you quit Belay, and come back when you open it again.").font(BC.text(11)).foregroundStyle(Tok.ink3).fixedSize(horizontal: false, vertical: true) }
                ForEach(mine) { TerminalCard(terminal: $0) }
                if let b = browser { BrowserCard(view: b) { core.loadBrowser(workspace.id) } }
                if !lines.isEmpty { feed }
                if helpers.isEmpty && rules.isEmpty && mine.isEmpty && browser == nil && lines.isEmpty { empty }
            }
            .padding(.horizontal, 12).padding(.bottom, 16)
        }
        .task(id: workspace.id) {
            // Look again every couple of seconds while this tab is open (cancelled when it closes or the workspace changes).
            while !Task.isCancelled {
                core.loadTerminals()
                if core.alwaysRules[workspace.id] == nil { core.loadRules(workspace.id) }
                if core.activity[workspace.id]?.contains(where: { $0.kind == "browser" }) == true { core.loadBrowser(workspace.id) }
                for t in core.terminals where t.workspaceId == workspace.id { core.readTerminal(t.id) }
                try? await Task.sleep(nanoseconds: mine.isEmpty ? 2_000_000_000 : 800_000_000)
            }
        }
    }

    /// What you told the agent it may always do here. Each can be taken back; anything else still asks.
    private var rulesList: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("ALWAYS ALLOWED HERE").font(BC.text(10, .medium)).tracking(0.6).foregroundStyle(Tok.ink3)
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
            }.buttonStyle(.plain)
        }
        .padding(12)
        .background(RoundedRectangle(cornerRadius: BC.rCard, style: .continuous).fill(BC.card))
        .overlay(RoundedRectangle(cornerRadius: BC.rCard, style: .continuous).strokeBorder(Tok.warning.opacity(0.5), lineWidth: 1))
    }

    private var helperList: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text("HELPERS").font(BC.text(10, .medium)).tracking(0.6).foregroundStyle(Tok.ink3)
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
                }.buttonStyle(.plain)
            }
        }
    }

    private var feed: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text("ACTIVITY").font(BC.text(10, .medium)).tracking(0.6).foregroundStyle(Tok.ink3)
            ForEach(lines.prefix(12)) { l in
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    Text(l.title).font(BC.text(12)).foregroundStyle(Tok.ink2).lineLimit(1)
                    if let d = l.detail { Text(d).font(BC.text(11)).foregroundStyle(Tok.ink3).lineLimit(1).truncationMode(.middle) }
                }
            }
        }
    }
}

private struct TerminalCard: View {
    let terminal: TerminalDTO
    @ObservedObject private var core = CoreLink.shared
    @State private var line = ""

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 8) {
                Image(systemName: "terminal").font(.system(size: 12)).foregroundStyle(Tok.ink2)
                Text(terminal.name).font(BC.text(12, .medium)).foregroundStyle(Tok.ink)
                if let e = terminal.exit { Text("ended \(e)").font(BC.text(11)).foregroundStyle(Tok.ink3) }
                Spacer(minLength: 4)
                BCIconButton(symbol: "xmark", label: "Close terminal", size: 22) { core.closeTerminal(terminal.id) }
            }
            .padding(.horizontal, 10).frame(height: 32)
            Text(core.terminalText[terminal.id].map { $0.isEmpty ? " " : $0 } ?? " ")
                .font(BC.mono(11)).foregroundStyle(Tok.ink2).textSelection(.enabled)
                .frame(maxWidth: .infinity, minHeight: 60, maxHeight: 200, alignment: .bottomLeading).clipped()
                .padding(10)
                .background(Color.black.opacity(0.25))
            if terminal.exit == nil {
                HStack(spacing: 6) {
                    Text("$").font(BC.mono(11)).foregroundStyle(Tok.ink3)
                    TextField("Type here and press Return", text: $line).textFieldStyle(.plain).font(BC.mono(11)).foregroundStyle(Tok.ink)
                        .onSubmit { core.writeTerminal(terminal.id, line + "\r"); line = "" }
                    Button { core.writeTerminal(terminal.id, "\u{03}") } label: { Text("^C").font(BC.mono(10)).foregroundStyle(Tok.ink2).padding(.horizontal, 6).frame(height: 20).background(RoundedRectangle(cornerRadius: 5, style: .continuous).fill(BC.hover)) }
                        .buttonStyle(.plain).help("Interrupt")
                }
                .padding(.horizontal, 10).frame(height: 30)
            }
        }
        .background(RoundedRectangle(cornerRadius: BC.rCard, style: .continuous).fill(BC.card))
        .clipShape(RoundedRectangle(cornerRadius: BC.rCard, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: BC.rCard, style: .continuous).strokeBorder(BC.line, lineWidth: 1))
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
