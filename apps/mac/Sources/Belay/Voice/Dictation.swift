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
        input.installTap(onBus: 0, bufferSize: 1024, format: format) { buffer, _ in req.append(buffer) }
        engine.prepare()
        do { try engine.start() } catch { state = .failed("Couldn't start the microphone."); return }
        request = req
        self.onText = onText
        self.thread = thread
        state = .listening
        task = rec.recognitionTask(with: req) { [weak self] result, error in
            let text = result?.bestTranscription.formattedString
            let final = result?.isFinal ?? false
            Task { @MainActor in
                guard let self else { return }
                if let text { self.onText?(text) }
                if final || (error != nil && self.state == .listening) { self.stop() }
            }
        }
    }

    func stop() {
        guard state == .listening else { return }
        engine.stop()
        engine.inputNode.removeTap(onBus: 0)
        request?.endAudio()
        task?.finish()
        request = nil; task = nil; onText = nil; thread = nil
        state = .idle
    }

    func clearFailure() { if case .failed = state { state = .idle } }

    private static func speechStatus() async -> SFSpeechRecognizerAuthorizationStatus {
        let now = SFSpeechRecognizer.authorizationStatus()
        if now != .notDetermined { return now }
        return await withCheckedContinuation { c in SFSpeechRecognizer.requestAuthorization { c.resume(returning: $0) } }
    }

    private static func micAllowed() async -> Bool {
        switch AVCaptureDevice.authorizationStatus(for: .audio) {
        case .authorized: return true
        case .notDetermined: return await AVCaptureDevice.requestAccess(for: .audio)
        default: return false
        }
    }
}

/// The microphone button of the message box. While it listens, what you say replaces the words you had when you pressed it.
struct MicButton: View {
    let thread: String
    @Binding var draft: String
    @ObservedObject private var dictation = Dictation.shared
    @State private var base = ""

    var body: some View {
        let on = dictation.listening && dictation.thread == thread
        VStack(spacing: 0) {
            BCIconButton(symbol: on ? "mic.fill" : "mic", label: on ? "Stop listening" : "Speak your message", size: 28, active: on) {
                dictation.clearFailure()
                base = draft.isEmpty || draft.hasSuffix(" ") || draft.hasSuffix("\n") ? draft : draft + " "
                dictation.toggle(thread: thread) { text in draft = base + text }
            }
            .keyboardShortcut("d", modifiers: [.command, .shift])
        }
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
