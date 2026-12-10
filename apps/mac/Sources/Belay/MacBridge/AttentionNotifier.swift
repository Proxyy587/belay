import AppKit
@preconcurrency import UserNotifications

/// A macOS notification and a sound when a buddy finishes or needs you while Belay is in the background. Silent when you are looking at
/// Belay. The permission is asked the first time one is due, never at launch, and Belay never presses the prompt; with notifications off
/// the Dock icon bounces instead. Nothing here carries the conversation's text, only the buddy's name and what happened.
@MainActor
final class AttentionNotifier {
    static let shared = AttentionNotifier()
    static let sounds = ["Glass", "Ping", "Pop", "Tink", "Hero", "Submarine", "Funk", "Purr"]

    private func name(_ thread: String) -> String {
        if let w = WorkspaceStore.shared.workspace(thread) { return w.title }
        return BuddyStore.shared.buddy(thread)?.name ?? "A Crew buddy"
    }

    func finished(thread: String) {
        guard AppSettings.shared.notifyFinish else { return }
        post(id: "done-\(thread)", title: "\(name(thread)) is done", body: "Open Belay to read the answer.")
    }

    func asked(thread: String, title: String) {
        guard AppSettings.shared.notifyAsk else { return }
        post(id: "ask-\(thread)", title: "\(name(thread)) needs you", body: title)
    }

    private func post(id: String, title: String, body: String) {
        guard !NSApp.isActive else { return }
        let sound = AppSettings.shared.alertSound
        if !sound.isEmpty { NSSound(named: NSSound.Name(sound))?.play() }
        guard Bundle.main.bundleIdentifier != nil else { NSApp.requestUserAttention(.informationalRequest); return }
        let center = UNUserNotificationCenter.current()
        center.requestAuthorization(options: [.alert]) { granted, _ in
            guard granted else { Task { @MainActor in NSApp.requestUserAttention(.informationalRequest) }; return }
            let c = UNMutableNotificationContent()
            c.title = title; c.body = body
            center.add(UNNotificationRequest(identifier: id, content: c, trigger: nil))
        }
    }
}
