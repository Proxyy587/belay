import AppKit
import Combine
import SwiftUI

/// Live activities for the closed notch (Dynamic Island style): music while it plays, and short system alerts.
/// Transient alerts take over for a moment, then the persistent one (music) comes back.
/// Today the shell decides these from system events; once belayd exists, agent activities arrive over protocol v1.
enum NotchActivity: Hashable {
    case nowPlaying
    case copied
    case lowBattery(Int)
    case wifi(online: Bool)
    case timer
    case timerDone
    case stopwatch
    case meeting
    /// The project's policy refused something an agent tried (nothing was asked; this is the only sign).
    case refused

    /// Width of each wing beside the camera for this activity.
    var wingWidth: CGFloat {
        switch self {
        case .nowPlaying, .copied: 44
        case .lowBattery, .timer, .stopwatch, .meeting: 52
        case .wifi, .timerDone, .refused: 72
        }
    }
}

@MainActor
final class ActivityCenter: ObservableObject {
    @Published private(set) var current: NotchActivity?
    /// Bumped when an activity starts or a new track begins, so the shape can play its jelly spring.
    @Published private(set) var pulse = 0

    private let music: NowPlaying
    private let status: SystemStatus
    private let shots: Screenshots
    private let timer: NotchTimer
    private let stopwatch: NotchStopwatch
    private let settings = AppSettings.shared
    private var transient: NotchActivity?
    private var transientTask: Task<Void, Never>?
    private var briefMusicUntil: Date?
    private var subs: Set<AnyCancellable> = []
    private var lastBattery: SystemStatus.Battery?
    private var lastOnline: Bool?

    init(music: NowPlaying, status: SystemStatus, shots: Screenshots, timer: NotchTimer, stopwatch: NotchStopwatch) {
        self.music = music; self.status = status; self.shots = shots; self.timer = timer; self.stopwatch = stopwatch
        CalendarService.shared.$soon.sink { [weak self] _ in DispatchQueue.main.async { self?.resolve() } }.store(in: &subs)
        stopwatch.$state.sink { [weak self] _ in DispatchQueue.main.async { self?.resolve() } }.store(in: &subs)
        timer.$state.sink { [weak self] _ in DispatchQueue.main.async { self?.resolve() } }.store(in: &subs)
        timer.$finished.dropFirst().sink { [weak self] _ in DispatchQueue.main.async { self?.timerDone() } }.store(in: &subs)
        music.$trackChange.dropFirst().sink { [weak self] _ in DispatchQueue.main.async { self?.newTrack() } }.store(in: &subs)
        music.$isPlaying.sink { [weak self] _ in DispatchQueue.main.async { self?.resolve() } }.store(in: &subs)
        shots.$justCopied.sink { [weak self] on in DispatchQueue.main.async { if on { self?.flash(.copied, for: 2.6) } } }.store(in: &subs)
        ProjectSafetyStore.shared.$blocked.compactMap { $0 }.sink { [weak self] _ in DispatchQueue.main.async { self?.flash(.refused, for: 5) } }.store(in: &subs)
        status.$battery.sink { [weak self] b in DispatchQueue.main.async { self?.battery(b) } }.store(in: &subs)
        status.$online.sink { [weak self] o in DispatchQueue.main.async { self?.network(o) } }.store(in: &subs)
        settings.objectWillChange.sink { [weak self] _ in DispatchQueue.main.async { self?.resolve() } }.store(in: &subs)
    }

    private func newTrack() {
        if settings.musicActivity == .brief { briefMusicUntil = Date().addingTimeInterval(4)
            Task { try? await Task.sleep(for: .seconds(4.1)); self.resolve() } }
        pulse &+= 1
        resolve()
    }

    private func battery(_ b: SystemStatus.Battery?) {
        defer { lastBattery = b }
        guard let b, let old = lastBattery else { return }
        if settings.alertLowBattery, !b.onAC, (b.percent <= 20 && old.percent > 20) || (b.percent <= 10 && old.percent > 10) {
            flash(.lowBattery(b.percent), for: 4)
        }
    }

    private func network(_ online: Bool) {
        defer { lastOnline = online }
        guard settings.alertWifi, let old = lastOnline, old != online else { return }
        flash(.wifi(online: online), for: 2.5)
    }

    private func timerDone() {
        guard settings.timerActivity else { return }
        flash(.timerDone, for: 4)
    }

    func flash(_ activity: NotchActivity, for seconds: Double) {
        transient = activity
        pulse &+= 1
        resolve()
        transientTask?.cancel()
        transientTask = Task { [weak self] in
            try? await Task.sleep(for: .seconds(seconds))
            guard !Task.isCancelled else { return }
            self?.transient = nil
            self?.resolve()
        }
    }

    private func resolve() {
        let musicOn: Bool = {
            guard music.isPlaying else { return false }
            switch settings.musicActivity {
            case .keep: return true
            case .brief: return (briefMusicUntil ?? .distantPast) > Date()
            case .off: return false
            }
        }()
        // Music outranks a running timer, which outranks a running stopwatch; hovering shows all.
        let timerOn = settings.timerActivity && timer.isRunning
        let stopwatchOn = settings.stopwatchActivity && stopwatch.isRunning
        // A meeting about to start is time-critical, so it outranks music.
        let meetingOn = settings.upcomingActivity && CalendarService.shared.soon != nil
        let next = transient ?? (meetingOn ? .meeting : musicOn ? .nowPlaying : timerOn ? .timer : stopwatchOn ? .stopwatch : nil)
        if next != current { current = next }
    }
}

/// What a wing shows for an activity.
struct ActivityWing: View {
    let activity: NotchActivity
    let side: HorizontalEdge
    @ObservedObject var music: NowPlaying
    @ObservedObject var shots: Screenshots
    @ObservedObject var beat: MusicBeat
    @ObservedObject var timer: NotchTimer
    @ObservedObject var stopwatch: NotchStopwatch

    var body: some View {
        Group {
            switch (activity, side) {
            case (.nowPlaying, .leading):
                Artwork(image: music.artwork, size: 22)
            case (.nowPlaying, .trailing):
                if music.isPlaying || beat.state == .listening { BeatBars(beat: beat).frame(width: 16, height: 12) }
                else { Image(systemName: "pause.fill").font(Tok.icon).foregroundStyle(Tok.ink2) }
            case (.copied, .leading):
                // One side says what happened (copied), the other confirms it (the check draws in). No sentence needed.
                Image(systemName: "doc.on.doc").font(Tok.icon).foregroundStyle(Tok.ink)
            case (.copied, .trailing):
                CopiedCheck()
            case (.lowBattery(let p), .leading):
                Image(systemName: "battery.25percent").font(Tok.icon).foregroundStyle(p <= 10 ? Tok.danger : Tok.warning)
            case (.lowBattery(let p), .trailing):
                Text("\(p)%").font(Tok.digits).foregroundStyle(p <= 10 ? Tok.danger : Tok.warning)
            case (.wifi(let online), .leading):
                Image(systemName: online ? "wifi" : "wifi.slash").font(Tok.icon).foregroundStyle(online ? Tok.live : Tok.warning)
            case (.wifi(let online), .trailing):
                StatusLine(text: online ? "Online" : "Offline", live: online)
            case (.timer, .leading):
                // A minute's resolution is enough at a glance; 5 s ticks keep the closed notch nearly free.
                Ticking(seconds: 5) { now in
                    ProgressRing(fraction: timer.progress(at: now).fraction, lineWidth: 2.5).frame(width: 15, height: 15)
                }
            case (.timer, .trailing):
                Ticking(seconds: 5) { now in
                    let r = timer.progress(at: now).remaining
                    Text(r < 60 ? "<1m" : "\(Int((r / 60).rounded(.up)))m").font(Tok.digits).foregroundStyle(Tok.ink)
                        .contentTransition(.numericText(countsDown: true))
                }
            case (.stopwatch, .leading):
                Image(systemName: "stopwatch").font(Tok.icon).foregroundStyle(Tok.ink)
            case (.stopwatch, .trailing):
                Ticking(seconds: 5) { now in
                    Text(StopwatchFormat.wing(stopwatch.elapsed(at: now))).font(Tok.digits).foregroundStyle(Tok.ink)
                }
            case (.meeting, .leading):
                Image(systemName: CalendarService.shared.soon.flatMap { CalendarLogic.joinLink(url: $0.url, location: $0.location, notes: $0.notes) } != nil ? "video" : "calendar")
                    .font(Tok.icon).foregroundStyle(Tok.ink)
            case (.meeting, .trailing):
                Ticking(seconds: 5) { now in
                    if let e = CalendarService.shared.soon {
                        Text(CalendarLogic.wingLabel(e, now: now)).font(Tok.digits).foregroundStyle(CalendarLogic.isImminent(e, now: now) ? Tok.live : Tok.ink)
                    }
                }
            case (.refused, .leading):
                Image(systemName: "hand.raised.fill").font(Tok.icon).foregroundStyle(Tok.warning)
            case (.refused, .trailing):
                StatusLine(text: "Blocked", live: false)
            case (.timerDone, .leading):
                Image(systemName: "timer").font(Tok.icon).foregroundStyle(Tok.live)
            case (.timerDone, .trailing):
                StatusLine(text: "Done", live: true)
            }
        }
        .accessibilityElement(children: .combine)
    }
}

/// The check that lands when a screenshot is copied: drawn in, then one small bounce. Reduced motion: just there.
struct CopiedCheck: View {
    @State private var drawn = false
    var body: some View {
        ZStack {
            Circle().fill(Tok.live).frame(width: 18, height: 18)
            Path { p in p.move(to: CGPoint(x: 5, y: 9.5)); p.addLine(to: CGPoint(x: 8, y: 12.5)); p.addLine(to: CGPoint(x: 13.5, y: 6)) }
                .trim(from: 0, to: drawn || Tok.reduceMotion ? 1 : 0)
                .stroke(Tok.notch, style: StrokeStyle(lineWidth: 2.2, lineCap: .round, lineJoin: .round))
                .frame(width: 18, height: 18)
        }
        .scaleEffect(drawn || Tok.reduceMotion ? 1 : 0.6)
        .onAppear { withAnimation(Tok.jelly.delay(0.08)) { drawn = true } }
        .accessibilityLabel("Copied")
    }
}

/// Album art with a fallback glyph (art is content, so it may have a plate; docs/design.md §2).
struct Artwork: View {
    let image: NSImage?
    let size: CGFloat
    var body: some View {
        ZStack {
            if let image {
                Image(nsImage: image).resizable().aspectRatio(contentMode: .fill)
            } else {
                Tok.raised
                Image(systemName: "music.note").font(.system(size: size * 0.45, weight: .medium)).foregroundStyle(Tok.ink2)
            }
        }
        .frame(width: size, height: size)
        .clipShape(RoundedRectangle(cornerRadius: max(4, size * 0.22), style: .continuous))
        .blurSwap(on: image.map { ObjectIdentifier($0) })
    }
}
