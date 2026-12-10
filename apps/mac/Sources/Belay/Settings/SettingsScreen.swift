import AppKit
import SwiftUI

// Settings, as a page inside Base camp (ADR 0028): a list of sections down the left (in the sidebar), one section's groups on
// the right. Every control is Belay's own (SettingsKit.swift, BCMenu.swift); the notch's theme, widgets and live activities keep
// their existing settings, and Base camp gets its own.

enum SettingsSection: String, CaseIterable, Identifiable {
    case general, basecamp, notch, widgets, appearance, agents, connectors, privacy, keyboard, about
    var id: String { rawValue }
    var title: String {
        switch self {
        case .general: "General"
        case .basecamp: "Home"
        case .notch: "Notch"
        case .widgets: "Notch widgets"
        case .appearance: "Notch appearance"
        case .agents: "Agents"
        case .connectors: "Connectors"
        case .privacy: "Privacy"
        case .keyboard: "Keyboard"
        case .about: "About"
        }
    }
    var symbol: String {
        switch self {
        case .general: "gearshape"
        case .basecamp: "square.stack.3d.up"
        case .notch: "capsule.tophalf.filled"
        case .widgets: "square.grid.2x2"
        case .appearance: "paintbrush"
        case .agents: "terminal"
        case .connectors: "puzzlepiece.extension"
        case .privacy: "hand.raised"
        case .keyboard: "command"
        case .about: "info.circle"
        }
    }
}

/// Binding into a field of the active theme.
/// Writes only when the value really changed: controls that echo their value back on render (sliders snapping to a
/// step, colour pickers converting colour spaces) must not trigger endless theme updates.
@MainActor private func bind<V: Equatable>(_ kp: WritableKeyPath<Theme, V>) -> Binding<V> {
    Binding(get: { AppSettings.shared.theme[keyPath: kp] },
            set: { if AppSettings.shared.theme[keyPath: kp] != $0 { AppSettings.shared.theme[keyPath: kp] = $0 } })
}

@MainActor private func colour(_ kp: WritableKeyPath<Theme, String>) -> Binding<Color> {
    Binding(get: { Color(hex: AppSettings.shared.theme[keyPath: kp]) },
            set: { let hex = $0.hex; if AppSettings.shared.theme[keyPath: kp] != hex { AppSettings.shared.theme[keyPath: kp] = hex } })
}

/// A live, to-scale sample of the open notch, drawn with the current theme's tokens. It shows sample content, so it's
/// labelled as a preview; the real notch also stays open while Settings is open (General).
private struct NotchPreview: View {
    @ObservedObject var s = AppSettings.shared
    var replayable = false
    @State private var shown = true

    var body: some View {
        card.id(s.themeRevision)
            .overlay(alignment: .bottomTrailing) {
                if replayable {
                    Button("Replay") {
                        shown = false
                        DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) { shown = true }
                    }
                    .buttonStyle(.borderless).controlSize(.small)
                    .offset(y: 22)
                }
            }
            .padding(.vertical, 4)
            .accessibilityHint("A preview of the open notch with sample content")
    }

    private var card: some View {
        let width = min(CGFloat(s.theme.width), 440)
        return VStack(alignment: .leading, spacing: Tok.s2) {
            HStack(spacing: 0) {
                BrandSlot()
                Spacer()
                Image(systemName: "square.grid.2x2").font(Tok.buttonIcon).foregroundStyle(Tok.ink).frame(width: Tok.button)
                Image(systemName: "gearshape").font(Tok.buttonIcon).foregroundStyle(Tok.ink).frame(width: Tok.button)
            }
            .frame(height: 28)
            .blurReveal(shown, delay: 0.03)
            HStack(spacing: Tok.s3) {
                ZStack {
                    Tok.raised
                    Image(systemName: "music.note").font(.system(size: 20, weight: .medium)).foregroundStyle(Tok.ink2)
                }
                .frame(width: 56, height: 56)
                .clipShape(RoundedRectangle(cornerRadius: 56 * 0.22, style: .continuous))
                VStack(alignment: .leading, spacing: 2) {
                    Text("Track title").font(Tok.rowTitle).foregroundStyle(Tok.ink)
                    Text("Artist").font(Tok.meta).foregroundStyle(Tok.ink2)
                    Spacer(minLength: Tok.s1)
                    ZStack(alignment: .leading) {
                        Capsule().fill(Tok.ink.opacity(0.14))
                        GeometryReader { g in Capsule().fill(Tok.ink).frame(width: g.size.width * 0.4) }
                    }
                    .frame(height: 3)
                }
                .frame(height: 56)
                Image(systemName: "pause.fill").font(Tok.buttonIcon).foregroundStyle(Tok.ink)
            }
            .card()
            .blurReveal(shown, delay: 0.05)
        }
        .padding(.horizontal, Tok.s2)
        .padding(.top, Tok.s1)
        .padding(.bottom, Tok.s2)
        .padding(.horizontal, Tok.rOpenEar)
        .frame(width: width)
        .background {
            let shape = NotchShape(earRadius: Tok.rOpenEar, bottomRadius: Tok.rOpenBottom)
            ZStack {
                if Tok.isGlass { Rectangle().fill(.ultraThinMaterial).environment(\.colorScheme, .dark) }
                Tok.notch.opacity(Tok.isGlass ? Tok.glassTint : 1)
            }
            .clipShape(shape)
        }
        .frame(maxWidth: .infinity)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Notch preview")
    }
}

/// A theme as a tiny open notch in its own colours and face. Click to use it.
private struct ThemeSwatch: View {
    let theme: Theme
    let selected: Bool
    let action: () -> Void
    @State private var hover = false
    var body: some View {
        Button(action: action) {
            VStack(spacing: 6) {
                ZStack(alignment: .topLeading) {
                    if theme.background == .glass {
                        RoundedRectangle(cornerRadius: 10 * theme.roundness, style: .continuous)
                            .fill(LinearGradient(colors: [Color(white: 0.32), Color(white: 0.16)], startPoint: .topLeading, endPoint: .bottomTrailing))
                        RoundedRectangle(cornerRadius: 10 * theme.roundness, style: .continuous)
                            .fill(Color(hex: theme.backgroundColor).opacity(theme.glassTint))
                    } else {
                        RoundedRectangle(cornerRadius: 10 * theme.roundness, style: .continuous)
                            .fill(Color(hex: theme.backgroundColor))
                    }
                    VStack(alignment: .leading, spacing: 4) {
                        RoundedRectangle(cornerRadius: 5 * theme.roundness, style: .continuous)
                            .fill(Color(hex: theme.ink).opacity(0.08))
                            .frame(height: 22)
                            .overlay(alignment: .leading) {
                                HStack(spacing: 4) {
                                    Text("Aa").font(fontSample(theme.uiFont, size: 10 * theme.textScale).weight(.semibold))
                                        .foregroundStyle(Color(hex: theme.ink))
                                    Capsule().fill(Color(hex: theme.live)).frame(width: 14, height: 3)
                                }
                                .padding(.horizontal, 6)
                            }
                        Capsule().fill(Color(hex: theme.ink).opacity(theme.ink3Opacity)).frame(width: 40, height: 3)
                    }
                    .padding(8)
                }
                .frame(width: 104, height: 58)
                .overlay {
                    RoundedRectangle(cornerRadius: 10 * theme.roundness + 3, style: .continuous)
                        .strokeBorder(selected ? Tok.accent : Tok.ink.opacity(hover ? 0.25 : 0.0), lineWidth: 2)
                        .padding(-3)
                }
                Text(theme.name).font(.system(size: 11, weight: selected ? .semibold : .regular))
                    .foregroundStyle(selected ? Tok.ink : Tok.ink2)
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { h in withAnimation(.easeOut(duration: 0.12)) { hover = h } }
        .accessibilityLabel("\(theme.name) theme")
        .accessibilityAddTraits(selected ? .isSelected : [])
    }
}

/// A font family name rendered in its own face (falls back to the system face if it can't be loaded).
private func fontSample(_ family: String, size: CGFloat = 13) -> Font {
    switch family {
    case "System": .system(size: size)
    case "System Mono": .system(size: size, design: .monospaced)
    default: .custom(family, size: size)
    }
}

/// Belay's own CPU and memory, refreshed every 2 s while this row is on screen.
private struct LiveCost: View {
    @State private var last = ProcessStats.sample()
    @State private var text = "Measuring…"
    var body: some View {
        SRow(title: "Belay right now") {
            Text(text).font(BC.mono(12)).foregroundStyle(Tok.ink2)
        }
        .task {
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(2))
                let now = ProcessStats.sample()
                let cpu = ProcessStats.cpuPercent(from: last, to: now)
                last = now
                let mb = Double(ProcessStats.memoryFootprint()) / 1_048_576
                text = String(format: "%.1f%% CPU · %.0f MB", cpu, mb)
            }
        }
        .accessibilityElement(children: .combine)
    }
}

/// One agent: its name and version, how it is signed in, and the next step. Settings → Agents and Base camp → Agents both use it.
struct EngineRow: View {
    let row: EngineRowDTO
    @ObservedObject var accounts: AIAccounts

    private var state: String {
        let s = row.status
        guard s.installed else { return "Not installed" }
        switch s.auth {
        case "signed-in": return ["Signed in", s.method, s.plan].compactMap { $0 }.joined(separator: " · ")
        case "signed-out": return "Not signed in"
        default: return s.verified ? "Can't tell if signed in" : "Installed · can't tell if signed in"
        }
    }

    var body: some View {
        SRow(title: row.status.name, detail: row.status.version) {
            HStack(spacing: 8) {
                Text(state).font(BC.text(12)).foregroundStyle(Tok.ink2).textSelection(.enabled)
                action
            }
        }
    }

    @ViewBuilder private var action: some View {
        switch row.step.kind {
        case "signin":
            if accounts.signingIn == row.id {
                Text("Waiting for sign-in").font(BC.text(12)).foregroundStyle(Tok.ink3)
                chip("Cancel") { accounts.cancel(row.id) }
            } else {
                chip("Sign in") { accounts.signIn(row.id) }
            }
        case "install":
            if let c = row.step.command, c.contains(" ") && !c.hasPrefix("See ") {
                chip("Copy install command") { NSPasteboard.general.clearContents(); NSPasteboard.general.setString(c, forType: .string) }
            }
            if let u = row.step.url, let url = URL(string: u) { chip("Open page") { NSWorkspace.shared.open(url) } }
        default: EmptyView()
        }
    }

    private func chip(_ title: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(title).font(BC.text(12, .medium)).foregroundStyle(Tok.ink).padding(.horizontal, 10).frame(height: 26)
                .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.field))
        }.buttonStyle(.plain)
    }
}

/// beepo, the temporary logo. Hover lifts it, a click blinks, a double-click is a happy hop. Still otherwise.
private struct AboutBuddy: View {
    @State private var buddy = BuddyAnimator()
    var body: some View {
        BuddyView(id: .beepo, mood: buddy.mood, size: 64, hop: buddy.hop)
            .contentShape(Rectangle())
            .onHover { buddy.set($0 ? .hover : .idle) }
            .onTapGesture(count: 2) { buddy.cheer() }
            .onTapGesture { buddy.blink() }
            .help("beepo")
    }
}


private func ms(_ s: Double) -> String { s < 0.025 ? "Instant" : "\(Int((s * 1000).rounded())) ms" }
private func percent(_ v: Double) -> String { "\(Int((v * 100).rounded()))%" }

// MARK: - Navigation (shown in the sidebar while Settings is open)

struct SettingsNav: View {
    @ObservedObject var nav: CampNav
    @State private var query = ""

    /// Paradev groups its settings under small headings and has a search over them; so does this. Words beside each section are what the
    /// search also matches ("model" finds Agents).
    private static let groups: [(title: String, sections: [(SettingsSection, String)])] = [
        ("Personal", [(.general, "startup login dock menu bar language"), (.basecamp, "sidebar width comfortable text size diff chat")]),
        ("Notch", [(.notch, "smart notch hover open close delay screen"), (.widgets, "widget page grid clock weather calendar timer"), (.appearance, "theme colour color font size radius")]),
        ("Agents and workflow", [(.agents, "claude opencode codex model models effort usage quota plan acp provider router limit parallel"), (.connectors, "mcp server tool connector files web database")]),
        ("System", [(.privacy, "permissions microphone accessibility data"), (.keyboard, "shortcuts keys hotkey"), (.about, "version licence license credits")]),
    ]

    private var q: String { query.trimmingCharacters(in: .whitespaces).lowercased() }
    private func matches(_ s: SettingsSection, _ words: String) -> Bool { q.isEmpty || s.title.lowercased().contains(q) || words.contains(q) }

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text("Settings").font(BC.text(15, .semibold)).foregroundStyle(Tok.ink).padding(.horizontal, 14).padding(.top, 16).padding(.bottom, 8)
            HStack(spacing: 8) {
                Image(systemName: "magnifyingglass").font(.system(size: 12)).foregroundStyle(Tok.ink3)
                TextField("Search settings", text: $query).textFieldStyle(.plain).font(BC.text(13)).foregroundStyle(Tok.ink)
                    .onSubmit { if let first = Self.groups.flatMap(\.sections).first(where: { matches($0.0, $0.1) }) { nav.settingsSection = first.0 } }
                    .accessibilityLabel("Search settings")
            }
            .padding(.horizontal, 10).frame(height: 30).background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.hover))
            .padding(.horizontal, 8).padding(.bottom, 8)
            ForEach(Self.groups, id: \.title) { g in
                let shown = g.sections.filter { matches($0.0, $0.1) }
                if !shown.isEmpty {
                    Text(g.title.uppercased()).font(BC.text(10, .medium)).tracking(0.6).foregroundStyle(Tok.ink3).padding(.horizontal, 16).padding(.top, 8).padding(.bottom, 2)
                    ForEach(shown, id: \.0.id) { item in row(item.0) }
                }
            }
            if !Self.groups.contains(where: { $0.sections.contains { matches($0.0, $0.1) } }) {
                Text("Nothing matches").font(BC.text(12)).foregroundStyle(Tok.ink3).padding(.horizontal, 16).padding(.top, 8)
            }
            Spacer(minLength: 0)
            Button { withAnimation(Tok.hover) { nav.current = nav.tabs.last ?? .new } } label: {
                HStack(spacing: 8) {
                    Image(systemName: "chevron.left").font(.system(size: 11, weight: .semibold))
                    Text("Back to Belay").font(BC.text(12))
                }
                .foregroundStyle(Tok.ink2).padding(.horizontal, 16).frame(height: 36).contentShape(Rectangle())
            }
            .buttonStyle(.plain).padding(.bottom, 8)
        }
    }

    private func row(_ s: SettingsSection) -> some View {
        let on = nav.settingsSection == s
        return Button { withAnimation(Tok.hover) { nav.settingsSection = s } } label: {
            HStack(spacing: 10) {
                Image(systemName: s.symbol).font(.system(size: 13)).foregroundStyle(on ? Tok.ink : Tok.ink2).frame(width: 18)
                Text(s.title).font(BC.text(13, on ? .medium : .regular)).foregroundStyle(on ? Tok.ink : Tok.ink2)
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 10).frame(height: BC.rowHeight)
            .background(RoundedRectangle(cornerRadius: BC.rRow, style: .continuous).fill(on ? BC.selected : .clear))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain).padding(.horizontal, 6)
        .accessibilityLabel(s.title).accessibilityAddTraits(on ? .isSelected : [])
    }
}

// MARK: - The page

struct SettingsScreen: View {
    @ObservedObject var nav: CampNav
    let accounts: AIAccounts
    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 8) {
                Image(systemName: nav.settingsSection.symbol).font(.system(size: 13)).foregroundStyle(Tok.ink2)
                Text("Settings").font(BC.text(13)).foregroundStyle(Tok.ink3)
                Text("/").font(BC.text(13)).foregroundStyle(Tok.ink3)
                if nav.settingsSection == .agents, let id = nav.agentId, let name = accounts.engines.first(where: { $0.id == id })?.status.name {
                    Button { withAnimation(Tok.hover) { nav.agentId = nil } } label: { Text(nav.settingsSection.title).font(BC.text(13)).foregroundStyle(Tok.ink3) }.buttonStyle(.plain)
                        .accessibilityLabel("Back to Agents")
                    Text("/").font(BC.text(13)).foregroundStyle(Tok.ink3)
                    Text(name).font(BC.text(13, .medium)).foregroundStyle(Tok.ink)
                } else {
                    Text(nav.settingsSection.title).font(BC.text(13, .medium)).foregroundStyle(Tok.ink)
                }
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 16).frame(height: 44)
            Group {
                switch nav.settingsSection {
                case .general: GeneralPage()
                case .basecamp: BaseCampPage()
                case .notch: NotchPage()
                case .widgets: WidgetsPage()
                case .appearance: AppearancePage()
                case .agents: AgentsPage(nav: nav, accounts: accounts)
                case .connectors: ConnectorsPage()
                case .privacy: PrivacyPage()
                case .keyboard: KeyboardPage()
                case .about: AboutPage()
                }
            }
            .id(nav.settingsSection)
            .transition(.opacity)
        }
        .animation(Tok.reveal, value: nav.settingsSection)
    }
}

// MARK: - General

private struct GeneralPage: View {
    @ObservedObject var s = AppSettings.shared
    @State private var login = LoginItem.isOn
    @State private var approval = LoginItem.needsApproval
    @State private var loginError: String?
    @State private var cliState = CommandLineTool.state()
    @State private var cliError: String?
    var body: some View {
        SPage(title: "General", subtitle: "How Belay starts and how hard it works.") {
            SGroup(title: "Startup") {
                SToggle(title: "Open the main window when Belay starts", detail: "Turn off to start quietly, with just the notch.", isOn: $s.openCampAtLaunch)
                SToggle(title: "Open Belay at login", detail: "It starts quietly; The main window opens from the Dock or the menu bar.",
                        isOn: Binding(get: { login }, set: { want in loginError = LoginItem.set(want); login = LoginItem.isOn; approval = LoginItem.needsApproval }))
                if approval { SButton(title: "Needs your OK in System Settings", label: "Open Login Items…") { LoginItem.openSystemSettings() } }
                if let loginError { SRow(title: loginError) { EmptyView() } }
            }
            SGroup(title: "Command line", footer: "Adds a link at ~/.local/bin/belay, only when you click. The command starts workspaces and waits on agents for terminals and other agents; every change it makes asks you first. See docs/cli.md.") {
                switch cliState {
                case .missing: SRow(title: "This build does not include the belay command.") { EmptyView() }
                case .notInstalled: SButton(title: "belay command", detail: "Use Belay from a terminal or from another agent.", label: "Install command line tool") { cliError = CommandLineTool.install(); cliState = CommandLineTool.state() }
                case .installed(let onPath):
                    SButton(title: "belay command is installed", detail: onPath ? "~/.local/bin/belay" : "~/.local/bin/belay. Add ~/.local/bin to your PATH to run it by name.", label: "Remove") { cliError = CommandLineTool.remove(); cliState = CommandLineTool.state() }
                case .blocked(let why): SRow(title: why) { EmptyView() }
                }
                if let cliError { SRow(title: cliError) { EmptyView() } }
            }
            SGroup(title: "Performance", footer: performanceFooter, onReset: { s.performanceMode = .auto }, isDefault: s.performanceMode == .auto) {
                SSegment(title: "Mode", detail: "How much animation Belay allows itself.", selection: $s.performanceMode,
                         options: AppSettings.PerformanceMode.allCases.map { ($0, $0.name) })
                LiveCost()
            }
            SGroup(title: "Notifications", footer: "A sound plays when an agent finishes or needs you, and only when its status really changes. The Dock badge counts the agents that need you.") {
                SChoice(title: "When an agent finishes", selection: Binding(get: { s.soundFinished }, set: { s.soundFinished = $0; LiveSessions.play($0) }), options: soundOptions, width: 160)
                SChoice(title: "When an agent needs you", selection: Binding(get: { s.soundNeedsYou }, set: { s.soundNeedsYou = $0; LiveSessions.play($0) }), options: soundOptions, width: 160)
                SToggle(title: "Dock badge", detail: "The number of agents that need you.", isOn: $s.attentionBadge)
            }
            SGroup(title: "Screenshots", footer: "Works wherever macOS saves your screenshots. The file is kept.") {
                SToggle(title: "Copy new screenshots to the clipboard", isOn: $s.screenshotAutoCopy)
            }
        }
        .onAppear { login = LoginItem.isOn; approval = LoginItem.needsApproval; cliState = CommandLineTool.state() }
    }

    private var soundOptions: [(value: String, title: String)] { [("", "No sound")] + LiveSessions.systemSounds.map { ($0, $0) } }

    private var performanceFooter: String {
        let p = s.performance
        let now = "Now: animation up to \(Int(p.maxFPS)) fps, blur \(p.blur ? "on" : "off")."
        switch s.performanceMode {
        case .auto: return "Smoothest normally; saves energy in Low Power Mode. " + now
        case .efficient: return "Caps animation at 30 fps and turns blur off. " + now
        case .smooth: return "Animation at your display's full rate. " + now
        }
    }
}

// MARK: - Base camp

private struct BaseCampPage: View {
    @ObservedObject var s = AppSettings.shared
    private var editors: [(value: String, title: String)] { [("", "Ask each time")] + OpenIn.installedEditors.map { ($0.name, $0.name) } }
    var body: some View {
        SPage(title: "Home", subtitle: "Belay's main window: lists, chat and workspaces.") {
            SGroup(title: "Look", onReset: { s.campComfortable = false; s.campSidebarWidth = 264; s.campPanelWidth = 332; s.campChatSize = 15; s.campShowDiffStats = true },
                   isDefault: !s.campComfortable && s.campSidebarWidth == 264 && s.campPanelWidth == 332 && s.campChatSize == 15 && s.campShowDiffStats) {
                SToggle(title: "Roomy lists", detail: "Taller rows in the sidebar.", isOn: $s.campComfortable)
                SSlider(title: "Sidebar width", detail: "Or drag its edge in the window.", value: $s.campSidebarWidth, range: 200...420, step: 4) { "\(Int($0)) pt" }
                SSlider(title: "Side panel width", detail: "A workspace's details or a buddy's profile.", value: $s.campPanelWidth, range: 260...560, step: 4) { "\(Int($0)) pt" }
                SSlider(title: "Chat text size", value: $s.campChatSize, range: 13...19, step: 1) { "\(Int($0)) pt" }
                SToggle(title: "Show +N −N in the workspace list", detail: "What changed, beside each workspace.", isOn: $s.campShowDiffStats)
            }
            SGroup(title: "Workspaces", footer: "Each task a buddy takes gets its own git worktree and branch here, so nothing touches your checkout.") {
                SInfo(title: "Worktrees folder", value: "~/.belay/worktrees")
                SButton(title: "Show worktrees in Finder", label: "Show") { OpenIn.finder("~/.belay/worktrees") }
                SChoice(title: "Open workspaces in", detail: "The editor the Open in… list puts first.", selection: $s.preferredEditor, options: editors)
            }
        }
    }
}

// MARK: - Notch

private struct NotchPage: View {
    @ObservedObject var s = AppSettings.shared
    var body: some View {
        SPage(title: "Notch", subtitle: "The glance beside your camera: what your buddies are doing, what needs you, music, a timer.") {
            SGroup(footer: "Turn it off and Belay is just its main window, with nothing on the notch. Hover polling and the audio tap stop too.") {
                SToggle(title: "Smart notch", isOn: $s.smartNotch)
            }
            Group {
                SGroup(title: "Opening", footer: "The tick is felt on Force Touch trackpads when the notch opens under your finger. After you leave, the notch waits at least 0.3 s, and it stays open while you scroll, type or drag.",
                       onReset: { s.resetHover(); s.haptics = true }, isDefault: s.hoverIsDefault && s.haptics) {
                    SSegment(title: "Open with", selection: $s.openOnClick, options: [(false, "Hover"), (true, "Click")])
                    if !s.openOnClick { SSlider(title: "Open after hovering", value: $s.openDelay, range: 0...1, step: 0.05, format: ms) }
                    SSlider(title: "Close after leaving", value: $s.closeDelay, range: 0...1, step: 0.05, format: ms)
                    SToggle(title: "Haptic tick on open", isOn: $s.haptics)
                }
                SGroup(title: "Live activities", footer: "Moments that grow out of the closed notch, then get out of the way.",
                       onReset: { s.resetLiveActivities() }, isDefault: s.liveActivitiesAreDefault) {
                    SChoice(title: "While music plays", selection: $s.musicActivity, options: AppSettings.MusicActivity.allCases.map { ($0, $0.name) })
                    SToggle(title: "Music bars follow the beat", isOn: $s.equalizerWhilePlaying)
                    SToggle(title: "Low battery", isOn: $s.alertLowBattery)
                    SToggle(title: "Internet lost or back", isOn: $s.alertWifi)
                    SToggle(title: "Timer", isOn: $s.timerActivity)
                    SToggle(title: "Stopwatch", isOn: $s.stopwatchActivity)
                    SToggle(title: "Upcoming events", isOn: $s.upcomingActivity)
                }
                SGroup(title: "Preview", footer: "An open notch covers the top of this window, so the preview is off unless you ask for it.") {
                    SToggle(title: "Keep the notch open while Settings is showing", isOn: $s.previewWhileEditing)
                }
            }
            .disabled(!s.smartNotch).opacity(s.smartNotch ? 1 : 0.45)
        }
    }
}

// MARK: - Notch widgets

private struct WidgetsPage: View {
    @ObservedObject var s = AppSettings.shared
    @State private var pageKind: PageKind = .now
    @State private var picked: WidgetKind?
    @State private var newName = ""

    /// The pages in use: your four, and any spare you added.
    private var shown: [PageSetting] { s.pages.filter { $0.enabled || !$0.kind.isExtra } }
    private var page: PageSetting { s.pages.first { $0.kind == pageKind } ?? s.pages[0] }
    private var current: WidgetSetting? { page.widgets.first { $0.kind == picked } ?? page.widgets.first }
    private var pageIndex: Int { s.pages.firstIndex { $0.kind == pageKind } ?? 0 }

    var body: some View {
        SPage(title: "Notch widgets", subtitle: "Pick a page, then arrange what is on it. Changes show in the notch as you make them.") {
            SGroup(title: "Pages", footer: "Swipe with two fingers in the notch to change page. A page with nothing to show is skipped.",
                   onReset: { s.resetWidgets(); pageKind = .now; picked = nil }, isDefault: s.widgetsAreDefault) {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) {
                        ForEach(shown) { p in pageChip(p) }
                        if s.canAddPage {
                            Button { if let k = s.addPage() { pageKind = k; picked = nil } } label: {
                                Label("Add page", systemImage: "plus").font(BC.text(12, .medium)).foregroundStyle(Tok.ink2)
                                    .padding(.horizontal, 12).frame(height: 30).background(Capsule().fill(BC.hover))
                            }.buttonStyle(.plain)
                        }
                    }
                    .padding(12)
                }
                SToggle(title: "Show this page", detail: page.enabled ? nil : "Hidden from the notch.", isOn: Binding(get: { page.enabled }, set: { s.setPageEnabled(pageKind, $0) }))
                SRow(title: "Name") {
                    TextField(page.kind.name, text: $newName).textFieldStyle(.plain).font(BC.text(13)).foregroundStyle(Tok.ink)
                        .padding(.horizontal, 10).frame(width: 180, height: 30).background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.field))
                        .onSubmit { s.renamePage(pageKind, to: newName); newName = "" }
                }
                SRow(title: "Position") {
                    HStack(spacing: 6) {
                        step("chevron.left", enabled: pageIndex > 0, label: "Move \(page.kind.name) earlier") { s.movePages(from: IndexSet(integer: pageIndex), to: pageIndex - 1) }
                        step("chevron.right", enabled: pageIndex < s.pages.count - 1, label: "Move \(page.kind.name) later") { s.movePages(from: IndexSet(integer: pageIndex), to: pageIndex + 2) }
                    }
                }
                if pageKind.isExtra { SButton(title: "Remove this page", detail: "Its widgets move to the page before it.", label: "Remove", destructive: true) { if let k = s.removePage(pageKind) { pageKind = k; picked = nil } } }
            }

            SGroup(title: "On \(page.kind.name)", footer: "Tap a widget to change it. Small is one column, wide is two, full is a whole row. The notch has two columns, three when expanded.") {
                if page.widgets.isEmpty {
                    SRow(title: "No widgets on this page", detail: "Move one here from another page.") { EmptyView() }
                } else {
                    VStack(spacing: 8) { ForEach(Array(rows(page.widgets).enumerated()), id: \.offset) { _, row in
                        HStack(spacing: 8) { ForEach(row) { tile($0) }; if row.count == 1 && row[0].span == .small { Color.clear.frame(maxWidth: .infinity) } }
                    } }
                    .padding(12)
                }
                if let w = current {
                    SSegment(title: "Size", selection: Binding(get: { w.span }, set: { s.setSpan(w.kind, $0) }), options: w.kind.spans.map { ($0, $0.name) })
                    SChoice(title: "Page", selection: Binding(get: { pageKind }, set: { s.moveWidget(w.kind, to: $0, enabled: w.enabled); pageKind = $0 }), options: shown.map { ($0.kind, $0.kind.name) }, width: 160)
                    SToggle(title: "Show in the notch", isOn: Binding(get: { w.enabled }, set: { s.setEnabled(w.kind, $0) }))
                    if let i = page.widgets.firstIndex(where: { $0.kind == w.kind }) {
                        SRow(title: "Order") {
                            HStack(spacing: 6) {
                                step("chevron.up", enabled: i > 0, label: "Move \(w.kind.name) up") { s.moveWidgets(on: pageKind, from: IndexSet(integer: i), to: i - 1) }
                                step("chevron.down", enabled: i < page.widgets.count - 1, label: "Move \(w.kind.name) down") { s.moveWidgets(on: pageKind, from: IndexSet(integer: i), to: i + 2) }
                            }
                        }
                    }
                }
            }
            ClockZonesGroup()
            WeatherGroup()
            SGroup(title: "Notes", footer: "Opens the notch on Notes with the field ready. Needs no extra permission. Notes stay on this Mac.") {
                SToggle(title: "Capture shortcut ⌃⌥N", detail: s.notesShortcut && s.notesShortcutTaken ? "⌃⌥N is taken by another app." : nil, isOn: $s.notesShortcut)
            }
        }
    }

    /// A page as a chip: its name, dimmed when hidden, lit when it is the one being edited.
    private func pageChip(_ p: PageSetting) -> some View {
        let on = p.kind == pageKind
        return Button { withAnimation(Tok.hover) { pageKind = p.kind; picked = nil } } label: {
            Text(p.kind.name).font(BC.text(12, .medium)).foregroundStyle(on ? BC.frame : Tok.ink2).opacity(p.enabled ? 1 : 0.55)
                .padding(.horizontal, 14).frame(height: 30).background(Capsule().fill(on ? Tok.ink : BC.hover)).contentShape(Capsule())
        }.buttonStyle(.plain).accessibilityLabel(p.kind.name).accessibilityAddTraits(on ? .isSelected : [])
    }

    /// A widget as a tile the width of its size: small is half a row, wide and full are a whole row.
    private func tile(_ w: WidgetSetting) -> some View {
        let on = current?.kind == w.kind
        return Button { withAnimation(Tok.hover) { picked = w.kind } } label: {
            HStack(spacing: 8) {
                Image(systemName: w.kind.symbol).font(.system(size: 13)).foregroundStyle(Tok.ink2).frame(width: 18)
                Text(w.kind.name).font(BC.text(13)).foregroundStyle(Tok.ink).lineLimit(1)
                Spacer(minLength: 4)
                Text(String(w.span.name.prefix(1))).font(BC.mono(10)).foregroundStyle(Tok.ink3)
                    .frame(width: 18, height: 18).background(RoundedRectangle(cornerRadius: 5, style: .continuous).fill(BC.hover))
            }
            .padding(.horizontal, 10).frame(maxWidth: .infinity).frame(height: 44)
            .background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(BC.field))
            .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(on ? Tok.accent : .clear, lineWidth: 2))
            .opacity(w.enabled ? 1 : 0.45).contentShape(Rectangle())
        }
        .buttonStyle(.plain).accessibilityLabel("\(w.kind.name), \(w.span.name)\(w.enabled ? "" : ", hidden")").accessibilityAddTraits(on ? .isSelected : [])
    }

    /// Widgets laid out as the notch does: two smalls share a row; wide and full take a whole one.
    private func rows(_ widgets: [WidgetSetting]) -> [[WidgetSetting]] {
        var out: [[WidgetSetting]] = [], open: [WidgetSetting] = []
        for w in widgets {
            if w.span == .small { open.append(w); if open.count == 2 { out.append(open); open = [] } }
            else { if !open.isEmpty { out.append(open); open = [] }; out.append([w]) }
        }
        if !open.isEmpty { out.append(open) }
        return out
    }

    private func step(_ symbol: String, enabled: Bool, label: String, action: @escaping () -> Void) -> some View {
        BCIconButton(symbol: symbol, label: label, size: 28, action: action).opacity(enabled ? 1 : 0.25).allowsHitTesting(enabled)
    }
}

private struct WeatherGroup: View {
    @ObservedObject var s = AppSettings.shared
    @State private var query = ""
    @State private var results: [WeatherCity] = []
    @State private var failed = false
    var body: some View {
        SGroup(title: "Weather", footer: "Weather data by Open-Meteo.com (CC BY 4.0). Places from GeoNames (CC BY 4.0). Only the city's coordinates are sent; Belay never uses your location.") {
            if let c = s.weatherCity {
                SRow(title: c.label) { BCIconButton(symbol: "minus.circle", label: "Remove \(c.name)", size: 26) { s.weatherCity = nil } }
            }
            SRow(title: s.weatherCity == nil ? "City" : "Change city") {
                TextField("Search for a city", text: $query).textFieldStyle(.plain).font(BC.text(13)).foregroundStyle(Tok.ink)
                    .padding(.horizontal, 10).frame(width: 200, height: 30).background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.field))
                    .task(id: query) {
                        failed = false
                        guard query.trimmingCharacters(in: .whitespaces).count >= 2 else { results = []; return }
                        try? await Task.sleep(for: .milliseconds(300))
                        guard !Task.isCancelled else { return }
                        if let r = await WeatherService.shared.search(query) { results = r } else { results = []; failed = true }
                    }
            }
            if failed { SRow(title: "Couldn't reach Open-Meteo.") { EmptyView() } }
            ForEach(results, id: \.label) { c in SButton(title: c.label, label: "Use") { s.weatherCity = c; query = ""; results = [] } }
            SChoice(title: "Units", selection: $s.weatherUnits, options: WeatherUnits.allCases.map { ($0, $0.name) }, width: 140)
        }
    }
}

private struct ClockZonesGroup: View {
    @ObservedObject var s = AppSettings.shared
    @State private var query = ""
    var body: some View {
        SGroup(title: "Clock: other time zones", footer: "Up to three. With none, the clock is a single large time. 24-hour follows the system.") {
            ForEach(Array(s.clockZones.enumerated()), id: \.element) { i, id in
                SRow(title: ClockLogic.city(id)) {
                    HStack(spacing: 8) {
                        BCIconButton(symbol: "chevron.up", label: "Move \(ClockLogic.city(id)) up", size: 24) { s.clockZones.swapAt(i, i - 1) }.opacity(i == 0 ? 0.25 : 1).allowsHitTesting(i > 0)
                        BCIconButton(symbol: "minus.circle", label: "Remove \(ClockLogic.city(id))", size: 26) { s.clockZones.remove(at: i) }
                    }
                }
            }
            if s.clockZones.count < ClockLogic.maxZones {
                SRow(title: "Add a city") {
                    TextField("Search", text: $query).textFieldStyle(.plain).font(BC.text(13)).foregroundStyle(Tok.ink)
                        .padding(.horizontal, 10).frame(width: 200, height: 30).background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.field))
                }
                ForEach(ClockLogic.search(query).filter { !s.clockZones.contains($0) }.prefix(5), id: \.self) { id in
                    SButton(title: "\(ClockLogic.city(id)) (\(id))", label: "Add") { s.clockZones.append(id); query = "" }
                }
            }
        }
    }
}

// MARK: - Notch appearance

private struct AppearancePage: View {
    @ObservedObject var s = AppSettings.shared
    @State private var newName = ""
    @State private var importError: String?
    var body: some View {
        SPage(title: "Notch appearance", subtitle: "Every colour, font, shape and motion of the notch, with a live sample.") {
            NotchPreview()
            SGroup(title: "Theme", onReset: { s.theme = s.themeBase }, isDefault: s.theme == s.themeBase) {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 12) {
                        ForEach(Theme.presets + s.savedThemes, id: \.name) { t in
                            ThemeSwatch(theme: t, selected: s.theme.name == t.name) { s.apply(t) }
                                .contextMenu {
                                    if s.savedThemes.contains(where: { $0.name == t.name }) { Button("Delete \(t.name)") { s.deleteSavedTheme(named: t.name) } }
                                }
                        }
                    }
                    .padding(14)
                }
                SRow(title: "Save current as") {
                    HStack(spacing: 8) {
                        TextField("My theme", text: $newName).textFieldStyle(.plain).font(BC.text(13)).foregroundStyle(Tok.ink)
                            .padding(.horizontal, 10).frame(width: 150, height: 30).background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.field))
                        Button { s.saveCurrentTheme(as: newName); newName = "" } label: {
                            Text("Save").font(BC.text(12, .medium)).foregroundStyle(Tok.ink).padding(.horizontal, 12).frame(height: 30)
                                .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.field))
                        }.buttonStyle(.plain)
                    }
                }
                SRow(title: "Share a theme", detail: importError) {
                    HStack(spacing: 8) {
                        pill("Import…") { importError = s.importTheme() }
                        pill("Export…") { s.exportTheme() }
                    }
                }
            }
            SGroup(title: "Fonts", onReset: { s.resetTheme(.fonts) }, isDefault: s.themeIsDefault(.fonts)) {
                SChoice(title: "Interface font", selection: bind(\.uiFont), options: InstalledFonts.all.map { ($0, $0 == "System" ? "System (SF Pro)" : $0) }, width: 220)
                SRow(title: "Sample") { Text("Track title and labels").font(fontSample(s.theme.uiFont)).foregroundStyle(Tok.ink2) }
                SChoice(title: "Status and numbers font", selection: bind(\.monoFont), options: InstalledFonts.mono.map { ($0, $0 == "System Mono" ? "System (SF Mono)" : $0) }, width: 220)
                SRow(title: "Sample") { Text("PLAYING · 12:45 · 80%").font(fontSample(s.theme.monoFont)).foregroundStyle(Tok.ink2) }
                SSlider(title: "Text size", value: bind(\.textScale), range: 0.85...1.3, format: percent)
            }
            SGroup(title: "Status lines", onReset: { s.resetTheme(.statusLines) }, isDefault: s.themeIsDefault(.statusLines)) {
                SToggle(title: "Uppercase", isOn: bind(\.statusUppercase))
                SSlider(title: "Letter spacing", value: bind(\.statusTracking), range: 0...2, step: 0.1) { String(format: "%.1f pt", $0) }
            }
            SGroup(title: "Text colour", onReset: { s.resetTheme(.text) }, isDefault: s.themeIsDefault(.text)) {
                SRow(title: "Text") { ColorPicker("", selection: colour(\.ink), supportsOpacity: false).labelsHidden() }
                SSlider(title: "Secondary text", value: bind(\.ink2Opacity), range: 0.4...0.9, format: percent)
                SSlider(title: "Tertiary text", value: bind(\.ink3Opacity), range: 0.25...0.7, format: percent)
            }
            SGroup(title: "Accent and live", footer: "Accent marks selection and sliders. Live marks things running right now, such as playing.",
                   onReset: { s.resetTheme(.accents) }, isDefault: s.themeIsDefault(.accents)) {
                SRow(title: "Accent") { ColorPicker("", selection: colour(\.accent), supportsOpacity: false).labelsHidden() }
                SRow(title: "Live") { ColorPicker("", selection: colour(\.live), supportsOpacity: false).labelsHidden() }
            }
            SGroup(title: "Surface", footer: "The closed notch always stays solid so it blends with the camera housing.",
                   onReset: { s.resetTheme(.surface) }, isDefault: s.themeIsDefault(.surface)) {
                SSegment(title: "Open notch", selection: bind(\.background), options: Theme.Background.allCases.map { ($0, $0.name) })
                SRow(title: "Colour") { ColorPicker("", selection: colour(\.backgroundColor), supportsOpacity: false).labelsHidden() }
                if s.theme.background == .glass { SSlider(title: "Glass tint", value: bind(\.glassTint), range: 0...0.9, format: percent) }
                SSlider(title: "Shadow", value: bind(\.shadow), range: 0...1, format: percent)
            }
            SGroup(title: "Shape", onReset: { s.resetTheme(.shape) }, isDefault: s.themeIsDefault(.shape)) {
                SSlider(title: "Roundness", value: bind(\.roundness), range: 0.5...1.6, format: percent)
            }
            SGroup(title: "Open notch", onReset: { s.resetTheme(.openNotch) }, isDefault: s.themeIsDefault(.openNotch)) {
                SSlider(title: "Width", value: bind(\.width), range: 360...560, step: 10) { "\(Int($0)) pt" }
                SSegment(title: "Density", selection: bind(\.density), options: Theme.Density.allCases.map { ($0, $0.name) })
            }
            SGroup(title: "Motion", footer: "Blur softens content as it appears and as text changes. Reduced motion turns blur and bounce off.",
                   onReset: { s.resetTheme(.motion) }, isDefault: s.themeIsDefault(.motion)) {
                SChoice(title: "Motion", selection: bind(\.motion), options: Theme.MotionPreference.allCases.map { ($0, $0.name) }, width: 160)
                SSlider(title: "Speed", value: bind(\.speed), range: 0.6...1.6) { String(format: "%.1f×", $0) }
                SSlider(title: "Blur", value: bind(\.blur), range: 0...16, step: 1) { "\(Int($0)) pt" }
                SSlider(title: "Bounce", value: bind(\.bounce), range: 0...0.3, format: percent)
            }
        }
    }

    private func pill(_ title: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(title).font(BC.text(12, .medium)).foregroundStyle(Tok.ink).padding(.horizontal, 12).frame(height: 30)
                .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.field))
        }.buttonStyle(.plain)
    }
}

// MARK: - Privacy

private struct PrivacyPage: View {
    private func open(_ pane: String) {
        if let url = URL(string: "x-apple.systempreferences:com.apple.preference.security?\(pane)") { NSWorkspace.shared.open(url) }
    }
    var body: some View {
        SPage(title: "Privacy", subtitle: "What Belay can see and do on your Mac, and where to change it.") {
            SGroup(title: "What stays on your Mac", footer: "Belay has no account and sends nothing to us. Agents talk to their own providers through the CLIs you already signed in.") {
                SInfo(title: "Your notes, workspaces and buddies", value: "On this Mac only")
                SInfo(title: "Passwords and tokens", value: "Never read or stored")
                SInfo(title: "Weather", value: "Only the city's coordinates, to Open-Meteo")
            }
            SGroup(title: "macOS permissions", footer: "Belay asks for each one only when a feature needs it, and never at launch.") {
                SButton(title: "Calendars", detail: "Upcoming events in the notch.", label: "Open…") { open("Privacy_Calendars") }
                SButton(title: "Audio recording", detail: "So the notch's music bars follow the beat. Nothing is recorded.", label: "Open…") { open("Privacy_AudioCapture") }
                SButton(title: "Automation", detail: "To read and control Music or Spotify.", label: "Open…") { open("Privacy_Automation") }
                SButton(title: "Screen recording", detail: "Not used yet.", label: "Open…") { open("Privacy_ScreenCapture") }
                SButton(title: "Accessibility", detail: "Not used yet.", label: "Open…") { open("Privacy_Accessibility") }
            }
        }
    }
}

// MARK: - Keyboard

private struct KeyboardPage: View {
    @ObservedObject var s = AppSettings.shared
    @ObservedObject var keys = ShortcutStore.shared
    /// The row being recorded, and a chord that collides with another shortcut, waiting for the user's answer.
    @State private var recording: ShortcutID?
    @State private var pending: (id: ShortcutID, combo: KeyCombo, owner: ShortcutID)?
    @State private var note: String?
    @State private var monitor: Any?

    var body: some View {
        SPage(title: "Keyboard", subtitle: "Click a shortcut, then press the keys you want. Esc cancels.") {
            ForEach(ShortcutID.Group.allCases, id: \.self) { g in
                let ids = ShortcutID.allCases.filter { $0.group == g }
                SGroup(title: g.rawValue, footer: g == .belay ? "A shortcut needs ⌘, ⌃ or ⌥. Keys macOS uses for editing (copy, paste) are kept." : nil,
                       onReset: g == .belay ? { keys.resetAll(); stop() } : nil, isDefault: g != .belay || keys.overrides.isEmpty) {
                    ForEach(ids, id: \.self) { id in row(id) }
                }
            }
            if let note { Text(note).font(BC.text(12)).foregroundStyle(Tok.warning).fixedSize(horizontal: false, vertical: true) }
            if let p = pending {
                SGroup {
                    SRow(title: "\(p.combo.text) is already \(p.owner.title)", detail: p.owner.rebindable ? "Swap them, or keep what you had." : "That one can't be changed.") {
                        HStack(spacing: 8) {
                            if p.owner.rebindable { pill("Swap") { keys.assign(p.combo, to: p.id, swap: true); pending = nil } }
                            pill("Keep") { pending = nil }
                        }
                    }
                }
            }
            SGroup(title: "Notch", footer: "Opens the notch on Notes with the field ready. Needs no extra permission.") {
                SToggle(title: "Capture a note", detail: s.notesShortcut && s.notesShortcutTaken ? "⌃⌥N is taken by another app." : nil, isOn: $s.notesShortcut)
            }
        }
        .onDisappear { stop() }
    }

    private func row(_ id: ShortcutID) -> some View {
        SRow(title: id.title, detail: id.fixedNote) {
            if id.rebindable {
                HStack(spacing: 8) {
                    if keys.isCustom(id) { pill("Reset") { keys.reset(id); note = nil; pending = nil } }
                    Button { if recording == id { stop() } else { start(id) } } label: {
                        if recording == id {
                            Text("Press keys…").font(BC.text(12)).foregroundStyle(Tok.ink2).padding(.horizontal, 10).frame(height: 22)
                                .background(RoundedRectangle(cornerRadius: 6, style: .continuous).fill(BC.field))
                        } else { KeyChips(keys: keys.combo(id).chips) }
                    }
                    .buttonStyle(.plain).accessibilityLabel("\(id.title), \(keys.label(id)). Change")
                }
            } else {
                KeyChips(keys: ShortcutID.defaults[id]?.chips ?? []).opacity(0.7)
            }
        }
    }

    private func pill(_ title: String, _ action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(title).font(BC.text(12, .medium)).foregroundStyle(Tok.ink).padding(.horizontal, 10).frame(height: 24)
                .background(RoundedRectangle(cornerRadius: 7, style: .continuous).fill(BC.field)).contentShape(Rectangle())
        }.buttonStyle(.plain)
    }

    private func start(_ id: ShortcutID) {
        stop(); note = nil; pending = nil; recording = id
        monitor = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { e in
            let esc = e.keyCode == 53
            let c = ShortcutStore.combo(from: e)
            MainActor.assumeIsolated { handle(id, esc: esc, combo: c) }
            return nil
        }
    }

    private func handle(_ id: ShortcutID, esc: Bool, combo c: KeyCombo?) {
        if esc { stop(); return }
        guard let c else { return }
        switch ShortcutLogic.check(c, for: id, in: keys.overrides) {
        case .ok: keys.assign(c, to: id, swap: false); note = nil; stop()
        case .needsModifier: note = "Add ⌘, ⌃ or ⌥ so it doesn't catch normal typing."
        case .reserved: note = "\(c.text) is used by macOS for editing."
        case .conflict(let owner): pending = (id, c, owner); note = nil; stop()
        }
    }

    private func stop() {
        if let m = monitor { NSEvent.removeMonitor(m) }
        monitor = nil; recording = nil
    }
}

// MARK: - About

private struct AboutPage: View {
    var body: some View {
        let v = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "dev"
        let b = Bundle.main.infoDictionary?["CFBundleVersion"] as? String ?? "0"
        SPage(title: "About") {
            VStack(spacing: 8) {
                AboutBuddy()
                Text("Belay").font(BC.text(20, .semibold)).foregroundStyle(Tok.ink)
                Text("Version \(v) (\(b))").font(BC.text(13)).foregroundStyle(Tok.ink3)
            }
            .frame(maxWidth: .infinity).padding(.vertical, 16)
            SGroup {
                SInfo(title: "Licence", value: "MIT")
                SInfo(title: "Built on", value: "Perch, Clicky, Avo, OpenMausBot")
                SInfo(title: "Weather and places", value: "Open-Meteo.com, GeoNames (CC BY 4.0)")
            }
        }
    }
}
