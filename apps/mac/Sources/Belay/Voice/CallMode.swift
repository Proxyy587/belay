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
        session = nil; heard = ""; problem = nil
    }

    /// Pressing the face while it talks cuts the reply short and listens.
    func interrupt() { if phase == .speaking { Speaker.shared.stop(); listen() } }

    private func listen() {
        guard let s = session else { return }
        phase = .listening; heard = ""; lastChange = Date()
        Dictation.shared.clearFailure()
        Dictation.shared.toggle(thread: s.thread) { [weak self] text in
            guard let self else { return }
            if text != self.heard { self.heard = text; self.lastChange = Date() }
        }
    }

    private func tick() {
        guard let s = session else { return }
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

/// The call screen: the buddy's face, what it is doing, what you said, and a red button to hang up.
struct CallOverlay: View {
    @ObservedObject private var call = CallMode.shared
    var body: some View {
        if let s = call.session {
            ZStack {
                Color.black.opacity(0.7).ignoresSafeArea()
                VStack(spacing: 18) {
                    Button { call.interrupt() } label: {
                        BuddyView(id: s.face, mood: mood, size: 120)
                    }.buttonStyle(.plain).accessibilityLabel("\(s.name), \(status)")
                    Text(s.name).font(BC.text(22, .semibold)).foregroundStyle(Tok.ink)
                    Text(status).font(BC.text(14)).foregroundStyle(Tok.ink2).blurSwap(on: status)
                    Text(call.heard.isEmpty ? " " : call.heard).font(BC.text(15)).foregroundStyle(Tok.ink).multilineTextAlignment(.center).lineLimit(4).frame(maxWidth: 460)
                    Button { call.end() } label: {
                        Image(systemName: "phone.down.fill").font(.system(size: 18, weight: .semibold)).foregroundStyle(.white)
                            .frame(width: 56, height: 56).background(Circle().fill(Tok.danger))
                    }.buttonStyle(.plain).keyboardShortcut(.cancelAction).accessibilityLabel("End call").padding(.top, 8)
                }
                .padding(40)
            }
            .transition(.opacity)
        } else if let why = call.problem {
            Text(why).font(BC.text(13)).foregroundStyle(Tok.warning).padding(14).frame(maxWidth: 420, alignment: .leading)
                .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(BC.card)).frame(maxHeight: .infinity, alignment: .top).padding(.top, 60)
        }
    }
    private var mood: BuddyMood { call.phase == .listening ? .listening : call.phase == .thinking ? .thinking : .excited }
    private var status: String { call.phase == .listening ? "Listening" : call.phase == .thinking ? "Thinking" : "Speaking · press the face to cut in" }
}
