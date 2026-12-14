import Combine
import Foundation
import IOKit.pwr_mgt
import IOKit.ps

/// Keeps the Mac from idle sleep while a buddy works or a routine is due in the next few minutes (T-19F), and lets go the moment
/// nothing is going on. Its own assertion, apart from the notch's manual Keep awake, so stopping one never drops the other.
/// No polling: it looks again when belayd's busy state, the setting, or the power source changes, and once at the moment a
/// scheduled routine comes inside the window. The rules are in `AwakeLogic`.
@MainActor
final class WorkAwake {
    static let shared = WorkAwake()

    private(set) var isHolding = false
    private var assertion: IOPMAssertionID = 0
    private var timer: DispatchWorkItem?
    private var bag = Set<AnyCancellable>()
    private var powerSource: CFRunLoopSource?
    private init() {}

    func start() {
        let core = CoreLink.shared
        core.$agentLoad.map { _ in () }
            .merge(with: core.$routineActivity.map { _ in () }, AppSettings.shared.$keepAwakeWhileWorking.map { _ in () })
            .receive(on: DispatchQueue.main)   // the published value lands after the notification: look once it has
            .sink { [weak self] in self?.evaluate() }
            .store(in: &bag)
        // macOS tells us when the battery level or the plug changes; Macs without a battery never call.
        if SystemStatus.readBattery() != nil, let src = IOPSNotificationCreateRunLoopSource({ ctx in
            guard let ctx else { return }
            let me = Unmanaged<WorkAwake>.fromOpaque(ctx).takeUnretainedValue()
            MainActor.assumeIsolated { me.evaluate() }
        }, Unmanaged.passUnretained(self).toOpaque())?.takeRetainedValue() {
            CFRunLoopAddSource(CFRunLoopGetMain(), src, .commonModes)
            powerSource = src
        }
        evaluate()
    }

    /// Work that is running or waiting, for the quit question and the Stop all item.
    var working: Int { CoreLink.shared.agentLoad.running }
    var queued: Int { CoreLink.shared.agentLoad.queued.count }

    func evaluate(now: Date = Date()) {
        let core = CoreLink.shared
        let battery = SystemStatus.readBattery()
        let next = core.routineActivity?.nextRunAt.flatMap { Self.iso.date(from: $0) ?? Self.isoPlain.date(from: $0) }
        let input = AwakeInput(setting: AppSettings.shared.keepAwakeWhileWorking,
                               running: max(core.agentLoad.running, core.routineActivity?.running ?? 0),
                               queued: core.agentLoad.queued.count, nextRunAt: next, now: now,
                               batteryPercent: battery?.percent, onBattery: battery.map { !$0.onAC } ?? false)
        setHolding(AwakeLogic.shouldHold(input))
        timer?.cancel(); timer = nil
        if let at = AwakeLogic.nextCheck(nextRunAt: next, now: now) {
            let item = DispatchWorkItem { [weak self] in MainActor.assumeIsolated { self?.evaluate() } }
            timer = item
            DispatchQueue.main.asyncAfter(deadline: .now() + at.timeIntervalSince(now) + 0.5, execute: item)
        }
    }

    private func setHolding(_ on: Bool) {
        guard on != isHolding else { return }
        if on {
            var id: IOPMAssertionID = 0
            let r = IOPMAssertionCreateWithName("PreventUserIdleSystemSleep" as CFString, IOPMAssertionLevel(kIOPMAssertionLevelOn),
                                                "Belay: buddies are working" as CFString, &id)
            guard r == kIOReturnSuccess else { return }
            assertion = id; isHolding = true
        } else {
            if assertion != 0 { IOPMAssertionRelease(assertion); assertion = 0 }
            isHolding = false
        }
    }

    private static let iso: ISO8601DateFormatter = { let f = ISO8601DateFormatter(); f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]; return f }()
    private static let isoPlain = ISO8601DateFormatter()
}
