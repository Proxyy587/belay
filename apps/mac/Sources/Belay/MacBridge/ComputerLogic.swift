import Foundation
import CoreGraphics

// Computer use (T-20 engine), as plain data: what a lease is, where the pointer went, who holds the wheel, the blocked-app list and the
// words for a missing permission. belayd decides everything (what may be touched, what asks first); this only reads what it said.
// No AppKit here, so scripts/computer-selftest.sh can compile it alone.

enum ComputerLogic {
    /// One line the engine put in the activity feed (`tools.activity`, kind "computer").
    struct Event: Equatable {
        let title: String
        let detail: String?
        let at: Date
    }

    /// A window lent to an agent for a short time. The engine ends it by itself after `seconds`.
    struct Lease: Equatable {
        let app: String
        let started: Date
        let seconds: TimeInterval
    }

    static let leaseSeconds: TimeInterval = 300

    // MARK: the lease

    /// The lease the feed says is running now: the latest "started" with no "ended" after it. The app name comes from the
    /// detail the engine writes ("Safari, 5 minutes"); the engine's own start line has no detail, so an empty one is skipped.
    static func lease(_ events: [Event]) -> Lease? {
        var current: Lease?
        for e in events {
            if e.title == "Mac lease started" {
                guard let d = e.detail, !d.isEmpty else { if current == nil { current = Lease(app: "", started: e.at, seconds: leaseSeconds) }; continue }
                let parts = d.components(separatedBy: ", ")
                let minutes = parts.last.flatMap { Int($0.split(separator: " ").first ?? "") } ?? 5
                let app = parts.count > 1 ? parts.dropLast().joined(separator: ", ") : d
                current = Lease(app: app, started: e.at, seconds: TimeInterval(minutes * 60))
            } else if e.title == "Mac lease ended" {
                current = nil
            }
        }
        return current
    }

    /// "4 min left", "Under a minute left", or "Ending" once the time is up.
    static func remaining(_ l: Lease, now: Date) -> String {
        let left = l.seconds - now.timeIntervalSince(l.started)
        if left <= 0 { return "Ending" }
        if left < 60 { return "Under a minute left" }
        return "\(Int((left / 60).rounded(.up))) min left"
    }

    /// True while you hold the wheel: the engine refuses every action the agent tries until you hand it back.
    static func isHeld(_ events: [Event]) -> Bool {
        var held = false
        for e in events {
            if e.title == "You have control of the Mac" { held = true }
            else if e.title == "The agent has the Mac again" || e.title == "Mac lease ended" || e.title == "Mac lease started" { held = false }
        }
        return held
    }

    // MARK: the pointer

    enum Kind: Equatable { case click, doubleClick, rightClick, scroll, type, key, open }
    struct Action: Equatable {
        let kind: Kind
        /// Where it acted, in the pixels of the picture the agent was given (not yet screen points).
        let point: CGPoint?
        let failed: Bool
    }

    /// Reads the engine's own sentence ("Click the \"Save\" button in Safari at (120, 340)"). Nothing else is trusted for position.
    static func action(from title: String) -> Action? {
        let failed = title.hasSuffix("(failed)")
        let t = failed ? String(title.dropLast("(failed)".count)).trimmingCharacters(in: .whitespaces) : title
        let kind: Kind
        if t.hasPrefix("Double-click") { kind = .doubleClick }
        else if t.hasPrefix("Right-click") { kind = .rightClick }
        else if t.hasPrefix("Click") { kind = .click }
        else if t.hasPrefix("Scroll") { kind = .scroll }
        else if t.hasPrefix("Type ") { kind = .type }
        else if t.hasPrefix("Press ") { kind = .key }
        else if t.hasPrefix("Open the app") { kind = .open }
        else { return nil }
        return Action(kind: kind, point: point(in: t), failed: failed)
    }

    private static func point(in t: String) -> CGPoint? {
        guard t.hasSuffix(")"), let open = t.range(of: " at (", options: .backwards) else { return nil }
        let inner = t[open.upperBound..<t.index(before: t.endIndex)]
        let n = inner.split(separator: ",").map { Double($0.trimmingCharacters(in: .whitespaces)) }
        guard n.count == 2, let x = n[0], let y = n[1] else { return nil }
        return CGPoint(x: x, y: y)
    }

    /// The engine's pictures are at most 1280 px wide; a wider window is shrunk, so a picture pixel is `width / 1280` points.
    /// (UNVERIFIED against a live Retina window: the engine's own scale is `shot.scale`.)
    static func scale(windowWidth: Double) -> Double { windowWidth > 1280 ? windowWidth / 1280 : 1 }

    /// A picture pixel to a point on the screen (top-left origin, like the window list).
    static func screenPoint(_ p: CGPoint, window: CGRect) -> CGPoint {
        let s = scale(windowWidth: window.width)
        return CGPoint(x: window.minX + p.x * s, y: window.minY + p.y * s)
    }

    /// Clamp into the window so a stale or odd number never draws the pointer somewhere unrelated.
    static func clamped(_ p: CGPoint, to window: CGRect) -> CGPoint {
        CGPoint(x: min(max(p.x, window.minX), window.maxX), y: min(max(p.y, window.minY), window.maxY))
    }

    /// The short line under the bar's title: what the agent just did, without the app name it already shows.
    static func lastLine(_ events: [Event]) -> String? {
        guard let e = events.last(where: { action(from: $0.title) != nil }) else { return nil }
        return e.title
    }

    // MARK: the blocked list

    /// What is kept of a typed app name: trimmed, one line, 60 characters at most. Empty means nothing to add.
    static func normalise(_ name: String) -> String? {
        let t = name.components(separatedBy: .newlines).first?.trimmingCharacters(in: .whitespaces) ?? ""
        return t.isEmpty ? nil : String(t.prefix(60))
    }

    /// Adds `name` (matching ignores case, like the engine). Returns the list unchanged when it is already covered.
    static func adding(_ name: String, to list: [String]) -> [String] {
        guard let n = normalise(name), !list.contains(where: { $0.caseInsensitiveCompare(n) == .orderedSame }) else { return list }
        return list + [n]
    }

    static func removing(_ name: String, from list: [String]) -> [String] { list.filter { $0 != name } }

    /// The apps Belay ships blocked (terminals, password managers, banks, System Settings, Belay itself): removing one asks first.
    static let sensitive: Set<String> = ["Terminal", "iTerm", "Keychain Access", "System Settings", "Passwords", "1Password", "Belay"]
    static func isSensitive(_ name: String) -> Bool { sensitive.contains { $0.caseInsensitiveCompare(name) == .orderedSame } }

    /// Reads the user's copy (`{"about": "...", "apps": [...]}`). Anything else is an empty list, never a crash.
    static func decodeBlocked(_ data: Data) -> [String] {
        guard let o = try? JSONSerialization.jsonObject(with: data) as? [String: Any], let a = o["apps"] as? [Any] else { return [] }
        return a.compactMap { ($0 as? String).flatMap(normalise) }
    }

    /// Writes the list back and keeps the file's own explanation. Other keys are left as they were.
    static func encodeBlocked(_ list: [String], keeping existing: Data?) -> Data? {
        var o = (existing.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] }) ?? [:]
        if o["about"] == nil { o["about"] = "Apps the agent may never see or control. Matched against the app name, ignoring case." }
        o["apps"] = list
        return try? JSONSerialization.data(withJSONObject: o, options: [.prettyPrinted, .sortedKeys])
    }

    // MARK: permissions

    enum Permission: String, CaseIterable { case screen, accessibility
        var title: String { self == .screen ? "Screen Recording" : "Accessibility" }
        /// Why, in one sentence a person can weigh.
        var why: String {
            self == .screen ? "Lets the agent see the one window you lend it. It never sees the whole screen."
                            : "Lets the agent click and type in that window, and lets Esc take your Mac back from anywhere."
        }
        /// The System Settings pane to open (the part after `?` in the privacy URL).
        var pane: String { self == .screen ? "Privacy_ScreenCapture" : "Privacy_Accessibility" }
    }

    /// What is missing, in order of need. Empty means ready.
    static func missing(screen: Bool, accessibility: Bool) -> [Permission] {
        (screen ? [] : [.screen]) + (accessibility ? [] : [.accessibility])
    }

    /// One calm line for a status row.
    static func permissionLine(_ p: Permission, on: Bool) -> String { on ? "On" : "Off. \(p.why)" }

    /// Whether a summoned task can start, and if not, the one thing to fix first.
    enum Gate: Equatable { case ready, reachOff, needs(Permission), engineOff }
    static func gate(engineReady: Bool, reachOn: Bool, screen: Bool, accessibility: Bool) -> Gate {
        if !engineReady { return .engineOff }
        if !reachOn { return .reachOff }
        if let m = missing(screen: screen, accessibility: accessibility).first { return .needs(m) }
        return .ready
    }

    static func gateLine(_ g: Gate) -> String? {
        switch g {
        case .ready: nil
        case .engineOff: "Belay's engine isn't running yet. Try again in a moment."
        case .reachOff: "Controlling your Mac is off. Turn it on to let an agent use one window at a time. It still asks before every click."
        case .needs(let p): "Belay needs \(p.title) permission. \(p.why)"
        }
    }

    // MARK: the summon chat

    /// The key the floating chat opens with: Control, Option, Space. macOS 15 refuses ⌥ alone as a hotkey, so Control comes too.
    static let summonLabel = "⌃⌥Space"
}
