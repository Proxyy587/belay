import SwiftUI

/// One of Belay's 15 buddies (`brand/buddies/`). Each comes in two styles; the eyes are separate so they can move.
enum BuddyID: String, CaseIterable, Identifiable, Sendable {
    case beepo, sprout, willo, pip, gloop
    case barnaby, fig, poko, crush, fizz
    case otto, bram, breeze, ziggy, toby

    var id: String { rawValue }
}

enum BuddyStyle: String, CaseIterable, Sendable {
    case smooth, pixel
}

/// What the buddy is doing. Eyes blink by scaling Y and look by moving the eye group; the body only ever translates.
enum BuddyMood: String, CaseIterable, Sendable {
    case idle, blink, lookLeft, lookRight, hover, sleep, happy
    /// The twelve faces dusk bot shows for what a bot is doing or feeling, done here as eye changes on our own art.
    case thinking, searching, working, listening, excited, love, surprised, confused, annoyed, sad

    var eyesClosed: Bool { self == .blink || self == .sleep }
    var look: CGFloat {
        switch self {
        case .lookLeft, .thinking: -1
        case .lookRight, .searching: 1
        default: 0
        }
    }

    /// How the eyes are reshaped for this face: width and height scale, a tilt in degrees, and a nudge down as a fraction of eye height.
    struct EyeShape: Equatable, Sendable { var sx: CGFloat = 1, sy: CGFloat = 1, tilt: Double = 0, down: CGFloat = 0 }
    var eyeShape: EyeShape {
        switch self {
        case .thinking: EyeShape(sx: 0.85, sy: 0.85, down: -0.25)
        case .searching: EyeShape(sx: 0.8, sy: 1.25)
        case .working: EyeShape(sx: 1.1, sy: 0.5, down: 0.3)
        case .listening: EyeShape(sx: 1.1, sy: 1.15)
        case .excited: EyeShape(sx: 1.0, sy: 1.45)
        case .surprised: EyeShape(sx: 1.35, sy: 1.6)
        case .confused: EyeShape(sx: 0.9, sy: 0.9, tilt: -12)
        case .annoyed: EyeShape(sx: 1.15, sy: 0.4, tilt: 10, down: 0.1)
        case .sad: EyeShape(sx: 0.95, sy: 0.7, tilt: -8, down: 0.35)
        default: EyeShape()
        }
    }
    /// Brows for the cross and the sad faces: a tilt in degrees (positive leans the inner end down) and how far above the eyes.
    var brow: (tilt: Double, lift: CGFloat)? {
        switch self {
        case .annoyed: (18, 0.9)
        case .sad: (-16, 1.0)
        case .confused: (-8, 1.1)
        default: nil
        }
    }
    /// Faces that keep a gentle motion going. Everything else is still, as the notch rules ask (nothing animates at rest).
    var animated: Bool {
        switch self {
        case .thinking, .searching, .working, .listening, .excited, .love, .surprised, .confused, .annoyed, .sad: true
        default: false
        }
    }
    /// A face drawn with hearts for eyes.
    var heartEyes: Bool { self == .love }
}

// MARK: - Art data

/// The traced art, as written by `scripts/gen-buddies.swift` into `BuddyArtwork.swift`.
enum BuddyArtwork {
    struct EyeRect: Sendable { let x, y, w, h: CGFloat }
    struct SmoothLayer: Sendable { let part: String; let fill: UInt32; let clipped: Bool; let path: String }
    struct SmoothSpec: Sendable {
        let width, height: CGFloat
        let eyeFill: UInt32
        let eyes: [EyeRect]
        let layers: [SmoothLayer]
    }
    /// Cells are base-36 characters: `rows` holds one palette index per cell ("." is empty); the eye and mouth lists
    /// are x, y, palette-index triples.
    struct PixelSpec: Sendable {
        let width, height: Int
        let palette: [UInt32]
        let rows: String
        let eyesOpen, eyesClosed, eyesHappy, mouth: String
    }
}

extension Color {
    init(rgb: UInt32) {
        self.init(.sRGB, red: Double((rgb >> 16) & 0xFF) / 255, green: Double((rgb >> 8) & 0xFF) / 255,
                  blue: Double(rgb & 0xFF) / 255, opacity: 1)
    }
}

/// Parsed, ready-to-draw art. Parsed once per buddy, on first use, from the generated strings.
@MainActor
enum BuddyArt {
    struct Smooth {
        let size: CGSize
        let layers: [(path: Path, color: Color, clipped: Bool)]
        let silhouette: Path
        let eyes: Path
        let happyEyes: Path
        let eyeColor: Color
        let eyeWidth: CGFloat
        let eyeCenterY: CGFloat
    }

    struct Cell { let x: Int, y: Int, color: Int }

    struct Pixel {
        let width: Int, height: Int
        let palette: [CGColor]
        let body: [Cell]
        let eyesOpen: [Cell], eyesClosed: [Cell], eyesHappy: [Cell], mouth: [Cell]
    }

    private static var smoothCache: [BuddyID: Smooth] = [:]
    private static var pixelCache: [BuddyID: Pixel] = [:]

    static func smooth(_ id: BuddyID) -> Smooth {
        if let s = smoothCache[id] { return s }
        let spec = BuddyArtwork.smoothSpec(id)
        let layers = spec.layers.map { (path: svgPath($0.path), color: Color(rgb: $0.fill), clipped: $0.clipped) }
        var eyes = Path(), happy = Path()
        for e in spec.eyes {
            eyes.addRoundedRect(in: CGRect(x: e.x, y: e.y, width: e.w, height: e.h),
                                cornerSize: CGSize(width: e.w / 2, height: e.w / 2), style: .circular)
            // The happy eye: an upturned arc as wide as two eyes, stroked in the eye colour (^ ^).
            let cx = e.x + e.w / 2, cy = e.y + e.h / 2, a = e.w * 0.95, up = e.h * 0.42, dn = e.h * 0.12
            happy.move(to: CGPoint(x: cx - a, y: cy + dn))
            happy.addQuadCurve(to: CGPoint(x: cx + a, y: cy + dn), control: CGPoint(x: cx, y: cy - up - dn))
        }
        let first = spec.eyes.first ?? .init(x: 0, y: 0, w: 1, h: 1)
        let s = Smooth(size: CGSize(width: spec.width, height: spec.height), layers: layers,
                       silhouette: layers.first?.path ?? Path(), eyes: eyes, happyEyes: happy,
                       eyeColor: Color(rgb: spec.eyeFill), eyeWidth: first.w,
                       eyeCenterY: spec.eyes.map { $0.y + $0.h / 2 }.reduce(0, +) / CGFloat(max(1, spec.eyes.count)))
        smoothCache[id] = s
        return s
    }

    static func pixel(_ id: BuddyID) -> Pixel {
        if let p = pixelCache[id] { return p }
        let spec = BuddyArtwork.pixelSpec(id)
        var body: [Cell] = []
        for (i, ch) in spec.rows.enumerated() where ch != "." {
            body.append(Cell(x: i % spec.width, y: i / spec.width, color: b36(ch)))
        }
        let palette = spec.palette.map { rgb in
            CGColor(srgbRed: CGFloat((rgb >> 16) & 0xFF) / 255, green: CGFloat((rgb >> 8) & 0xFF) / 255,
                    blue: CGFloat(rgb & 0xFF) / 255, alpha: 1)
        }
        let p = Pixel(width: spec.width, height: spec.height, palette: palette, body: body,
                      eyesOpen: cells(spec.eyesOpen), eyesClosed: cells(spec.eyesClosed),
                      eyesHappy: cells(spec.eyesHappy), mouth: cells(spec.mouth))
        pixelCache[id] = p
        return p
    }

    private static func b36(_ c: Character) -> Int { Int(String(c), radix: 36) ?? 0 }

    private static func cells(_ s: String) -> [Cell] {
        let a = Array(s)
        return stride(from: 0, to: a.count - 2, by: 3).map { Cell(x: b36(a[$0]), y: b36(a[$0 + 1]), color: b36(a[$0 + 2])) }
    }

    /// The generated paths use absolute M, L, C and Z only.
    static func svgPath(_ d: String) -> Path {
        var path = Path()
        var nums: [CGFloat] = [], cmd: Character = " ", token = ""
        func flushNumber() { if !token.isEmpty, let v = Double(token) { nums.append(CGFloat(v)) }; token = "" }
        func run() {
            switch cmd {
            case "M": if nums.count >= 2 { path.move(to: CGPoint(x: nums[0], y: nums[1])) }
            case "L": if nums.count >= 2 { path.addLine(to: CGPoint(x: nums[0], y: nums[1])) }
            case "C":
                var i = 0
                while i + 5 < nums.count {
                    path.addCurve(to: CGPoint(x: nums[i + 4], y: nums[i + 5]),
                                  control1: CGPoint(x: nums[i], y: nums[i + 1]),
                                  control2: CGPoint(x: nums[i + 2], y: nums[i + 3]))
                    i += 6
                }
            case "Z": path.closeSubpath()
            default: break
            }
            nums.removeAll(keepingCapacity: true)
        }
        for ch in d {
            if ch.isLetter && ch != "e" {
                flushNumber(); run(); cmd = ch
            } else if ch == " " || ch == "," {
                flushNumber()
            } else if ch == "-" && !token.isEmpty && token.last != "e" {
                flushNumber(); token = "-"
            } else {
                token.append(ch)
            }
        }
        flushNumber(); run()
        return path
    }
}

// MARK: - Driving the moods

/// Plays short, self-ending motions (a blink, a happy hop) on a buddy. Nothing runs at rest: each motion is one
/// short task that ends itself.
@MainActor @Observable
final class BuddyAnimator {
    private(set) var mood: BuddyMood = .idle
    /// Bumped to play one hop.
    private(set) var hop = 0
    private var resting: BuddyMood = .idle
    private var task: Task<Void, Never>?

    /// Hover, look and sleep hold until changed.
    func set(_ mood: BuddyMood) {
        task?.cancel()
        resting = mood
        self.mood = mood
    }

    /// Close the eyes for 120 ms, then go back to what the buddy was doing.
    func blink() {
        guard resting != .sleep else { return }
        task?.cancel()
        mood = .blink
        task = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(120))
            guard !Task.isCancelled, let self else { return }
            self.mood = self.resting
        }
    }

    /// ^ ^ eyes and one hop, then back.
    func cheer() {
        task?.cancel()
        if resting == .sleep { resting = .idle }
        mood = .happy
        hop += 1
        task = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(900))
            guard !Task.isCancelled, let self else { return }
            self.mood = self.resting
        }
    }
}

/// The small, slow motion each face keeps going, as a pure function of time so it can be tested: eye scale, a sideways and a vertical
/// drift in eye widths, and a blink factor (1 open, near 0 shut). Every number is small on purpose; this is a face, not a cartoon.
enum MoodMotion {
    struct Pose: Equatable { var sx: CGFloat = 1, sy: CGFloat = 1, dx: CGFloat = 0, dy: CGFloat = 0, blink: CGFloat = 1 }

    /// The pose a face holds: the mood's lean and size at a fixed moment, with the blink the face passes in. No clock, so nothing redraws.
    static func still(_ mood: BuddyMood, blink: CGFloat) -> Pose {
        var p = at(1.2, mood: mood)
        p.blink = blink
        return p
    }

    static func at(_ t: Double, mood: BuddyMood) -> Pose {
        var p = Pose()
        // A blink every ~4.6 s that takes 140 ms, for faces that are awake and looking.
        let cycle = t.truncatingRemainder(dividingBy: 4.6)
        if cycle < 0.14, mood != .sleep, mood != .happy, mood != .love { p.blink = CGFloat(0.12 + 0.88 * abs(cycle - 0.07) / 0.07) }
        switch mood {
        case .thinking: p.dx = CGFloat(sin(t * 0.9)) * 0.55; p.dy = -0.1
        case .searching: p.dx = CGFloat(sin(t * 2.2)) * 0.95
        case .working: p.dy = CGFloat(sin(t * 6)) * 0.06; p.sx = 1 + CGFloat(sin(t * 3)) * 0.04
        case .listening: p.sx = 1 + CGFloat(sin(t * 2.4)) * 0.05; p.sy = 1 + CGFloat(sin(t * 2.4)) * 0.05
        case .excited: p.dy = -abs(CGFloat(sin(t * 5))) * 0.22
        case .love: let b = CGFloat(1 + 0.12 * max(0, sin(t * 4.2))); p.sx = b
        case .surprised: p.sx = 1 + CGFloat(sin(t * 8)) * 0.02
        case .confused: p.dx = CGFloat(sin(t * 1.3)) * 0.25
        case .annoyed: p.dy = CGFloat(sin(t * 0.8)) * 0.03
        case .sad: p.dy = 0.05 + CGFloat(sin(t * 0.7)) * 0.05
        default: break
        }
        return p
    }
}

extension BuddyRunState {
    /// The face that goes with this state. A working buddy looks searching when its step reads or looks things up, thinking when it has not
    /// said what it does yet, and plain working otherwise.
    func mood(detail: String? = nil) -> BuddyMood {
        switch self {
        case .idle: return .idle
        case .paused: return .sleep
        case .done: return .happy
        case .waiting: return .listening
        case .error: return .sad
        case .working:
            let d = (detail ?? "").lowercased()
            if d.isEmpty { return .thinking }
            if ["search", "read", "look", "find", "fetch", "browse", "open"].contains(where: { d.contains($0) }) { return .searching }
            return .working
        }
    }
}
