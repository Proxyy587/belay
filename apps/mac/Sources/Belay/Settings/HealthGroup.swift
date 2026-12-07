import SwiftUI
import AVFoundation
import Speech
import UserNotifications

/// Settings, Data: "Check Belay's health". Reads facts (is the engine up, which agents are signed in, free disk, three permissions) and
/// shows what each means. It changes nothing, asks for no permission and sends nothing anywhere.
struct HealthGroup: View {
    @ObservedObject var accounts: AIAccounts
    @ObservedObject private var core = CoreLink.shared
    @ObservedObject private var extras = CampExtras.shared
    @State private var items: [HealthLogic.Item] = []
    @State private var ran = false

    var body: some View {
        content.task {
            #if DEBUG
            if CommandLine.arguments.contains("--health") { try? await Task.sleep(nanoseconds: 1_500_000_000); await run() }
            #endif
        }
    }

    private var content: some View {
        SGroup(title: "Health check", footer: "Reads this Mac and Belay's engine. Nothing is changed, no permission is asked for, and nothing leaves your Mac.") {
            SButton(title: ran ? HealthLogic.summary(items) : "Check Belay's health", detail: ran ? nil : "Engine, agents, connected apps, disk space and permissions.",
                    symbol: "stethoscope", label: ran ? "Check again" : "Check") { Task { await run() } }
            ForEach(items, id: \.title) { it in
                SRow(title: it.title, detail: it.detail) {
                    Circle().fill(color(it.level)).frame(width: 9, height: 9).accessibilityLabel(label(it.level))
                }
            }
        }
    }

    private func color(_ l: HealthLogic.Level) -> Color { l == .ok ? BC.add : l == .note ? Tok.warning : Tok.danger }
    private func label(_ l: HealthLogic.Level) -> String { l == .ok ? "Fine" : l == .note ? "Worth a look" : "Problem" }

    private func run() async {
        let installed = accounts.engines.filter { $0.status.installed }
        let free = (try? URL(fileURLWithPath: NSHomeDirectory()).resourceValues(forKeys: [.volumeAvailableCapacityForImportantUsageKey]))?
            .volumeAvailableCapacityForImportantUsage.map { Double($0) / 1_073_741_824 } ?? 100
        let mic: Bool? = switch AVCaptureDevice.authorizationStatus(for: .audio) { case .authorized: true; case .notDetermined: nil; default: false }
        let speech: Bool? = switch SFSpeechRecognizer.authorizationStatus() { case .authorized: true; case .notDetermined: nil; default: false }
        let notes = await UNUserNotificationCenter.current().notificationSettings().authorizationStatus
        let notif: Bool? = notes == .notDetermined ? nil : (notes == .authorized || notes == .provisional)
        items = HealthLogic.check(.init(engineReady: core.state == .ready, agentsInstalled: installed.count, agentsSignedIn: installed.filter { $0.status.auth == "signed-in" }.count,
                                        connectors: extras.connectors.count, freeGB: free, micAllowed: mic, speechAllowed: speech, notificationsAllowed: notif))
        ran = true
    }
}
