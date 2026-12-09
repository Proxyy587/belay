import SwiftUI

// Call mode: talk to a buddy hands-free. It listens (Apple's on-device speech model, same as the microphone in the box), sends what you said
// when you pause, waits for the reply, reads it aloud with the voice from Settings, and listens again. Press the face to cut a reply short.
// Nothing is recorded or sent anywhere but to the buddy's own agent; the rules for the loop are in CallLogic.swift.

@MainActor
final class CallMode: ObservableObject {
    static let shared = CallMode()
    struct Session: Equatable { let thread: String; let buddyID: String; let name: String; let face: BuddyID }
    @Published private(set) var session: Session?
    @Published private(set) var phase = CallLogic.Phase.listening
    @Published private(set) var heard = ""
    @Published private(set) var problem: String?
    /// The mic is off for now: Belay stops listening but the call stays up (replies still play).
    @Published private(set) var muted = false

    private var lastChange = Date()
    private var since = Date()
    private var known = 0
    private var timer: Timer?
    private var restarts = 0

    func start(thread: String, buddy: BuddyEntry) {
        guard session == nil else { return }
        session = Session(thread: thread, buddyID: buddy.id, name: buddy.name, face: buddy.sprite)
        problem = nil; restarts = 0
        listen()
        timer = Timer.scheduledTimer(withTimeInterval: 0.3, repeats: true) { _ in MainActor.assumeIsolated { CallMode.shared.tick() } }
    }

    func end() {
        timer?.invalidate(); timer = nil
        Dictation.shared.stop(); Speaker.shared.stop()
        session = nil; heard = ""; problem = nil; muted = false
    }

    func toggleMute() {
        muted.toggle()
        if muted { Dictation.shared.stop(); heard = "" } else if phase == .listening { listen() }
    }

    /// Pressing the face while it talks cuts the reply short and listens.
    func interrupt() { if phase == .speaking { Speaker.shared.stop(); listen() } }

    private func listen() {
        guard let s = session, !muted else { return }
        phase = .listening; heard = ""; lastChange = Date()
        Dictation.shared.clearFailure()
        Dictation.shared.toggle(thread: s.thread) { [weak self] text in
            guard let self else { return }
            if text != self.heard { self.heard = text; self.lastChange = Date() }
        }
    }

    private func tick() {
        guard let s = session else { return }
        if muted && phase == .listening { return }
        if case .failed(let why) = Dictation.shared.state { problem = why; end(); problem = why; return }
        let store = BuddyStore.shared
        let lines = store.thread(s.thread).map { (fromBuddy: $0.from != nil, text: $0.text) }
        switch CallLogic.step(phase: phase, heard: heard, lastChange: lastChange, now: Date(), quiet: AppSettings.shared.callPause, listening: Dictation.shared.listening,
                              agentBusy: store.agentRunning.contains(s.thread), speaking: Speaker.shared.speaking != nil,
                              lines: lines, known: known, since: since) {
        case .wait: break
        case .send:
            Dictation.shared.stop()
            let text = heard
            known = lines.count + 1   // the line we are about to add is ours
            store.send(thread: s.thread, from: s.buddyID, text: text, pick: AgentPrefs.shared.resolved(thread: s.thread))
            phase = .thinking; since = Date(); heard = text
        case .speak(let reply):
            phase = .speaking
            Speaker.shared.toggle("call", text: reply)
        case .listenAgain:
            restarts += 1
            if restarts > 40 { end(); return }   // a mic that never starts must not loop forever
            listen()
        case .giveUp: listen()
        }
    }
}

/// The call, as a pill at the bottom of the window (dusk bot's shape, our own drawing): the buddy's face, moving bars while someone talks,
/// settings, the chat, the mic and a coral hang-up. The chat stays visible behind it. Press the face to cut a reply short.
struct CallOverlay: View {
    @ObservedObject private var call = CallMode.shared
    var body: some View {
        if let s = call.session {
            VStack(spacing: 8) {
                Spacer(minLength: 0)
                if !call.heard.isEmpty {
                    Text(call.heard).font(BC.text(13)).foregroundStyle(Tok.ink2).lineLimit(2).multilineTextAlignment(.center).frame(maxWidth: 420)
                        .padding(.horizontal, 14).padding(.vertical, 8).background(Capsule().fill(BC.card)).transition(.opacity)
                }
                HStack(spacing: 12) {
                    Button { call.interrupt() } label: { BuddyView(id: s.face, mood: mood, size: 40).frame(width: 48, height: 48) }
                        .buttonStyle(.plain).accessibilityLabel("\(s.name), \(status)").bcTip(status, edge: .top)
                    CallBars(active: call.phase != .thinking && !(call.muted && call.phase == .listening), level: call.phase == .speaking ? 1 : 0.7)
                        .frame(width: 150, height: 28).accessibilityHidden(true)
                    round("gearshape", "Voice settings") {
                        let camp = BaseCampController.shared
                        camp.nav.settingsSection = .voice
                        camp.showSettings()
                    }
                    round("bubble.left", "Back to the chat") { call.end() }
                    round(call.muted ? "mic.slash.fill" : "mic.fill", call.muted ? "Turn the mic on" : "Mute the mic", on: call.muted) { call.toggleMute() }
                    Button { call.end() } label: {
                        Image(systemName: "phone.down.fill").font(.system(size: 16, weight: .semibold)).foregroundStyle(.white)
                            .frame(width: 44, height: 44).background(Circle().fill(Color(hex: "#E8706B")))
                    }.buttonStyle(.plain).keyboardShortcut(.cancelAction).accessibilityLabel("End call").bcTip("End call", edge: .top)
                }
                .padding(.leading, 12).padding(.trailing, 10).padding(.vertical, 8)
                .background(Capsule().fill(Dyn.color(dark: "#222120", light: "#FFFFFF")))
                .shadow(color: .black.opacity(0.28), radius: 18, y: 8)
                .padding(.bottom, 96)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .transition(.opacity.combined(with: .offset(y: 12)))
            .animation(Tok.open, value: call.heard.isEmpty)
        } else if let why = call.problem {
            Text(why).font(BC.text(13)).foregroundStyle(Tok.warning).padding(14).frame(maxWidth: 420, alignment: .leading)
                .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(BC.card)).frame(maxHeight: .infinity, alignment: .top).padding(.top, 60)
        }
    }
    private func round(_ symbol: String, _ label: String, on: Bool = false, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: symbol).font(.system(size: 15)).foregroundStyle(on ? Tok.ink : Tok.ink2)
                .frame(width: 44, height: 44).background(Circle().fill(on ? BC.selected : BC.field)).contentShape(Circle())
        }.buttonStyle(.plain).accessibilityLabel(label).bcTip(label, edge: .top)
    }
    private var mood: BuddyMood { call.phase == .listening ? .listening : call.phase == .thinking ? .thinking : .excited }
    private var status: String { call.phase == .listening ? (call.muted ? "Mic is off" : "Listening") : call.phase == .thinking ? "Thinking" : "Speaking · press the face to cut in" }
}

/// Upright bars that sway while someone is talking and rest as dots otherwise. They run only while the call is up.
private struct CallBars: View {
    let active: Bool
    var level: Double
    @State private var up = false
    private let n = 24
    var body: some View {
        HStack(spacing: 3) {
            ForEach(0..<n, id: \.self) { i in
                let base = 0.25 + 0.75 * abs(sin(Double(i) * 0.62))
                Capsule().fill(Tok.ink)
                    .frame(width: 3, height: active ? 28 * level * (up ? base : max(0.18, 1 - base * 0.8)) : 4)
                    .animation(Tok.reduceMotion ? nil : .easeInOut(duration: 0.55 + Double(i % 5) * 0.07).repeatForever(autoreverses: true), value: up)
            }
        }
        .frame(maxHeight: .infinity)
        .onAppear { up = true }
        .animation(Tok.hover, value: active)
    }
}
