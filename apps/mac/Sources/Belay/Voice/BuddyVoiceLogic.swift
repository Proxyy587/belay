import Foundation

// Pure logic for per-buddy voices: no AVFoundation, no UI, so it runs in a self-test. Speaker.swift lists the installed voices and feeds them in.

/// One installed system voice, reduced to what picking needs.
struct VoiceChoice: Equatable {
    var id: String
    var name: String
    /// BCP 47, e.g. "en-GB".
    var language: String
    /// 1 default, 2 enhanced, 3 premium.
    var quality: Int
    /// Old novelty voices (Bells, Bad News and friends): never handed out on their own.
    var novelty: Bool = false
}

/// How one buddy sounds. A nil voice or rate means "follow the voice in Settings".
struct BuddyVoice: Codable, Equatable {
    var voice: String?
    /// AVSpeechUtterance rate, 0.3 slow to 0.65 quick.
    var rate: Double?
    /// AVSpeechUtterance pitchMultiplier, 0.8 low to 1.25 high.
    var pitch: Double = 1.0

    static let rateRange = 0.3...0.65
    static let pitchRange = 0.8...1.25
}

enum BuddyVoiceLogic {
    /// Pitch nudges used once every voice has a buddy, so two buddies sharing a voice still sound apart.
    static let pitchSteps: [Double] = [1.0, 0.9, 1.1, 0.85, 1.15]

    /// The voices worth handing out: the user's language first, real voices before novelty ones, best quality first, then by name.
    static func pool(_ all: [VoiceChoice], language: String) -> [VoiceChoice] {
        let lang = String(language.prefix(2)).lowercased()
        let mine = all.filter { $0.language.lowercased().hasPrefix(lang) }
        let base = mine.isEmpty ? all : mine
        let real = base.filter { !$0.novelty }
        return (real.isEmpty ? base : real).sorted { a, b in
            a.quality != b.quality ? a.quality > b.quality : (a.name != b.name ? a.name < b.name : a.id < b.id)
        }
    }

    /// Gives a voice to every buddy that lacks one (or whose voice is no longer installed). Buddies that already have a working voice keep it.
    /// Unused voices are handed out first, best quality first; only when they run out does a voice repeat, with a different pitch.
    static func assign(buddies: [String], existing: [String: BuddyVoice], installed: [VoiceChoice], language: String) -> [String: BuddyVoice] {
        var result = existing
        let pool = pool(installed, language: language)
        guard !pool.isEmpty else { return result }
        let known = Set(installed.map(\.id))
        var uses: [String: Int] = [:]
        for b in buddies { if let v = result[b]?.voice, known.contains(v) { uses[v, default: 0] += 1 } }
        for b in buddies {
            if let v = result[b]?.voice, known.contains(v) { continue }
            // Least used first; the pool order breaks ties, so the best unused voice goes first.
            let pick = pool.enumerated().min { l, r in
                let a = uses[l.element.id] ?? 0, c = uses[r.element.id] ?? 0
                return a != c ? a < c : l.offset < r.offset
            }!.element
            let round = uses[pick.id] ?? 0
            uses[pick.id] = round + 1
            var voice = result[b] ?? BuddyVoice()
            voice.voice = pick.id
            voice.pitch = pitchSteps[round % pitchSteps.count]
            result[b] = voice
        }
        return result
    }

    /// What to say it with: the buddy's own settings over the Settings voice, rate and a plain pitch.
    static func resolve(_ own: BuddyVoice?, globalVoice: String?, globalRate: Double) -> (voice: String?, rate: Double, pitch: Double) {
        (own?.voice ?? globalVoice, clamp(own?.rate ?? globalRate, BuddyVoice.rateRange), clamp(own?.pitch ?? 1.0, BuddyVoice.pitchRange))
    }

    static func clamp(_ x: Double, _ r: ClosedRange<Double>) -> Double { min(r.upperBound, max(r.lowerBound, x)) }

    /// "Enhanced", "Premium" or nothing, for the picker.
    static func qualityLabel(_ q: Int) -> String { q >= 3 ? "premium" : q == 2 ? "enhanced" : "" }
}
