import AVFoundation
import Speech
import SwiftUI

// Voice input for the message box: press the microphone, speak, and the words appear in the box. Recognition runs on this Mac (Apple's
// on-device speech model), never on a server: if the model for your language isn't installed, Belay says so instead of falling back.
// The system asks for the microphone and speech permissions the first time you press the button, and only then (docs/STATE.md).

@MainActor
final class Dictation: ObservableObject {
    static let shared = Dictation()
    enum State: Equatable { case idle, listening, failed(String) }

    @Published private(set) var state: State = .idle
    /// The thread whose box is listening (only one at a time).
    @Published private(set) var thread: String?
    /// The last ~28 loudness readings (0 to 1), newest last, for the bars beside the box while it listens.
    @Published private(set) var levels: [Float] = Array(repeating: 0, count: 28)

    private let engine = AVAudioEngine()
    private var request: SFSpeechAudioBufferRecognitionRequest?
    private var task: SFSpeechRecognitionTask?
    private var onText: (@MainActor (String) -> Void)?

    var listening: Bool { state == .listening }

    func toggle(thread: String, onText: @escaping @MainActor (String) -> Void) {
        if listening { stop(); return }
        Task { await start(thread: thread, onText: onText) }
    }

    private func start(thread: String, onText: @escaping @MainActor (String) -> Void) async {
        let speech = await Self.speechStatus()
        guard speech == .authorized else { state = .failed(speech == .denied ? "Speech recognition is off for Belay. Turn it on in System Settings, Privacy & Security." : "Speech recognition isn't available."); return }
        guard await Self.micAllowed() else { state = .failed("The microphone is off for Belay. Turn it on in System Settings, Privacy & Security."); return }
        guard let rec = SFSpeechRecognizer(locale: .current), rec.isAvailable else { state = .failed("Speech recognition isn't available for your language."); return }
        guard rec.supportsOnDeviceRecognition else {
            state = .failed("Your language's on-device speech model isn't installed. Add it in System Settings, Keyboard, Dictation. Belay won't send your voice to a server.")
            return
        }
        let req = SFSpeechAudioBufferRecognitionRequest()
        req.requiresOnDeviceRecognition = true
        req.shouldReportPartialResults = true
        let input = engine.inputNode
        let format = input.outputFormat(forBus: 0)
        input.removeTap(onBus: 0)
        Self.installTap(on: input, format: format, request: req) { level in
            Task { @MainActor in Dictation.shared.push(level) }
        }
        engine.prepare()
        do { try engine.start() } catch { state = .failed("Couldn't start the microphone."); return }
        request = req
        self.onText = onText
        self.thread = thread
        state = .listening
        task = Self.recognize(rec, req) { text, final, failed in
            Task { @MainActor in
                let me = Dictation.shared
                if let text { me.onText?(text) }
                if final || (failed && me.state == .listening) { me.stop() }
            }
        }
    }

    private func push(_ level: Float) { levels.removeFirst(); levels.append(level) }

    func stop() {
        guard state == .listening else { return }
        engine.stop()
        engine.inputNode.removeTap(onBus: 0)
        request?.endAudio()
        task?.finish()
        request = nil; task = nil; onText = nil; thread = nil
        levels = Array(repeating: 0, count: 28)
        state = .idle
    }

    /// Stop listening and throw away what was heard (the caller puts the box back as it was).
    func discard() { stop() }

    func clearFailure() { if case .failed = state { state = .idle } }

    // These run on the audio and speech threads, so they must not be main-actor closures (Swift 6 traps when they are).
    private final class Counter: @unchecked Sendable { var n = 0 }

    nonisolated private static func installTap(on input: AVAudioInputNode, format: AVAudioFormat, request: SFSpeechAudioBufferRecognitionRequest,
                                               onLevel: @escaping @Sendable (Float) -> Void) {
        let count = Counter()
        input.installTap(onBus: 0, bufferSize: 1024, format: format) { buffer, _ in
            request.append(buffer)
            count.n += 1
            guard count.n % 4 == 0, let ch = buffer.floatChannelData?[0] else { return }
            var sum: Float = 0
            let n = Int(buffer.frameLength)
            for i in 0..<n { sum += ch[i] * ch[i] }
            onLevel(min(1, (n > 0 ? (sum / Float(n)).squareRoot() : 0) * 9))
        }
    }

    nonisolated private static func recognize(_ rec: SFSpeechRecognizer, _ req: SFSpeechAudioBufferRecognitionRequest,
                                              _ handler: @escaping @Sendable (String?, Bool, Bool) -> Void) -> SFSpeechRecognitionTask {
        rec.recognitionTask(with: req) { result, error in
            handler(result?.bestTranscription.formattedString, result?.isFinal ?? false, error != nil)
        }
    }

    nonisolated private static func speechStatus() async -> SFSpeechRecognizerAuthorizationStatus {
        let now = SFSpeechRecognizer.authorizationStatus()
        if now != .notDetermined { return now }
        return await withCheckedContinuation { c in SFSpeechRecognizer.requestAuthorization { @Sendable status in c.resume(returning: status) } }
    }

    private static func micAllowed() async -> Bool {
        switch AVCaptureDevice.authorizationStatus(for: .audio) {
        case .authorized: return true
        case .notDetermined: return await AVCaptureDevice.requestAccess(for: .audio)
        default: return false
        }
    }
}

/// The microphone beside the box, drawn the way a voice-first chat does it: a quiet filled mic, round; while it listens the mic becomes a tick
/// (keep what was heard), a cross beside it throws it away, and bars beside the box move with your voice.
struct MicButton: View {
    let thread: String
    @Binding var draft: String
    @ObservedObject private var dictation = Dictation.shared
    @State private var base = ""
    @State private var hover = false

    var body: some View {
        let on = dictation.listening && dictation.thread == thread
        HStack(spacing: 6) {
            if on {
                VoiceBars(levels: dictation.levels).frame(width: 74, height: 22).transition(.opacity)
                Button { draft = base; dictation.discard() } label: {
                    Image(systemName: "xmark").font(.system(size: 11, weight: .semibold)).foregroundStyle(Tok.ink2).frame(width: 28, height: 28).contentShape(Circle())
                }.buttonStyle(.plain).bcTip("Throw it away", edge: .bottom).accessibilityLabel("Discard what was heard")
            }
            Button {
                dictation.clearFailure()
                base = draft.isEmpty || draft.hasSuffix(" ") || draft.hasSuffix("\n") ? draft : draft + " "
                dictation.toggle(thread: thread) { text in draft = base + text }
            } label: {
                Image(systemName: on ? "checkmark" : "mic.fill").font(.system(size: on ? 12 : 14, weight: on ? .bold : .regular))
                    .foregroundStyle(on ? BC.frame : (hover ? Tok.ink : Tok.ink2))
                    .frame(width: 32, height: 32)
                    .background(Circle().fill(on ? Tok.ink : hover ? BC.hover : .clear))
                    .contentShape(Circle())
            }
            .buttonStyle(.plain).keyboardShortcut("d", modifiers: [.command, .shift])
            .onHover { h in withAnimation(Tok.hover) { hover = h } }
            .bcTip(on ? "Keep what you said" : "Speak your message", edge: .bottom).accessibilityLabel(on ? "Stop listening" : "Speak your message")
        }
        .animation(Tok.hover, value: on)
        .overlay(alignment: .top) {
            if case .failed(let why) = dictation.state {
                Text(why).font(BC.text(11)).foregroundStyle(Tok.warning).padding(8).frame(width: 260, alignment: .leading)
                    .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.card))
                    .overlay(RoundedRectangle(cornerRadius: 8, style: .continuous).strokeBorder(BC.line, lineWidth: 1))
                    .alignmentGuide(.top) { $0[.bottom] + 6 }
                    .onTapGesture { dictation.clearFailure() }
                    .accessibilityLabel(why)
            }
        }
        .onDisappear { if on { dictation.stop() } }
    }
}

/// Bars that follow the loudness, newest on the right. Quiet shows as dots.
struct VoiceBars: View {
    let levels: [Float]
    var body: some View {
        HStack(alignment: .center, spacing: 2) {
            ForEach(levels.indices, id: \.self) { i in
                Capsule().fill(Tok.ink2).frame(width: 2, height: 3 + CGFloat(levels[i]) * 18)
            }
        }
        .animation(.linear(duration: 0.08), value: levels)
        .accessibilityHidden(true)
    }
}
