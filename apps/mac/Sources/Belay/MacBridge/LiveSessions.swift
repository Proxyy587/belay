import AppKit

/// The agents running on this Mac right now, as belayd reports them from their hooks (ADR 0035), plus the state of the hook
/// settings the user can install from Settings. Real sessions only: nothing here is made up.
/// belayd decides every status; this object holds what it said, sets the Dock badge, and brings a terminal forward.
@MainActor
final class LiveSessions: ObservableObject {
    static let shared = LiveSessions()

    @Published private(set) var sessions: [SessionDTO] = []
    @Published private(set) var attention = 0
    @Published private(set) var hooks: [HookStateDTO] = []
    /// The diff the user is looking at, before anything is written.
    @Published private(set) var preview: HookPreviewDTO?
    @Published var notice: String?
    @Published private(set) var shimCommand = ""

    private static let holdKey = "belay.answerFromBelay"
    /// Whether Belay holds a Claude Code question so it can be answered here. Off until the user turns it on.
    @Published private(set) var answerFromBelay = UserDefaults.standard.bool(forKey: LiveSessions.holdKey)

    var ordered: [SessionDTO] { SessionsLogic.ordered(sessions) }

    // MARK: from the core

    /// The core connected: ask for what is running and tell it the hold setting.
    func connected() {
        CoreLink.shared.sessionsList()
        CoreLink.shared.sessionsHold(enabled: answerFromBelay)
        CoreLink.shared.hooksStatus()
    }

    func reset(_ list: [SessionDTO], attention: Int) {
        sessions = list
        setAttention(attention)
    }

    func update(_ s: SessionDTO, attention: Int) {
        // News, not noise: a sound only for a real change of status (the first sighting is silent).
        let before = sessions.first(where: { $0.id == s.id })?.status
        switch AttentionLogic.event(from: before, to: s.status) {
        case .finished: Self.play(AppSettings.shared.soundFinished)
        case .needsYou: Self.play(AppSettings.shared.soundNeedsYou)
        case nil: break
        }
        if let i = sessions.firstIndex(where: { $0.id == s.id }) { sessions[i] = s } else { sessions.append(s) }
        setAttention(attention)
        // A finish you were watching is not news: if its terminal is the app in front, it counts as seen (seen-gated, as Paradev does it).
        if s.status == "review", let b = s.terminal?.bundleId, NSWorkspace.shared.frontmostApplication?.bundleIdentifier == b {
            CoreLink.shared.sessionSeen(s.id)
        }
    }

    func remove(_ id: String, attention: Int) {
        sessions.removeAll { $0.id == id }
        setAttention(attention)
    }

    func hooksState(_ list: [HookStateDTO], shim: String? = nil) {
        hooks = list
        if let shim { shimCommand = shim }
    }
    func previewed(_ p: HookPreviewDTO) { preview = p; notice = nil }
    func refused(_ why: String) { notice = why }

    private func setAttention(_ n: Int) {
        attention = n
        refreshBadge()
    }

    /// The Dock badge counts permission + review + failed (B-017); Settings → General → Notifications can turn it off.
    func refreshBadge() { NSApp?.dockTile.badgeLabel = AttentionLogic.badge(count: attention, enabled: AppSettings.shared.attentionBadge) }

    /// A macOS system sound by name; "" is silence.
    static func play(_ name: String) {
        guard !name.isEmpty, let sound = NSSound(named: NSSound.Name(name)) else { return }
        sound.stop(); sound.play()
    }

    /// The system sounds installed on this Mac, by name.
    static let systemSounds: [String] = {
        let files = (try? FileManager.default.contentsOfDirectory(atPath: "/System/Library/Sounds")) ?? []
        return files.filter { $0.hasSuffix(".aiff") }.map { String($0.dropLast(5)) }.sorted()
    }()

    // MARK: from the user

    func setAnswerFromBelay(_ on: Bool) {
        answerFromBelay = on
        UserDefaults.standard.set(on, forKey: Self.holdKey)
        CoreLink.shared.sessionsHold(enabled: on)
    }

    func seen(_ s: SessionDTO) { CoreLink.shared.sessionSeen(s.id) }
    func dismiss(_ s: SessionDTO) { CoreLink.shared.sessionDismiss(s.id) }
    /// Your answer to a held question. Only these buttons can allow (ADR 0005).
    func answer(_ s: SessionDTO, allow: Bool) {
        guard let p = s.pending, p.holdable else { return }
        CoreLink.shared.sessionAnswer(requestId: p.requestId, allow: allow)
    }

    func previewHooks(agent: String, action: String) { preview = nil; notice = nil; CoreLink.shared.hooksPreview(agent: agent, action: action) }
    func cancelPreview() { preview = nil }
    /// Writes exactly the change in `preview`: the core refuses if the file changed since it was shown.
    func applyPreview() {
        guard let p = preview else { return }
        CoreLink.shared.hooksApply(agent: p.agent, action: p.action, digest: p.digest)
        preview = nil
    }

    /// Bring the session's terminal app forward. Best effort: Belay knows the app, not the window or tab (UNVERIFIED how far
    /// each terminal lets it go; nothing here asks for Accessibility or Automation).
    func focusTerminal(_ s: SessionDTO) {
        seen(s)
        guard let b = s.terminal?.bundleId else { notice = "Belay doesn't know which app that terminal is."; return }
        if let app = NSRunningApplication.runningApplications(withBundleIdentifier: b).first {
            app.activate()
        } else if let url = NSWorkspace.shared.urlForApplication(withBundleIdentifier: b) {
            NSWorkspace.shared.openApplication(at: url, configuration: NSWorkspace.OpenConfiguration())
        } else {
            notice = "\(s.terminal?.name ?? "That terminal") isn't running any more."
        }
    }
}
