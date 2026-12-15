import SwiftUI

// A conversation: Paradev's chat (your words in a bubble, the buddy's as text, tool calls as rows, a big composer) with the buddy
// cast in it: the lineage of buddies this one made, and the lettered rope card when it waits on you.

struct WorkspaceScreen: View {
    @ObservedObject var store: BuddyStore
    @ObservedObject var work: WorkspaceStore
    let id: String
    let standalone: Bool
    var openWindow: (CampTarget) -> Void
    @ObservedObject private var core = CoreLink.shared
    @ObservedObject private var settings = AppSettings.shared
    @State private var panel = true
    @State private var quickOpen = false
    @ObservedObject private var subDetail = SubagentDetail.shared
    #if DEBUG
    @State private var tab = CommandLine.arguments.contains("--changes") ? EnvTab.changes : CommandLine.arguments.contains("--runs-tab") ? EnvTab.runs : CommandLine.arguments.contains("--terminal") ? EnvTab.terminal : CommandLine.arguments.contains("--files") ? EnvTab.files : CommandLine.arguments.contains("--browser") ? EnvTab.browser : CommandLine.arguments.contains("--git-tab") ? EnvTab.git : CommandLine.arguments.contains("--search-tab") ? EnvTab.search : CommandLine.arguments.contains("--checks-tab") ? EnvTab.checks : EnvTab.overview   // screenshots
    #else
    @State private var tab = EnvTab.overview
    #endif

    var body: some View {
        if let w = work.workspace(id) {
            let b = store.buddy(w.buddy).map { store.shown($0) } ?? BuddyStore.beepo
            let st = work.status(id)
            GeometryReader { geo in
            // A narrow window keeps the conversation and tucks the side panel away; the button in the header brings it back.
            // The panel is one width on every tab (the Settings slider sets it), so switching tabs never moves the chat.
            // A really small window gives the panel the whole width; the header button brings the chat back.
            let room = geo.size.width >= 560
            let lo: Double = 280
            let hi = max(lo, min(620, Double(geo.size.width) - 300))
            let full = geo.size.width < 700
            HStack(spacing: 0) {
                if !(panel && room && full) { ConversationPanel(store: store, buddy: b, threadKey: w.id,
                                  crumb: (work.project(w.projectId)?.name, w.title), dev: true,
                                  changes: st.map { ($0.additions, $0.deletions) },
                                  showChanges: { withAnimation(Tok.open) { tab = .changes; panel = true } },
                                  panel: $panel, standalone: standalone, openWindow: { openWindow(.workspace(w.id)) })
                    .environment(\.chatWorkspace, w.id)
                    .frame(minWidth: 0, maxWidth: .infinity) }
                if panel && room {
                    if !full { BCResizeHandle(width: $settings.campPanelWidth, range: lo...hi, panelOnRight: true, reset: 372) }
                    VStack(spacing: 0) {
                        if full {
                            Button { withAnimation(Tok.open) { panel = false } } label: {
                                HStack(spacing: 6) { Image(systemName: "chevron.left").font(.system(size: 11, weight: .semibold)); Text("Back to chat").font(BC.text(12, .medium)); Spacer() }
                                    .foregroundStyle(Tok.ink2).padding(.horizontal, 14).frame(height: 32).contentShape(Rectangle())
                            }.buttonStyle(.plain).bcPointer().accessibilityLabel("Back to chat")
                        }
                        EnvironmentPanel(store: store, work: work, workspace: w, buddy: b, tab: $tab, openBuddy: { openWindow(.buddy($0)) }, openWorkspace: { openWindow(.workspace($0)) })
                    }
                        .frame(width: full ? geo.size.width : CGFloat(min(hi, max(lo, settings.campPanelWidth))))
                        .clipped()
                        .overlay(alignment: .trailing) { detailPane(w: w, geo: geo, full: full, panelWidth: CGFloat(min(hi, max(lo, settings.campPanelWidth)))) }
                        .bcRegion(.sidePanel)
                        .transition(Tok.reduceMotion ? .opacity : .move(edge: .trailing).combined(with: .opacity))
                }
            }
            .frame(width: geo.size.width, height: geo.size.height)
            }
            .animation(Tok.open, value: panel)
            .onAppear { work.refreshStatus(id); work.loadDiff(id); focusReview(); if PaletteHandoff.shared.takeChanges(id) { tab = .changes; panel = true } }
            .onReceive(PaletteHandoff.shared.$changesFor) { want in if want == id, PaletteHandoff.shared.takeChanges(id) { withAnimation(Tok.open) { tab = .changes; panel = true } } }
            .onChange(of: core.reviewFocus) { _, _ in focusReview() }
            .overlay { if quickOpen { QuickOpenView(workspace: id, close: { quickOpen = false }, pick: { p in quickOpen = false; FilesStore.shared.open(id, p); withAnimation(Tok.open) { tab = .files; panel = true } }).transition(.opacity) } }
            .animation(Tok.hover, value: quickOpen)
            .background { Button("") { quickOpen.toggle() }.keyboardShortcut("p", modifiers: .command).opacity(0).allowsHitTesting(false) }
            .onReceive(FilesStore.shared.$wantsFiles) { w in if w == id { FilesStore.shared.wantsFiles = nil; withAnimation(Tok.open) { tab = .files; panel = true } } }
        } else {
            Text("This workspace is gone").font(BC.text(13)).foregroundStyle(Tok.ink3).frame(maxWidth: .infinity, maxHeight: .infinity)
        }
    }
}

extension WorkspaceScreen {
    /// A sub-agent's report, sliding in over the side panel (its width, or most of the window when expanded).
    @ViewBuilder fileprivate func detailPane(w: WorkspaceEntry, geo: GeometryProxy, full: Bool, panelWidth: CGFloat) -> some View {
        if let sel = subDetail.selection, sel.workspace == w.id, let row = (core.subagents[w.id] ?? []).first(where: { $0.id == sel.id }) {
            let wide = subDetail.expanded ? max(panelWidth, min(geo.size.width - 120, 760)) : (full ? geo.size.width : panelWidth)
            SubagentDetailPane(workspace: w, row: row, branch: work.status(w.id)?.branch, openFile: { p in
                FilesStore.shared.open(w.id, p); withAnimation(Tok.open) { tab = .files; panel = true }; subDetail.close()
            })
            .frame(width: wide)
            .frame(maxHeight: .infinity)
            .transition(Tok.reduceMotion ? .opacity : .move(edge: .trailing).combined(with: .opacity))
            .zIndex(5)
        }
    }

    /// A pull request was just opened into review: land on its Changes tab.
    fileprivate func focusReview() {
        guard core.reviewFocus == id else { return }
        core.reviewFocus = nil
        tab = .changes; panel = true
    }
}

struct BuddyScreen: View {
    @ObservedObject private var settings = AppSettings.shared
    @ObservedObject var store: BuddyStore
    let id: String
    let standalone: Bool
    var openWindow: (CampTarget) -> Void
    @State private var panel = true

    var body: some View {
        if let raw = store.buddy(id) {
            let b = store.shown(raw)
            GeometryReader { geo in
            // The profile stays available at any size: beside the chat when there is room, else it takes the whole window (its close button returns to the chat).
            let full = geo.size.width < 640
            HStack(spacing: 0) {
                if !(panel && full) { ConversationPanel(store: store, buddy: b, threadKey: b.id, crumb: (nil, b.name), changes: nil, showChanges: {},
                                  panel: $panel, standalone: standalone, openWindow: { openWindow(.buddy(b.id)) }) }
                if panel {
                    if !full { BCResizeHandle(width: $settings.campPanelWidth, range: 260...max(260, min(560, Double(geo.size.width) - 300)), panelOnRight: true, reset: 372) }
                    BCProfile(store: store, buddy: b) { withAnimation(Tok.open) { panel = false } }
                        .frame(width: full ? geo.size.width : CGFloat(min(max(260, min(560, Double(geo.size.width) - 300)), max(260, settings.campPanelWidth))))
                        .transition(Tok.reduceMotion ? .opacity : .move(edge: .trailing).combined(with: .opacity))
                }
            }
            .frame(width: geo.size.width, height: geo.size.height)
            }
            .animation(Tok.open, value: panel)
        } else {
            Text("This Crew buddy is gone").font(BC.text(13)).foregroundStyle(Tok.ink3).frame(maxWidth: .infinity, maxHeight: .infinity)
        }
    }
}

// MARK: - Conversation

/// Consecutive lines from the same speaker, so a name appears once per run, not once per line.
private struct Run: Identifiable {
    let id: UUID
    let from: String?
    var lines: [ChatLine]
}

private func runs(_ lines: [ChatLine], breaks: Set<UUID> = []) -> [Run] {
    var out: [Run] = []
    for l in lines {
        if let last = out.last, last.from == l.from, !breaks.contains(l.id) { out[out.count - 1].lines.append(l) }
        else { out.append(Run(id: l.id, from: l.from, lines: [l])) }
    }
    return out
}

/// Inline code and emphasis in a message, as Markdown, falling back to the plain text.
private func inline(_ s: String) -> AttributedString {
    (try? AttributedString(markdown: s, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace))) ?? AttributedString(s)
}

struct ConversationPanel: View {
    @ObservedObject var store: BuddyStore
    let buddy: BuddyEntry
    /// The workspace's id for a workspace conversation, the buddy's own for its chat.
    let threadKey: String
    let crumb: (project: String?, title: String)
    /// A developer chat (a workspace): tool rows and the full header. A buddy chat is personal.
    var dev = false
    let changes: (Int, Int)?
    var showChanges: () -> Void
    @Binding var panel: Bool
    let standalone: Bool
    var openWindow: () -> Void

    private var waiting: TaskEntry? {
        store.tasks.filter { $0.buddy == buddy.id && $0.state.needsYou }.min { $0.state.urgency < $1.state.urgency }
    }
    private var children: [BuddyEntry] { store.buddies.filter { $0.madeBy == buddy.id }.map { store.shown($0) } }
    private var helperKeys: [String] { WorkspaceStore.shared.workspaces.filter { $0.parent == threadKey && !$0.archived }.map(\.id) }

    @ObservedObject private var settings = AppSettings.shared
    @ObservedObject private var extras = CampExtras.shared
    @ObservedObject private var core = CoreLink.shared
    /// The message whose Rewind sheet is open.
    @State private var rewinding: ChatLine?
    @State private var finding = false
    @State private var query = ""
    @State private var hit = 0
    @FocusState private var findFocus: Bool

    /// Lines whose text contains the query (case-insensitive), in order.
    private var matches: [ChatLine] {
        let q = query.trimmingCharacters(in: .whitespaces)
        return q.isEmpty ? [] : store.thread(threadKey).filter { $0.text.localizedCaseInsensitiveContains(q) }
    }

    var body: some View {
        VStack(spacing: 0) {
            header
            if finding { findBar }
            if let pin = marks.pinned(threadKey) { pinBanner(pin) }
            thread
                // Rows meet the header softly instead of being cut by it.
                .mask(VStack(spacing: 0) { LinearGradient(colors: [.clear, .black], startPoint: .top, endPoint: .bottom).frame(height: 14); Rectangle() })
            VStack(spacing: 6) {
                GoalRunCard(thread: threadKey, buddyId: buddy.id, store: store)
                NarrationLine(thread: threadKey, store: store)
                SwitchNoticeBar(thread: threadKey)
            }.padding(.horizontal, 20)
            Composer(store: store, buddy: buddy, threadKey: threadKey).padding(.horizontal, 20).padding(.bottom, 14).padding(.top, 6)
        }
        .frame(minWidth: 0, maxWidth: .infinity, maxHeight: .infinity)
        .clipped()
        .animation(Tok.open, value: store.tasks.map(\.state))
        .animation(Tok.open, value: store.approvals[threadKey]?.id)
        .onAppear {
            store.loadHistory(threadKey); seen = ChatSeen.counts[threadKey]
            if devChat, threadKey.hasPrefix("ws-") { core.listTurnDiffs(threadKey) }
            if devChat, WorkspaceStore.shared.workspace(threadKey)?.local == false { core.listCheckpoints(threadKey) }
        }
        .sheet(item: $rewinding) { line in
            RewindSheet(thread: threadKey, line: line, core: core, pick: AgentPrefs.shared.resolved(thread: threadKey)) { rewinding = nil }
        }
        .onDisappear { ChatSeen.counts[threadKey] = store.thread(threadKey).count }
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Conversation: \(crumb.title)")
    }

    private var header: some View {
        Group { devChat ? AnyView(devHeader) : AnyView(buddyHeader) }
    }

    /// A buddy's header, dusk bot's way: its name in a small floating pill at the centre; the few actions are round buttons at the right.
    private var buddyHeader: some View {
        ZStack {
            HStack(spacing: 8) {
                BuddyView(id: buddy.sprite, size: 22)
                Text(buddy.name).font(BC.text(15, .medium)).foregroundStyle(Tok.ink).lineLimit(1)
            }
            .padding(.leading, 8).padding(.trailing, 16).frame(height: 40)
            .background(Capsule().fill(BC.field))
            HStack(spacing: 8) {
                Spacer(minLength: 0)
                BCIconButton(symbol: "magnifyingglass", label: "Find in this chat", size: 36, round: true, active: finding) { toggleFind() }
                BCIconButton(symbol: "square.and.arrow.up", label: "Export this chat as Markdown", size: 36, round: true) { exportChat() }
                BCIconButton(symbol: "sidebar.right", label: panel ? "Hide the side panel" : "Show the side panel", size: 36, round: true, active: panel) { withAnimation(Tok.open) { panel.toggle() } }
            }
        }
        .padding(.horizontal, 12).frame(height: 56)
    }

    private var devHeader: some View {
        HStack(spacing: 8) {
            BuddyView(id: buddy.sprite, size: 18)
            if let p = crumb.project {
                Text(p).font(BC.text(13)).foregroundStyle(Tok.ink3).lineLimit(1)
                Text("/").font(BC.text(13)).foregroundStyle(Tok.ink3)
            }
            Text(crumb.title).font(BC.text(13, .medium)).foregroundStyle(Tok.ink).lineLimit(1)
            if buddy.name != crumb.title { Text(buddy.name).font(BC.text(12)).foregroundStyle(Tok.ink3).padding(.leading, 4).lineLimit(1) }
            Spacer(minLength: 8)
            if let c = changes, c.0 + c.1 > 0 {
                Button(action: showChanges) {
                    HStack(spacing: 6) {
                        Image(systemName: "arrow.triangle.branch").font(.system(size: 11)).foregroundStyle(Tok.ink2)
                        Text("+\(c.0)").foregroundStyle(BC.add)
                        Text("−\(c.1)").foregroundStyle(BC.remove)
                    }
                    .font(BC.text(12, .medium)).padding(.horizontal, 10).frame(height: 26)
                    .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.hover)).contentShape(Rectangle())
                }
                .buttonStyle(.plain).bcPointer().help("Show changes").accessibilityLabel("Changes, \(c.0) added, \(c.1) removed")
            }
            BCIconButton(symbol: "magnifyingglass", label: "Find in this chat", active: finding) { toggleFind() }
            BCIconButton(symbol: "square.and.arrow.up", label: "Export this chat as Markdown") { exportChat() }
            if !standalone { BCIconButton(symbol: "arrow.up.forward.app", label: "Open in its own window", action: openWindow) }
            BCIconButton(symbol: "sidebar.right", label: panel ? "Hide the side panel" : "Show the side panel", active: panel) { withAnimation(Tok.open) { panel.toggle() } }
        }
        .padding(.leading, 16).padding(.trailing, 10).frame(height: 44)
    }

    /// The pinned message, kept above the chat. Click to jump to it, the pin to let it go.
    private func pinBanner(_ text: String) -> some View {
        HStack(spacing: 8) {
            Image(systemName: "pin.fill").font(.system(size: 11)).foregroundStyle(Tok.warning)
            Text(text.replacingOccurrences(of: "\n", with: " ")).font(BC.text(13)).foregroundStyle(Tok.ink2).lineLimit(1).truncationMode(.tail)
            Spacer(minLength: 4)
            BCIconButton(symbol: "xmark", label: "Unpin", size: 22) { withAnimation(Tok.hover) { marks.togglePin(threadKey, text) } }
        }
        .padding(.horizontal, 12).frame(height: 32)
        .background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(BC.field))
        .contentShape(Rectangle())
        .onTapGesture { if let l = store.thread(threadKey).last(where: { $0.text == text }) { scrollTarget = l.id } }
        .padding(.horizontal, 20).padding(.bottom, 4)
        .accessibilityLabel("Pinned message: \(text)")
    }

    private var findBar: some View {
        HStack(spacing: 8) {
            Image(systemName: "magnifyingglass").font(.system(size: 12)).foregroundStyle(Tok.ink3)
            TextField("Find in this chat", text: $query).textFieldStyle(.plain).bcTextCursor().font(BC.text(13)).foregroundStyle(Tok.ink)
                .focused($findFocus).onSubmit { step(1) }
                .onChange(of: query) { hit = 0 }
            Text(matches.isEmpty ? (query.isEmpty ? "" : "No matches") : "\(min(hit, matches.count - 1) + 1) of \(matches.count)")
                .font(BC.text(12)).foregroundStyle(Tok.ink3)
            BCIconButton(symbol: "chevron.up", label: "Previous match", size: 24) { step(-1) }
            BCIconButton(symbol: "chevron.down", label: "Next match", size: 24) { step(1) }
            BCIconButton(symbol: "xmark", label: "Close find", size: 24) { toggleFind() }
        }
        .padding(.horizontal, 12).frame(height: 34)
        .background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(BC.field))
        .padding(.horizontal, 20).padding(.bottom, 4)
        .onKeyPress(.escape) { toggleFind(); return .handled }
    }

    private func toggleFind() {
        withAnimation(Tok.hover) { finding.toggle() }
        if finding { findFocus = true } else { query = "" }
    }
    private func step(_ d: Int) {
        guard !matches.isEmpty else { return }
        hit = (hit + d + matches.count) % matches.count
        scrollTarget = matches[hit].id
    }
    @State private var scrollTarget: UUID?
    /// How far from the end of the chat you are: past a screen up (the "Jump to latest" pill shows) or within a hair of it (new lines follow).
    @State private var away = false
    @State private var nearEnd = true
    @State private var leftAt = 0
    @ObservedObject private var marks = ChatMarks.shared
    /// How many lines this chat had when you last looked, for the New messages divider.
    @State private var seen: Int?

    /// The whole chat as Markdown, saved where you choose. Nothing leaves the Mac.
    private func exportChat() {
        let md = ChatExport.markdown(title: crumb.title, buddy: buddy.name, lines: store.thread(threadKey), nameOf: { store.buddy($0)?.name ?? $0 })
        let panel = NSSavePanel()
        panel.nameFieldStringValue = ChatExport.fileName(crumb.title)
        panel.allowedContentTypes = [.plainText]
        if panel.runModal() == .OK, let url = panel.url { try? md.write(to: url, atomically: true, encoding: .utf8) }
    }

    /// A workspace chat is a developer chat; a buddy chat is personal and hides tool rows.
    private var devChat: Bool { dev }

    @ObservedObject private var runFocus = RunFocus.shared
    private func openRunPoint(_ lines: [ChatLine], _ proxy: ScrollViewProxy) {
        guard let want = runFocus.pending, want.thread == threadKey else { return }
        runFocus.pending = nil
        if let i = RoutineLogic.focusIndex(lineStart: want.line, lineCount: lines.count) { withAnimation(Tok.open) { proxy.scrollTo(lines[i].id, anchor: .top) } }
    }

    private var thread: some View {
        let lines = store.thread(threadKey)
        let current: UUID? = finding && !matches.isEmpty ? matches[min(hit, matches.count - 1)].id : nil
        let heads = ChatDay.headings(lines.map { ($0.id, $0.at) })
        let divider = ChatUnread.dividerIndex(seen: seen, count: lines.count).map { lines[$0].id }
        // Each agent turn that changed files gets a Changes row under its last line.
        let turnRows: [UUID: TurnDiffEntry] = devChat ? Dictionary(uniqueKeysWithValues: TurnDiffLogic.attach(lines: lines.map { (mine: $0.from == nil, text: $0.text) }, turns: core.turnDiffs[threadKey] ?? []).map { (lines[$0.key].id, $0.value) }) : [:]
        return ScrollViewReader { proxy in ScrollView(.vertical, showsIndicators: false) {
            // Lazy: only the rows on screen are built, so a chat of hundreds of messages scrolls as smoothly as a short one.
            LazyVStack(alignment: .leading, spacing: 18) {
                if lines.isEmpty && waiting == nil { emptyState }
                ForEach(runs(lines, breaks: heads.union(divider.map { [$0] } ?? []))) { run in
                    VStack(spacing: 14) {
                        if let first = run.lines.first {
                            if heads.contains(first.id), let at = first.at { DayHeading(label: ChatDay.label(at)) }
                            if first.id == divider { NewMessagesDivider() }
                        }
                        if run.from == nil { youRun(run, current) } else { buddyRun(run, current, turnRows) }
                    }
                        .transition(Tok.reduceMotion ? .opacity : .opacity.combined(with: .offset(y: 8)))
                }
                if !children.isEmpty { LineageRow(children: children) }
                if let t = waiting { RopeCard(store: store, task: t).transition(Tok.reduceMotion ? .opacity : AnyTransition(.blurReplace)) }
                ForEach(extras.proposals(for: buddy.id)) { NoteProposalCard(proposal: $0) }
                ForEach(extras.suggestions(for: buddy.id)) { SuggestionCard(suggestion: $0) }
                if devChat { RewindStatus(thread: threadKey, core: core) }
                if let a = store.approvals[threadKey] { AgentApprovalCard(store: store, threadKey: threadKey, approval: a, more: store.queued[threadKey] ?? 0).transition(Tok.reduceMotion ? .opacity : AnyTransition(.blurReplace)) }
                // A helper this agent started may be waiting on you: its question is answered here, so it is never hidden in another window.
                ForEach(helperKeys, id: \.self) { k in
                    if let a = store.approvals[k] { AgentApprovalCard(store: store, threadKey: k, approval: a, more: store.queued[k] ?? 0, from: WorkspaceStore.shared.workspace(k)?.title).transition(.opacity) }
                }
                if let place = store.queuePosition[threadKey] {
                    // Over the limit on agents working at once: the message waits, and Stop takes it back.
                    Text(UsageLogic.place(place)).font(BC.text(13)).foregroundStyle(Tok.ink3).accessibilityLabel(UsageLogic.place(place))
                } else if buddy.state == .working { ThinkingRow(label: devChat ? (buddy.detail == nil ? "Thinking" : "Working") + (buddy.detail.map { " · \($0)" } ?? "") : "Thinking", face: buddy.sprite, mood: buddy.state.mood(detail: buddy.detail)) }
                Color.clear.frame(height: 1).id("bottom")
                    .onAppear { if !EndDistance.modern { away = false; nearEnd = true } }
                    .onDisappear { if !EndDistance.modern { away = true; nearEnd = false } }
            }
            .animation(Tok.reveal, value: lines.count)
            .frame(maxWidth: 720, alignment: .leading)
            .padding(.horizontal, 20).padding(.vertical, 12)
            .frame(maxWidth: .infinity, alignment: .center)
        }
        .defaultScrollAnchor(.bottom)
        .frame(maxHeight: .infinity)
        .modifier(EndDistance(away: $away, nearEnd: $nearEnd))
        // New words pull the view down only while you are at the end (or when you just sent one); scrolled up, you are reading.
        .onChange(of: lines.count) { _, _ in
            if lines.last?.from == nil || nearEnd { withAnimation(Tok.open) { proxy.scrollTo("bottom", anchor: .bottom) } }
        }
        .overlay(alignment: .bottom) {
            if away {
                JumpToLatest(newCount: max(0, lines.count - leftAt)) { withAnimation(Tok.open) { proxy.scrollTo("bottom", anchor: .bottom) } }
                    .padding(.bottom, 10).transition(Tok.reduceMotion ? .opacity : AnyTransition(.blurReplace))
            }
        }
        .animation(Tok.hover, value: away)
        .onChange(of: away) { _, a in if a { leftAt = lines.count } }
        .onChange(of: extras.suggestions.count) { _, _ in withAnimation(Tok.open) { proxy.scrollTo("bottom", anchor: .bottom) } }
        .onChange(of: store.approvals[threadKey]?.id) { _, _ in withAnimation(Tok.open) { proxy.scrollTo("bottom", anchor: .bottom) } }
        .onAppear { DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) { proxy.scrollTo("bottom", anchor: .bottom) } }
        .onChange(of: scrollTarget) { _, id in if let id { withAnimation(Tok.open) { proxy.scrollTo(id, anchor: .center) } } }
        // A routine run opened from the Routines page: the chat opens at the line where that run started (T-08F).
        .onAppear { DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) { openRunPoint(lines, proxy) } }
        .onChange(of: runFocus.pending) { _, _ in openRunPoint(lines, proxy) }
        } // ScrollViewReader
    }

    /// Send the message again that this failure answered.
    private func retry(_ line: ChatLine) {
        let all = store.thread(threadKey)
        guard let i = all.firstIndex(where: { $0.id == line.id }),
              let text = ChatRetry.resend(all.map { (mine: $0.from == nil, text: $0.text) }, failedAt: i) else { return }
        store.send(thread: threadKey, from: buddy.id, text: text, pick: AgentPrefs.shared.resolved(thread: threadKey))
    }

    /// The message's words without the pictures that the grid under it draws.
    private func shownText(_ line: ChatLine) -> String {
        let t = ImageRefs.withoutPictures(line.text, base: WorkspaceStore.shared.workspace(threadKey)?.path)
        return t.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private func canRetry(_ line: ChatLine) -> Bool {
        let all = store.thread(threadKey)
        guard !store.agentRunning.contains(threadKey), let i = all.firstIndex(where: { $0.id == line.id }) else { return false }
        return ChatRetry.resend(all.map { (mine: $0.from == nil, text: $0.text) }, failedAt: i) != nil
    }

    /// For a reply: the turn it answers and the words of your message that began it, for "Fork from here". nil outside a workspace.
    private func forkTarget(_ line: ChatLine) -> (turn: Int, text: String)? {
        guard devChat, WorkspaceStore.shared.workspace(threadKey) != nil else { return nil }
        let all = store.thread(threadKey)
        guard let i = all.firstIndex(where: { $0.id == line.id }) else { return nil }
        let pairs = all.map { (mine: $0.from == nil, text: $0.text) }
        guard let turn = TurnLogic.turn(of: i, lines: pairs), let text = ChatRetry.resend(pairs, failedAt: i) else { return nil }
        return (turn, text)
    }

    /// Which of your messages this is, counting from 0 (what `agent.fork` calls a turn). nil when the thread is not a workspace (a buddy's own chat).
    private func turnIndex(of line: ChatLine) -> Int? {
        guard WorkspaceStore.shared.workspace(threadKey) != nil else { return nil }
        return store.thread(threadKey).filter { $0.from == nil }.firstIndex { $0.id == line.id }
    }

    private func youRun(_ run: Run, _ current: UUID?) -> some View {
        VStack(alignment: .trailing, spacing: 4) {
            ForEach(run.lines) { line in
                YouBubble(line: line, found: current == line.id, forkTurn: turnIndex(of: line), marks: marks, thread: threadKey, tint: AppSettings.shared.messageColor == "buddy" ? BuddyArt.smooth(buddy.sprite).layers.first?.color : nil,
                          rewind: devChat && CheckpointLogic.canRewind(turnId: line.turnId, in: core.checkpoints[threadKey] ?? [], running: store.agentRunning.contains(threadKey)) ? { rewinding = line } : nil) { store.drafts[threadKey] = ChatExport.quote(line.text) }
                    .id(line.id)
            }
        }
        .frame(maxWidth: .infinity, alignment: .trailing)
    }

    /// A buddy's words in bubbles, as a chat app draws them: each message its own rounded bubble, joined to the one above by a thin gap, and the
    /// last of the group tightening its bottom corner on the buddy's side. Tool steps and reactions sit under their bubble, outside it. A run
    /// from another buddy (a room) keeps its name above; a single chat does not repeat the name already in the header.
    private func buddyRun(_ run: Run, _ current: UUID?, _ turnRows: [UUID: TurnDiffEntry] = [:]) -> some View {
        let named = run.from != nil && run.from != buddy.id
        return VStack(alignment: .leading, spacing: 4) {
            if named {
                HStack(spacing: 8) {
                    BuddyView(id: store.sprite(of: run.from ?? buddy.id), size: 20)
                    Text(store.buddy(run.from ?? "")?.name ?? run.from ?? "").font(BC.text(13, .medium)).foregroundStyle(Tok.ink)
                }.padding(.bottom, 4)
            }
            ForEach(Array(run.lines.enumerated()), id: \.element.id) { i, line in
                let last = i == run.lines.count - 1
                HoverReveal { pointing in
                    VStack(alignment: .leading, spacing: 6) {
                        if line.marker {
                            // A failover leaves one quiet line, not a message: no bubble, no toolbar. The reason is on hover.
                            Text(line.text).font(BC.text(12)).foregroundStyle(Tok.ink3).padding(.leading, 4)
                                .help(line.why ?? "").accessibilityLabel(line.why ?? line.text)
                        } else {
                        HStack(alignment: .center, spacing: 6) {
                            if ChatBubble.emojiOnly(line.text) {
                                Text(line.text).font(.system(size: 40)).padding(.vertical, 2)
                            } else if !shownText(line).isEmpty {
                                MessageText(text: shownText(line))
                                    .padding(.horizontal, 14).padding(.vertical, 9)
                                    .background(UnevenRoundedRectangle(topLeadingRadius: 18, bottomLeadingRadius: last ? 6 : 18, bottomTrailingRadius: 18, topTrailingRadius: 18, style: .continuous).fill(Tok.ink.opacity(0.07)))
                                    .overlay(UnevenRoundedRectangle(topLeadingRadius: 18, bottomLeadingRadius: last ? 6 : 18, bottomTrailingRadius: 18, topTrailingRadius: 18, style: .continuous)
                                        .strokeBorder(current == line.id ? Tok.warning : Tok.ink.opacity(0.05), lineWidth: current == line.id ? 2 : 1))
                                    .frame(maxWidth: 620, alignment: .leading)
                            }
                            MessageToolbar(text: line.text, key: "\(line.id)", thread: threadKey, marks: marks, retry: canRetry(line) ? { retry(line) } : nil, fork: forkTarget(line), visible: pointing) { store.drafts[threadKey] = ChatExport.quote(line.text) }
                            Spacer(minLength: 0)
                        }
                        if let who = line.answeredBy {
                            Text(who).font(BC.text(11, .medium)).foregroundStyle(Tok.ink2).padding(.horizontal, 8).frame(height: 20)
                                .background(Capsule().fill(BC.hover)).padding(.leading, 4).accessibilityLabel("Answered by \(who)")
                        }
                        }
                        // Command and file rows belong to developer chats (workspaces). A buddy is a personal agent: it just talks.
                        // A file the buddy saved is always shown as a card, in any chat.
                        ForEach(line.steps.filter { $0.label.hasPrefix("Saved report ") }) { ReportFileCard(name: String($0.label.dropFirst("Saved report ".count))) }
                        // Tool steps: one alone is a row; two or more in a row are one quiet summary that opens to the steps (also in a buddy's chat).
                        let tools = line.steps.filter { !$0.label.hasPrefix("Saved report ") }
                        if StepGroupLogic.collapses(tools.count) { ToolGroupRow(steps: tools).padding(.leading, 6) }
                        else if devChat, let one = tools.first { StepRow(label: one.label, status: one.status, detail: one.detail).padding(.leading, 6) }
                        let pics = ImageRefs.find(in: [line.text] + tools.map(\.label), base: WorkspaceStore.shared.workspace(threadKey)?.path)
                        if !pics.isEmpty { ImageGrid(paths: pics).padding(.leading, 2) }
                        ReactionChips(thread: threadKey, text: line.text, marks: marks)
                        if let t = turnRows[line.id] { TurnChangesRow(core: core, workspaceId: threadKey, turn: t, working: buddy.state == .working) }
                        if let n = line.notice { ErrorNoticeRow(notice: n) }
                        if line.failed { Button { retry(line) } label: { Label("Try again", systemImage: "arrow.clockwise").font(BC.text(12, .medium)).foregroundStyle(Tok.ink).padding(.horizontal, 10).frame(height: 24).background(Capsule().fill(BC.hover)) }.buttonStyle(.plain).bcPointer() }
                    }
                }
                .padding(.bottom, last ? 0 : 2)
                .id(line.id)
            }
        }
    }

    /// A coding chat opens on one quiet question and three jobs; it never shows the buddy's greeting card.
    private var devEmptyState: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text(StarterLogic.devTitle).font(BC.text(20, .medium)).foregroundStyle(Tok.ink)
            DevChips(asks: StarterLogic.devAsks) { ask in
                store.send(thread: threadKey, from: buddy.id, text: ask.prompt, pick: AgentPrefs.shared.resolved(thread: threadKey))
            }
        }
        .frame(maxWidth: 640, alignment: .leading).frame(maxWidth: .infinity).padding(.top, 48).padding(.horizontal, 20)
    }

    private var emptyState: some View {
        if devChat { return AnyView(devEmptyState) }
        return AnyView(buddyEmptyState)
    }

    private var buddyEmptyState: some View {
        let isHelper = store.buddies.first?.id == buddy.id
        return VStack(alignment: .leading, spacing: 14) {
            Text(StarterLogic.greeting(name: buddy.name))
                .font(BC.text(CGFloat(AppSettings.shared.campChatSize))).foregroundStyle(Tok.ink)
                .padding(.horizontal, 12).padding(.vertical, 7)
                .background(RoundedRectangle(cornerRadius: 18, style: .continuous).fill(BC.card))
            // Pressing an answer says it: it goes to the buddy as your message, it is not put in the box.
            StarterCard(title: "What should we start with?", items: StarterLogic.asks(name: buddy.name, job: buddy.job, isHelper: isHelper)) { ask in
                store.send(thread: threadKey, from: buddy.id, text: ask, pick: AgentPrefs.shared.resolved(thread: threadKey))
            }
        }
        .frame(maxWidth: 640, alignment: .leading).frame(maxWidth: .infinity).padding(.top, 36).padding(.horizontal, 20)
    }
}

/// Three neutral pills in a row (wrapping when the column is narrow). Pressing one sends it.
private struct DevChips: View {
    let asks: [StarterLogic.DevAsk]
    let pick: (StarterLogic.DevAsk) -> Void
    @State private var hover: String?
    var body: some View {
        WrapLayout(spacing: 8) {
            ForEach(asks, id: \.label) { a in
                Button { pick(a) } label: {
                    Text(a.label).font(BC.text(13, .medium)).foregroundStyle(Tok.ink).padding(.horizontal, 14).frame(height: 32)
                        .background(Capsule().fill(hover == a.label ? BC.selected : BC.hover)).contentShape(Capsule())
                }
                .buttonStyle(.plain).bcPointer().onHover { h in withAnimation(Tok.hover) { hover = h ? a.label : (hover == a.label ? nil : hover) } }
                .accessibilityLabel(a.label)
            }
        }
    }
}

/// Lays children out left to right and wraps to the next line when the row is full.
private struct WrapLayout: Layout {
    var spacing: CGFloat = 8
    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let r = rows(proposal.width ?? .infinity, subviews)
        return CGSize(width: r.map(\.width).max() ?? 0, height: r.reduce(0) { $0 + $1.height } + CGFloat(max(0, r.count - 1)) * spacing)
    }
    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var y = bounds.minY
        for row in rows(bounds.width, subviews) {
            var x = bounds.minX
            for i in row.items { let sz = subviews[i].sizeThatFits(.unspecified); subviews[i].place(at: CGPoint(x: x, y: y), proposal: ProposedViewSize(sz)); x += sz.width + spacing }
            y += row.height + spacing
        }
    }
    private struct Row { var items: [Int] = []; var width: CGFloat = 0; var height: CGFloat = 0 }
    private func rows(_ maxW: CGFloat, _ subviews: Subviews) -> [Row] {
        var out = [Row()]
        for i in subviews.indices {
            let sz = subviews[i].sizeThatFits(.unspecified)
            let add = (out[out.count - 1].items.isEmpty ? 0 : spacing) + sz.width
            if out[out.count - 1].width + add > maxW, !out[out.count - 1].items.isEmpty { out.append(Row()) }
            let k = out.count - 1
            out[k].width += (out[k].items.isEmpty ? 0 : spacing) + sz.width
            out[k].height = max(out[k].height, sz.height)
            out[k].items.append(i)
        }
        return out
    }
}

/// A question with lettered answers, as dusk bot opens a first chat: A, B, C and so on. Pressing one puts it in the box.
private struct StarterCard: View {
    let title: String
    let items: [String]
    let pick: (String) -> Void
    @State private var hover: Int?
    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(title).font(BC.text(15, .semibold)).foregroundStyle(Tok.ink).padding(.horizontal, 12).padding(.top, 6).padding(.bottom, 4)
            ForEach(Array(items.enumerated()), id: \.offset) { i, item in
                Button { pick(item) } label: {
                    HStack(spacing: 12) {
                        Text(String(UnicodeScalar(65 + i)!)).font(BC.text(12, .medium)).foregroundStyle(Tok.ink2)
                            .frame(width: 24, height: 24).background(RoundedRectangle(cornerRadius: 7, style: .continuous).fill(BC.hover))
                        Text(item).font(BC.text(14)).foregroundStyle(Tok.ink)
                        Spacer(minLength: 0)
                    }
                    .padding(.horizontal, 10).frame(height: 38)
                    .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(hover == i ? BC.selected : .clear))
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain).bcPointer().onHover { h in withAnimation(Tok.hover) { hover = h ? i : (hover == i ? nil : hover) } }
            }
        }
        .padding(8)
        .background(RoundedRectangle(cornerRadius: 22, style: .continuous).fill(BC.card))
    }
}

/// A message's tools, drawn the way a chat app does it: a small row BESIDE the bubble (on its inner side), 24 pt buttons, that fades in while the
/// pointer is anywhere on the message's row, so you can always travel to it. Reply and copy are one press; the dots open a menu with the rest
/// (read aloud, react, pin, retry). The row keeps its room when hidden, so nothing around it moves.
private struct MessageToolbar: View {
    let text: String
    let key: String
    let thread: String
    @ObservedObject var marks: ChatMarks
    var mine = false
    var retry: (() -> Void)?
    /// A reply only: the turn it answers and your words that began it. Adds "Fork from here" to the menu.
    var fork: (turn: Int, text: String)? = nil
    /// Your message only, and only when its checkpoint exists: opens the Rewind sheet.
    var rewind: (() -> Void)? = nil
    var visible: Bool
    var quote: () -> Void
    @EnvironmentObject private var host: BCMenuHost
    @ObservedObject private var speaker = Speaker.shared
    @State private var dots: CGRect = .zero
    @State private var copied = false
    @State private var menuOpen = false

    var body: some View {
        HStack(spacing: 2) {
            tool("arrowshape.turn.up.left", "Reply", quote)
            if let rewind { tool("arrow.uturn.backward", "Rewind", rewind) }
            tool(copied ? "checkmark" : "square.on.square", copied ? "Copied" : "Copy") {
                NSPasteboard.general.clearContents(); NSPasteboard.general.setString(text, forType: .string)
                withAnimation(Tok.hover) { copied = true }
                DispatchQueue.main.asyncAfter(deadline: .now() + 1.4) { withAnimation(Tok.hover) { copied = false } }
            }
            tool("ellipsis", "More", active: menuOpen) { openMenu() }.bcAnchor($dots)
        }
        .opacity(visible || menuOpen ? 1 : 0)
        .allowsHitTesting(visible || menuOpen)
        .animation(.easeOut(duration: 0.18), value: visible)
    }

    private func tool(_ symbol: String, _ label: String, active: Bool = false, _ action: @escaping () -> Void) -> some View {
        MessageToolButton(symbol: symbol, label: label, active: active, action: action)
    }

    private func openMenu() {
        var items: [BCMenuItem] = []
        if !mine { items.append(BCMenuItem(id: "speak", title: speaker.speaking == key ? "Stop reading" : "Read aloud", symbol: speaker.speaking == key ? "stop.fill" : "speaker.wave.2")) }
        items.append(BCMenuItem(id: "pin", title: marks.isPinned(thread, text) ? "Unpin" : "Pin to the top", symbol: marks.isPinned(thread, text) ? "pin.slash" : "pin"))
        if let retry { _ = retry; items.append(BCMenuItem(id: "retry", title: "Try again", symbol: "arrow.clockwise")) }
        if fork != nil { items.append(BCMenuItem(id: "fork", title: "Fork from here", symbol: "arrow.triangle.branch")) }
        items.append(.line)
        for e in ChatMarks.palette.prefix(4) { items.append(BCMenuItem(id: "react-\(e)", title: "React \(e)", symbol: "face.smiling")) }
        menuOpen = true
        host.show(anchor: dots, items: items, trailing: mine, minWidth: 180) { choice in
            menuOpen = false
            switch choice {
            case "speak": Speaker.shared.toggle(key, text: text, buddy: thread)
            case "pin": marks.togglePin(thread, text)
            case "retry": retry?()
            case "fork": if let fork { ForkAction.present(host: host, anchor: dots, workspace: thread, turn: fork.turn, text: fork.text) }
            default: if choice.hasPrefix("react-") { marks.toggleReaction(thread, text, String(choice.dropFirst(6))) }
            }
        }
    }
}

/// One 24 pt tool: quiet grey, a 6% fill under the pointer, 8 pt corners.
private struct MessageToolButton: View {
    let symbol: String
    let label: String
    var active = false
    let action: () -> Void
    @State private var hover = false
    var body: some View {
        Button(action: action) {
            Image(systemName: symbol).font(.system(size: 12, weight: .medium)).foregroundStyle(hover || active ? Tok.ink : Tok.ink2)
                .frame(width: 24, height: 24)
                .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(hover || active ? Tok.ink.opacity(0.07) : .clear))
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain).bcPointer().onHover { h in hover = h }.bcTip(label, edge: .bottom).accessibilityLabel(label)
    }
}

/// The reactions on a message, as small chips you can click to take back.
private struct ReactionChips: View {
    let thread: String
    let text: String
    @ObservedObject var marks: ChatMarks
    var body: some View {
        let list = marks.reacted(thread, text)
        if !list.isEmpty {
            HStack(spacing: 4) {
                ForEach(list, id: \.self) { e in
                    Button { withAnimation(Tok.hover) { marks.toggleReaction(thread, text, e) } } label: {
                        Text(e).font(.system(size: 13)).padding(.horizontal, 7).frame(height: 24)
                            .background(Capsule().fill(BC.hover)).overlay(Capsule().strokeBorder(BC.line, lineWidth: 1))
                    }.buttonStyle(.plain).bcPointer().accessibilityLabel("Reaction \(e), click to remove")
                }
            }
        }
    }
}

/// Your message: a bubble on the right whose corner points at you, with its tools on its left while the pointer is on the row.
private struct YouBubble: View {
    let line: ChatLine
    let found: Bool
    /// Which of your messages this is (a workspace thread only), for "Fork from here".
    var forkTurn: Int? = nil
    @ObservedObject var marks: ChatMarks
    let thread: String
    var tint: Color? = nil
    var rewind: (() -> Void)? = nil
    var quote: () -> Void = {}
    var body: some View {
        HoverReveal { pointing in
            VStack(alignment: .trailing, spacing: 4) {
                HStack(alignment: .center, spacing: 6) {
                    Spacer(minLength: 0)
                    MessageToolbar(text: line.text, key: "\(line.id)", thread: thread, marks: marks, mine: true, retry: nil, rewind: rewind, visible: pointing, quote: quote)
                    Text(inline(line.text)).font(BC.text(CGFloat(AppSettings.shared.campChatSize))).foregroundStyle(Tok.ink).textSelection(.enabled)
                        .lineSpacing(4).fixedSize(horizontal: false, vertical: true)
                        .padding(.horizontal, 14).padding(.vertical, 9)
                        .background(UnevenRoundedRectangle(topLeadingRadius: 18, bottomLeadingRadius: 18, bottomTrailingRadius: 6, topTrailingRadius: 18, style: .continuous).fill(tint.map { $0.opacity(0.32) } ?? BC.field))
                        .overlay(UnevenRoundedRectangle(topLeadingRadius: 18, bottomLeadingRadius: 18, bottomTrailingRadius: 6, topTrailingRadius: 18, style: .continuous).strokeBorder(Tok.warning, lineWidth: found ? 2 : 0))
                        .frame(maxWidth: 520, alignment: .trailing)
                }
                ReactionChips(thread: thread, text: line.text, marks: marks)
                if let turn = forkTurn { ForkAction(workspace: thread, turn: turn, text: line.text, visible: pointing) }
            }
        }
    }
}

/// "Fork from here", under one of your messages, shown while the pointer is on it: a new workspace that opens with the conversation up to this
/// turn and carries a briefing of it, so the same agent or another one can carry on a different way. belayd does the work; this only asks.
struct ForkAction: View {
    let workspace: String
    let turn: Int
    let text: String
    let visible: Bool
    @EnvironmentObject private var host: BCMenuHost
    @ObservedObject private var prefs = AgentPrefs.shared
    @State private var frame: CGRect = .zero

    var body: some View {
        Button(action: open) {
            HStack(spacing: 5) {
                Image(systemName: "arrow.triangle.branch").font(.system(size: 11))
                Text("Fork from here").font(BC.text(12))
            }
            .foregroundStyle(Tok.ink3).padding(.horizontal, 6).frame(height: 24).contentShape(Rectangle())
        }
        .buttonStyle(.plain).bcPointer().bcAnchor($frame)
        .opacity(visible ? 1 : 0)
        .frame(maxWidth: .infinity, alignment: .trailing)
        .accessibilityLabel("Fork from this message")
    }

    private func open() { Self.present(host: host, anchor: frame, workspace: workspace, turn: turn, text: text) }

    static func present(host: BCMenuHost, anchor: CGRect, workspace: String, turn: Int, text: String) {
        let prefs = AgentPrefs.shared
        let current = prefs.resolved(thread: workspace)?.engine
        var items: [BCMenuItem] = [BCMenuItem(id: "h", title: "Continue in a new workspace with", header: true)]
        for a in prefs.usable { items.append(BCMenuItem(id: a.id, title: a.name, detail: a.id == current ? "same agent" : nil)) }
        guard items.count > 1 else { return }
        host.show(anchor: anchor, items: items, trailing: true, minWidth: 220) { id in
            CoreLink.shared.forkWorkspace(workspace, turn: turn, expect: String(text.prefix(80)), engine: id)
        }
    }
}

private struct DayHeading: View {
    let label: String
    var body: some View {
        Text(label).font(BC.text(13)).foregroundStyle(Tok.ink3).frame(maxWidth: .infinity)
            .accessibilityElement(children: .combine).accessibilityLabel(label)
    }
}

private struct NewMessagesDivider: View {
    var body: some View {
        HStack(spacing: 10) {
            Rectangle().fill(Tok.warning.opacity(0.5)).frame(height: 1)
            Text("New messages").font(BC.text(12, .medium)).foregroundStyle(Tok.warning)
            Rectangle().fill(Tok.warning.opacity(0.5)).frame(height: 1)
        }.accessibilityElement(children: .combine).accessibilityLabel("New messages")
    }
}

/// A tool call as a row, the way Paradev lists them: a small glyph and what was done. A call still running shows a live dot;
/// one that failed reads in the danger colour. No animation: nothing here loops.
struct StepRow: View {
    let label: String
    var status = "done"
    var detail: String? = nil
    @State private var open = false
    @State private var hover = false
    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Button { if detail != nil { withAnimation(Tok.hover) { open.toggle() } } } label: {
                HStack(spacing: 9) {
                    Image(systemName: bcStepSymbol(label)).font(.system(size: 12)).foregroundStyle(status == "failed" ? Tok.danger : Tok.ink3).frame(width: 16)
                    Text(bcSentence(label)).font(BC.text(13)).foregroundStyle(status == "failed" ? Tok.danger : Tok.ink2).lineLimit(1).truncationMode(.middle)
                    if status == "running" { Circle().fill(Tok.live).frame(width: 5, height: 5) }
                    if detail != nil { Image(systemName: "chevron.right").font(.system(size: 8, weight: .bold)).foregroundStyle(Tok.ink3).rotationEffect(.degrees(open ? 90 : 0)).opacity(hover || open ? 1 : 0) }
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain).bcPointer()
            .onHover { h in withAnimation(Tok.hover) { hover = h } }
            if open, let d = detail {
                ScrollView(.vertical) {
                    Text(d).font(BC.mono(11)).foregroundStyle(Tok.ink2).textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading).padding(10)
                }
                .frame(maxHeight: 220)
                .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(Tok.ink.opacity(0.07)))
                .padding(.leading, 25)
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityLabel(label + (status == "running" ? ", running" : status == "failed" ? ", failed" : ""))
        .accessibilityHint(detail != nil ? "Shows what it ran" : "")
    }
}

/// The buddies this one made, with a count and how many are working: T3's "4 subagents" line, in buddies.
private struct LineageRow: View {
    let children: [BuddyEntry]
    var body: some View {
        let working = children.filter { $0.state == .working }.count
        HStack(spacing: 10) {
            HStack(spacing: -6) {
                ForEach(children.prefix(4)) { c in
                    BuddyView(id: c.sprite, size: 22).padding(2).background(Circle().fill(BC.content))
                }
            }
            VStack(alignment: .leading, spacing: 1) {
                Text("\(children.count) \(children.count == 1 ? "Crew buddy" : "Crew buddies") made by this one").font(BC.text(13, .medium)).foregroundStyle(Tok.ink)
                if working > 0 { Text("\(working) working").font(BC.text(12)).foregroundStyle(Tok.live) }
                else { Text(children.map(\.name).joined(separator: ", ")).font(BC.text(12)).foregroundStyle(Tok.ink3).lineLimit(1) }
            }
            Spacer(minLength: 0)
        }
        .padding(.vertical, 6)
        .accessibilityElement(children: .combine)
    }
}

/// What the buddy waits on you for, in the thread, as a question with lettered answers (dusk's A / B card). The rope.
private struct RopeCard: View {
    @ObservedObject var store: BuddyStore
    let task: TaskEntry

    private var options: [(String, String)] {
        switch task.state {
        case .planOK: [("approve", "Approve the plan"), ("deny", "Cancel the task")]
        default: task.current?.kind == "payment" ? [("approve", "I paid"), ("stop", "Stop the task")] : [("approve", "Allow"), ("deny", "Skip this step")]
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 6) {
                Image(systemName: "hand.raised").font(.system(size: 11)).foregroundStyle(Tok.warning)
                Text("Needs your approval").font(BC.text(12, .medium)).foregroundStyle(Tok.warning)
            }
            .padding(.horizontal, 4)
            VStack(alignment: .leading, spacing: 3) {
                Text(task.goal).font(BC.text(14, .semibold)).foregroundStyle(Tok.ink).fixedSize(horizontal: false, vertical: true)
                if let step = task.current { Text(step.label).font(BC.text(13)).foregroundStyle(Tok.ink2) }
                if let note = task.note { Text(note).font(BC.text(12)).foregroundStyle(Tok.ink2).fixedSize(horizontal: false, vertical: true) }
            }
            .padding(.horizontal, 4)
            VStack(spacing: 4) {
                ForEach(Array(options.enumerated()), id: \.offset) { i, o in
                    Option(letter: String(UnicodeScalar(65 + i)!), title: o.1, first: i == 0) { store.act(task.id, o.0) }
                }
            }
        }
        .padding(10)
        .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(BC.card))
        .frame(maxWidth: 560, alignment: .leading)
        .accessibilityElement(children: .contain)
    }

    private struct Option: View {
        let letter: String
        let title: String
        let first: Bool
        let action: () -> Void
        @State private var hover = false
        var body: some View {
            Button(action: action) {
                HStack(spacing: 10) {
                    Text(letter).font(BC.text(12, .medium)).foregroundStyle(Tok.ink2).frame(width: 24, height: 24)
                        .background(RoundedRectangle(cornerRadius: 7, style: .continuous).fill(BC.field))
                    Text(title).font(BC.text(14)).foregroundStyle(Tok.ink)
                    Spacer(minLength: 0)
                }
                .padding(.horizontal, 8).frame(height: 38)
                .background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(first || hover ? BC.field : .clear))
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain).bcPointer().onHover { h in withAnimation(Tok.hover) { hover = h } }
            .accessibilityLabel(title)
        }
    }
}

/// What a working agent waits on you for: the tool it wants to use, and lettered answers. Nothing runs until you choose.
private struct AgentApprovalCard: View {
    @ObservedObject var store: BuddyStore
    let threadKey: String
    let approval: AgentApproval
    var more = 0
    /// The helper that is asking, when it is not this conversation's own agent.
    var from: String? = nil

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 6) {
                Image(systemName: "hand.raised").font(.system(size: 11)).foregroundStyle(Tok.warning)
                Text(from.map { "Helper \"\($0)\" needs your approval" } ?? "Needs your approval").font(BC.text(12, .medium)).foregroundStyle(Tok.warning)
                if more > 0 { Text("· \(more) more waiting").font(BC.text(12)).foregroundStyle(Tok.ink3) }
            }
            .padding(.horizontal, 4)
            VStack(alignment: .leading, spacing: 3) {
                Text(bcSentence(approval.title)).font(BC.text(14, .semibold)).foregroundStyle(Tok.ink).fixedSize(horizontal: false, vertical: true).textSelection(.enabled)
                if let d = approval.detail {
                    // A plan or a long command can be pages: it scrolls inside the card instead of pushing the answers away.
                    ScrollView(.vertical) { Text(d).font(BC.text(12)).foregroundStyle(Tok.ink2).textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading) }
                        .frame(maxHeight: d.count > 400 ? 260 : nil).fixedSize(horizontal: false, vertical: d.count <= 400)
                }
            }
            .padding(.horizontal, 4)
            VStack(spacing: 4) {
                ForEach(Array(approval.options.enumerated()), id: \.element.id) { i, o in
                    AnswerRow(letter: String(UnicodeScalar(65 + i)!), title: o.label, first: i == 0) { store.answer(threadKey, option: o.id) }
                }
            }
        }
        .padding(10)
        .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(BC.card))
        .frame(maxWidth: 560, alignment: .leading)
        .accessibilityElement(children: .contain)
    }

    private struct AnswerRow: View {
        let letter: String
        let title: String
        let first: Bool
        let action: () -> Void
        @State private var hover = false
        var body: some View {
            Button(action: action) {
                HStack(spacing: 10) {
                    Text(letter).font(BC.text(12, .medium)).foregroundStyle(Tok.ink2).frame(width: 24, height: 24)
                        .background(RoundedRectangle(cornerRadius: 7, style: .continuous).fill(BC.field))
                    Text(title).font(BC.text(14)).foregroundStyle(Tok.ink)
                    Spacer(minLength: 0)
                }
                .padding(.horizontal, 8).frame(height: 38)
                .background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(first || hover ? BC.field : .clear))
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain).bcPointer().onHover { h in withAnimation(Tok.hover) { hover = h } }
            .accessibilityLabel(title)
        }
    }
}

// MARK: - Composer

/// A big rounded box: the words on top, Ask or Task and send underneath.
struct Composer: View {
    @ObservedObject var store: BuddyStore
    let buddy: BuddyEntry
    let threadKey: String
    @ObservedObject private var core = CoreLink.shared
    @ObservedObject private var extras = ComposerExtras.shared
    @EnvironmentObject private var host: BCMenuHost
    @State private var task = false
    @State private var limit = ""
    @State private var pick = 0
    @State private var resumeOpen = false
    @State private var dropping = false
    @State private var sessionsFrame: CGRect = .zero
    @State private var plusFrame: CGRect = .zero
    /// Buddy chats keep the simple one-row box; its model picker opens above it from the plus menu.
    @State private var pickerOpen = false
    @State private var recall = PromptRecall()
    @State private var stashOpen = false
    @FocusState private var focused: Bool

    private var isAgentThread: Bool { threadKey.hasPrefix("ws-") || store.buddy(threadKey) != nil }
    /// A coding workspace chat gets the workbench box (chips for model and mode inside it). A buddy chat keeps the simple box.
    private var workbench: Bool { threadKey.hasPrefix("ws-") }

    var body: some View {
        let draft = store.draft(for: threadKey)
        let text = draft.wrappedValue
        let empty = text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        let running = store.agentRunning.contains(threadKey)
        let slash = task || !isAgentThread ? nil : SlashLogic.query(text)
        let slashItems = slash.map { SlashLogic.items($0, agent: core.slashCommands[threadKey] ?? []) } ?? []
        let mention = task || !isAgentThread || slash != nil ? nil : MentionLogic.query(text)
        let hash = task || !isAgentThread || slash != nil || mention != nil ? nil : HashLogic.query(text)
        let dollar = task || !workbench || slash != nil || mention != nil || hash != nil ? nil : DollarLogic.query(text)
        let hits = mention != nil ? Array((core.fileHits[threadKey]?.items ?? []).prefix(8)) : []
        let extra = mentionItems(mention: mention, hash: hash, dollar: dollar)
        let atts = extras.list(threadKey)
        let sessions = core.sessions[threadKey] ?? []
        VStack(alignment: .leading, spacing: 6) {
            if pickerOpen && isAgentThread && !workbench { AgentPickerBar(thread: threadKey).padding(.horizontal, 8).transition(.opacity) }
            if let waiting = store.held[threadKey], !waiting.isEmpty { QueuedChips(thread: threadKey, items: waiting, running: running, store: store).padding(.horizontal, 8) }
            Group {
            if workbench {
            VStack(alignment: .leading, spacing: 6) {
                if !atts.isEmpty { AttachmentChips(items: atts) { extras.remove(threadKey, $0) }.padding(.horizontal, 4) }
                VStack(alignment: .leading, spacing: 4) {
                    if task {
                        HStack(spacing: 6) {
                            Image(systemName: "checklist").font(.system(size: 10))
                            Text("Task").font(BC.text(12, .medium))
                            Text("Limit").font(BC.text(12)).foregroundStyle(Tok.ink3)
                            TextField("0", text: $limit).textFieldStyle(.plain).bcTextCursor().font(Tok.digits).frame(width: 40)
                            Button { task = false } label: { Image(systemName: "xmark").font(.system(size: 8, weight: .bold)) }.buttonStyle(.plain).bcPointer().accessibilityLabel("Back to Ask")
                        }
                        .foregroundStyle(Tok.ink2).help("The most this task may spend. Leave empty if it spends nothing.")
                    }
                    inputField(draft, empty: empty, slash: slash, slashItems: slashItems, mention: mention, hash: hash, dollar: dollar, extra: extra, hits: hits)
                }
                .padding(.horizontal, 8).padding(.top, 4)
                HStack(alignment: .center, spacing: 8) {
                    // One plus holds everything that is not typing: attach, Ask or Task, and earlier sessions.
                    BCIconButton(symbol: "plus", label: "Attach, mode, sessions", size: 32, round: true, active: task) { plusMenu(sessions: sessions, draft: draft) }
                        .bcAnchor($plusFrame)
                    // The model and how hard it thinks, and how much it may do alone: set here, per conversation.
                    if isAgentThread && !task { AgentPickerBar(thread: threadKey).transition(.opacity) }
                    Spacer(minLength: 0)
                    if isAgentThread && !task { MicButton(thread: threadKey, draft: draft).frame(height: 32) }
                    if running && empty && !task && isAgentThread {
                        // Working with nothing typed: the red square stops it, where the send button was.
                        BCSendButton(size: 32, enabled: true, stop: true, label: "Stop  ⌘.") { store.stopAgent(threadKey) }
                            .keyboardShortcut(".", modifiers: .command)
                    } else if empty && !running && !task && isAgentThread && (store.held[threadKey] ?? []).isEmpty {
                        // Nothing typed: the round button starts a call instead (hands-free talk, read aloud).
                        Button { CallMode.shared.start(thread: threadKey, buddy: buddy) } label: {
                            WaveGlyph(color: BC.frame).frame(width: 32, height: 32).background(Circle().fill(Tok.ink))
                        }.buttonStyle(.plain).bcPointer().bcTip("Talk with \(buddy.name)", edge: .bottom).accessibilityLabel("Start a call with \(buddy.name)")
                    } else if running && !empty && !task && isAgentThread {
                        // Working: two calm choices. Queue (Return) waits for the turn to end; Send now cancels it and goes first.
                        Button { send(draft, steer: .interrupt) } label: { Text("Send now").font(BC.text(12, .medium)).foregroundStyle(Tok.ink2).padding(.horizontal, 10).frame(height: 28).background(Capsule().fill(BC.field)) }
                            .buttonStyle(.plain).bcPointer().bcTip("Stops what it is doing, then sends this first", edge: .top).accessibilityLabel("Send now: stop the current work and send this first")
                        Button { send(draft) } label: { Text("Queue").font(BC.text(12, .medium)).foregroundStyle(BC.frame).padding(.horizontal, 12).frame(height: 28).background(Capsule().fill(Tok.ink)) }
                            .buttonStyle(.plain).bcPointer().accessibilityLabel("Queue: send this when it has finished")
                    } else {
                        BCSendButton(size: 32, enabled: !empty && !(running && task), label: running ? "Send when it has finished" : (task ? "Send task" : "Send")) { send(draft) }
                    }
                }
            }
            } else {
            VStack(alignment: .leading, spacing: 8) {
                if !atts.isEmpty { AttachmentChips(items: atts) { extras.remove(threadKey, $0) } }
                HStack(alignment: .bottom, spacing: 8) {
                    // One plus holds everything that is not typing: attach, Ask or Task, and earlier sessions.
                    BCIconButton(symbol: "plus", label: "Attach, mode, sessions", size: 32, round: true, active: task) { plusMenu(sessions: sessions, draft: draft) }
                        .bcAnchor($plusFrame)
                    VStack(alignment: .leading, spacing: 4) {
                        if task {
                            HStack(spacing: 6) {
                                Image(systemName: "checklist").font(.system(size: 10))
                                Text("Task").font(BC.text(12, .medium))
                                Text("Limit").font(BC.text(12)).foregroundStyle(Tok.ink3)
                                TextField("0", text: $limit).textFieldStyle(.plain).bcTextCursor().font(Tok.digits).frame(width: 40)
                                Button { task = false } label: { Image(systemName: "xmark").font(.system(size: 8, weight: .bold)) }.buttonStyle(.plain).bcPointer().accessibilityLabel("Back to Ask")
                            }
                            .foregroundStyle(Tok.ink2).help("The most this task may spend. Leave empty if it spends nothing.")
                        }
                        inputField(draft, empty: empty, slash: slash, slashItems: slashItems, mention: mention, hash: hash, dollar: dollar, extra: extra, hits: hits)
                    }
                    .frame(minHeight: 32, alignment: .center)
                    if isAgentThread && !task { MicButton(thread: threadKey, draft: draft).frame(height: 32) }
                    if running && empty && !task && isAgentThread {
                        // Working with nothing typed: the red square stops it, in the box where you send, not up in the chat.
                        BCSendButton(size: 32, enabled: true, stop: true, label: "Stop  ⌘.") { store.stopAgent(threadKey) }
                            .keyboardShortcut(".", modifiers: .command)
                    } else if empty && !running && !task && isAgentThread && (store.held[threadKey] ?? []).isEmpty {
                        // Nothing typed: the round button starts a call instead (hands-free talk, read aloud).
                        Button { CallMode.shared.start(thread: threadKey, buddy: buddy) } label: {
                            WaveGlyph(color: BC.frame).frame(width: 32, height: 32).background(Circle().fill(Tok.ink))
                        }.buttonStyle(.plain).bcPointer().bcTip("Talk with \(buddy.name)", edge: .bottom).accessibilityLabel("Start a call with \(buddy.name)")
                    } else {
                        // While the buddy works a message waits its turn (shown above the box); Stop lives beside "Working", where the work is.
                        if running && !empty && !task && isAgentThread {
                            // Working: two calm choices. Queue (Return) waits for the turn to end; Send now cancels it and goes first.
                            Button { send(draft, steer: .interrupt) } label: { Text("Send now").font(BC.text(12, .medium)).foregroundStyle(Tok.ink2).padding(.horizontal, 10).frame(height: 28).background(Capsule().fill(BC.field)) }
                                .buttonStyle(.plain).bcPointer().bcTip("Stops what it is doing, then sends this first", edge: .top).accessibilityLabel("Send now: stop the current work and send this first")
                            Button { send(draft) } label: { Text("Queue").font(BC.text(12, .medium)).foregroundStyle(BC.frame).padding(.horizontal, 12).frame(height: 28).background(Capsule().fill(Tok.ink)) }
                                .buttonStyle(.plain).bcPointer().accessibilityLabel("Queue: send this when it has finished")
                        } else {
                            BCSendButton(size: 32, enabled: !empty && !(running && task), label: running ? "Send when it has finished" : (task ? "Send task" : "Send")) { send(draft) }
                        }
                    }
                }
            }
            }
            }
            .padding(.horizontal, 10).padding(.vertical, 8)
            .background(RoundedRectangle(cornerRadius: workbench ? 22 : 26, style: .continuous).fill(BC.card))
            .overlay(RoundedRectangle(cornerRadius: workbench ? 22 : 26, style: .continuous).strokeBorder(dropping ? Tok.accent : BC.line, lineWidth: dropping ? 2 : 1))
            .overlay(alignment: .top) {
                popup(slash: slash, slashItems: slashItems, mention: mention, hash: hash, dollar: dollar, extra: extra, hits: hits, sessions: sessions, draft: draft)
                    .alignmentGuide(.top) { $0[.bottom] + 8 }
            }
            .onDrop(of: [.fileURL, .image], isTargeted: $dropping) { extras.drop(threadKey, providers: $0) }
            .onPasteCommand(of: [.image, .fileURL]) { _ in _ = extras.paste(threadKey) }
            if let n = store.notice ?? extras.notice { Text(n).font(BC.text(12)).foregroundStyle(Tok.warning).lineLimit(2).padding(.horizontal, 8) }
        }
        .frame(maxWidth: 740).frame(maxWidth: .infinity)
        .onAppear { if isAgentThread { core.loadCommands(threadKey); core.loadSessions(threadKey); core.loadContext(threadKey) } }
        .onChange(of: slash) { _, _ in pick = 0 }
        .onChange(of: mention) { _, _ in pick = 0 }
        .onChange(of: dollar) { _, new in pick = 0; if new != nil, core.skills.isEmpty { core.request("skills.list") } }
        .onChange(of: hash) { _, new in pick = 0; if new != nil, !core.pulls.loaded, !core.pullsBusy { core.listPulls() } }
        .onChange(of: text) { _, new in if recall.active, !isRecalled(new) { recall.reset() } }
        .onReceive(NotificationCenter.default.publisher(for: .belayFocusComposer)) { n in if (n.userInfo?["thread"] as? String) == threadKey { focused = true } }
        .background {
            // Cmd+Shift+C quotes the words selected in a reply into the box.
            Button("") { cite(draft) }.keyboardShortcut("c", modifiers: [.command, .shift]).opacity(0).allowsHitTesting(false).accessibilityHidden(true)
        }
        .task(id: mention) {
            guard let q = mention else { return }
            try? await Task.sleep(nanoseconds: 120_000_000)
            if !Task.isCancelled { core.searchFiles(threadKey, query: q) }
        }
    }

    private func inputField(_ draft: Binding<String>, empty: Bool, slash: String?, slashItems: [SlashItem], mention: String?, hash: String?, dollar: String?, extra: [MentionItem], hits: [FileHitDTO]) -> some View {
                        TextField(task ? "Tell \(buddy.name) what to do" : workbench ? "Ask anything. @ files, $ skills, / commands" : "Message \(buddy.name)", text: draft, axis: .vertical)
                            .textFieldStyle(.plain).bcTextCursor().font(BC.text(15)).foregroundStyle(Tok.ink)
                            .lineLimit(1...8).focused($focused)
                            .onAppear { RegionFocus.shared.appear(.composer) }
                            .onDisappear { RegionFocus.shared.disappear(.composer) }
                            .onChange(of: RegionFocus.shared.request?.n) { _, _ in if RegionFocus.shared.request?.region == .composer { focused = true } }
                            .onChange(of: focused) { _, f in if f { RegionFocus.shared.entered(.composer) } }
                            .onSubmit { if !empty { send(draft) } }
                            .onKeyPress(.upArrow) { menuKey(-1, slashItems.count + extra.count + hits.count) == .handled ? .handled : recallKey(up: true, draft) }
                            .onKeyPress(.downArrow) { menuKey(1, slashItems.count + extra.count + hits.count) == .handled ? .handled : recallKey(up: false, draft) }
                            .onKeyPress(.tab) { accept(draft, slashItems, extra, hits) ? .handled : .ignored }
                            .onKeyPress(keys: [.return], phases: .down) { press in
                                if (slash != nil || mention != nil || hash != nil || dollar != nil) && accept(draft, slashItems, extra, hits) { return .handled }
                                // Cmd+Return: send, then open the next thread that needs you.
                                if press.modifiers.contains(.command) {
                                    guard !empty else { return .handled }
                                    send(draft); ComposerNav.goNext(from: threadKey); return .handled
                                }
                                return .ignored
                            }
                            .onKeyPress(keys: [KeyEquivalent("s")], phases: .down) { press in
                                guard press.modifiers == .command else { return .ignored }
                                stashDraft(draft); return .handled
                            }
                            .onKeyPress(.escape) { if resumeOpen || stashOpen { resumeOpen = false; stashOpen = false; return .handled }; return .ignored }
                            .accessibilityLabel(task ? "Task for \(buddy.name)" : "Reply to \(buddy.name)")
    }

    // MARK: menus

    @ViewBuilder private func popup(slash: String?, slashItems: [SlashItem], mention: String?, hash: String?, dollar: String?, extra: [MentionItem], hits: [FileHitDTO], sessions: [SessionRowDTO], draft: Binding<String>) -> some View {
        if stashOpen {
            StashList { id in stashOpen = false; restore(id, draft) }
        } else if resumeOpen {
            ComposerPopup(count: sessions.count) {
                if sessions.isEmpty { Text("No earlier sessions yet.").font(BC.text(12)).foregroundStyle(Tok.ink3).padding(8) }
                ForEach(sessions) { r in PopupRow(symbol: r.current ? "checkmark" : "clock.arrow.circlepath", title: r.title, detail: r.current ? "this one" : nil, selected: false) { resumeOpen = false; store.useSession(threadKey, id: r.id) } }
            }
        } else if slash != nil, !slashItems.isEmpty {
            ComposerPopup(count: slashItems.count) {
                ForEach(Array(slashItems.enumerated()), id: \.element.id) { i, it in
                    PopupRow(symbol: it.native ? "command" : "slash.circle", title: "/" + it.name + (it.hint.map { " \($0)" } ?? ""), detail: it.detail, selected: i == pick) { choose(it, draft) }
                }
            }
        } else if (mention != nil || hash != nil || dollar != nil), !hits.isEmpty || !extra.isEmpty {
            ComposerPopup(count: extra.count + hits.count) {
                ForEach(Array(extra.enumerated()), id: \.element.id) { i, it in
                    MentionRow(item: it, selected: i == pick) { choose(it, draft) }
                }
                ForEach(Array(hits.enumerated()), id: \.element.id) { i, h in
                    PopupRow(symbol: h.dir ? "folder" : "doc", title: (h.path as NSString).lastPathComponent.isEmpty ? h.path : (h.path as NSString).lastPathComponent, detail: (h.path as NSString).deletingLastPathComponent, selected: i + extra.count == pick) { choose(h, draft) }
                }
            }
        }
    }

    private func plusMenu(sessions: [SessionRowDTO], draft: Binding<String>) {
        var items: [BCMenuItem] = []
        if isAgentThread { items.append(BCMenuItem(id: "attach", title: "Attach files or pictures", symbol: "paperclip")) }
        items.append(BCMenuItem(id: "ask", title: "Ask", symbol: "bubble.left", detail: "a message", checked: !task))
        items.append(BCMenuItem(id: "task", title: "Task", symbol: "checklist", detail: "plans, then asks you", checked: task))
        if !task && isAgentThread && !sessions.isEmpty { items.append(.line); items += sessionItems(sessions) }
        let stashed = StashStore.shared.stash.entries.count
        if isAgentThread { items.append(.line); items.append(BCMenuItem(id: "stash", title: "Stashed drafts", symbol: "tray", detail: stashed == 0 ? "Cmd+S" : "\(stashed)")) }
        if isAgentThread && !workbench { items.append(BCMenuItem(id: "engine", title: "Agent and model", symbol: "cpu", checked: pickerOpen)) }
        host.show(anchor: plusFrame, items: items, minWidth: 240) { choice in
            switch choice {
            case "attach": extras.choose(threadKey)
            case "stash": stashOpen.toggle(); focused = true
            case "engine": withAnimation(Tok.hover) { pickerOpen.toggle() }
            case "ask": task = false
            case "task": task = true
            default: store.useSession(threadKey, id: choice == "new" ? nil : choice)
            }
        }
    }

    private func sessionItems(_ list: [SessionRowDTO]) -> [BCMenuItem] {
        [BCMenuItem(id: "new", title: "New session", symbol: "plus", detail: "fresh context")] + [.line]
            + list.prefix(12).map { BCMenuItem(id: $0.id, title: $0.title, symbol: "clock", detail: DiffLogic.ago(Self.date($0.at), now: Date()), checked: $0.current) }
    }
    private static func date(_ s: String) -> Date { let f = ISO8601DateFormatter(); f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]; return f.date(from: s) ?? ISO8601DateFormatter().date(from: s) ?? Date() }

    private func menuKey(_ d: Int, _ n: Int) -> KeyPress.Result {
        guard n > 0 else { return .ignored }
        pick = (pick + d + n) % n
        return .handled
    }

    private func accept(_ draft: Binding<String>, _ slash: [SlashItem], _ extra: [MentionItem], _ hits: [FileHitDTO]) -> Bool {
        if !slash.isEmpty, SlashLogic.query(draft.wrappedValue) != nil { choose(slash[min(pick, slash.count - 1)], draft); return true }
        let typing = MentionLogic.query(draft.wrappedValue) != nil || HashLogic.query(draft.wrappedValue) != nil || DollarLogic.query(draft.wrappedValue) != nil
        guard typing, !extra.isEmpty || !hits.isEmpty else { return false }
        let i = min(pick, extra.count + hits.count - 1)
        if i < extra.count { choose(extra[i], draft) } else { choose(hits[i - extra.count], draft) }
        return true
    }

    // MARK: flow (B-105)

    /// Workspaces and models after "@", pull requests after "#". Files come from belayd as before.
    private func mentionItems(mention: String?, hash: String?, dollar: String?) -> [MentionItem] {
        if let q = dollar {
            return DollarLogic.rank(q, skills: core.skills.map { DollarLogic.Ref(name: $0.name, description: $0.description) }).map {
                MentionItem(kind: .skill, key: $0.name, title: "$" + $0.name.lowercased().replacingOccurrences(of: " ", with: "-"), detail: $0.description, insert: DollarLogic.insert($0.name))
            }
        }
        if let q = mention {
            let ws = WorkspaceStore.shared.workspaces.filter { !$0.archived }.map { MentionRank.WorkspaceRef(id: $0.id, title: $0.title, branch: $0.branch) }
            var models: [MentionRank.ModelRef] = []
            if let pick = AgentPrefs.shared.resolved(thread: threadKey), let a = AgentPrefs.shared.choice(pick.engine) { models = a.models.map { MentionRank.ModelRef(id: $0.id, name: $0.name, agent: a.name) } }
            return MentionRank.at(q, workspaces: ws, models: models, excluding: threadKey, limit: 4)
        }
        if let q = hash { return MentionRank.hash(q, pulls: core.pulls.items.map { MentionRank.PullRef(number: $0.number, title: $0.title, repo: $0.repo, author: $0.author) }) }
        return []
    }

    private func choose(_ it: MentionItem, _ draft: Binding<String>) {
        draft.wrappedValue = it.kind == .pull ? HashLogic.replacing(draft.wrappedValue, with: it.insert) : it.kind == .skill ? DollarLogic.replacing(draft.wrappedValue, with: it.insert) : MentionLogic.replacing(draft.wrappedValue, with: it.insert)
    }

    private var sentPrompts: [String] { store.thread(threadKey).filter { $0.from == nil }.map(\.text) }
    private func isRecalled(_ text: String) -> Bool { recall.cursor.map { c in let p = sentPrompts.filter { !$0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }; return c < p.count && p[c] == text } ?? false }

    /// Up on an empty box brings back the last prompt; up again goes older, down comes back and ends on an empty box.
    private func recallKey(up: Bool, _ draft: Binding<String>) -> KeyPress.Result {
        guard isAgentThread, !task else { return .ignored }
        let t = up ? recall.up(draft: draft.wrappedValue, sent: sentPrompts) : recall.down(sent: sentPrompts)
        guard let t else { return .ignored }
        draft.wrappedValue = t
        return .handled
    }

    private func stashDraft(_ draft: Binding<String>) {
        if StashStore.shared.put(draft.wrappedValue) { draft.wrappedValue = ""; recall.reset(); extras.notice = "Draft stashed. The plus menu brings it back."; clearNoticeSoon() }
        else { stashOpen.toggle() }
    }
    private func restore(_ id: String, _ draft: Binding<String>) {
        // A draft already in the box is put aside, not lost.
        let current = draft.wrappedValue
        guard let t = StashStore.shared.take(id) else { return }
        StashStore.shared.put(current)
        draft.wrappedValue = t
        focused = true
    }
    private func clearNoticeSoon() {
        Task { try? await Task.sleep(nanoseconds: 2_500_000_000); if extras.notice?.hasPrefix("Draft stashed") == true { extras.notice = nil } }
    }

    private func cite(_ draft: Binding<String>) {
        guard let sel = SelectionReader.selectedText(), let next = CiteLogic.appending(sel, to: draft.wrappedValue) else { return }
        draft.wrappedValue = next
        focused = true
    }

    private func choose(_ it: SlashItem, _ draft: Binding<String>) {
        if it.native { draft.wrappedValue = ""; runNative(it.name) } else { draft.wrappedValue = "/" + it.name + " " }
    }

    private func choose(_ h: FileHitDTO, _ draft: Binding<String>) {
        if h.dir { draft.wrappedValue = MentionLogic.replacing(draft.wrappedValue, with: "@" + h.path) }
        else if workbench {
            // In a workspace a file stays a mention in the words ("@path"), which the agent reads in place.
            draft.wrappedValue = MentionLogic.replacing(draft.wrappedValue, with: "@" + h.path + " ")
        } else { extras.add(threadKey, relative: h.path); draft.wrappedValue = MentionLogic.replacing(draft.wrappedValue, with: "") }   // a buddy chat attaches it
    }

    private func runNative(_ name: String) {
        switch name {
        case "clear": store.useSession(threadKey, id: nil)
        case "resume": core.loadSessions(threadKey); resumeOpen = true
        case "stop": store.stopAgent(threadKey)
        default: break
        }
    }

    /// Ask the agent to summarise the conversation so far, so the window has room again.
    private func compact() { store.send(thread: threadKey, from: buddy.id, text: "/compact", pick: AgentPrefs.shared.resolved(thread: threadKey)) }

    private func send(_ draft: Binding<String>, steer: BuddyStore.SteerMode = .queue) {
        let t = draft.wrappedValue.trimmingCharacters(in: .whitespacesAndNewlines)
        if !task, isAgentThread, t.hasPrefix("/") {
            let word = String(t.dropFirst().prefix { !$0.isWhitespace })
            if SlashLogic.native.contains(where: { $0.name == word }) && t.dropFirst(word.count + 1).trimmingCharacters(in: .whitespaces).isEmpty { draft.wrappedValue = ""; runNative(word); return }
        }
        if task { store.startTask(for: buddy.id, goal: draft.wrappedValue, limit: BuddyLogic.parseLimit(limit)); limit = ""; task = false }
        else {
            var atts = extras.list(threadKey)
            var body = draft.wrappedValue
            if isAgentThread, atts.count < 10 {
                let s = PasteLogic.split(body)
                if let file = s.file { atts.append(PendingAttachment(name: "pasted-text.txt", data: file, mime: "text/plain")); body = s.text }
            }
            store.send(thread: threadKey, from: buddy.id, text: body, pick: AgentPrefs.shared.resolved(thread: threadKey), attachments: atts.map(\.wire), shown: atts.map(\.name), steer: steer)
            extras.clear(threadKey)
        }
        draft.wrappedValue = ""
        recall.reset()
    }
}

/// The voice button's picture: five bars, tallest in the middle, drawn to the pixel so it sits dead centre in its disc.
struct WaveGlyph: View {
    var color: Color
    private let heights: [CGFloat] = [6, 11, 16, 11, 6]
    var body: some View {
        HStack(spacing: 2.5) {
            ForEach(heights.indices, id: \.self) { i in Capsule().fill(color).frame(width: 2.5, height: heights[i]) }
        }
        .accessibilityHidden(true)
    }
}

/// Tells its content whether the pointer is over it, so a toolbar can appear on hover without taking room when it is hidden.
private struct HoverReveal<Content: View>: View {
    @ViewBuilder var content: (Bool) -> Content
    @State private var pointing = false
    var body: some View { content(pointing).contentShape(Rectangle()).onHover { h in withAnimation(Tok.hover) { pointing = h } } }
}


/// Messages waiting for the Crew buddy to finish: one chip each, with a way to take it back. belayd sends them; after Stop or a failed turn it hands
/// them back instead, and the first such chip offers "Send now".
struct QueuedChips: View {
    let thread: String
    let items: [BuddyStore.HeldMessage]
    let running: Bool
    @ObservedObject var store: BuddyStore

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            ForEach(Array(items.enumerated()), id: \.element.id) { i, m in
                HStack(spacing: 8) {
                    Text(MessageQueue.label(index: i, interrupting: m.cutsIn)).font(BC.text(11, .medium)).foregroundStyle(Tok.ink3)
                    Text(MessageQueue.preview(m.text)).font(BC.text(12)).foregroundStyle(Tok.ink2).lineLimit(1)
                    Spacer(minLength: 6)
                    if m.coreID == nil && i == 0 && !running { Button { store.sendHeld(thread) } label: { Text("Send now").font(BC.text(11, .medium)).foregroundStyle(Tok.ink) }.buttonStyle(.plain).bcPointer() }
                    Button { store.unhold(thread, id: m.id) } label: { Image(systemName: "xmark").font(.system(size: 9, weight: .bold)).foregroundStyle(Tok.ink3) }
                        .buttonStyle(.plain).bcPointer().accessibilityLabel("Remove waiting message")
                }
                .padding(.horizontal, 12).frame(height: 28)
                .background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(BC.field))
                .accessibilityElement(children: .combine)
            }
        }
    }
}

/// Tells the chat whether you are at its end, without re-drawing it on every scroll tick: only a change of answer is reported.
private struct EndDistance: ViewModifier {
    @Binding var away: Bool
    @Binding var nearEnd: Bool
    static let modern = ProcessInfo.processInfo.isOperatingSystemAtLeast(OperatingSystemVersion(majorVersion: 15, minorVersion: 0, patchVersion: 0))
    func body(content: Content) -> some View {
        if #available(macOS 15.0, *) {
            content
                .onScrollGeometryChange(for: Bool.self) { g in ScrollLogic.showJump(distanceFromEnd: g.contentSize.height - g.contentOffset.y - g.containerSize.height) } action: { _, v in away = v }
                .onScrollGeometryChange(for: Bool.self) { g in ScrollLogic.followsEnd(distanceFromEnd: g.contentSize.height - g.contentOffset.y - g.containerSize.height) } action: { _, v in nearEnd = v }
        } else { content }
    }
}
