import AVFoundation
import SwiftUI

/// Reads a reply aloud with the Mac's own voices (on this Mac, nothing is sent anywhere). One reply at a time; pressing again stops it.
@MainActor
final class Speaker: NSObject, ObservableObject, AVSpeechSynthesizerDelegate {
    static let shared = Speaker()
    @Published private(set) var speaking: String?
    private let synth = AVSpeechSynthesizer()
    override init() { super.init(); synth.delegate = self }

    func toggle(_ key: String, text: String) {
        if speaking == key { stop(); return }
        stop()
        let words = SpeechLogic.spoken(text)
        guard !words.isEmpty else { return }
        let u = AVSpeechUtterance(string: words)
        u.rate = Float(AppSettings.shared.speechRate)
        if let id = AppSettings.shared.speechVoice, let v = AVSpeechSynthesisVoice(identifier: id) { u.voice = v }
        speaking = key
        synth.speak(u)
    }
    func stop() { synth.stopSpeaking(at: .immediate); speaking = nil }

    nonisolated func speechSynthesizer(_ s: AVSpeechSynthesizer, didFinish u: AVSpeechUtterance) { Task { @MainActor in self.speaking = nil } }
    nonisolated func speechSynthesizer(_ s: AVSpeechSynthesizer, didCancel u: AVSpeechUtterance) { Task { @MainActor in if !self.synth.isSpeaking { self.speaking = nil } } }

    /// The voices installed for the user's language, best quality first, for the Settings picker.
    static func voices() -> [(id: String, name: String)] {
        let lang = Locale.current.language.languageCode?.identifier ?? "en"
        return AVSpeechSynthesisVoice.speechVoices().filter { $0.language.hasPrefix(lang) }
            .sorted { $0.quality.rawValue > $1.quality.rawValue || ($0.quality == $1.quality && $0.name < $1.name) }
            .map { ($0.identifier, $0.name) }
    }
}

struct SpeakButton: View {
    let key: String
    let text: String
    @ObservedObject private var speaker = Speaker.shared
    var body: some View {
        let on = speaker.speaking == key
        Button { speaker.toggle(key, text: text) } label: {
            Image(systemName: on ? "stop.fill" : "speaker.wave.2").font(.system(size: 11, weight: .medium))
                .foregroundStyle(on ? Tok.live : Tok.ink3).frame(width: 24, height: 24).contentShape(Rectangle())
        }
        .buttonStyle(.plain).help(on ? "Stop reading" : "Read aloud").accessibilityLabel(on ? "Stop reading" : "Read this message aloud")
    }
}
