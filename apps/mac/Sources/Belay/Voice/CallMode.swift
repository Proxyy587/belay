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
    /// False while the phone is "ringing" (a short beat after pressing call); the loop starts once it connects.
    @Published private(set) var connected = false
    @Published private(set) var connectedAt: Date?

    private var lastChange = Date()
    private var since = Date()
    private var known = 0
    private var timer: Timer?
    private var restarts = 0

    func start(thread: String, buddy: BuddyEntry) {
        guard session == nil else { return }
        session = Session(thread: thread, buddyID: buddy.id, name: buddy.name, face: buddy.sprite)
        problem = nil; restarts = 0; connected = false; connectedAt = nil
        let me = session
        Task { @MainActor [weak self] in
            try? await Task.sleep(nanoseconds: 1_300_000_000)
            guard let self, self.session == me, !self.connected else { return }
            self.connected = true; self.connectedAt = Date(); self.since = Date()
            self.listen()
            self.timer = Timer.scheduledTimer(withTimeInterval: 0.3, repeats: true) { _ in MainActor.assumeIsolated { CallMode.shared.tick() } }
        }
    }

    func end() {
        timer?.invalidate(); timer = nil
        Dictation.shared.stop(); Speaker.shared.stop()
        session = nil; heard = ""; problem = nil; muted = false; connected = false; connectedAt = nil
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
            Speaker.shared.toggle("call", text: reply, buddy: s.buddyID)
        case .listenAgain:
            restarts += 1
            if restarts > 40 { end(); return }   // a mic that never starts must not loop forever
            listen()
        case .giveUp: listen()
        }
    }
}

/// The call, drawn like a voice call in a chat app: the buddy's face large in the middle with a ring that lights while someone talks,
/// rings while it connects, a running timer, and a bar of round controls with a coral hang-up. Press the face to cut a reply short.
struct CallOverlay: View {
    @ObservedObject private var call = CallMode.shared
    private let live = Color(hex: "#3BA55D")
    var body: some View {
        if let s = call.session {
            ZStack {
                Rectangle().fill(Dyn.color(dark: "#171615", light: "#F3F1EE")).ignoresSafeArea()
                VStack(spacing: 0) {
                    Spacer(minLength: 0)
                    avatar(s)
                    Text(s.name).font(BC.text(22, .semibold)).foregroundStyle(Tok.ink).padding(.top, 26)
                    status.padding(.top, 6)
                    Text(call.heard.isEmpty ? " " : call.heard).font(BC.text(14)).foregroundStyle(Tok.ink2).lineLimit(3).multilineTextAlignment(.center)
                        .frame(maxWidth: 460, minHeight: 60, alignment: .top).padding(.top, 18).opacity(call.heard.isEmpty ? 0 : 1)
                    Spacer(minLength: 0)
                    controls.padding(.bottom, 44)
                }
                .padding(.horizontal, 24)
            }
            .transition(.opacity)
            .animation(Tok.open, value: call.connected)
        } else if let why = call.problem {
            Text(why).font(BC.text(13)).foregroundStyle(Tok.warning).padding(14).frame(maxWidth: 420, alignment: .leading)
                .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(BC.card)).frame(maxHeight: .infinity, alignment: .top).padding(.top, 60)
        }
    }

    private var someoneTalking: Bool { call.connected && (call.phase == .speaking || (call.phase == .listening && !call.muted && !call.heard.isEmpty)) }

    private func avatar(_ s: CallMode.Session) -> some View {
        TimelineView(.animation(minimumInterval: 1.0 / 30, paused: Tok.reduceMotion)) { ctx in
            let t = ctx.date.timeIntervalSinceReferenceDate
            ZStack {
                if !call.connected {
                    ForEach(0..<3, id: \.self) { k in
                        let p = (t * 0.8 + Double(k) / 3).truncatingRemainder(dividingBy: 1)
                        Circle().stroke(Tok.ink.opacity(0.22 * (1 - p)), lineWidth: 2).frame(width: 150 + 110 * p, height: 150 + 110 * p)
                    }
                }
                Circle().fill(Dyn.color(dark: "#232120", light: "#FFFFFF")).frame(width: 150, height: 150)
                    .overlay(Circle().stroke(someoneTalking ? live : Color.clear, lineWidth: 4).padding(-6)
                        .scaleEffect(someoneTalking ? 1 + 0.025 * sin(t * 7) : 1))
                    .animation(Tok.hover, value: someoneTalking)
                Button { call.interrupt() } label: { BuddyView(id: s.face, mood: mood, size: 104).frame(width: 150, height: 150).contentShape(Circle()) }
                    .buttonStyle(.plain).bcPointer().accessibilityLabel("\(s.name), \(statusText)").bcTip(call.phase == .speaking ? "Cut in" : statusText, edge: .top)
            }
            .frame(width: 270, height: 270)
        }
    }

    @ViewBuilder private var status: some View {
        if call.connected, let at = call.connectedAt {
            HStack(spacing: 8) {
                Circle().fill(live).frame(width: 7, height: 7)
                Text(statusText).font(BC.text(13)).foregroundStyle(Tok.ink2)
                TimelineView(.periodic(from: at, by: 1)) { ctx in
                    Text(Self.clock(ctx.date.timeIntervalSince(at))).font(BC.text(13).monospacedDigit()).foregroundStyle(Tok.ink3)
                }
            }
        } else {
            Text("Calling…").font(BC.text(13)).foregroundStyle(Tok.ink2)
        }
    }

    private var controls: some View {
        HStack(spacing: 14) {
            round(call.muted ? "mic.slash.fill" : "mic.fill", call.muted ? "Turn the mic on" : "Mute the mic", on: call.muted) { call.toggleMute() }
            round("gearshape.fill", "Voice settings") {
                let camp = BaseCampController.shared
                camp.nav.settingsSection = .voice
                camp.showSettings()
            }
            Button { call.end() } label: {
                Image(systemName: "phone.down.fill").font(.system(size: 20, weight: .semibold)).foregroundStyle(.white)
                    .frame(width: 72, height: 56).background(Capsule().fill(Color(hex: "#E8706B")))
            }.buttonStyle(.plain).bcPointer().keyboardShortcut(.cancelAction).accessibilityLabel("End call").bcTip("End call", edge: .top)
        }
        .padding(10)
        .background(Capsule().fill(Dyn.color(dark: "#222120", light: "#FFFFFF")))
        .shadow(color: .black.opacity(0.22), radius: 16, y: 6)
    }

    private func round(_ symbol: String, _ label: String, on: Bool = false, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: symbol).font(.system(size: 18)).foregroundStyle(on ? BC.frame : Tok.ink)
                .frame(width: 56, height: 56).background(Circle().fill(on ? Tok.ink : BC.field)).contentShape(Circle())
        }.buttonStyle(.plain).bcPointer().accessibilityLabel(label).bcTip(label, edge: .top)
    }
    private var mood: BuddyMood { call.phase == .listening ? .listening : call.phase == .thinking ? .thinking : .excited }
    private var statusText: String { call.phase == .listening ? (call.muted ? "Mic is off" : "Listening") : call.phase == .thinking ? "Thinking" : "Speaking" }
    static func clock(_ t: TimeInterval) -> String { let n = max(0, Int(t)); return String(format: "%d:%02d", n / 60, n % 60) }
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
