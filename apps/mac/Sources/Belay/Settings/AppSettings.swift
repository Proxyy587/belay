import AppKit
import SwiftUI
import UniformTypeIdentifiers

/// User preferences for the shell (appearance and behaviour only; product logic lives in belayd, ADR 0001).
/// Persisted in UserDefaults; every change applies live.
@MainActor
final class AppSettings: ObservableObject {
    static let shared = AppSettings()

    enum MusicActivity: String, CaseIterable, Identifiable {
        case keep, brief, off
        var id: String { rawValue }
        var name: String { switch self { case .keep: "Keep showing"; case .brief: "Show briefly"; case .off: "Don't show" } }
    }

    /// The active theme (ADR 0015). Changing any field re-renders the notch.
    @Published var theme: Theme { didSet { if theme != oldValue { themeRevision &+= 1; saveTheme() } } }
    /// Bumped on every theme change; used as a view identity so every token is re-read.
    @Published private(set) var themeRevision = 0
    /// Themes the user saved under their own names.
    @Published private(set) var savedThemes: [Theme]
    /// Keep the notch open while Settings is in front, as a live preview.
    /// Off by default now that Settings live inside Base camp: an open notch would cover the top of that window.
    @Published var previewWhileEditing = false
    /// The notch: the always-on glance beside the camera. Off keeps Belay a normal app with Base camp only.
    @Published var smartNotch: Bool { didSet { save(smartNotch, "smartNotch") } }
    /// The editor you last opened a workspace in: first in the "Open in…" list.
    @Published var preferredEditor: String { didSet { save(preferredEditor, "preferredEditor") } }
    /// Base camp's own look (Settings → Base camp): how roomy the lists are, how wide the sidebar is, how big chat text is.
    @Published var campComfortable: Bool { didSet { save(campComfortable, "campComfortable") } }
    @Published var campSidebarWidth: Double { didSet { save(campSidebarWidth, "campSidebarWidth") } }
    /// The side panel (a workspace's details, a buddy's profile): drag its edge to change it.
    @Published var campPanelWidth: Double { didSet { save(campPanelWidth, "campPanelWidth") } }
    @Published var campChatSize: Double { didSet { save(campChatSize, "campChatSize") } }
    /// Scale for Base camp text (Settings → Home → Look); 1 is the designed size.
    @Published var campTextScale: Double { didSet { save(campTextScale, "campTextScale"); themeRevision &+= 1 } }
    /// Ask GitHub once a day whether a newer Belay is out (nothing about you is sent). Settings → About.
    @Published var checkForUpdates: Bool { didSet { save(checkForUpdates, "checkForUpdates"); if checkForUpdates { UpdateChecker.shared.start() } else { UpdateChecker.shared.check() } } }
    /// Base camp's light or dark face: "system", "dark" or "light". The notch is always dark.
    /// Which colours mark added and removed lines: "standard" (green, red) or "colorblind" (blue, orange). B-107.
    @Published var diffPalette: String { didSet { save(diffPalette, "diffPalette"); themeRevision &+= 1 } }
    @Published var campAppearance: String { didSet { save(campAppearance, "campAppearance"); applyCampAppearance() } }
    var campColorScheme: ColorScheme? { campAppearance == "light" ? .light : campAppearance == "dark" ? .dark : nil }
    var campNSAppearance: NSAppearance? { campAppearance == "light" ? NSAppearance(named: .aqua) : campAppearance == "dark" ? NSAppearance(named: .darkAqua) : nil }
    /// Every window except the notch panel takes the new face at once.
    func applyCampAppearance() {
        for w in NSApp.windows where !(w is NotchPanel) { w.appearance = campNSAppearance }
    }
    /// Tell me when a buddy finishes or needs me while Belay is in the background (Settings, Notifications). `alertSound` is a macOS system sound name, or "" for none.
    @Published var notifyFinish: Bool { didSet { save(notifyFinish, "notifyFinish") } }
    @Published var notifyAsk: Bool { didSet { save(notifyAsk, "notifyAsk") } }
    @Published var alertSound: String { didSet { save(alertSound, "alertSound") } }
    /// Plain-language mode (B-011): off says "task" and "its own copy"; on shows worktree and branch.
    @Published var gitWords: Bool { didSet { save(gitWords, PlainWords.key) } }
    @Published var campShowDiffStats: Bool { didSet { save(campShowDiffStats, "campShowDiffStats") } }
    /// Pick an interrupted turn up again after belayd restarts (the core keeps the real setting; this sends it on connect).
    @Published var autoResume: Bool { didSet { save(autoResume, "autoResume"); CoreLink.shared.setAutoResume(autoResume) } }
    /// How many agents may work at once (Settings → Agents). Each running turn uses your plan, so the engine caps them (default 4; the app sends it on every connect).
    @Published var agentLimit: Int { didSet { save(agentLimit, "agentLimit"); pushAgentLimit() } }
    /// No cap on agents working at once. belayd gets a number too big to reach.
    @Published var agentUnlimited: Bool { didSet { save(agentUnlimited, "agentUnlimited"); pushAgentLimit() } }
    var effectiveAgentLimit: Int { agentUnlimited ? 1_000_000 : agentLimit }
    private func pushAgentLimit() { CoreLink.shared.setAgentLimit(effectiveAgentLimit) }
    /// The voice used to read a reply aloud (an installed system voice id), or nil for the system default.
    @Published var speechVoice: String? { didSet { if let v = speechVoice { save(v, "speechVoice") } else { d.removeObject(forKey: "speechVoice") } } }
    /// Whether your own messages wear the buddy's colour ("buddy") or stay grey ("neutral"), and how the buddy list is ordered ("state" puts what needs you first, "name" is A to Z).
    @Published var messageColor: String { didSet { save(messageColor, "messageColor") } }
    /// How every buddy is drawn: "smooth" (clean vector) or "pixel" (the pixel-art sprites). Settings → Home → Look. Applies live everywhere.
    @Published var buddyStyleName: String { didSet { save(buddyStyleName, "buddyStyle"); themeRevision &+= 1 } }
    var buddyStyle: BuddyStyle { BuddyStyle(rawValue: buddyStyleName) ?? .smooth }
    @Published var buddyOrder: String { didSet { save(buddyOrder, "buddyOrder") } }
    /// How fast replies are read aloud (AVSpeechUtterance rate, 0.3 slow to 0.65 quick; the system's default is 0.5).
    @Published var speechRate: Double { didSet { save(speechRate, "speechRate") } }
    /// Read every finished reply aloud without pressing the speaker button (not while a call is running: the call reads its own).
    @Published var readRepliesAloud: Bool { didSet { save(readRepliesAloud, "readRepliesAloud") } }
    /// In a call: how long you pause before your words are sent, in seconds.
    @Published var callPause: Double { didSet { save(callPause, "callPause") } }
    /// Open Base camp when Belay starts (not when it starts at login).
    @Published var openCampAtLaunch: Bool { didSet { save(openCampAtLaunch, "openCampAtLaunch") } }
    /// Keep the Mac from idle sleep while a buddy works or a routine is about to run (T-19F). Lets go under 20% battery.
    @Published var keepAwakeWhileWorking: Bool { didSet { save(keepAwakeWhileWorking, "keepAwakeWhileWorking") } }

    /// What the closed notch does while music plays (Dynamic Island style).
    @Published var musicActivity: MusicActivity { didSet { save(musicActivity.rawValue, "musicActivity") } }
    @Published var alertLowBattery: Bool { didSet { save(alertLowBattery, "alertLowBattery") } }
    @Published var alertWifi: Bool { didSet { save(alertWifi, "alertWifi") } }
    @Published var equalizerWhilePlaying: Bool { didSet { save(equalizerWhilePlaying, "equalizerWhilePlaying") } }
    @Published var haptics: Bool { didSet { save(haptics, "haptics") } }
    /// Seconds the pointer must rest on the notch before it opens (0 = instant).
    @Published var openDelay: Double { didSet { save(openDelay, "openDelay") } }
    /// Seconds after the pointer leaves before the notch closes (0 = instant).
    @Published var closeDelay: Double { didSet { save(closeDelay, "closeDelay") } }
    @Published var screenshotAutoCopy: Bool { didSet { save(screenshotAutoCopy, "screenshotAutoCopy") } }
    /// What the open notch shows: pages of widgets, in the user's order (ADR 0021). Not part of the theme.
    @Published var pages: [PageSetting] { didSet { if pages != oldValue { savePages() } } }
    /// Names you gave pages (by page id). Empty means the page's own name.
    @Published var pageNames: [String: String] { didSet { PageNames.custom = pageNames; if persistsPages { d.set(pageNames, forKey: "pageNames") } } }
    /// The page the notch opens on: the one the user last chose (docs/widget-hub.md §1.3).
    @Published var page: PageKind { didSet { if page != oldValue, persistsPages { save(page.rawValue, "notchPage") } } }
    /// Show a running timer in the closed notch (when music isn't playing) and flash when it ends.
    @Published var timerActivity: Bool { didSet { save(timerActivity, "timerActivity") } }
    /// Other time zones the Clock shows, by identifier, at most three (docs/widget-hub.md §3.1).
    @Published var clockZones: [String] { didSet { let c = ClockLogic.clean(clockZones); if c != clockZones { clockZones = c } else {
        if persistsPages { save(c, "clockZones") }
        // Zones show only in the clock's wide layout: adding the first one widens a small clock (the user's own edit).
        if oldValue.isEmpty, !c.isEmpty, span(of: .clock) == .small { setSpan(.clock, .wide) }
    } } }
    /// Show a running stopwatch in the closed notch (when neither music nor a timer is live).
    @Published var stopwatchActivity: Bool { didSet { save(stopwatchActivity, "stopwatchActivity") } }
    /// The city the Weather widget shows (typed in Settings; never Location). Nil until chosen.
    @Published var weatherCity: WeatherCity? {
        didSet {
            guard persistsWeather else { return }
            if let data = weatherCity.flatMap({ try? JSONEncoder().encode($0) }) { d.set(data, forKey: "weatherCity") } else { d.removeObject(forKey: "weatherCity") }
        }
    }
    @Published var weatherUnits: WeatherUnits { didSet { if persistsWeather { save(weatherUnits.rawValue, "weatherUnits") } } }
    /// Debug flags that set a city or forecast turn this off, so nothing they set is saved.
    var persistsWeather: Bool { persistsPages }
    /// Show "meeting soon" in the closed notch 5 minutes before an event.
    @Published var upcomingActivity: Bool { didSet { save(upcomingActivity, "upcomingActivity") } }
    /// ⌃⌥N opens the notch on Notes with the field focused (docs/widget-hub.md §3.4).
    @Published var notesShortcut: Bool { didSet { save(notesShortcut, "notesShortcut") } }
    /// Dock badge with the number of agents that need you (B-007).
    @Published var attentionBadge: Bool { didSet { save(attentionBadge, "attentionBadge"); LiveSessions.shared.refreshBadge() } }
    /// A system sound when an agent finishes; "" is off.
    @Published var soundFinished: String { didSet { save(soundFinished, "soundFinished") } }
    /// A system sound when an agent needs you (asks, or failed); "" is off.
    @Published var soundNeedsYou: String { didSet { save(soundNeedsYou, "soundNeedsYou") } }
    /// Another app owns ⌃⌥N (set by the controller; not saved).
    @Published var notesShortcutTaken = false
    /// Hover the notch to open it (default), or click it. Click mode catches clicks only on the notch itself.
    @Published var openOnClick: Bool { didSet { save(openOnClick, "openOnClick") } }
    /// Compact (2 grid columns) or expanded (3: wider, with room for more widgets; they keep their size). Toggled from the band.
    @Published var expanded: Bool { didSet { if persistsPages { save(expanded, "notchExpanded") } } }
    /// How hard Belay may work to look smooth (Settings → General → Performance).
    @Published var performanceMode: PerformanceMode { didSet { save(performanceMode.rawValue, "performanceMode") } }
    /// Bumped when macOS Low Power Mode changes, so `performance` re-resolves for Auto.
    @Published private(set) var powerStateRevision = 0

    private let d = UserDefaults.standard

    // MARK: Defaults (one place, used by init and by Settings' per-section resets)
    static let defaultMusicActivity = MusicActivity.keep

    func resetHover() { openDelay = 0; closeDelay = 0; openOnClick = false }
    var hoverIsDefault: Bool { openDelay == 0 && closeDelay == 0 && !openOnClick }
    func resetLiveActivities() {
        musicActivity = Self.defaultMusicActivity; equalizerWhilePlaying = true
        alertLowBattery = true; alertWifi = true; timerActivity = true; stopwatchActivity = true; upcomingActivity = true
    }
    var liveActivitiesAreDefault: Bool {
        musicActivity == Self.defaultMusicActivity && equalizerWhilePlaying && alertLowBattery && alertWifi && timerActivity && stopwatchActivity && upcomingActivity
    }

    // MARK: Performance
    enum PerformanceMode: String, CaseIterable, Identifiable {
        case auto, efficient, smooth
        var id: String { rawValue }
        var name: String { switch self { case .auto: "Automatic"; case .efficient: "Save energy"; case .smooth: "Smoothest" } }
    }
    /// What the current mode allows right now. Auto saves energy in Low Power Mode and is smooth otherwise.
    struct Performance: Equatable {
        /// Cap for continuous animation (music bars). The display's own maximum (120 on ProMotion) when smooth.
        var maxFPS: Float
        /// Blur on reveals and text swaps (an offscreen pass per frame while animating).
        var blur: Bool
    }
    var performance: Performance {
        let lowPower = ProcessInfo.processInfo.isLowPowerModeEnabled
        let saving = performanceMode == .efficient || (performanceMode == .auto && lowPower)
        let screenMax = Float(NSScreen.screens.map(\.maximumFramesPerSecond).max() ?? 60)
        return saving ? Performance(maxFPS: 30, blur: false) : Performance(maxFPS: max(60, screenMax), blur: true)
    }

    // MARK: Pages and widgets (ADR 0021)
    func resetWidgets() { pages = Pages.defaults }
    var widgetsAreDefault: Bool { pages == Pages.defaults }
    func pageSetting(_ kind: PageKind) -> PageSetting? { pages.first { $0.kind == kind } }
    func span(of kind: WidgetKind) -> WidgetSpan { Pages.span(of: kind, in: pages) }
    func setSpan(_ kind: WidgetKind, _ span: WidgetSpan) { var p = pages; Pages.setSpan(kind, span, in: &p); pages = p }
    /// Tap in the editor: the next size, as the current grid shows it.
    func cycleSpan(_ kind: WidgetKind, columns: Int) { var p = pages; Pages.cycleSpan(kind, columns: columns, in: &p); pages = p }
    func setEnabled(_ kind: WidgetKind, _ on: Bool) { var p = pages; Pages.setEnabled(kind, on, in: &p); pages = p }
    func moveWidget(_ kind: WidgetKind, by step: Int, skippingDisabled: Bool = true) {
        var p = pages; Pages.step(kind, by: step, skippingDisabled: skippingDisabled, in: &p); pages = p
    }
    func canMove(_ kind: WidgetKind, by step: Int, skippingDisabled: Bool = true) -> Bool {
        Pages.canStep(kind, by: step, skippingDisabled: skippingDisabled, in: pages)
    }
    func moveWidget(_ kind: WidgetKind, to page: PageKind, enabled: Bool = true) {
        var p = pages; Pages.move(kind, to: page, enabled: enabled, in: &p); pages = p
    }
    /// Reorders widgets within one page (Settings' drag list).
    func moveWidgets(on page: PageKind, from source: IndexSet, to destination: Int) {
        guard let i = pages.firstIndex(where: { $0.kind == page }) else { return }
        var p = pages
        p[i].widgets.move(fromOffsets: source, toOffset: destination)
        pages = p
    }
    /// Replaces one page's widget order (the notch editor commits a drag with this).
    func setOrder(_ kinds: [WidgetKind], on page: PageKind) {
        guard let i = pages.firstIndex(where: { $0.kind == page }) else { return }
        var p = pages
        let shown = kinds.compactMap { k in p[i].widgets.first { $0.kind == k } }
        p[i].widgets = shown + p[i].widgets.filter { !kinds.contains($0.kind) }
        pages = p
    }
    /// Turns on the next spare page, empty, and returns it so the editor can go there.
    @discardableResult func addPage() -> PageKind? {
        guard let spare = Pages.nextSpare(in: pages), let i = pages.firstIndex(where: { $0.kind == spare }) else { return nil }
        pages[i].enabled = true; pages[i].widgets = []
        return spare
    }
    /// Removes a page; its widgets move to a neighbour. Returns the page to show instead.
    @discardableResult func removePage(_ kind: PageKind) -> PageKind? {
        var p = pages
        guard let heir = Pages.remove(kind, in: &p) else { return nil }
        pages = p
        pageNames[kind.rawValue] = nil
        return heir
    }
    func renamePage(_ kind: PageKind, to name: String) {
        let n = String(name.trimmingCharacters(in: .whitespaces).prefix(PageNames.maxLength))
        pageNames[kind.rawValue] = n.isEmpty ? nil : n
    }
    var canAddPage: Bool { Pages.nextSpare(in: pages) != nil }
    func movePages(from source: IndexSet, to destination: Int) { var p = pages; p.move(fromOffsets: source, toOffset: destination); pages = p }
    func setPageEnabled(_ kind: PageKind, _ on: Bool) {
        guard let i = pages.firstIndex(where: { $0.kind == kind }), pages[i].enabled != on else { return }
        pages[i].enabled = on
    }
    /// Every hidden widget, on any page (the editor's tray).
    var hiddenWidgets: [WidgetKind] { pages.flatMap { $0.widgets.filter { !$0.enabled }.map(\.kind) } }

    /// Debug builds: screenshot flags (`--page`, `--demo-pages`) change pages in memory only, never the user's saved ones.
    private(set) var persistsPages = true

    /// The theme a section reset returns to: the saved theme or preset the current one is named after, else Midnight.
    var themeBase: Theme {
        savedThemes.first { $0.name == theme.name } ?? Theme.presets.first { $0.name == theme.name } ?? .midnight
    }
    func resetTheme(_ group: Theme.Group) { var t = theme; t.copy(group, from: themeBase); theme = t }
    func themeIsDefault(_ group: Theme.Group) -> Bool { theme.matches(group, themeBase) }

    private init() {
        let savedTheme = d.data(forKey: "theme").flatMap(Theme.decode) ?? .midnight
        theme = savedTheme
        savedThemes = d.data(forKey: "savedThemes").flatMap(Theme.decodeList) ?? []
        musicActivity = MusicActivity(rawValue: d.string(forKey: "musicActivity") ?? "") ?? Self.defaultMusicActivity
        alertLowBattery = d.object(forKey: "alertLowBattery") as? Bool ?? true
        alertWifi = d.object(forKey: "alertWifi") as? Bool ?? true
        equalizerWhilePlaying = d.object(forKey: "equalizerWhilePlaying") as? Bool ?? true
        haptics = d.object(forKey: "haptics") as? Bool ?? true
        smartNotch = d.object(forKey: "smartNotch") as? Bool ?? true
        preferredEditor = d.string(forKey: "preferredEditor") ?? ""
        campComfortable = d.object(forKey: "campComfortable") as? Bool ?? false
        campSidebarWidth = d.object(forKey: "campSidebarWidth") as? Double ?? 264
        campPanelWidth = d.object(forKey: "campPanelWidth") as? Double ?? 372
        campChatSize = d.object(forKey: "campChatSize") as? Double ?? 14
        campTextScale = min(1.4, max(0.85, d.object(forKey: "campTextScale") as? Double ?? 1))
        diffPalette = d.string(forKey: "diffPalette") ?? "standard"
        campAppearance = d.string(forKey: "campAppearance") ?? "system"
        checkForUpdates = d.object(forKey: "checkForUpdates") as? Bool ?? true
        gitWords = d.bool(forKey: PlainWords.key)
        campShowDiffStats = d.object(forKey: "campShowDiffStats") as? Bool ?? true
        notifyFinish = d.object(forKey: "notifyFinish") as? Bool ?? true
        notifyAsk = d.object(forKey: "notifyAsk") as? Bool ?? true
        alertSound = d.string(forKey: "alertSound") ?? "Glass"
        openCampAtLaunch = d.object(forKey: "openCampAtLaunch") as? Bool ?? true
        keepAwakeWhileWorking = d.object(forKey: "keepAwakeWhileWorking") as? Bool ?? true
        speechVoice = d.string(forKey: "speechVoice")
        messageColor = d.string(forKey: "messageColor") ?? "buddy"
        buddyStyleName = d.string(forKey: "buddyStyle") ?? "smooth"
        buddyOrder = d.string(forKey: "buddyOrder") ?? "state"
        speechRate = min(0.65, max(0.3, d.object(forKey: "speechRate") as? Double ?? 0.5))
        readRepliesAloud = d.object(forKey: "readRepliesAloud") as? Bool ?? false
        callPause = min(3, max(0.8, d.object(forKey: "callPause") as? Double ?? 1.6))
        autoResume = d.object(forKey: "autoResume") as? Bool ?? true
        agentLimit = max(1, d.object(forKey: "agentLimit") as? Int ?? 4)
        agentUnlimited = d.object(forKey: "agentUnlimited") as? Bool ?? false
        // Instant by default; an older "hoverDelay" preference carries over as the open delay.
        openDelay = d.object(forKey: "openDelay") as? Double ?? d.object(forKey: "hoverDelay") as? Double ?? 0
        closeDelay = d.object(forKey: "closeDelay") as? Double ?? 0
        screenshotAutoCopy = d.object(forKey: "screenshotAutoCopy") as? Bool ?? true
        expanded = d.object(forKey: "notchExpanded") as? Bool ?? false
        openOnClick = d.object(forKey: "openOnClick") as? Bool ?? false
        performanceMode = PerformanceMode(rawValue: d.string(forKey: "performanceMode") ?? "") ?? .auto
        timerActivity = d.object(forKey: "timerActivity") as? Bool ?? true
        stopwatchActivity = d.object(forKey: "stopwatchActivity") as? Bool ?? true
        upcomingActivity = d.object(forKey: "upcomingActivity") as? Bool ?? true
        weatherCity = d.data(forKey: "weatherCity").flatMap { try? JSONDecoder().decode(WeatherCity.self, from: $0) }
        weatherUnits = WeatherUnits(rawValue: d.string(forKey: "weatherUnits") ?? "") ?? .auto
        notesShortcut = d.object(forKey: "notesShortcut") as? Bool ?? true
        attentionBadge = d.object(forKey: "attentionBadge") as? Bool ?? true
        soundFinished = d.string(forKey: "soundFinished") ?? "Glass"
        soundNeedsYou = d.string(forKey: "soundNeedsYou") ?? "Ping"
        let savedZones = ClockLogic.clean(d.stringArray(forKey: "clockZones") ?? [])
        clockZones = savedZones
        // Pages replace the single widget list (ADR 0021). Migrate once from `widgets` (or, older still, the theme's rows).
        let zonesShown = !savedZones.isEmpty
        pages = d.data(forKey: "pages").flatMap { Pages.decode($0, clockHasZones: zonesShown) }
            ?? Pages.migrated(from: d.data(forKey: "widgets").flatMap(WidgetSetting.decode) ?? Self.migratedWidgets(from: savedTheme), clockHasZones: zonesShown)
        page = PageKind(rawValue: d.string(forKey: "notchPage") ?? "") ?? .now
        pageNames = (d.dictionary(forKey: "pageNames") as? [String: String]) ?? [:]
        PageNames.custom = pageNames
        // Layout pass 2 (2026-11-27): Notes joined Day (beside weather and the calendar) and the Notes page went away by default, so
        // pages aren't left with one thin row. Applied once to a saved layout; after that your arrangement is never touched.
        if d.data(forKey: "pages") != nil, d.integer(forKey: "layoutVersion") < 3 { pages = Pages.defaults; page = .now }
        d.set(3, forKey: "layoutVersion")
        if d.data(forKey: "pages") == nil || pages != Pages.decode(d.data(forKey: "pages") ?? Data(), clockHasZones: zonesShown) { savePages() }
        #if DEBUG
        let a = CommandLine.arguments
        if a.contains("--demo-pages") || a.contains("--page") { persistsPages = false }
        // Debug zones are for this run only (persistsPages off stops the save).
        if a.contains("--weather-city") { persistsPages = false }   // the controller searches and sets it, in memory only
        if let i = a.firstIndex(of: "--clock-zones"), a.indices.contains(i + 1) { persistsPages = false; clockZones = ClockLogic.clean(a[i + 1].split(separator: ",").map(String.init)) }
        // `--enable-widget stopwatch`: turn a widget on for this run only (pages are not saved while it's given).
        for (i, arg) in a.enumerated() where arg == "--enable-widget" && a.indices.contains(i + 1) {
            guard let k = WidgetKind(rawValue: a[i + 1]) else { continue }
            persistsPages = false; var p = pages; Pages.setEnabled(k, true, in: &p); pages = p
        }
        // `--expanded`: the 3-column panel for this run only. `--span clock=1 --span notes=3`: sizes for this run only.
        if a.contains("--expanded") { persistsPages = false; expanded = true }
        for (i, arg) in a.enumerated() where arg == "--span" && a.indices.contains(i + 1) {
            let kv = a[i + 1].split(separator: "=").map(String.init)
            if kv.count == 2, let k = WidgetKind(rawValue: kv[0]), let n = Int(kv[1]), let sp = WidgetSpan(rawValue: n) {
                persistsPages = false; var p = pages; Pages.setSpan(k, sp, in: &p); pages = p
            }
        }
        if a.contains("--demo-pages") { var p = pages; Pages.move(.timer, to: .day, in: &p); pages = p }
        if let i = a.firstIndex(of: "--page"), a.indices.contains(i + 1), let k = PageKind(rawValue: a[i + 1]) { page = k }
        #endif
    }

    /// One-time move of the old theme rows (order and visibility) into widgets; new kinds are appended.
    /// Re-resolve Auto when Low Power Mode turns on or off.
    private var powerObserver: NSObjectProtocol?
    func observePowerState() {
        guard powerObserver == nil else { return }
        powerObserver = NotificationCenter.default.addObserver(forName: .NSProcessInfoPowerStateDidChange, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.powerStateRevision &+= 1 }
        }
    }

    private static func migratedWidgets(from theme: Theme) -> [WidgetSetting] {
        theme.rows.compactMap { r in WidgetKind(rawValue: r.kind.rawValue).map { WidgetSetting(kind: $0, enabled: r.visible) } }
    }

    // MARK: Themes

    /// Applying a preset changes the look, not what the notch shows: the user's rows (which, in what order) stay.
    func apply(_ preset: Theme) {
        var t = preset
        t.rows = theme.rows
        theme = t
    }

    func saveCurrentTheme(as name: String) {
        var t = theme
        t.name = name.trimmingCharacters(in: .whitespaces).isEmpty ? "My theme" : name
        savedThemes.removeAll { $0.name == t.name }
        savedThemes.append(t)
        theme = t
        persistSaved()
    }

    func deleteSavedTheme(named name: String) {
        savedThemes.removeAll { $0.name == name }
        persistSaved()
    }

    func exportTheme() {
        let panel = NSSavePanel()
        panel.allowedContentTypes = [.json]
        panel.nameFieldStringValue = "\(theme.name).belaytheme.json"
        guard panel.runModal() == .OK, let url = panel.url else { return }
        try? ThemeFile.export(theme)?.write(to: url)
    }

    /// Asks for a theme file and reads it over the current look (docs/theme-format.md). nil when the user cancelled.
    func readThemeFile() -> Result<ThemeFile.Parsed, ThemeFile.Failure>? {
        let panel = NSOpenPanel()
        panel.allowedContentTypes = [.json]
        guard panel.runModal() == .OK, let url = panel.url else { return nil }
        guard let data = try? Data(contentsOf: url) else { return .failure(.notJSON) }
        return ThemeFile.parse(data, base: theme)
    }

    /// Shows an imported look on the notch right away. It is not saved under its own name until the user keeps it.
    func preview(_ imported: Theme) {
        var t = imported
        t.rows = theme.rows
        t.name = ThemeFile.uniqueName(t.name, avoiding: Theme.presets.map(\.name) + savedThemes.map(\.name))
        theme = t
    }

    /// Puts a previous look back (the user's own rows are never touched by a preview).
    func restore(_ previous: Theme) { theme = previous }

    /// Names the previewed theme in the list, so it survives choosing another one.
    func keepCurrentTheme() { saveCurrentTheme(as: theme.name) }

    private func saveTheme() { if let data = try? JSONEncoder().encode(theme) { d.set(data, forKey: "theme") } }
    private func persistSaved() { if let data = try? JSONEncoder().encode(savedThemes) { d.set(data, forKey: "savedThemes") } }
    private func save(_ value: Any, _ key: String) { d.set(value, forKey: key) }
    private func savePages() {
        guard persistsPages, let data = try? JSONEncoder().encode(pages) else { return }
        d.set(data, forKey: "pages")
    }
}
