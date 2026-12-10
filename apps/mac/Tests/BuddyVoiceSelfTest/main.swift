import Foundation
nonisolated(unsafe) var failed = 0
func check(_ ok: Bool, _ what: String) { if ok { print("ok   \(what)") } else { print("FAIL \(what)"); failed += 1 } }
let vs = [
    VoiceChoice(id: "a", name: "Ava", language: "en-US", quality: 3),
    VoiceChoice(id: "b", name: "Bea", language: "en-GB", quality: 2),
    VoiceChoice(id: "c", name: "Cal", language: "en-US", quality: 1),
    VoiceChoice(id: "n", name: "Bells", language: "en-US", quality: 1, novelty: true),
    VoiceChoice(id: "f", name: "Fran", language: "fr-FR", quality: 3),
]
check(BuddyVoiceLogic.pool(vs, language: "en-US").map(\.id) == ["a", "b", "c"], "pool: own language, no novelty, best first")
check(BuddyVoiceLogic.pool(vs, language: "de").count == 4, "pool: unknown language falls back to all real voices")
let r = BuddyVoiceLogic.assign(buddies: ["x", "y", "z"], existing: [:], installed: vs, language: "en")
check(Set(r.values.compactMap(\.voice)).count == 3, "three buddies get three different voices")
check(r["x"]?.voice == "a", "first buddy gets the best voice")
let r2 = BuddyVoiceLogic.assign(buddies: ["x", "y", "z", "w"], existing: r, installed: vs, language: "en")
check(r2["x"] == r["x"] && r2["y"] == r["y"], "existing voices are kept")
check(r2["w"] != nil && r2["w"]?.pitch != 1.0, "a repeated voice gets a different pitch")
let gone = BuddyVoiceLogic.assign(buddies: ["x"], existing: ["x": BuddyVoice(voice: "removed")], installed: vs, language: "en")
check(gone["x"]?.voice == "a", "an uninstalled voice is replaced")
check(BuddyVoiceLogic.assign(buddies: ["x"], existing: [:], installed: [], language: "en").isEmpty, "no voices installed assigns nothing")
let keep = BuddyVoiceLogic.assign(buddies: ["x"], existing: ["x": BuddyVoice(voice: nil, rate: 0.4)], installed: vs, language: "en")
check(keep["x"]?.rate == 0.4 && keep["x"]?.voice == "a", "a custom rate survives assignment")
let res = BuddyVoiceLogic.resolve(BuddyVoice(voice: "b", rate: 2, pitch: 0.1), globalVoice: "a", globalRate: 0.5)
check(res.voice == "b" && res.rate == 0.65 && res.pitch == 0.8, "resolve prefers own and clamps")
let fb = BuddyVoiceLogic.resolve(nil, globalVoice: "a", globalRate: 0.5)
check(fb.voice == "a" && fb.rate == 0.5 && fb.pitch == 1.0, "resolve falls back to Settings")
exit(failed == 0 ? 0 : 1)
