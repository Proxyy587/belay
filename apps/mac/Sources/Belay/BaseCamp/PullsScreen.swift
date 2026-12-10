import SwiftUI
import AppKit

// Base camp page "Pull requests" (B-054): the open PRs you made and the ones waiting on you, across your projects, through your own
// gh. belayd lists; this shows it. One quiet row per PR: title, where it is, and two small chips (checks, review). "Review" opens the
// PR into the same Changes tab and review comments as your own work, where "Send to agent" is. Merging stays behind cards.

// MARK: - Sidebar (the three lists)

struct PullsSidebarList: View {
    @ObservedObject var nav: CampNav
    @ObservedObject private var core = CoreLink.shared

    var body: some View {
        VStack(alignment: .leading, spacing: 1) {
            ForEach(PullsFilter.allCases, id: \.self) { f in
                let on = nav.pullsFilter == f
                let n = PullsLogic.filter(core.pulls.items, f).count
                Button { withAnimation(Tok.hover) { nav.pullsFilter = f; nav.open(.pulls) } } label: {
                    HStack(spacing: 8) {
                        Text(f.title).font(BC.text(13, .medium)).foregroundStyle(on ? Tok.ink : Tok.ink2)
                        Spacer(minLength: 0)
                        if n > 0 { Text("\(n)").font(BC.text(12)).foregroundStyle(Tok.ink3) }
                    }
                    .padding(.horizontal, 10).padding(.vertical, 7)
                    .background(RoundedRectangle(cornerRadius: BC.rRow, style: .continuous).fill(on ? BC.selected : .clear))
                    .contentShape(Rectangle())
                }
                .buttonStyle(.bcRow).accessibilityLabel("\(f.title), \(n)").accessibilityAddTraits(on ? .isSelected : [])
            }
        }
    }
}

// MARK: - Page

struct PullsScreen: View {
    @ObservedObject var nav: CampNav
    @ObservedObject private var core = CoreLink.shared
    @State private var open: Set<String> = []
    @State private var showHosts = false

    #if DEBUG
    private static var demo: String? { let a = CommandLine.arguments; guard let i = a.firstIndex(of: "--demo-pulls") else { return nil }; return a.indices.contains(i + 1) && !a[i + 1].hasPrefix("--") ? a[i + 1] : "" }
    #endif
    private static var demoOff: Bool {
        #if DEBUG
        return demo == nil
        #else
        return true
        #endif
    }
    private var rows: [PullEntry] { PullsLogic.filter(core.pulls.items, nav.pullsFilter) }

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 8) {
                Image(systemName: "arrow.triangle.branch").font(.system(size: 13)).foregroundStyle(Tok.ink2)
                Text("Pull requests").font(BC.text(13, .medium)).foregroundStyle(Tok.ink)
                Text(nav.pullsFilter.title).font(BC.text(13)).foregroundStyle(Tok.ink3)
                Spacer(minLength: 0)
                if core.pullsBusy { ProgressView().controlSize(.small).scaleEffect(0.7).accessibilityLabel("Refreshing") }
                BCIconButton(symbol: "key", label: "Git hosts: GitLab, Bitbucket, Forgejo, Azure DevOps") { showHosts = true }
                BCIconButton(symbol: "arrow.clockwise", label: "Refresh") { core.listPulls() }
            }
            .padding(.horizontal, 16).frame(height: 44)
            content
        }
        .onAppear {
            #if DEBUG
            if let d = Self.demo { core.demoPulls(problem: d); nav.pullsFilter = PullsLogic.defaultFilter(core.pulls.items); return }
            #endif
        }
        .onAppear { if Self.demoOff, !core.pulls.loaded || Date().timeIntervalSince(core.pulls.at ?? .distantPast) > 30 { core.listPulls() }; adoptFilter() }
        .onChange(of: core.state) { _, s in if s == .ready && Self.demoOff { core.listPulls() } }
        .task { while !Task.isCancelled { try? await Task.sleep(for: .seconds(60)); if !Task.isCancelled, Self.demoOff { core.listPulls() } } }
        .sheet(isPresented: $showHosts) { GitHostsSheet(core: core) { showHosts = false } }
        .onChange(of: core.pullOpened) { _, id in
            guard let id else { return }
            core.consumePullOpened()
            core.reviewFocus = id
            withAnimation(Tok.open) { nav.open(.workspace(id)) }
        }
    }

    /// The first time the list arrives, land on a list that has rows.
    private func adoptFilter() {
        if core.pulls.loaded, rows.isEmpty { nav.pullsFilter = PullsLogic.defaultFilter(core.pulls.items) }
    }

    @ViewBuilder private var content: some View {
        if core.state != .ready {
            message("The engine isn't running", "Pull requests come from Belay's engine. Open Settings, Agents, to see why.", action: nil)
        } else if !core.pulls.loaded {
            Spacer()
        } else if let p = PullsLogic.problemWords(core.pulls.problem), core.pulls.items.isEmpty {
            message(p.line, core.pulls.note, action: p.action.map { ($0, problemAction) })
        } else if rows.isEmpty {
            message(emptyLine, nil, action: nil)
        } else {
            ScrollView {
                LazyVStack(spacing: 2) {
                    ForEach(rows) { row($0) }
                    if let n = core.pulls.note { Text(n).font(BC.text(12)).foregroundStyle(Tok.ink3).padding(.top, 10) }
                }
                .padding(.horizontal, 10).padding(.vertical, 6)
                .onChange(of: core.pulls.items) { _, _ in adoptFilter() }
            }
        }
    }

    private var emptyLine: String {
        switch nav.pullsFilter {
        case .mine: "You have no open pull requests."
        case .review: "Nobody is waiting on your review."
        case .workspaces: "None of your workspaces has an open pull request."
        }
    }

    private func problemAction() {
        switch core.pulls.problem {
        case "no-gh": if let u = URL(string: "https://cli.github.com") { NSWorkspace.shared.open(u) }
        case "no-projects": withAnimation(Tok.hover) { nav.open(.new) }
        case "needs-token": showHosts = true
        default: core.listPulls()
        }
    }

    private func message(_ line: String, _ detail: String?, action: (String, () -> Void)?) -> some View {
        VStack(spacing: 12) {
            Spacer()
            Text(line).font(BC.text(14)).foregroundStyle(Tok.ink2).multilineTextAlignment(.center).frame(maxWidth: 380)
            if let detail { Text(detail).font(BC.text(12)).foregroundStyle(Tok.ink3).multilineTextAlignment(.center).frame(maxWidth: 380) }
            if let action { GitPill(title: action.0, primary: true, action: action.1) }
            Spacer(); Spacer()
        }
        .frame(maxWidth: .infinity).padding(.horizontal, 24)
        .accessibilityElement(children: .contain)
    }

    // MARK: row

    private func row(_ p: PullEntry) -> some View {
        let expanded = open.contains(p.id)
        let busy = core.openingPull == p.id
        return VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .center, spacing: 10) {
                Button { if !p.checks.isEmpty { withAnimation(Tok.hover) { if expanded { open.remove(p.id) } else { open.insert(p.id) } } } } label: {
                    VStack(alignment: .leading, spacing: 4) {
                        Text(p.title).font(BC.text(13, .medium)).foregroundStyle(Tok.ink).lineLimit(2).multilineTextAlignment(.leading)
                        HStack(spacing: 6) {
                            Text(sub(p)).font(BC.text(12)).foregroundStyle(Tok.ink3).lineLimit(1)
                            if let c = PullsLogic.checksWords(p) { chip(c, dot: dot(p.checksState)) }
                            if let r = PullsLogic.reviewWords(p) { chip(r, dot: nil) }
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading).contentShape(Rectangle())
                }
                .buttonStyle(.bcRow)
                .accessibilityLabel("\(p.title), \(sub(p))\(PullsLogic.checksWords(p).map { ", " + $0 } ?? "")\(PullsLogic.reviewWords(p).map { ", " + $0 } ?? "")")
                if let u = PullsLogic.safeURL(p) {
                    BCIconButton(symbol: "arrow.up.forward", label: p.host == nil ? "Open on GitHub" : "Open in the browser") { NSWorkspace.shared.open(u) }
                }
                // Opening a pull request into review fetches it through gh, so it is GitHub only; a host project's own workspace still opens.
                if p.host == nil || p.workspaceId != nil {
                    GitPill(title: busy ? "Opening" : "Review", primary: false, enabled: !busy) { core.openPullReview(p) }
                        .accessibilityHint(p.workspaceId == nil ? "Fetches the pull request and opens it in a workspace" : "Opens its workspace")
                }
            }
            if expanded {
                VStack(alignment: .leading, spacing: 3) {
                    ForEach(p.checks) { c in
                        HStack(spacing: 6) {
                            Circle().fill(dot(c.state)).frame(width: 6, height: 6)
                            Text(c.name).font(BC.text(12)).foregroundStyle(Tok.ink2).lineLimit(1)
                            Spacer(minLength: 4)
                            Text(c.state == "pass" ? "passed" : c.state == "fail" ? "failed" : c.state == "skipped" ? "skipped" : "running").font(BC.text(11)).foregroundStyle(Tok.ink3)
                        }
                    }
                }
                .padding(.leading, 2).transition(.opacity)
            }
        }
        .padding(.horizontal, 10).padding(.vertical, 9)
        .background(RoundedRectangle(cornerRadius: BC.rRow, style: .continuous).fill(expanded ? BC.hover : .clear))
    }

    private func sub(_ p: PullEntry) -> String {
        let who = p.mine ? "" : p.author
        let ago = PullsLogic.ago(p.updatedAt)
        return [p.projectName, "#\(p.number)", who, ago].filter { !$0.isEmpty }.joined(separator: " · ")
    }

    private func chip(_ s: String, dot d: Color?) -> some View {
        HStack(spacing: 5) {
            if let d { Circle().fill(d).frame(width: 6, height: 6) }
            Text(s).font(BC.text(11, .medium)).foregroundStyle(Tok.ink2).lineLimit(1)
        }
        .padding(.horizontal, 8).frame(height: 20).background(Capsule().fill(BC.hover))
    }

    private func dot(_ s: String) -> Color { s == "pass" ? BC.add : s == "fail" ? BC.remove : s == "pending" ? Tok.warning : Tok.ink3 }
}
