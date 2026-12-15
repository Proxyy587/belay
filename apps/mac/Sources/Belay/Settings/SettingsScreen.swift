import AppKit
import SwiftUI

// Settings, as a page inside Base camp (ADR 0028): a list of sections down the left (in the sidebar), one section's groups on
// the right. Every control is Belay's own (SettingsKit.swift, BCMenu.swift); the notch's theme, widgets and live activities keep
// their existing settings, and Base camp gets its own.

enum SettingsSection: String, CaseIterable, Identifiable {
    case general, voice, artifacts, aboutMe, basecamp, notifications, notch, widgets, appearance, agents, mac, models, connectors, skills, workflows, plugins, devices, bridges, safety, data, privacy, keyboard, about
    var id: String { rawValue }
    var title: String {
        switch self {
        case .general: "General"
        case .voice: "Voice"
        case .artifacts: "Artifacts"
        case .aboutMe: "About me"
        case .basecamp: "Home"
        case .notifications: "Notifications"
        case .notch: "Notch"
        case .widgets: "Notch widgets"
        case .appearance: "Notch appearance"
        case .agents: "Agents"
        case .mac: "Your Mac"
        case .workflows: "Workflows"
        case .safety: "Project safety"
        case .models: "Models"
        case .connectors: "Connectors"
        case .skills: "Skills"
        case .data: "Data"
        case .plugins: "Plugins"
        case .devices: "Devices"
        case .bridges: "Chat bridges"
        case .privacy: "Privacy"
        case .keyboard: "Keyboard"
        case .about: "About"
        }
    }
    var symbol: String {
        switch self {
        case .general: "gearshape"
        case .voice: "mic"
        case .artifacts: "chart.bar.doc.horizontal"
        case .aboutMe: "person.text.rectangle"
        case .basecamp: "square.stack.3d.up"
        case .notifications: "bell"
        case .notch: "capsule.tophalf.filled"
        case .widgets: "square.grid.2x2"
        case .appearance: "paintbrush"
        case .agents: "terminal"
        case .mac: "cursorarrow.rays"
        case .workflows: "point.3.connected.trianglepath.dotted"
        case .safety: "lock.shield"
        case .models: "cpu"
        case .connectors: "puzzlepiece.extension"
        case .skills: "wand.and.stars"
        case .data: "externaldrive"
        case .plugins: "shippingbox"
        case .devices: "iphone.and.arrow.forward"
        case .bridges: "bubble.left.and.bubble.right"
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
            .environment(\.colorScheme, .dark)   // a sample of the notch, which is black in every appearance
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
        .buttonStyle(.plain).bcPointer()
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
        }.buttonStyle(.plain).bcPointer()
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
        ("You", [(.general, "startup login dock menu bar language notifications sound"), (.voice, "voice speak read aloud call microphone speed pause talk"), (.artifacts, "reports documents library files made saved"), (.aboutMe, "memory name city work diet people family preferences remember"), (.basecamp, "sidebar width comfortable text size diff chat"), (.notifications, "quiet hours mute Crew buddy focus tell never routine banner sound")]),
        ("Your Crew buddies", [(.agents, "claude opencode codex model models effort usage quota plan acp provider router limit parallel"), (.models, "model models search all provider context price reasoning default"), (.connectors, "mcp server tool connector files web database apps connect"), (.skills, "skill skills instructions how-to template prompt playbook"), (.safety, "policy project safety env deny read command git push branch protected worktree worktrees install"), (.data, "vault login password backup export restore import memory memories Crew buddy share file encrypted")]),
        ("This app", [(.notch, "smart notch hover open close delay screen island"), (.widgets, "widget page grid clock weather calendar timer"), (.appearance, "theme colour color font size radius"), (.privacy, "permissions microphone accessibility data"), (.keyboard, "shortcuts keys hotkey"), (.about, "version licence license credits")]),
    ]

    private var q: String { query.trimmingCharacters(in: .whitespaces).lowercased() }
    private func matches(_ s: SettingsSection, _ words: String) -> Bool { q.isEmpty || s.title.lowercased().contains(q) || words.contains(q) }

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            HStack(spacing: 8) {
                Image(systemName: "magnifyingglass").font(.system(size: 12)).foregroundStyle(Tok.ink3)
                TextField("Search settings", text: $query).textFieldStyle(.plain).bcTextCursor().font(BC.text(13)).foregroundStyle(Tok.ink)
                    .onSubmit { if let first = Self.groups.flatMap(\.sections).first(where: { matches($0.0, $0.1) }) { nav.settingsSection = first.0 } }
                    .accessibilityLabel("Search settings")
            }
            .padding(.horizontal, 10).frame(height: 30).background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.hover))
            .padding(.horizontal, 8).padding(.top, 4).padding(.bottom, 8)
            ForEach(Self.groups, id: \.title) { g in
                let shown = g.sections.filter { matches($0.0, $0.1) }
                if !shown.isEmpty {
                    Text(g.title).font(BC.text(13)).foregroundStyle(Tok.ink3).padding(.horizontal, 16).padding(.top, 14).padding(.bottom, 4)
                    ForEach(shown, id: \.0.id) { item in row(item.0) }
                }
            }
            if !Self.groups.contains(where: { $0.sections.contains { matches($0.0, $0.1) } }) {
                Text("Nothing matches").font(BC.text(12)).foregroundStyle(Tok.ink3).padding(.horizontal, 16).padding(.top, 8)
            }
            Spacer(minLength: 0)
        }
    }

    private func row(_ s: SettingsSection) -> some View {
        let on = nav.settingsSection == s
        return Button { withAnimation(Tok.hover) { nav.settingsSection = s } } label: {
            HStack(spacing: 10) {
                Image(systemName: s.symbol).font(.system(size: 14)).foregroundStyle(on ? Tok.ink : Tok.ink2).frame(width: 20)
                Text(s.title).font(BC.text(14, on ? .medium : .regular)).foregroundStyle(on ? Tok.ink : Tok.ink2)
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 10).frame(height: 34)
            .background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(on ? BC.selected : .clear))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain).bcPointer().padding(.horizontal, 6)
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
                if nav.settingsSection == .agents, let id = nav.agentId, let name = accounts.engines.first(where: { $0.id == id })?.status.name {
                    Button { withAnimation(Tok.hover) { nav.agentId = nil } } label: { Text(nav.settingsSection.title).font(BC.text(13)).foregroundStyle(Tok.ink3) }.buttonStyle(.plain).bcPointer()
                        .accessibilityLabel("Back to Agents")
                    Text("/").font(BC.text(13)).foregroundStyle(Tok.ink3)
                    Text(name).font(BC.text(13, .medium)).foregroundStyle(Tok.ink)
                }
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 28).frame(height: nav.settingsSection == .agents && nav.agentId != nil ? 40 : 0)
            Group {
                switch nav.settingsSection {
                case .general: GeneralPage()
                case .voice: VoicePage()
                case .artifacts: ArtifactsPage()
                case .aboutMe: AboutMePage()
                case .basecamp: BaseCampPage()
                case .notifications: NotificationsPage()
                case .notch: NotchPage()
                case .widgets: WidgetsPage()
                case .appearance: AppearancePage()
                case .agents: AgentsPage(nav: nav, accounts: accounts)
                case .mac: ComputerPage()
                case .workflows: WorkflowsPage()
                case .safety: ProjectSafetyPage()
                case .models: ModelsPage()
                case .connectors: ConnectorsPage()
                case .skills: SkillsPage()
                case .data: DataPage(accounts: accounts)
                case .plugins: PluginsPage()
                case .devices: DevicesPage()
                case .bridges: BridgesPage()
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
            SGroup(title: "Look") {
                SSegment(title: "Your message colour", detail: "Whether your messages wear your Crew buddy's colour.", symbol: "drop", selection: $s.messageColor, options: [("buddy", "Crew buddy colour"), ("neutral", "Neutral")])
                SChoice(title: "Crew buddy order", detail: "Needs-you groups stay on top, or list Crew buddies by name.", symbol: "arrow.up.arrow.down", selection: $s.buddyOrder, options: [("state", "By what needs you"), ("name", "By name")], width: 180)
            }
            SGroup(title: "Notifications", footer: "Only when Belay is in the background. A notice names the Crew buddy and what happened, never the conversation. If macOS notifications are off, the Dock icon bounces instead.") {
                SToggle(title: "A Crew buddy finishes", symbol: "bell", isOn: $s.notifyFinish)
                SToggle(title: "A Crew buddy needs me", detail: "A question, or a step that needs your yes.", symbol: "exclamationmark.bubble", isOn: $s.notifyAsk)
                SChoice(title: "Sound", symbol: "speaker.wave.2", selection: $s.alertSound, options: [("", "None")] + AttentionNotifier.sounds.map { ($0, $0) }, width: 160)
            }
            SGroup(title: "Words", footer: "Off, Belay says task and its own copy. On, it says workspace, worktree and branch. Real branch names and paths always show as they are.") {
                SToggle(title: "Show git words", detail: "For people who think in worktrees and branches.", symbol: "arrow.triangle.branch", isOn: $s.gitWords)
            }
            SGroup(title: "Power") {
                SToggle(title: "Keep this Mac awake while buddies work", detail: "Also in the few minutes before a routine runs. Lets the Mac sleep under 20% battery.", symbol: "bolt.badge.clock", isOn: $s.keepAwakeWhileWorking)
            }
            SGroup(title: "Startup") {
                SToggle(title: "Open the main window when Belay starts", detail: "Turn off to start quietly, with just the notch.", symbol: "macwindow", isOn: $s.openCampAtLaunch)
                SToggle(title: "Open Belay at login", detail: "It starts quietly; The main window opens from the Dock or the menu bar.", symbol: "clock",
                        isOn: Binding(get: { login }, set: { want in loginError = LoginItem.set(want); login = LoginItem.isOn; approval = LoginItem.needsApproval }))
                SButton(title: "Welcome screen", detail: "Shows once on first run. Opens again the next time Base camp opens.", symbol: "hand.wave", label: "Show it again") { OnboardingState.done = false }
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
                SSegment(title: "Mode", detail: "How much animation Belay allows itself.", symbol: "speedometer", selection: $s.performanceMode,
                         options: AppSettings.PerformanceMode.allCases.map { ($0, $0.name) })
                LiveCost()
            }
            SGroup(title: "Sounds and Dock badge", footer: "A sound plays when an agent finishes or needs you, and only when its status really changes. The Dock badge counts the agents that need you.") {
                SChoice(title: "When an agent finishes", selection: Binding(get: { s.soundFinished }, set: { s.soundFinished = $0; LiveSessions.play($0) }), options: soundOptions, width: 160)
                SChoice(title: "When an agent needs you", selection: Binding(get: { s.soundNeedsYou }, set: { s.soundNeedsYou = $0; LiveSessions.play($0) }), options: soundOptions, width: 160)
                SToggle(title: "Dock badge", detail: "The number of agents that need you.", isOn: $s.attentionBadge)
            }
            SGroup(title: "Screenshots", footer: "Works wherever macOS saves your screenshots. The file is kept.") {
                SToggle(title: "Copy new screenshots to the clipboard", symbol: "camera.viewfinder", isOn: $s.screenshotAutoCopy)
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
            SGroup(title: "Look", onReset: { s.campComfortable = false; s.campSidebarWidth = 264; s.campPanelWidth = 372; s.campChatSize = 14; s.campShowDiffStats = true; s.campAppearance = "system"; s.campTextScale = 1; s.diffPalette = "standard"; s.buddyStyleName = "smooth" },
                   isDefault: !s.campComfortable && s.campSidebarWidth == 264 && s.campPanelWidth == 372 && s.campChatSize == 14 && s.campShowDiffStats && s.campAppearance == "system" && s.campTextScale == 1 && s.diffPalette == "standard" && s.buddyStyleName == "smooth") {
                SSegment(title: "Appearance", detail: "Light, dark, or follow the Mac. The notch stays dark.", symbol: "circle.lefthalf.filled", selection: $s.campAppearance, options: [("system", "System"), ("light", "Light"), ("dark", "Dark")])
                SSegment(title: "Buddy style", detail: "Smooth vector buddies, or the pixel-art ones. Changes the notch, chats and lists at once.", symbol: "square.grid.3x3", selection: $s.buddyStyleName, options: [("smooth", "Smooth"), ("pixel", "Pixel")])
                SToggle(title: "Roomy lists", detail: "Taller rows in the sidebar.", symbol: "list.bullet.indent", isOn: $s.campComfortable)
                SSlider(title: "Sidebar width", detail: "Or drag its edge in the window.", value: $s.campSidebarWidth, range: 200...420, step: 4) { "\(Int($0)) pt" }
                SSlider(title: "Side panel width", detail: "A workspace's details or a Crew buddy's profile.", value: $s.campPanelWidth, range: 260...560, step: 4) { "\(Int($0)) pt" }
                SSlider(title: "Chat text size", value: $s.campChatSize, range: 13...19, step: 1) { "\(Int($0)) pt" }
                SSlider(title: "Text size", detail: "Scales every label in this window.", value: $s.campTextScale, range: 0.85...1.4, step: 0.05) { "\(Int(($0 * 100).rounded()))%" }
                SToggle(title: "Show +N −N in the workspace list", detail: "What changed, beside each workspace.", symbol: "plusminus", isOn: $s.campShowDiffStats)
                SSegment(title: "Diff colours", detail: "Blue and orange instead of green and red, for added and removed lines.", symbol: "plusminus.circle", selection: $s.diffPalette, options: [("standard", "Green and red"), ("colorblind", "Blue and orange")])
            }
            SGroup(title: "Workspaces", footer: PlainWords.t("Each task a Crew buddy takes gets its own git worktree and branch here, so nothing touches your checkout.")) {
                SInfo(title: PlainWords.t("Worktrees folder"), value: "~/.belay/worktrees")
                SButton(title: PlainWords.t("Show worktrees in Finder"), label: "Show") { OpenIn.finder("~/.belay/worktrees") }
                SChoice(title: "Open workspaces in", detail: "The editor the Open in… list puts first.", symbol: "hammer", selection: $s.preferredEditor, options: editors)
            }
        }
    }
}

// MARK: - Notch

private struct NotchPage: View {
    @ObservedObject var s = AppSettings.shared
    var body: some View {
        SPage(title: "Notch", subtitle: "The glance beside your camera: what your Crew buddies are doing, what needs you, music, a timer.") {
            SGroup(footer: "Turn it off and Belay is just its main window, with nothing on the notch. Hover polling and the audio tap stop too.") {
                SToggle(title: "Smart notch", symbol: "capsule.tophalf.filled", isOn: $s.smartNotch)
            }
            Group {
                SGroup(title: "Opening", footer: "The tick is felt on Force Touch trackpads when the notch opens under your finger. After you leave, the notch waits at least 0.3 s, and it stays open while you scroll, type or drag.",
                       onReset: { s.resetHover(); s.haptics = true }, isDefault: s.hoverIsDefault && s.haptics) {
                    SSegment(title: "Open with", symbol: "cursorarrow.click", selection: $s.openOnClick, options: [(false, "Hover"), (true, "Click")])
                    if !s.openOnClick { SSlider(title: "Open after hovering", value: $s.openDelay, range: 0...1, step: 0.05, format: ms) }
                    SSlider(title: "Close after leaving", value: $s.closeDelay, range: 0...1, step: 0.05, format: ms)
                    SToggle(title: "Haptic tick on open", symbol: "hand.tap", isOn: $s.haptics)
                }
                SGroup(title: "Live activities", footer: "Moments that grow out of the closed notch, then get out of the way.",
                       onReset: { s.resetLiveActivities() }, isDefault: s.liveActivitiesAreDefault) {
                    SChoice(title: "While music plays", symbol: "music.note", selection: $s.musicActivity, options: AppSettings.MusicActivity.allCases.map { ($0, $0.name) })
                    SToggle(title: "Music bars follow the beat", symbol: "waveform", isOn: $s.equalizerWhilePlaying)
                    SToggle(title: "Low battery", symbol: "battery.25", isOn: $s.alertLowBattery)
                    SToggle(title: "Internet lost or back", symbol: "wifi", isOn: $s.alertWifi)
                    SToggle(title: "Timer", symbol: "timer", isOn: $s.timerActivity)
                    SToggle(title: "Stopwatch", symbol: "stopwatch", isOn: $s.stopwatchActivity)
                    SToggle(title: "Upcoming events", symbol: "calendar", isOn: $s.upcomingActivity)
                }
                SGroup(title: "Preview", footer: "An open notch covers the top of this window, so the preview is off unless you ask for it.") {
                    SToggle(title: "Keep the notch open while Settings is showing", symbol: "eye", isOn: $s.previewWhileEditing)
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
                            }.buttonStyle(.plain).bcPointer()
                        }
                    }
                    .padding(12)
                }
                SToggle(title: "Show this page", detail: page.enabled ? nil : "Hidden from the notch.", symbol: "eye", isOn: Binding(get: { page.enabled }, set: { s.setPageEnabled(pageKind, $0) }))
                SRow(title: "Name") {
                    TextField(page.kind.name, text: $newName).textFieldStyle(.plain).bcTextCursor().font(BC.text(13)).foregroundStyle(Tok.ink)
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
                    SSegment(title: "Size", symbol: "arrow.up.left.and.arrow.down.right", selection: Binding(get: { w.span }, set: { s.setSpan(w.kind, $0) }), options: w.kind.spans.map { ($0, $0.name) })
                    SChoice(title: "Page", symbol: "square.on.square", selection: Binding(get: { pageKind }, set: { s.moveWidget(w.kind, to: $0, enabled: w.enabled); pageKind = $0 }), options: shown.map { ($0.kind, $0.kind.name) }, width: 160)
                    SToggle(title: "Show in the notch", symbol: "capsule.tophalf.filled", isOn: Binding(get: { w.enabled }, set: { s.setEnabled(w.kind, $0) }))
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
                SToggle(title: "Capture shortcut ⌃⌥N", detail: s.notesShortcut && s.notesShortcutTaken ? "⌃⌥N is taken by another app." : nil, symbol: "note.text", isOn: $s.notesShortcut)
            }
        }
    }

    /// A page as a chip: its name, dimmed when hidden, lit when it is the one being edited.
    private func pageChip(_ p: PageSetting) -> some View {
        let on = p.kind == pageKind
        return Button { withAnimation(Tok.hover) { pageKind = p.kind; picked = nil } } label: {
            Text(p.kind.name).font(BC.text(12, .medium)).foregroundStyle(on ? BC.frame : Tok.ink2).opacity(p.enabled ? 1 : 0.55)
                .padding(.horizontal, 14).frame(height: 30).background(Capsule().fill(on ? Tok.ink : BC.hover)).contentShape(Capsule())
        }.buttonStyle(.plain).bcPointer().accessibilityLabel(p.kind.name).accessibilityAddTraits(on ? .isSelected : [])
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
        .buttonStyle(.plain).bcPointer().accessibilityLabel("\(w.kind.name), \(w.span.name)\(w.enabled ? "" : ", hidden")").accessibilityAddTraits(on ? .isSelected : [])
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
                TextField("Search for a city", text: $query).textFieldStyle(.plain).bcTextCursor().font(BC.text(13)).foregroundStyle(Tok.ink)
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
            SChoice(title: "Units", symbol: "thermometer.medium", selection: $s.weatherUnits, options: WeatherUnits.allCases.map { ($0, $0.name) }, width: 140)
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
                    TextField("Search", text: $query).textFieldStyle(.plain).bcTextCursor().font(BC.text(13)).foregroundStyle(Tok.ink)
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
    /// A theme file being tried out: the look to go back to, and what the file changed or got wrong.
    @State private var trial: (previous: Theme, notes: [String])?
    var body: some View {
        SPage(title: "Notch appearance", subtitle: "Every colour, font, shape and motion of the notch, with a live sample.") {
            NotchPreview()
            SGroup(title: "Theme", onReset: { s.theme = s.themeBase }, isDefault: s.theme == s.themeBase) {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 12) {
                        ForEach(Theme.presets + s.savedThemes + (trial != nil ? [s.theme] : []), id: \.name) { t in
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
                        TextField("My theme", text: $newName).textFieldStyle(.plain).bcTextCursor().font(BC.text(13)).foregroundStyle(Tok.ink)
                            .padding(.horizontal, 10).frame(width: 150, height: 30).background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.field))
                        Button { s.saveCurrentTheme(as: newName); newName = "" } label: {
                            Text("Save").font(BC.text(12, .medium)).foregroundStyle(Tok.ink).padding(.horizontal, 12).frame(height: 30)
                                .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.field))
                        }.buttonStyle(.plain).bcPointer()
                    }
                }
                SRow(title: "Share a theme", detail: importError) {
                    HStack(spacing: 8) {
                        pill("Import…") { importFile() }
                        pill("Export…") { s.exportTheme() }
                    }
                }
            }
            if let trial {
                SGroup(title: "Trying \(s.theme.name)", footer: "It is on the notch now but not saved. Keep adds it to your themes; Undo brings back what you had.") {
                    ForEach(trial.notes, id: \.self) { SRow(title: $0) { EmptyView() } }
                    SRow(title: "Use this theme") {
                        HStack(spacing: 8) {
                            pill("Undo") { s.restore(trial.previous); self.trial = nil }
                            pill("Keep") { s.keepCurrentTheme(); self.trial = nil }
                        }
                    }
                }
            }
            let weak = ThemeCheck.problems(s.theme)
            if !weak.isEmpty {
                SGroup(title: "Readability", footer: "Text needs 4.5 to 1 against its background and accents 3 to 1, on the notch and in a light window. Adjust the colours below, or leave it if that is the look you want.") {
                    ForEach(weak, id: \.label) { f in SRow(title: ThemeCheck.message(f)) { EmptyView() } }
                }
            }
            SGroup(title: "Fonts", onReset: { s.resetTheme(.fonts) }, isDefault: s.themeIsDefault(.fonts)) {
                SChoice(title: "Interface font", symbol: "textformat", selection: bind(\.uiFont), options: InstalledFonts.all.map { ($0, $0 == "System" ? "System (SF Pro)" : $0) }, width: 220)
                SRow(title: "Sample") { Text("Track title and labels").font(fontSample(s.theme.uiFont)).foregroundStyle(Tok.ink2) }
                SChoice(title: "Status and numbers font", symbol: "textformat.123", selection: bind(\.monoFont), options: InstalledFonts.mono.map { ($0, $0 == "System Mono" ? "System (SF Mono)" : $0) }, width: 220)
                SRow(title: "Sample") { Text("PLAYING · 12:45 · 80%").font(fontSample(s.theme.monoFont)).foregroundStyle(Tok.ink2) }
                SSlider(title: "Text size", value: bind(\.textScale), range: 0.85...1.3, format: percent)
            }
            SGroup(title: "Status lines", onReset: { s.resetTheme(.statusLines) }, isDefault: s.themeIsDefault(.statusLines)) {
                SToggle(title: "Uppercase", symbol: "textformat.size", isOn: bind(\.statusUppercase))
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
                SSegment(title: "Open notch", symbol: "rectangle.expand.vertical", selection: bind(\.background), options: Theme.Background.allCases.map { ($0, $0.name) })
                SRow(title: "Colour") { ColorPicker("", selection: colour(\.backgroundColor), supportsOpacity: false).labelsHidden() }
                if s.theme.background == .glass { SSlider(title: "Glass tint", value: bind(\.glassTint), range: 0...0.9, format: percent) }
                SSlider(title: "Shadow", value: bind(\.shadow), range: 0...1, format: percent)
            }
            SGroup(title: "Shape", onReset: { s.resetTheme(.shape) }, isDefault: s.themeIsDefault(.shape)) {
                SSlider(title: "Roundness", value: bind(\.roundness), range: 0.5...1.6, format: percent)
            }
            SGroup(title: "Open notch", onReset: { s.resetTheme(.openNotch) }, isDefault: s.themeIsDefault(.openNotch)) {
                SSlider(title: "Width", value: bind(\.width), range: 360...560, step: 10) { "\(Int($0)) pt" }
                SSegment(title: "Density", symbol: "rectangle.compress.vertical", selection: bind(\.density), options: Theme.Density.allCases.map { ($0, $0.name) })
            }
            SGroup(title: "Motion", footer: "Blur softens content as it appears and as text changes. Reduced motion turns blur and bounce off.",
                   onReset: { s.resetTheme(.motion) }, isDefault: s.themeIsDefault(.motion)) {
                SChoice(title: "Motion", symbol: "figure.walk.motion", selection: bind(\.motion), options: Theme.MotionPreference.allCases.map { ($0, $0.name) }, width: 160)
                SSlider(title: "Speed", value: bind(\.speed), range: 0.6...1.6) { String(format: "%.1f×", $0) }
                SSlider(title: "Blur", value: bind(\.blur), range: 0...16, step: 1) { "\(Int($0)) pt" }
                SSlider(title: "Bounce", value: bind(\.bounce), range: 0...0.3, format: percent)
            }
        }
    }

    private func importFile() {
        importError = nil
        guard let result = s.readThemeFile() else { return }
        switch result {
        case .failure(.notJSON): importError = "That file could not be read as JSON."
        case .failure(.notATheme): importError = "That file has none of a theme's settings. See docs/theme-format.md for the format."
        case .success(let p):
            let before = trial?.previous ?? s.theme
            s.preview(p.theme)
            trial = (before, p.notes)
        }
    }

    private func pill(_ title: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(title).font(BC.text(12, .medium)).foregroundStyle(Tok.ink).padding(.horizontal, 12).frame(height: 30)
                .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.field))
        }.buttonStyle(.plain).bcPointer()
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
                SInfo(title: "Your notes, workspaces and Crew buddies", value: "On this Mac only")
                SInfo(title: "Tokens and keys you give Belay", value: "In the Keychain or a private file on this Mac, never sent to us")
                SInfo(title: "Your agents' own logins", value: "Never read by Belay")
                SInfo(title: "Weather", value: "Only the city's coordinates, to Open-Meteo")
            }
            SGroup(title: "macOS permissions", footer: "Belay asks for each one only when a feature needs it, and never at launch.") {
                SButton(title: "Calendars", detail: "Upcoming events in the notch.", label: "Open…") { open("Privacy_Calendars") }
                SButton(title: "Audio recording", detail: "So the notch's music bars follow the beat. Nothing is recorded.", label: "Open…") { open("Privacy_AudioCapture") }
                SButton(title: "Automation", detail: "To read and control Music or Spotify.", label: "Open…") { open("Privacy_Automation") }
                SButton(title: "Screen recording", detail: "Only for computer use, and only while you have lent a window. Set up under Your Mac.", label: "Open…") { open("Privacy_ScreenCapture") }
                SButton(title: "Accessibility", detail: "Only for computer use: clicking and typing in a window you lent.", label: "Open…") { open("Privacy_Accessibility") }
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
        SPage(title: "Keyboard", subtitle: "Click a shortcut, then press the keys you want. Esc cancels, Delete puts the original back.") {
            ForEach(ShortcutID.Group.allCases, id: \.self) { g in
                let ids = ShortcutID.allCases.filter { $0.group == g }
                SGroup(title: g.rawValue, footer: g == .belay ? "A shortcut needs \u{2318}, \u{2303} or \u{2325}. Keys macOS uses for editing (copy, paste) are kept." : nil,
                       onReset: g == .belay ? { keys.resetAll(); stop(); note = nil; pending = nil } : nil, isDefault: g != .belay || keys.overrides.isEmpty) {
                    ForEach(ids, id: \.self) { id in row(id) }
                }
            }
            SGroup(title: "Notch", footer: "Opens the notch on Notes with the field ready. Needs no extra permission.") {
                SToggle(title: "Capture a note, \u{2303}\u{2325}N", detail: s.notesShortcut && s.notesShortcutTaken ? "\u{2303}\u{2325}N is taken by another app." : nil, symbol: "note.text", isOn: $s.notesShortcut)
            }
        }
        .onDisappear { stop() }
    }

    /// What to say under a row: the problem with the chord being tried, the clash waiting for an answer, or the fixed-key note.
    private func detail(_ id: ShortcutID) -> String? {
        if let p = pending, p.id == id {
            return p.owner.rebindable ? "\(p.combo.text) is already \(p.owner.title). Swap them, or keep what you had."
                                      : "\(p.combo.text) is already \(p.owner.title), and that one can't be changed."
        }
        if recording == id, let note { return note }
        return id.fixedNote
    }

    private func row(_ id: ShortcutID) -> some View {
        SRow(title: id.title, detail: detail(id)) {
            if id.rebindable {
                HStack(spacing: 8) {
                    if let p = pending, p.id == id {
                        if p.owner.rebindable { pill("Swap") { keys.assign(p.combo, to: id, swap: true); pending = nil } }
                        pill("Keep") { pending = nil }
                    } else if keys.isCustom(id) { pill("Reset") { keys.reset(id); note = nil; pending = nil } }
                    Button { if recording == id { stop() } else { start(id) } } label: {
                        if recording == id {
                            Text("Press keys…").font(BC.text(12)).foregroundStyle(Tok.ink2).padding(.horizontal, 10).frame(height: 22)
                                .background(RoundedRectangle(cornerRadius: 6, style: .continuous).fill(BC.field))
                        } else { KeyChips(keys: keys.combo(id).chips) }
                    }
                    .buttonStyle(.plain).bcPointer().accessibilityLabel("\(id.title), \(keys.label(id)). Change")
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
        }.buttonStyle(.plain).bcPointer()
    }

    private func start(_ id: ShortcutID) {
        stop(); note = nil; pending = nil; recording = id
        monitor = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { e in
            let esc = e.keyCode == 53
            let del = e.keyCode == 51 || e.keyCode == 117
            let c = ShortcutStore.combo(from: e)
            MainActor.assumeIsolated { if del { keys.reset(id); note = nil; stop() } else { handle(id, esc: esc, combo: c) } }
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
    @ObservedObject var s = AppSettings.shared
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
                SToggle(title: "Tell me when a new version is out", detail: "Asks GitHub's public releases page once a day. Nothing about you is sent, and nothing installs by itself.", symbol: "arrow.down.circle", isOn: $s.checkForUpdates)
            }
            SGroup {
                SInfo(title: "Licence", value: "MIT")
                SInfo(title: "Built on", value: "Perch, Clicky, Avo, OpenMausBot")
                SInfo(title: "Weather and places", value: "Open-Meteo.com, GeoNames (CC BY 4.0)")
            }
        }
    }
}


// MARK: - The sheet

/// Settings, drawn the way dusk bot draws it: a rounded sheet over a dimmed window, the sections down the left in three groups and one
/// section's rows on the right, a close button in the corner. Escape or a click outside closes it.
struct SettingsModal: View {
    @ObservedObject var nav: CampNav
    let accounts: AIAccounts

    private func close() { withAnimation(Tok.open) { nav.current = nav.tabs.last ?? .new } }

    var body: some View {
        ZStack {
            Color.black.opacity(0.55).ignoresSafeArea().onTapGesture { close() }
            HStack(spacing: 0) {
                ScrollView(.vertical, showsIndicators: false) { SettingsNav(nav: nav).padding(.top, 14) }
                    .frame(width: 252)
                SettingsScreen(nav: nav, accounts: accounts).frame(maxWidth: .infinity)
            }
            .frame(maxWidth: 1040, maxHeight: 760)
            .background(RoundedRectangle(cornerRadius: 22, style: .continuous).fill(BC.sidebar))
            .overlay(RoundedRectangle(cornerRadius: 22, style: .continuous).strokeBorder(BC.line, lineWidth: 1))
            .overlay(alignment: .topTrailing) {
                BCIconButton(symbol: "xmark", label: "Close  esc", size: 30, round: true) { close() }.padding(16)
            }
            .shadow(color: .black.opacity(0.22), radius: 36, y: 10)
            .padding(32)
            Button("") { close() }.keyboardShortcut(.cancelAction).opacity(0).allowsHitTesting(false)
        }
        .accessibilityElement(children: .contain).accessibilityLabel("Settings")
    }
}


// MARK: - Voice

private struct VoicePage: View {
    @ObservedObject var s = AppSettings.shared
    var body: some View {
        SPage(title: "Voice", subtitle: "How your Crew buddies sound, and how a call with them works.") {
            SGroup(title: "Reading aloud", footer: "Uses a voice installed on this Mac; nothing is sent anywhere. Add better voices in System Settings, Accessibility, Spoken Content.") {
                SChoice(title: "Voice", symbol: "person.wave.2", selection: Binding(get: { s.speechVoice ?? "" }, set: { s.speechVoice = $0.isEmpty ? nil : $0 }),
                        options: [("", "System default")] + Speaker.voices().map { ($0.id, $0.name) }, width: 240)
                SSlider(title: "Speed", symbol: "hare", value: $s.speechRate, range: 0.3...0.65, step: 0.01, format: { String(format: "%.0f%%", $0 / 0.5 * 100) })
                SToggle(title: "Read replies aloud", detail: "Every finished reply is read, without pressing the speaker.", symbol: "speaker.wave.2", isOn: $s.readRepliesAloud)
                SButton(title: "Try the voice", symbol: "play", label: "Say hello") { Speaker.shared.toggle("try", text: "Hi, I'm your Crew buddy. Hand me one real job and I'll get it done.") }
            }
            SGroup(title: "Calls", footer: "Press the round wave button in a chat to talk hands-free. Speech is recognised on this Mac. Press the face while a Crew buddy talks to cut in.") {
                SSlider(title: "Pause before sending", detail: "How long you stay quiet before your words go.", symbol: "timer", value: $s.callPause, range: 0.8...3, step: 0.1, format: { String(format: "%.1f s", $0) })
            }
        }
    }
}

// MARK: - Artifacts

private struct ArtifactsPage: View {
    @ObservedObject private var core = CoreLink.shared
    var body: some View {
        SPage(title: "Artifacts", subtitle: "What your Crew buddies make for you: reports and documents, kept on this Mac.") {
            SGroup(title: "Reports", footer: "A report is plain text the engine keeps in its own folder. Belay reads it, never runs it. Open the Library to read, copy or delete one.") {
                SInfo(title: "Saved reports", value: "\(core.reports.count)")
            }
            SGroup {
                SButton(title: "Open the Library", detail: "Reports and reminders in one place.", symbol: "books.vertical", label: "Open") { BaseCampController.shared.open(.library) }
            }
        }
        .onAppear { CoreLink.shared.request("reports.list") }
    }
}
