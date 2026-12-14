import Foundation
import CoreGraphics

// The visible agent pointer (T-43), as plain maths and decisions. belayd sends `computer.intent` BEFORE it clicks, already converted to screen points
// from the agent's picture using the picture's real size and scale (core/.../platform/pointer.ts), so nothing here guesses 1280 px or 1x.
// What is left for the shell is only: flip y into AppKit's space, keep the point on a real display, decide how long to fly, and when to fade.
// No AppKit, so scripts/pointer-selftest.sh can compile it alone.
//
// Coordinate spaces: "screen" is the top-left origin of the PRIMARY display with y down (CGWindowList, belayd, the engine's window list).
// "AppKit" is the same desktop with the origin at the BOTTOM-left of the primary display (NSWindow frames, NSScreen.frame). A second display
// is just a rectangle at an offset (possibly negative) in either space; only the primary display's height is needed to flip between them.

enum PointerLogic {
    enum Phase: String { case pending, acting, done, refused }

    /// What belayd said it is about to do. `point` is in screen points, nil for typing and keys.
    struct Intent: Equatable {
        let id: String
        let phase: Phase
        let kind: String
        let label: String
        let point: CGPoint?
    }

    // MARK: coordinates

    /// Screen points (top-left origin) to AppKit points (bottom-left origin).
    static func appKit(fromScreen p: CGPoint, primaryHeight: CGFloat) -> CGPoint { CGPoint(x: p.x, y: primaryHeight - p.y) }
    static func screen(fromAppKit p: CGPoint, primaryHeight: CGFloat) -> CGPoint { CGPoint(x: p.x, y: primaryHeight - p.y) }

    /// Keeps a point on a display: unchanged when it is on one, else the nearest point of the nearest display. `displays` are AppKit frames.
    /// With no displays the point is returned as it came (nothing to clamp to).
    static func onDisplay(_ p: CGPoint, displays: [CGRect]) -> CGPoint {
        guard !displays.isEmpty else { return p }
        if displays.contains(where: { $0.contains(p) }) { return p }
        var best = p, bestD = Double.infinity
        for d in displays {
            let c = CGPoint(x: min(max(p.x, d.minX), d.maxX - 0.5), y: min(max(p.y, d.minY), d.maxY - 0.5))
            let dist = hypot(Double(c.x - p.x), Double(c.y - p.y))
            if dist < bestD { bestD = dist; best = c }
        }
        return best
    }

    /// The panel's ring is drawn `ringFromTop` points below the panel's top edge and centred across; this is the panel origin that puts the ring's centre on `target`.
    static func panelOrigin(target: CGPoint, size: CGSize, ringFromTop: CGFloat) -> CGPoint {
        CGPoint(x: target.x - size.width / 2, y: target.y - (size.height - ringFromTop))
    }

    /// Where the pointer starts when it appears from nothing: a short way up and to the left of the target, so it has somewhere to fly from.
    static func entry(for target: CGPoint) -> CGPoint { CGPoint(x: target.x - 90, y: target.y + 60) }

    /// Page coordinates (CSS pixels, from a web view's `getBoundingClientRect`) to the web view's own points. `zoom` is `pageZoom`.
    static func viewPoint(cssX: Double, cssY: Double, zoom: Double) -> CGPoint {
        let z = zoom > 0 && zoom.isFinite ? zoom : 1
        return CGPoint(x: cssX * z, y: cssY * z)
    }

    /// A page's or app's own words, cut to one short line for the label (they are shown, never obeyed).
    static func cleanLabel(_ s: String) -> String {
        let flat = s.unicodeScalars.map { $0.value < 0x20 || $0.value == 0x7f ? " " : String($0) }.joined()
        let t = flat.split(separator: " ", omittingEmptySubsequences: true).joined(separator: " ")
        return t.count > 24 ? String(t.prefix(23)) + "…" : t
    }

    // MARK: motion

    /// Seconds the flight takes: none with Reduce Motion (it just appears), else longer for longer distances but always quick.
    static func flight(from: CGPoint?, to: CGPoint, reduceMotion: Bool) -> TimeInterval {
        if reduceMotion { return 0 }
        guard let from else { return 0.28 }
        return min(0.42, max(0.16, 0.14 + Double(hypot(to.x - from.x, to.y - from.y)) / 2600))
    }

    /// How long belayd gives the pointer before it acts (matches `leadMs` in tools/computer.ts); the flight must fit inside it.
    static let leadSeconds: TimeInterval = 0.45
    static func fitsLead(_ flight: TimeInterval) -> Bool { flight <= leadSeconds }

    enum Step: Equatable {
        /// Show the pointer on `point` (screen points) and fly to it.
        case fly(CGPoint, label: String)
        /// The action is starting: a small pulse on the ring.
        case pulse
        /// Fade out after `after` seconds.
        case fade(after: TimeInterval, refused: Bool)
        case ignore
    }

    /// A card can wait a long time for your answer; the pointer waits with it, but not forever.
    static let pendingLimit: TimeInterval = 90

    /// What an intent means for the pointer. `current` is the id the pointer is already showing, so a late `acting` or `done` of an older action is ignored.
    static func step(_ i: Intent, current: String?) -> Step {
        switch i.phase {
        case .pending:
            guard let p = i.point else { return .ignore }
            return .fly(p, label: i.label)
        case .acting:
            guard i.point != nil, current == i.id else { return .ignore }
            return .pulse
        case .done:
            guard current == i.id else { return .ignore }
            return .fade(after: 0.8, refused: false)
        case .refused:
            guard current == i.id else { return .ignore }
            return .fade(after: 0.9, refused: true)
        }
    }

    /// Decodes the wire message's fields. Unknown phases are dropped; a point with a non-finite number is treated as no point.
    static func intent(id: String, phase: String, kind: String, label: String, x: Double?, y: Double?) -> Intent? {
        guard let ph = Phase(rawValue: phase) else { return nil }
        var pt: CGPoint?
        if let x, let y, x.isFinite, y.isFinite { pt = CGPoint(x: x, y: y) }
        return Intent(id: id, phase: ph, kind: kind, label: String(label.prefix(80)), point: pt)
    }
}
