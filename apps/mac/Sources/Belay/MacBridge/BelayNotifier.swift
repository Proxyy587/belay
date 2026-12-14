import AppKit
import Combine
import UserNotifications

// Renders the core's `notify.show` as a macOS notification and tells the core what has focus. It decides nothing: quiet hours,
// mutes, empty "finished" notices and one-failure-per-routine are all the core's (ADR 0001). The permission prompt is macOS's own,
// asked the first time the core has something to say, never at launch (Settings → Privacy says so).
@MainActor
final class BelayNotifier: NSObject, UNUserNotificationCenterDelegate {
    static let shared = BelayNotifier()
    private static let routineCategory = "belay.routine"
    private static let stopAction = "belay.stop-routine"

    private var cancellables = Set<AnyCancellable>()
    private var attached = false
    private var lastFocus: String?

    /// Notifications only work for a bundled app; a bare `swift run` executable has no identity for macOS to notify as.
    private var canNotify: Bool { Bundle.main.bundleURL.pathExtension == "app" }

    func attach() {
        guard !attached else { return }
        attached = true
        let nc = NotificationCenter.default
        nc.publisher(for: NSApplication.didBecomeActiveNotification).sink { [weak self] _ in self?.reportFocus() }.store(in: &cancellables)
        nc.publisher(for: NSApplication.didResignActiveNotification).sink { [weak self] _ in self?.reportFocus() }.store(in: &cancellables)
        BaseCampController.shared.nav.$current.dropFirst().sink { [weak self] _ in DispatchQueue.main.async { self?.reportFocus() } }.store(in: &cancellables)
        guard canNotify else { return }
        let center = UNUserNotificationCenter.current()
        center.delegate = self
        let stop = UNNotificationAction(identifier: Self.stopAction, title: "Stop sending me these", options: [])
        center.setNotificationCategories([UNNotificationCategory(identifier: Self.routineCategory, actions: [stop], intentIdentifiers: [])])
    }

    /// The core came (back): give it the settings request and the current focus.
    func coreReady() {
        CoreLink.shared.request("notify.get")
        lastFocus = nil
        reportFocus()
    }

    /// Tell the core whether Belay is in front, and which workspace's chat or terminal is showing.
    func reportFocus() {
        let nav = BaseCampController.shared.nav
        let front = NSApp.isActive && NSApp.keyWindow != nil
        var ws: String?
        if front, case .workspace(let id) = nav.current { ws = id }
        let key = "\(front)|\(ws ?? "")"
        guard key != lastFocus else { return }
        lastFocus = key
        CoreLink.shared.request("notify.focus", ["appFocused": front, "workspaceId": ws.map { $0 as Any } ?? NSNull()])
    }

    func show(_ n: NotifyShowDTO) {
        guard NoticeGate.allowed(kind: n.kind, finish: AppSettings.shared.notifyFinish, ask: AppSettings.shared.notifyAsk) else { return }
        // The alert sound is part of the same notice, so quiet hours and mutes silence it too.
        AttentionNotifier.play(AppSettings.shared.alertSound)
        guard canNotify else { return }
        let center = UNUserNotificationCenter.current()
        let content = UNMutableNotificationContent()
        content.title = n.title
        content.body = n.body
        var link: [String: String] = [:]
        if let v = n.link.workspaceId { link["workspaceId"] = v }
        if let v = n.link.taskId { link["taskId"] = v }
        if let v = n.link.automationId { link["automationId"] = v }
        if let v = n.link.runId { link["runId"] = v }
        if let v = n.link.routineRunId { link["routineRunId"] = v }
        content.userInfo = ["link": link, "routineId": n.routineId ?? ""]
        if n.routineId != nil { content.categoryIdentifier = Self.routineCategory }
        let request = UNNotificationRequest(identifier: n.id, content: content, trigger: nil)
        Task {
            let status = await center.notificationSettings().authorizationStatus
            if status == .notDetermined { _ = try? await center.requestAuthorization(options: [.alert, .sound]) }
            try? await center.add(request)
        }
    }

    /// A click lands on the exact workspace, else the task's buddy, else the routine's page.
    func open(_ link: NotifyLinkDTO) {
        let camp = BaseCampController.shared
        let target = NotifyTarget.resolve(link, taskBuddy: { id in CoreLink.shared.tasks.first { $0.id == id }?.buddy }, isBuddy: { BuddyStore.shared.buddy($0) != nil })
        switch target {
        case .workspace(let id): camp.show(); camp.nav.open(.workspace(id))
        case .buddy(let id): camp.show(); camp.nav.open(.buddy(id))
        case .automation(let id): camp.show(); camp.nav.automationId = id; camp.nav.open(.automations)
        case .none: camp.show()
        }
    }

    // MARK: UNUserNotificationCenterDelegate

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification) async -> UNNotificationPresentationOptions {
        [.banner]
    }

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse) async {
        let info = response.notification.request.content.userInfo
        let l = info["link"] as? [String: String] ?? [:]
        let link = NotifyLinkDTO(workspaceId: l["workspaceId"], taskId: l["taskId"], automationId: l["automationId"], runId: l["runId"], routineRunId: l["routineRunId"])
        let routine = (info["routineId"] as? String).flatMap { $0.isEmpty ? nil : $0 }
        let action = response.actionIdentifier
        await MainActor.run {
            if action == Self.stopAction, let routine { CoreLink.shared.request("notify.stop-routine", ["routineId": routine]) }
            else if action == UNNotificationDefaultActionIdentifier { self.open(link) }
        }
    }
}
